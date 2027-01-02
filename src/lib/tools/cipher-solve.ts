import {
	caesarCipher,
	getMaxShift,
	hasJapaneseKana,
} from '../cipher/caesar.ts';
import { kanaGridDecode } from '../cipher/kana-grid.ts';
import { morseDecode, normalizeMorseCode } from '../cipher/morse.ts';
import { numberDecode, toHalfwidthDigits } from '../cipher/number.ts';
import { reverseString } from '../cipher/reverse.ts';
import { rot13 } from '../cipher/rot13.ts';
import {
	KANA_ALPHABET,
	KANA_TABLE,
	KANA_WORDS,
	LATIN_ALPHABET,
	LATIN_TABLE,
	LATIN_WORDS,
	MODEL_FIRST,
	MODEL_STEP,
} from './cipher-language-model.ts';

// 方式の分からない暗号を、対応する全方式で戻して読めそうな順に並べる（#1184）。
// 点数は「その方式で作られた文だとしたら、どれくらい出やすい文字の並びか」の対数確率。
// 推測であり、正解の判定ではない。

export type SolveMethod =
	| { id: 'caesar'; shift: number }
	| { id: 'rot13' }
	| { id: 'reverse' }
	| { id: 'morse-intl' }
	| { id: 'morse-wabun' }
	| { id: 'kana-grid' }
	| { id: 'number-kana' }
	| { id: 'number-latin' };

export type SolveCandidate = {
	/** 候補を区別するキー（例: caesar-3、morse-wabun） */
	key: string;
	label: string;
	method: SolveMethod;
	/** 一覧に出す、結果の先頭部分 */
	preview: string;
	score: number;
};

export type SkippedMethod = { label: string; reason: string };

export type SolveResult = {
	/** 読めそうな順 */
	candidates: SolveCandidate[];
	/** 入力に合わず、試さなかった方式 */
	skipped: SkippedMethod[];
	/** 先頭の候補が、ほかの候補や無作為な並びよりはっきり読めそうか */
	confident: boolean;
	/** 戻す前の入力のほうが、どの候補よりも読めそうか */
	inputLooksPlain: boolean;
};

/** 点数付けに使う長さ。長い入力は一部だけで比べ、選んだ候補だけ全文を戻す */
export const SOLVE_SAMPLE_LENGTH = 1000;
const PREVIEW_LENGTH = 100;

/** 文字・数字・記号を無作為に選んだときの1文字あたりの対数確率の目安 */
const OTHER_CHAR_LOG = -Math.log(40);
/** 読めない符号（「?」）と、結合できない濁点・半濁点（「ま゛」など）は強く下げる */
const IMPLAUSIBLE_CHAR_LOG = OTHER_CHAR_LOG - 4;
const IMPLAUSIBLE_CHARS = '?゛゜\u3099\u309a';

type Model = {
	index: Map<string, number>;
	size: number;
	table: string;
	/** よく使う語 */
	words: Set<string>;
	longestWord: number;
};
const createModel = (
	alphabet: string,
	table: string,
	wordList: string,
): Model => {
	const words = wordList.split(' ');
	return {
		index: new Map(Array.from(alphabet, (char, i) => [char, i])),
		size: alphabet.length,
		table,
		words: new Set(words),
		longestWord: Math.max(...words.map((word) => word.length)),
	};
};
const KANA_MODEL = createModel(KANA_ALPHABET, KANA_TABLE, KANA_WORDS);
const LATIN_MODEL = createModel(LATIN_ALPHABET, LATIN_TABLE, LATIN_WORDS);

function transitionLog(model: Model, from: number, to: number): number {
	const code = model.table.charCodeAt(from * model.size + to);
	return -(code - MODEL_FIRST) * MODEL_STEP;
}

type TextScore = {
	/** 言葉としての出やすさ（対数確率） */
	log: number;
	/** 同じ文字種を無作為に並べたときの対数確率 */
	randomLog: number;
	/** かな・英字の数 */
	letters: number;
};

/** 表で区別しない小書きのかな（っゃゅょ は区別する） */
const LARGE_KANA: Record<string, string> = {
	ぁ: 'あ',
	ぃ: 'い',
	ぅ: 'う',
	ぇ: 'え',
	ぉ: 'お',
	ゎ: 'わ',
	ゕ: 'か',
	ゖ: 'け',
};

const FLAT_KANA: Record<string, string> = {
	っ: 'つ',
	ゃ: 'や',
	ゅ: 'ゆ',
	ょ: 'よ',
};
const MIN_WORD_LENGTH = 3;
/** 基本語1つの対数確率。連接だけで見るより出やすいときに使われる */
const WORD_LOG = -7.5;

