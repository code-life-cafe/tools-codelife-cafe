/**
 * 文字化けの復元で「�」になった箇所に入る文字の推定。
 *
 * 対象は、UTF-8 の文章を Shift_JIS として読んだ文字化けだけ。日本語の文字は UTF-8 で3バイトなので、
 * 1〜2バイトが欠けても残りのバイトから文字を数十通りに絞れる。そのなかから、前後の文字とのつながりが
 * よく見られるものを順に並べる。つながりの表（GuessModel）は呼び出し側が渡す。
 * 元のデータは残っていないので、結果はあくまで推定。
 */
import { getShiftJisReading, getTable, isLevel1Kanji } from './mojibake.ts';

/** 1か所に出す候補の上限。 */
export const MAX_GUESS_OPTIONS = 5;
/** 推定する箇所の上限。超えるときは推定しない（選び直しの欄が多くなりすぎるため）。 */
export const MAX_GUESS_GAPS = 300;
/** 第1候補の確からしさがこれ以上なら、確からしさが高い箇所とする。 */
const CONFIDENT_PROBABILITY = 0.9;
/** 1か所の探索で残す途中結果の数。 */
const BEAM_WIDTH = 1000;

/**
 * 1か所に続く欠けの上限。超えるときは候補を出さない。
 * 手がかりになるバイトがほとんど残っておらず、調べる並びも増えすぎるため。
 */
const MAX_LOST_IN_GAP = 3;
/**
 * 1回の推定で試す組み合わせの総数の上限。使い切ったら、欠けが続く残りの箇所は候補を出さない。
 * 欠けが続く箇所が多い入力で、画面が固まらないようにするため。
 */
const MAX_SEARCH_STEPS = 3_000_000;

/** 文の始まり・終わりを表す記号（文章に出ない私用領域の文字）と、ASCII の文字をまとめる記号。 */
export const GUESS_START = '\ue000';
export const GUESS_END = '\ue001';
const ASCII = 'A';

/** 表のファイルの形。文字と出現回数を「の123は45」のように並べた文字列で持つ。 */
export type GuessModelData = {
	/** 文字ごとの出現回数。 */
	chars: string;
	/** 前の文字ごとの、次に来る文字と出現回数。 */
	pairs: Record<string, string>;
};

export type GuessResult =
	| { status: 'guessed'; parts: GuessPart[] }
	/** 推定できる箇所がない。 */
	| { status: 'none' }
	/** 欠けた箇所が MAX_GUESS_GAPS を超える。 */
	| { status: 'too-many' };

export type GuessModel = {
	chars: Map<string, number>;
	pairs: Map<string, Map<string, number>>;
	total: number;
};

export type GuessPart =
	| { kind: 'text'; text: string }
	| {
			kind: 'gap';
			/** 推定した文字（1文字とは限らない）。確からしい順。空なら推定できない。 */
			options: string[];
			confident: boolean;
	  };

function parseCounts(text: string): Map<string, number> {
	const counts = new Map<string, number>();
	for (const [, char, count] of text.matchAll(/(\D)(\d+)/gu)) {
		counts.set(char, Number(count));
	}
	return counts;
}

export function parseGuessModel(data: GuessModelData): GuessModel {
	const chars = parseCounts(data.chars);
	const pairs = new Map<string, Map<string, number>>();
	for (const [char, next] of Object.entries(data.pairs)) {
		pairs.set(char, parseCounts(next));
	}
	let total = 0;
	for (const count of chars.values()) total += count;
	return { chars, pairs, total };
}

const LINE_BREAK = /[\r\n]/;

/** 表で使う文字の種類にそろえる。 */
export function guessModelKey(char: string): string {
	return (char.codePointAt(0) as number) < 0x80 ? ASCII : char;
}

const HIRAGANA_OR_STOP = /[\u3041-\u3093、。]/;
const KATAKANA = /[\u30a1-\u30fc]/;
const COMMON_SYMBOL = /[「」！？（）]/;