/** 1続きのかな・英字の対数確率。「2文字連接」と「基本語」のよいほうをつないだ最大値 */
function runLog(model: Model, run: string): number {
	const indexes = Array.from(run, (char) => model.index.get(char) ?? 0);
	// 語の表には小書きがない（英字には影響しない）
	const flat = run.replace(/[っゃゅょ]/g, (char) => FLAT_KANA[char]);
	const best = [0];
	for (let end = 1; end <= indexes.length; end++) {
		let log =
			best[end - 1] +
			transitionLog(model, indexes[end - 2] ?? 0, indexes[end - 1]);
		const longest = Math.min(end, model.longestWord);
		for (let length = MIN_WORD_LENGTH; length <= longest; length++) {
			if (model.words.has(flat.slice(end - length, end))) {
				log = Math.max(log, best[end - length] + WORD_LOG);
			}
		}
		best.push(log);
	}
	return (
		best[indexes.length] + transitionLog(model, indexes[indexes.length - 1], 0)
	);
}

/** 言葉としての出やすさを測る。かなの間の空白は無視し、英字の空白は語の端とする。 */
export function scoreText(text: string): TextScore {
	const normalized = text
		.normalize('NFC')
		.replace(/[ァ-ヶ]/g, (char) =>
			String.fromCharCode(char.charCodeAt(0) - 0x60),
		)
		.replace(/[ぁぃぅぇぉゎゕゖ]/g, (char) => LARGE_KANA[char])
		.toLowerCase();
	const result: TextScore = { log: 0, randomLog: 0, letters: 0 };
	let model: Model | null = null;
	let run = '';
	const endRun = () => {
		if (model && run) {
			result.log += runLog(model, run);
			result.randomLog -= run.length * Math.log(model.size - 1);
			result.letters += run.length;
		}
		model = null;
		run = '';
	};
	for (const char of normalized) {
		if (/\s/.test(char)) {
			if (model === LATIN_MODEL) endRun();
			continue;
		}
		// 「|」は表の中では文の端の印なので、入力の「|」は記号として扱う
		const next =
			char === '|'
				? undefined
				: [KANA_MODEL, LATIN_MODEL].find((m) => m.index.has(char));
		if (!next) {
			endRun();
			result.log += IMPLAUSIBLE_CHARS.includes(char)
				? IMPLAUSIBLE_CHAR_LOG
				: OTHER_CHAR_LOG;
			result.randomLog += OTHER_CHAR_LOG;
			continue;
		}
		if (model !== next) endRun();
		model = next;
		run += char;
	}
	endRun();
	return result;
}

/** 候補の全文を戻す */
export function applySolveMethod(input: string, method: SolveMethod): string {
	switch (method.id) {
		case 'caesar':
			return caesarCipher(input, { shift: method.shift, direction: 'decode' })
				.output;
		case 'rot13':
			return rot13(input).output;
		case 'reverse':
			return reverseString(input).output;
		case 'morse-intl':
			return morseDecode(input, 'intl').output;
		case 'morse-wabun':
			return morseDecode(input, 'wabun').output;
		case 'kana-grid':
			return kanaGridDecode(input).output;
		case 'number-kana':
			return numberDecode(input, 'kana').output;
		case 'number-latin':
			return numberDecode(input, 'latin').output;
	}
}

export function solveMethodKey(method: SolveMethod): string {
	return method.id === 'caesar' ? `caesar-${method.shift}` : method.id;
}

const METHOD_LABELS: Record<SolveMethod['id'], string> = {
	caesar: 'シーザー暗号',
	rot13: 'ROT13',
	reverse: '文字列反転',
	'morse-intl': 'モールス信号（欧文）',
	'morse-wabun': 'モールス信号（和文）',
	'kana-grid': '五十音座標',
	'number-kana': '文字↔数字（かな）',
	'number-latin': '文字↔数字（英字）',
};

function methodLabel(method: SolveMethod): string {
	return method.id === 'caesar'
		? `${METHOD_LABELS.caesar}（シフト${method.shift}）`
		: METHOD_LABELS[method.id];
}

/** 先頭の limit 文字。語の途中で切れた符号を読み違えないよう、できれば空白で切る */
function headSample(input: string, limit: number): string {
	if (input.length <= limit) return input;
	const head = input.slice(0, limit);
	const lastBreak = Math.max(head.lastIndexOf(' '), head.lastIndexOf('\n'));
	// 五十音座標の続け書き（2桁ずつ）が1桁ずれないよう、空白がなければ偶数で切れる limit を使う
	return lastBreak > limit / 2 ? head.slice(0, lastBreak) : head;
}

type Plan = { methods: SolveMethod[]; skipped: SkippedMethod[] };