function isGuessable(model: GuessModel, char: string): boolean {
	return (
		model.chars.has(char) ||
		HIRAGANA_OR_STOP.test(char) ||
		KATAKANA.test(char) ||
		COMMON_SYMBOL.test(char) ||
		isLevel1Kanji(char.codePointAt(0) as number)
	);
}

/** 表にない文字にも小さい確率を残すための、回数の上乗せ。 */
const PAIR_SMOOTHING = 6;
const CHAR_SMOOTHING_TOTAL = 3000;

/** 文字の種類ごとの上乗せ。かなは表になくても現れやすい。 */
function unseenCount(char: string): number {
	if (HIRAGANA_OR_STOP.test(char)) return 3;
	return KATAKANA.test(char) ? 1 : 0.3;
}

function logProbability(model: GuessModel, prev: string, next: string): number {
	const a = guessModelKey(prev);
	const b = guessModelKey(next);
	const base =
		((model.chars.get(b) ?? 0) + unseenCount(b)) /
		(model.total + CHAR_SMOOTHING_TOTAL);
	const pair = model.pairs.get(a)?.get(b) ?? 0;
	return Math.log(
		(pair + PAIR_SMOOTHING * base) /
			((model.chars.get(a) ?? 0) + PAIR_SMOOTHING),
	);
}

/** 入力を、残っているバイト・欠け・バイトに戻せない文字の並びにしたもの。 */
type Item = number | 'lost' | { char: string };

function toItems(input: string): Item[] {
	const table = getTable('shift_jis');
	const items: Item[] = [];
	for (const char of input) {
		// Windows は、読めないバイトを「・」に置き換える（復元側と同じ扱い）。
		if (char === '\ufffd' || char === '・') {
			items.push('lost');
			continue;
		}
		const cp = char.codePointAt(0) as number;
		const bytes = cp < 0x80 ? [cp] : table.get(cp);
		if (bytes) items.push(...bytes);
		else items.push({ char });
	}
	return items;
}

const isContinuation = (item: Item | undefined) =>
	typeof item === 'number' && item >= 0x80 && item <= 0xbf;
const isShiftJisLead = (byte: number) =>
	(byte >= 0x81 && byte <= 0x9f) || (byte >= 0xe0 && byte <= 0xfc);

/** UTF-8 の1バイト目から、その文字のバイト数を返す。 */
function utf8Length(byte: number): number {
	if (byte < 0x80) return 1;
	if (byte >= 0xf0) return 4;
	return byte >= 0xe0 ? 3 : 2;
}

/** 欠け1つに隠れうるバイトの並び。 */
type LostBytes = {
	always: number[][];
	/** 次が ASCII か文の終わりのときだけ、欠けになるもの。 */
	beforeAscii: number[][];
};

let lostBytesCache: LostBytes | undefined;

function getLostBytes(): LostBytes {
	if (lostBytesCache) return lostBytesCache;
	// 日本語の文章の UTF-8 に現れるバイト（続きのバイトと、3バイトの文字の1バイト目）。
	const bytes: number[] = [];
	for (let b = 0x80; b <= 0xbf; b++) bytes.push(b);
	for (let b = 0xe2; b <= 0xe9; b++) bytes.push(b);
	bytes.push(0xef);
	const { pairs } = getShiftJisReading();
	// 0xA0 は Shift_JIS にない。0x80 は、ブラウザでは見えない文字として残り、ほかのソフトでは欠けになる。
	const always: number[][] = [[0xa0], [0x80]];
	const leads = bytes.filter(isShiftJisLead);
	for (const lead of leads) {
		for (const trail of bytes) {
			if (!pairs.has(lead * 256 + trail)) always.push([lead, trail]);
		}
	}
	lostBytesCache = { always, beforeAscii: leads.map((lead) => [lead]) };
	return lostBytesCache;
}

type Path = {
	text: string;
	/** 最後の文字。 */
	prev: string | null;
	/** 読みかけの文字のバイト。 */
	pending: number[];
	score: number;
};

const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function decodeUtf8(bytes: number[]): string | null {
	try {
		return utf8Decoder.decode(Uint8Array.from(bytes));
	} catch {
		return null;
	}
}

/** 途中結果にバイトを足す。日本語の文字として続けられないときは null。 */
function extend(model: GuessModel, path: Path, bytes: number[]): Path | null {
	let { text, prev, pending, score } = path;
	for (const byte of bytes) {
		if (pending.length === 0) {
			if (byte < 0xe2 || byte > 0xef) return null;
			pending = [byte];
			continue;
		}
		if (!isContinuation(byte)) return null;
		pending = [...pending, byte];
		if (pending.length < 3) continue;
		// 1バイト目は E2〜EF だけなので、3バイトの並びはいつも U+2000 以上の1文字になる。
		const char = String.fromCharCode(
			((pending[0] & 0x0f) << 12) |
				((pending[1] & 0x3f) << 6) |
				(pending[2] & 0x3f),
		);
		if (!isGuessable(model, char)) return null;
		if (prev !== null) score += logProbability(model, prev, char);
		text += char;
		prev = char;
		pending = [];
	}
	return { text, prev, pending, score };
}

/** items の start から、1文字ぶんの範囲の終わりと、欠けを含むかを返す。 */
function characterRange(
	items: Item[],
	start: number,
): { end: number; lost: boolean } {
	const first = items[start];
	if (typeof first === 'object') return { end: start + 1, lost: false };
	let lost = first === 'lost';
	const length = typeof first === 'number' ? utf8Length(first) : 0;
	let end = start + 1;
	while (end < items.length) {
		const item = items[end];
		if (item === 'lost') {
			// 読み終えた文字の直後の欠けは、次の文字に入れる。
			if (!lost && end - start >= length) break;
			lost = true;
		} else if (!isContinuation(item) || (!lost && end - start >= length)) {
			break;
		}
		end++;
	}
	return { end, lost };
}

/** 欠けを含まない範囲の文字。途中で切れているなど、文字にならないときは「�」。 */
function readKnown(items: Item[], start: number, end: number): string {
	const first = items[start];
	if (typeof first === 'object') return first.char;
	return decodeUtf8(items.slice(start, end) as number[]) ?? '\ufffd';
}

/** items の start から end までの欠けを埋める文字の並びを、確からしい順に返す。 */
function searchGap(
	model: GuessModel,
	items: Item[],
	start: number,
	end: number,
	prev: string | null,
	next: string,
	budget: { steps: number },
): { options: string[]; confident: boolean } {
	let lostCount = 0;
	for (let i = start; i < end; i++) {
		if (items[i] === 'lost') lostCount++;
	}
	if (lostCount === 0 || lostCount > MAX_LOST_IN_GAP)
		return { options: [], confident: false };
	const lostBytes = getLostBytes();
	let paths: Path[] = [{ text: '', prev, pending: [], score: 0 }];
	for (let i = start; i < end; i++) {
		const item = items[i];
		let choices: number[][];
		if (item === 'lost') {
			const following = items[i + 1];
			const beforeAscii =
				following === undefined ||
				(typeof following === 'number' && following < 0x80);
			choices = beforeAscii
				? [...lostBytes.always, ...lostBytes.beforeAscii]
				: lostBytes.always;
		} else {
			choices = [[item as number]];
		}
		// 欠けが1つの箇所は軽いので、総量に数えず、使い切ったあとでも推定する。
		if (lostCount > 1) budget.steps -= paths.length * choices.length;
		if (lostCount > 1 && budget.steps < 0)
			return { options: [], confident: false };
		const extended: Path[] = [];
		for (const path of paths) {
			// 読みかけの文字があるかどうかで、続けられる1バイト目の種類が決まる。
			const needsContinuation = path.pending.length > 0;
			for (const bytes of choices) {
				if (isContinuation(bytes[0]) !== needsContinuation) continue;
				const result = extend(model, path, bytes);
				if (result) extended.push(result);
			}
		}
		paths = extended.sort((a, b) => b.score - a.score).slice(0, BEAM_WIDTH);
	}
	// 同じ文字の並びになる途中結果は、1つにまとめる。
	const scores = new Map<string, number>();
	for (const path of paths) {
		if (path.pending.length > 0 || path.prev === null) continue;
		const score = path.score + logProbability(model, path.prev, next);
		scores.set(path.text, Math.max(scores.get(path.text) ?? -Infinity, score));
	}
	const ranked = [...scores].sort((a, b) => b[1] - a[1]);
	if (ranked.length === 0) return { options: [], confident: false };
	const best = ranked[0][1];
	const sum = ranked.reduce(
		(acc, [, score]) => acc + Math.exp(score - best),
		0,
	);
	return {
		options: ranked.slice(0, MAX_GUESS_OPTIONS).map(([text]) => text),
		confident: 1 / sum >= CONFIDENT_PROBABILITY,
	};
}