/** 入力の文字から、試す方式と試さない方式（理由つき）を決める */
function planMethods(sample: string): Plan {
	const methods: SolveMethod[] = [];
	const skipped: SkippedMethod[] = [];
	const skip = (label: string, reason: string) =>
		skipped.push({ label, reason });

	const hasLatin = /[A-Za-z]/.test(sample);
	if (hasLatin || hasJapaneseKana(sample)) {
		for (let shift = 1; shift <= getMaxShift(sample); shift++) {
			methods.push({ id: 'caesar', shift });
		}
	} else {
		skip('シーザー暗号', 'ずらせる文字（かな・半角の英字）がない');
	}
	if (hasLatin) methods.push({ id: 'rot13' });
	else skip('ROT13', '半角の英字がない');

	methods.push({ id: 'reverse' });

	const morse = normalizeMorseCode(sample);
	if (/[.-]/.test(morse) && /^[\s./-]+$/.test(morse)) {
		methods.push({ id: 'morse-intl' }, { id: 'morse-wabun' });
	} else {
		skip('モールス信号', '短点・長点だけの並びではない');
	}

	// 番号の区切りと、かなの番号に付く濁点・半濁点（6゛など）は数えない
	const visible = toHalfwidthDigits(sample).replace(
		/[\s゛゜\u3099\u309a\-－ー−‐‑,，、・.．/／]/g,
		'',
	);
	const digits = visible.replace(/[^0-9]/g, '').length;
	if (digits > 0 && digits * 2 >= visible.length) {
		methods.push(
			{ id: 'kana-grid' },
			{ id: 'number-kana' },
			{ id: 'number-latin' },
		);
	} else {
		skip('五十音座標・文字↔数字', '数字の並びではない');
	}
	return { methods, skipped };
}

/** 先頭の候補を「有力」とするのに必要な、2番目以降との差（全候補に占める確率） */
const CONFIDENT_SHARE = 0.8;
/** 同じく、無作為な並びとの対数確率の差。短い文や偶然を「有力」にしない */
const CONFIDENT_GAIN = 2;

/** 全方式で戻し、読めそうな順に並べる。入力は変更しない。 */
export function solveCipher(input: string): SolveResult {
	const text = input.trim();
	if (!text) {
		return {
			candidates: [],
			skipped: [],
			confident: false,
			inputLooksPlain: false,
		};
	}
	const head = headSample(text, SOLVE_SAMPLE_LENGTH);
	// 反転の結果の先頭は、入力の末尾から作られる
	const tail = text.slice(-head.length);
	const { methods, skipped } = planMethods(head);
	const shiftCount = methods.filter((m) => m.id === 'caesar').length;

	const plain = head.normalize('NFC');
	const byOutput = new Map<string, SolveCandidate & { randomLog: number }>();
	for (const method of methods) {
		const output = applySolveMethod(
			method.id === 'reverse' ? tail : head,
			method,
		);
		if (!output.trim() || output === plain) {
			if (method.id === 'reverse') {
				skipped.push({
					label: methodLabel(method),
					reason: '反転しても同じ並びになる',
				});
			}
			continue;
		}
		const { log, randomLog, letters } = scoreText(output);
		if (letters === 0 && method.id !== 'reverse') {
			skipped.push({
				label: methodLabel(method),
				reason: '戻しても文字にならない',
			});
			continue;
		}
		const score =
			log - (method.id === 'caesar' ? Math.log(Math.max(shiftCount, 1)) : 0);
		const label = methodLabel(method);
		const same = byOutput.get(output);
		if (same) {
			// 英字だけの文では、ROT13 とシーザーのシフト13 が同じ結果になる。
			// 回文などで、ほかの方式どうしが重なることもある
			same.label = `${same.label}・${label}`;
			same.score = Math.max(same.score, score);
			continue;
		}
		byOutput.set(output, {
			key: solveMethodKey(method),
			label,
			method,
			preview:
				output.length > PREVIEW_LENGTH
					? `${output.slice(0, PREVIEW_LENGTH)}…`
					: output,
			score,
			randomLog,
		});
	}

	// 並べ替えは安定なので、同点なら方式の順（シーザーはシフトの小さい順）になる
	const ranked = [...byOutput.values()].sort((a, b) => b.score - a.score);
	const inputText = scoreText(head);
	const best = ranked[0];
	const inputLooksPlain =
		best !== undefined && inputText.letters > 0 && inputText.log >= best.score;
	const others = ranked
		.slice(1)
		.reduce((sum, c) => sum + Math.exp(c.score - best.score), 0);
	const rivals = best ? others + Math.exp(inputText.log - best.score) : 0;

	return {
		candidates: ranked.map(({ randomLog: _, ...candidate }) => candidate),
		skipped,
		confident:
			best !== undefined &&
			1 / (1 + rivals) >= CONFIDENT_SHARE &&
			best.score - best.randomLog >= CONFIDENT_GAIN,
		inputLooksPlain,
	};
}