/** 範囲の文字が読めないか（「�」を含む、または文字の途中で切れている）。 */
function isBroken(
	items: Item[],
	start: number,
	range: { end: number; lost: boolean },
): boolean {
	return range.lost || readKnown(items, start, range.end) === '\ufffd';
}

/**
 * UTF-8 の文章を Shift_JIS として読んだ文字化けを、読める部分と、欠けた箇所に分けて返す。
 * 「�」「・」がなくても、文字の途中で切れた箇所（コピーの範囲が足りない、見えない文字が抜けた、など）は
 * 候補のない欠けとして返す。続く欠けは1か所にまとめる。絵文字などバイトに戻せない文字は、復元の候補と違い、入力の文字のまま残す。
 */
export function guessLostCharacters(
	input: string,
	model: GuessModel,
): GuessResult {
	const items = toItems(input);
	const parts: GuessPart[] = [];
	const budget = { steps: MAX_SEARCH_STEPS };
	let gaps = 0;
	let guessed = false;
	let text = '';
	let prev: string | null = GUESS_START;
	let position = 0;
	while (position < items.length) {
		let range = characterRange(items, position);
		if (!isBroken(items, position, range)) {
			const known = readKnown(items, position, range.end);
			text += known;
			// 改行の前後は、文の終わりと始まりとして扱う。
			prev = LINE_BREAK.test(known) ? GUESS_START : ([...known].at(-1) ?? prev);
			position = range.end;
			continue;
		}
		if (++gaps > MAX_GUESS_GAPS) return { status: 'too-many' };
		let end = range.end;
		let next: string = GUESS_END;
		while (end < items.length) {
			range = characterRange(items, end);
			if (!isBroken(items, end, range)) {
				const known = readKnown(items, end, range.end);
				next = LINE_BREAK.test(known) ? GUESS_END : [...known][0];
				break;
			}
			end = range.end;
		}
		const gap = searchGap(model, items, position, end, prev, next, budget);
		if (gap.options.length > 0) guessed = true;
		if (text !== '') parts.push({ kind: 'text', text });
		text = '';
		parts.push({ kind: 'gap', ...gap });
		prev = [...(gap.options[0] ?? '')].at(-1) ?? null;
		position = end;
	}
	if (!guessed) return { status: 'none' };
	if (text !== '') parts.push({ kind: 'text', text });
	return { status: 'guessed', parts };
}

/**
 * 推定を入れた文章。choices は、欠けた箇所の番号（0から）ごとの選んだ候補の番号。
 * 指定がない箇所は第1候補を使い、候補の番号に当てはまらない箇所は「�」にする。
 */
export function joinGuess(
	parts: readonly GuessPart[],
	choices: Readonly<Record<number, number>> = {},
): string {
	let gap = 0;
	return parts
		.map((part) =>
			part.kind === 'text'
				? part.text
				: (part.options[choices[gap++] ?? 0] ?? '\ufffd'),
		)
		.join('');
}
