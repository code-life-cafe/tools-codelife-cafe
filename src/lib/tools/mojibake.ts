/**
 * 文字化け変換（貼り付けたテキストの復元と、文章を文字化けさせる変換）。
 *
 * 文字化けの多くは「ある文字コードで書かれたバイト列を、別の文字コードとして読んだ」結果。
 * 表示されている文字を「読み違えた側の文字コード」でバイト列に戻し、
 * 「本来の文字コード」で読み直すと元の文になる。この組み合わせを総当たりし、
 * 日本語らしい結果だけを候補として返す（analyzeMojibake）。
 * 逆に、文章を「本来の文字コード」のバイト列にして「読み違えた側の文字コード」で
 * 読むと、文字化けした表示になる（garbleText）。
 *
 * バイト列への変換表は、ブラウザ・Node.js 標準の TextDecoder（WHATWG Encoding）の
 * 逆引きとして初回に作る。文字化けを作ったデコーダーと同じ対応表を使うため、
 * 追加の依存を持たない。DOM には依存しない。
 */

/** 入力の上限（UTF-16 のコード単位数）。超える入力は解析しない。 */
export const MAX_MOJIBAKE_INPUT_LENGTH = 20000;

/** 返す候補の上限。 */
export const MAX_MOJIBAKE_CANDIDATES = 5;

export type MojibakeEncoding =
	'utf-8' | 'shift_jis' | 'euc-jp' | 'windows-1252' | 'iso-2022-jp';

export const MOJIBAKE_ENCODING_LABELS: Record<MojibakeEncoding, string> = {
	'utf-8': 'UTF-8',
	shift_jis: 'Shift_JIS',
	'euc-jp': 'EUC-JP',
	'windows-1252': 'Windows-1252（ISO-8859-1）',
	'iso-2022-jp': 'ISO-2022-JP（JIS）',
};

export type MojibakeCandidate = {
	/** 候補の種類を表す安定したID（例: `utf-8@shift_jis`）。 */
	id: string;
	/** 復元したテキスト。 */
	text: string;
	/** 本来の文字コード。 */
	actual: MojibakeEncoding;
	/** 読み違えた（表示に使われた）文字コード。 */
	shownAs: MojibakeEncoding;
	/** 同じ取り違えが重なっていた回数（通常は1）。 */
	times: number;
	/** 「何を何として読み違えたか」の説明。 */
	description: string;
	/** 復元できずに「�」になった箇所の数（連続する欠けは1か所と数える）。0なら欠けなし。 */
	lostCount: number;
	/** 日本語らしさの点数（高いほど日本語らしい）。 */
	score: number;
};

export type MojibakeReason =
	| 'empty'
	| 'too-long'
	| 'ascii-only'
	| 'has-replacement'
	| 'replacement-garbled'
	| 'has-question-marks'
	| 'latin-incomplete'
	| 'has-middle-dot'
	| 'partial-loss'
	| 'ambiguous-reading'
	| 'no-pattern';

export type MojibakeResult = {
	candidates: MojibakeCandidate[];
	/** 候補がないとき、または候補が不完全なときの理由。 */
	reasons: MojibakeReason[];
	/** 入力そのものの日本語らしさ。 */
	inputScore: number;
};

const REPLACEMENT = 0xfffd;
/** バイト列に戻せない文字の代わりに置く、どの文字コードでも不正になるバイト。 */
const INVALID_BYTE = 0xff;

type ByteTable = Map<number, readonly number[]>;

function decodeBytes(label: string, bytes: number[] | Uint8Array): string {
	return new TextDecoder(label).decode(
		bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes),
	);
}

/** デコード結果が「不正でない1文字」のときだけ、そのコードポイントを返す。 */
function singleCodePoint(text: string): number | null {
	const cp = text.codePointAt(0);
	if (cp === undefined || cp === REPLACEMENT) return null;
	const length = cp > 0xffff ? 2 : 1;
	return text.length === length ? cp : null;
}

function addEntry(
	table: ByteTable,
	label: string,
	bytes: readonly number[],
): void {
	const cp = singleCodePoint(decodeBytes(label, [...bytes]));
	// 同じ文字に複数のバイト列がある場合（NEC特殊文字とIBM拡張文字の重複など）は、
	// 先に登録した小さいバイト列を使う。
	if (cp !== null && !table.has(cp)) {
		table.set(cp, bytes);
	}
}

function buildShiftJisTable(): ByteTable {
	const table: ByteTable = new Map();
	for (let b = 0; b < 0x80; b++) table.set(b, [b]);
	for (let b = 0x80; b <= 0xff; b++) addEntry(table, 'shift_jis', [b]);
	for (let lead = 0x81; lead <= 0xfc; lead++) {
		if (lead > 0x9f && lead < 0xe0) continue;
		for (let trail = 0x40; trail <= 0xfc; trail++) {
			if (trail === 0x7f) continue;
			addEntry(table, 'shift_jis', [lead, trail]);
		}
	}
	// Windows（CP932）は、未定義の1バイトを次の文字として表示する。
	const windowsOnly: readonly (readonly [number, number])[] = [
		[0x80, 0x80],
		[0xf8f0, 0xa0],
		[0xf8f1, 0xfd],
		[0xf8f2, 0xfe],
		[0xf8f3, 0xff],
	];
	for (const [cp, byte] of windowsOnly) {
		if (!table.has(cp)) table.set(cp, [byte]);
	}
	return table;
}

function buildEucJpTable(): ByteTable {
	const table: ByteTable = new Map();
	for (let b = 0; b < 0x80; b++) table.set(b, [b]);
	for (let trail = 0xa1; trail <= 0xdf; trail++) {
		addEntry(table, 'euc-jp', [0x8e, trail]);
	}
	for (let lead = 0xa1; lead <= 0xfe; lead++) {
		for (let trail = 0xa1; trail <= 0xfe; trail++) {
			addEntry(table, 'euc-jp', [lead, trail]);
		}
	}
	for (let lead = 0xa1; lead <= 0xfe; lead++) {
		for (let trail = 0xa1; trail <= 0xfe; trail++) {
			addEntry(table, 'euc-jp', [0x8f, lead, trail]);
		}
	}
	return table;
}

function buildWindows1252Table(): ByteTable {
	const table: ByteTable = new Map();
	for (let b = 0; b < 0x80; b++) table.set(b, [b]);
	for (let b = 0x80; b <= 0xff; b++) addEntry(table, 'windows-1252', [b]);
	// ISO-8859-1 として読まれた場合は 0x80〜0x9F が制御文字（U+0080〜U+009F）になる。
	for (let b = 0x80; b <= 0x9f; b++) {
		if (!table.has(b)) table.set(b, [b]);
	}
	return table;
}

const tableBuilders = {
	shift_jis: buildShiftJisTable,
	'euc-jp': buildEucJpTable,
	'windows-1252': buildWindows1252Table,
} as const;

type TableEncoding = keyof typeof tableBuilders;

const tableCache = new Map<TableEncoding, ByteTable>();

export function getTable(encoding: TableEncoding): ByteTable {
	let table = tableCache.get(encoding);
	if (!table) {
		table = tableBuilders[encoding]();
		tableCache.set(encoding, table);
	}
	return table;
}

/** 文字列を指定の文字コードのバイト列に戻す。戻せない文字は不正バイトにする。 */
function encodeWith(
	text: string,
	encoding: TableEncoding,
	lostCodePoint?: number,
): number[] {
	const table = getTable(encoding);
	const bytes: number[] = [];
	for (const char of text) {
		const cp = char.codePointAt(0) as number;
		if (cp === lostCodePoint) {
			bytes.push(INVALID_BYTE);
			continue;
		}
		if (cp < 0x80) {
			bytes.push(cp);
			continue;
		}
		const mapped = table.get(cp);
		if (mapped) {
			for (const b of mapped) bytes.push(b);
		} else {
			bytes.push(INVALID_BYTE);
		}
	}
	return bytes;
}

/** 連続する「�」を1つにまとめる（1バイトの欠けが複数の「�」になるため）。 */
function collapseReplacement(text: string): string {
	return text.replace(/\ufffd{2,}/g, '\ufffd');
}

function countReplacement(text: string): number {
	let count = 0;
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) === REPLACEMENT) count++;
	}
	return count;
}

function stripBom(text: string): string {
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** JIS第1水準の漢字かどうか（Shift_JIS で 0x889F〜0x9872）。 */
export function isLevel1Kanji(cp: number): boolean {
	const bytes = getTable('shift_jis').get(cp);
	if (bytes?.length !== 2) return false;
	const code = bytes[0] * 256 + bytes[1];
	return code >= 0x889f && code <= 0x9872;
}

/**
 * 1文字の日本語らしさ。null は採点の対象外（ASCIIの印字可能文字と空白、欠けを表す「�」）。
 * 文字化けに特有の文字（半角カタカナ、Latin-1の記号、JIS第2水準の漢字、制御文字、�）を
 * 低く、ひらがな・カタカナ・JIS第1水準の漢字を高くする。
 */
function charWeight(cp: number): number | null {
	if (cp < 0x80) {
		if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return null;
		return cp < 0x20 || cp === 0x7f ? -3 : null;
	}
	if (cp <= 0x9f) return -4;
	if (cp <= 0xff) return -1;
	if (cp < 0x3000) return 0;
	if (cp <= 0x303f) return 2;
	if (cp <= 0x309f) return 3;
	if (cp <= 0x30ff) return cp === 0x30fb ? 0 : 2;
	if (cp >= 0x4e00 && cp <= 0x9fff) return isLevel1Kanji(cp) ? 1.5 : -0.5;
	if (cp >= 0xe000 && cp <= 0xf8ff) return -3;
	if (cp >= 0xff61 && cp <= 0xff9f) return -1;
	if (cp >= 0xff01 && cp <= 0xff60) return 0.5;
	if (cp === REPLACEMENT) return null;
	return 0;
}

/** 漢字がこの文字数を超えて連続したら、超えた分の点数を下げる。 */
const KANJI_RUN_LIMIT = 4;
const LONG_KANJI_RUN_WEIGHT = 0.25;

/**
 * テキストの日本語らしさ（ASCII以外の文字の平均点）。ASCIIだけなら0。
 * かなを挟まずに漢字だけが長く続く並びは、別の文字コードで読み違えた結果に多いので低くする。
 */
export function japaneseScore(text: string): number {
	let sum = 0;
	let count = 0;
	let kanjiRun = 0;
	for (const char of text) {
		const cp = char.codePointAt(0) as number;
		const weight = charWeight(cp);
		if (cp >= 0x4e00 && cp <= 0x9fff) {
			kanjiRun++;
		} else {
			kanjiRun = 0;
		}
		if (weight !== null) {
			sum +=
				kanjiRun > KANJI_RUN_LIMIT && weight > LONG_KANJI_RUN_WEIGHT
					? LONG_KANJI_RUN_WEIGHT
					: weight;
			count++;
		}
	}
	return count === 0 ? 0 : sum / count;
}

/** UTF-8 で3バイト以上になる文字（U+0800以上。日本語はここに入る）を含むか。 */
function hasWideChar(text: string): boolean {
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code >= 0x800 && code !== REPLACEMENT) return true;
	}
	return false;
}

function hasNonAscii(text: string): boolean {
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) >= 0x80) return true;
	}
	return false;
}

type Attempt = {
	actual: MojibakeEncoding;
	shownAs: MojibakeEncoding;
	times: number;
	text: string;
};

/** 総当たりする組み合わせ（読み違えた文字コード → 本来の文字コード）。 */
const PAIRS: readonly {
	shownAs: TableEncoding;
	actual: Exclude<MojibakeEncoding, 'windows-1252' | 'iso-2022-jp'>;
}[] = [
	{ shownAs: 'shift_jis', actual: 'utf-8' },
	{ shownAs: 'windows-1252', actual: 'utf-8' },
	{ shownAs: 'windows-1252', actual: 'shift_jis' },
	{ shownAs: 'windows-1252', actual: 'euc-jp' },
	{ shownAs: 'shift_jis', actual: 'euc-jp' },
	{ shownAs: 'euc-jp', actual: 'shift_jis' },
	{ shownAs: 'euc-jp', actual: 'utf-8' },
];

function reinterpret(
	text: string,
	shownAs: TableEncoding,
	actual: MojibakeEncoding,
	lostCodePoint?: number,
): string {
	if (actual === 'utf-8' || !text.includes('\ufffd')) {
		return collapseReplacement(
			stripBom(decodeBytes(actual, encodeWith(text, shownAs, lostCodePoint))),
		);
	}
	// 入力の「�」は、欠けた1〜2バイトを表す。Shift_JIS・EUC-JP は2バイトの区切りが
	// 1バイトずれると後ろがすべて別の文字になるため、「�」で区切った部分ごとに、
	// 先頭の1バイトを捨てた読み方も試して日本語らしいほうを採る。
	const parts = text.split(/\ufffd+/);
	const decoded = parts.map((part, index) => {
		const bytes = encodeWith(part, shownAs);
		const aligned = decodeBytes(actual, bytes);
		if (index === 0 || bytes.length < 2) return aligned;
		const shifted = decodeBytes(actual, bytes.slice(1));
		return partQuality(shifted) > partQuality(aligned) ? shifted : aligned;
	});
	return collapseReplacement(stripBom(decoded.join('\ufffd')));
}

/** 区切った部分の読み方を比べるための点数（欠けが多いほど低い）。 */
function partQuality(text: string): number {
	return japaneseScore(text) - countReplacement(text);
}

// ---------------------------------------------------------------------------
// EUC-JP の文章を Shift_JIS として読んだ表示（半角カタカナが並ぶ文字化け）の読み直し
// ---------------------------------------------------------------------------

type ShiftJisReading = {
	/** Shift_JIS として1文字になる2バイトの組（先頭バイト×256＋2バイト目）。 */
	pairs: Set<number>;
	/**
	 * 同じ文字に Shift_JIS のバイト列が複数ある文字の、復元用の表（getTable）に入っていないほうのバイト列。
	 * 「嵂」（ED 96 と FA B2）など。UTF-8 の文章には FA〜FC が現れないので表は ED・EE を持つが、
	 * EUC-JP の文章では2バイト目が FA〜FC の文字（「字」= BB FA など）がふつうに現れる。
	 */
	alternatives: Map<number, (readonly number[])[]>;
};

let shiftJisReading: ShiftJisReading | undefined;

export function getShiftJisReading(): ShiftJisReading {
	if (shiftJisReading) return shiftJisReading;
	const table = getTable('shift_jis');
	const decoder = new TextDecoder('shift_jis');
	const pairs = new Set<number>();
	const alternatives = new Map<number, (readonly number[])[]>();
	for (let lead = 0x81; lead <= 0xfc; lead++) {
		if (lead > 0x9f && lead < 0xe0) continue;
		for (let trail = 0x40; trail <= 0xfc; trail++) {
			if (trail === 0x7f) continue;
			const cp = singleCodePoint(decoder.decode(Uint8Array.of(lead, trail)));
			if (cp === null) continue;
			pairs.add(lead * 256 + trail);
			const known = table.get(cp);
			if (known && (known[0] !== lead || known[1] !== trail)) {
				const others = alternatives.get(cp);
				if (others) others.push([lead, trail]);
				else alternatives.set(cp, [[lead, trail]]);
			}
		}
	}
	shiftJisReading = { pairs, alternatives };
	return shiftJisReading;
}

/** EUC-JP の2バイト文字の表（1バイト目×256＋2バイト目 → 文字）。1バイト目が 8E のものは半角カタカナ。 */
let eucJpPairs: Map<number, number> | undefined;

function getEucJpPairs(): Map<number, number> {
	if (eucJpPairs) return eucJpPairs;
	const decoder = new TextDecoder('euc-jp');
	const pairs = new Map<number, number>();
	const add = (first: number, second: number) => {
		const cp = singleCodePoint(decoder.decode(Uint8Array.of(first, second)));
		if (cp !== null) pairs.set(first * 256 + second, cp);
	};
	for (let second = 0xa1; second <= 0xdf; second++) add(0x8e, second);
	for (let first = 0xa1; first <= 0xfe; first++) {
		for (let second = 0xa1; second <= 0xfe; second++) add(first, second);
	}
	eucJpPairs = pairs;
	return pairs;
}

/** EUC-JP の3バイトの文字（8F で始まる。「é」など）の、あとの2バイト → 文字。使ったものだけを覚える。 */
const eucJpThreeByteCache = new Map<number, number | null>();
let eucJpDecoder: TextDecoder | undefined;

function eucJpThreeByte(second: number, third: number): number | null {
	const key = second * 256 + third;
	let cp = eucJpThreeByteCache.get(key);
	if (cp === undefined) {
		eucJpDecoder ??= new TextDecoder('euc-jp');
		cp = singleCodePoint(
			eucJpDecoder.decode(Uint8Array.of(0x8f, second, third)),
		);
		eucJpThreeByteCache.set(key, cp);
	}
	return cp;
}

/** before が1バイト目、after が2バイト目になる文字が、それぞれ EUC-JP にあるかの判定結果（canStraddle）。 */
const straddleCache = new Map<number, boolean>();

/**
 * 「�」1つが、EUC-JP の2文字にまたがる2バイト（前の文字の2バイト目と、次の文字の1バイト目）でありうるか。
 * before は「�」の直前に残った1バイト目、after は直後に残った2バイト目。
 * Shift_JIS として読めない組で、前後とそれぞれ EUC-JP の文字になるものが1つでもあれば true。
 */
function canStraddle(before: number, after: number): boolean {
	const key = before * 256 + after;
	const cached = straddleCache.get(key);
	if (cached !== undefined) return cached;
	const euc = getEucJpPairs();
	const { pairs } = getShiftJisReading();
	let possible = false;
	// Shift_JIS の先頭バイトのうち、EUC-JP の2バイト目になれるのは E0〜FC。
	for (let lead = 0xe0; lead <= 0xfc && !possible; lead++) {
		if (!euc.has(before * 256 + lead)) continue;
		for (let trail = 0x8e; trail <= 0xfe; trail++) {
			if (trail > 0x8e && trail < 0xa1) continue;
			if (!pairs.has(lead * 256 + trail) && euc.has(trail * 256 + after)) {
				possible = true;
				break;
			}
		}
	}
	straddleCache.set(key, possible);
	return possible;
}

/** 「�」1つが、直前に残った1バイト目 before と組になる1バイトでありうるか。 */
function canComplete(before: number, midRun: boolean): boolean {
	const euc = getEucJpPairs();
	// 文字の途中で読めないのは FD・FE だけ。範囲の終わりでは、次のバイトがない先頭バイト（E0〜FC）も「�」になる。
	for (let second = midRun ? 0xfd : 0xe0; second <= 0xfe; second++) {
		if (euc.has(before * 256 + second)) return true;
	}
	return false;
}

/** 読み直しの単位。表示の1文字（ASCII・Shift_JIS のバイト列に戻せる文字）か、続いた「�」。 */
type RereadCell =
	| { kind: 'ascii'; text: string }
	/** single は「�」が1つだけか。続いているときは、何バイトの欠けかを絞り込まない。 */
	| { kind: 'gap'; single: boolean }
	/** 表示の1文字に当たるバイト列。複数あるときは、復元用の表のものが先頭。 */
	| { kind: 'bytes'; options: readonly (readonly number[])[] };

/** ある単位を、ある状態から読んだときの結果。 */
type RereadStep = {
	from: number;
	to: number;
	/** この単位で読めた文字（ASCII を含む）。 */
	text: string;
	/** 読めた文字のうち、ひらがな・カタカナの数。成り立つ読み方が複数あるときの手がかりにする。 */
	kana: number;
	/**
	 * この単位のなかで始まった文字の1バイト目（なければ 0）。同じ表示になる読み方が2通りあるときの
	 * 手がかりにする（charKind）。
	 */
	started: number;
	/**
	 * 表示の1文字（漢字など）の2バイト目を ASCII の文字として読んだ数（0 か 1）。
	 * 元の文章で、2バイト目が E0 以上の文字のすぐあとに英字や記号が続いていた、という読み方（隠れた ASCII）。
	 */
	hidden: number;
};

/**
 * 隠れた ASCII（表示の1文字の2バイト目を ASCII として読んだ箇所）の数ごとのかなの数（読み方がなければ -1）から、
 * 読み方のある、いちばん少ない数を返す。
 */
function fewestHidden(kana: readonly number[]): number {
	const index = kana.findIndex((count) => count >= 0);
	return index === -1 ? kana.length : index;
}

/** 文字の区切りにいる。 */
const AT_BOUNDARY = 0;
/** 文字の1バイト目を読んだところ（下位8ビットがそのバイト）。 */
const HAS_FIRST = 0x100;
/** 3バイトの文字（1バイト目が 8F）の2バイト目まで読んだところ（下位8ビットが2バイト目）。 */
const HAS_SECOND_OF_THREE = 0x400;
/** EUC-JP の3バイトの文字の1バイト目。 */
const THREE_BYTE_FIRST = 0x8f;
/**
 * 文字の1バイト目が、直前の「�」のなかにある。下位8ビットは、「�」が1つだけのときの、
 * その前に残っていた1バイト目（またがる欠けでありうるかの判定に使う）。なければ 0。
 */
const FIRST_IN_GAP = 0x200;
/** EUC-JP のひらがな（A4）とカタカナ（A5）の1バイト目。 */
const HIRAGANA_FIRST = 0xa4;
const KATAKANA_FIRST = 0xa5;
/**
 * 成り立つ読み方が複数あるときに、ほかの読み方を捨ててよい「かな」の数の差。
 * 文字の区切りが1バイトずれた読み方では、かなはほとんど現れない（元の文章の2バイト目が A4・A5 の文字、
 * 「い」「気」「世」などの直後にしか現れない）。かなの数がこれだけ少ない読み方は、元の文章ではないとみなす。
 * 差がこれより小さいとき（短い部分や、漢字だけの部分）は選ばずに、食い違う箇所を「�」にする。
 * 限界: 2バイト目が A4・A5 の漢字（「海」「造」「船」など、第1水準に64字）が、かなより4つ以上多く続く部分では、
 * ずれた読み方のほうを選ぶ。3 にすると「理海外造船所」のような語で起きるので、4 にしている。
 */
const KANA_MARGIN = 4;

function rereadSteps(
	cell: RereadCell,
	from: number,
	nextIsBytes: boolean,
): RereadStep[] {
	if (cell.kind === 'ascii') {
		// 文字の途中に ASCII は入らない。
		return from === AT_BOUNDARY
			? [
					{
						from,
						to: AT_BOUNDARY,
						text: cell.text,
						kana: 0,
						started: 0,
						hidden: 0,
					},
				]
			: [];
	}
	if (cell.kind === 'gap') {
		// 区切りから始まる欠けは、文字をまるごと隠している（FD・FE は文字の1バイト目にならない）。
		if (from === AT_BOUNDARY) {
			return [
				{
					from,
					to: AT_BOUNDARY,
					text: '\ufffd',
					kana: 0,
					started: 0,
					hidden: 0,
				},
			];
		}
		if ((from & HAS_FIRST) === 0) return [];
		const first = from & 0xff;
		// 3バイトの文字の途中の欠けは、「�」が続いているときだけ読む（1つだけのときは、これまでの読み方に任せる）。
		if (first === THREE_BYTE_FIRST && cell.single) return [];
		const steps: RereadStep[] = [];
		// 欠けが、残っていた1バイト目の相手で終わる読み方。
		if (!cell.single || canComplete(first, nextIsBytes)) {
			steps.push({
				from,
				to: AT_BOUNDARY,
				text: '\ufffd',
				kana: 0,
				started: 0,
				hidden: 0,
			});
		}
		// 欠けが次の文字の1バイト目まで含む読み方。次に2バイト目が残っているときだけ。
		if (nextIsBytes) {
			steps.push({
				from,
				to: FIRST_IN_GAP | (cell.single ? first : 0),
				text: '\ufffd',
				kana: 0,
				started: 0,
				hidden: 0,
			});
		}
		return steps;
	}
	const euc = getEucJpPairs();
	const steps: RereadStep[] = [];
	for (const option of cell.options) {
		let state = from;
		let text = '';
		let kana = 0;
		let started = 0;
		let valid = true;
		let hidden = 0;
		for (const byte of option) {
			if (byte < 0x80) {
				if (state !== AT_BOUNDARY) {
					valid = false;
					break;
				}
				text += String.fromCharCode(byte);
				hidden = 1;
			} else if (state === AT_BOUNDARY) {
				state = HAS_FIRST | byte;
				started = byte;
			} else if (state & FIRST_IN_GAP) {
				const before = state & 0xff;
				// 1バイト目は欠けのなかにあるので、文字は「�」のままになる。
				const possible =
					before === 0
						? byte >= 0xa1 && byte <= 0xfe
						: canStraddle(before, byte);
				if (!possible) {
					valid = false;
					break;
				}
				state = AT_BOUNDARY;
			} else if (state & HAS_SECOND_OF_THREE) {
				const cp = eucJpThreeByte(state & 0xff, byte);
				if (cp === null) {
					valid = false;
					break;
				}
				text += String.fromCodePoint(cp);
				state = AT_BOUNDARY;
			} else if ((state & 0xff) === THREE_BYTE_FIRST) {
				if (byte < 0xa1 || byte > 0xfe) {
					valid = false;
					break;
				}
				state = HAS_SECOND_OF_THREE | byte;
			} else {
				const first = state & 0xff;
				const cp = euc.get(first * 256 + byte);
				if (cp === undefined) {
					valid = false;
					break;
				}
				text += String.fromCodePoint(cp);
				if (first === HIRAGANA_FIRST || first === KATAKANA_FIRST) kana++;
				state = AT_BOUNDARY;
			}
		}
		if (valid) steps.push({ from, to: state, text, kana, started, hidden });
	}
	return steps;
}

/** 文字の種類（charKind）。数が大きいほど、まれな文字。 */
const KIND_UNKNOWN = 0;
const KIND_ORDINARY = 1;
const KIND_RARE = 2;
const KIND_EXTENDED = 3;

/**
 * EUC-JP の文字の1バイト目から、その文字の種類を分ける。同じ表示になる読み方が2通りあるときの手がかりにする。
 * ありふれた文字（KIND_ORDINARY）: 記号・全角の英数字・かな（A1〜A5）と、第1水準の漢字（B0〜CF）。
 * まれな文字（KIND_RARE）: ギリシャ文字・キリル文字（A6・A7）と、第2水準の漢字（D0〜F4）。
 * 規格の外の文字（KIND_EXTENDED）: JIS X 0208 にない文字（F5〜FE。IBM拡張漢字など）。
 * 罫線（A8）と機種依存の記号（AD。丸数字など）は、表や注の番号として漢字のすぐあとにも現れるので、
 * どれにも入れない（手がかりにしない）。文字が始まらなかったとき（first が 0）も、手がかりにしない。
 */
function charKind(first: number): number {
	if ((first >= 0xa1 && first <= 0xa5) || (first >= 0xb0 && first <= 0xcf)) {
		return KIND_ORDINARY;
	}
	if (first === 0xa6 || first === 0xa7 || (first >= 0xd0 && first <= 0xf4)) {
		return KIND_RARE;
	}
	if (first >= 0xf5 && first <= 0xfe) return KIND_EXTENDED;
	return KIND_UNKNOWN;
}

function asciiOnly(text: string): string {
	let out = '';
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) < 0x80) out += text[i];
	}
	return out;
}

/**
 * EUC-JP の文章を Shift_JIS として読んだ表示を、EUC-JP として読み直す。
 * 入力に「�」も、複数のバイト列を持つ文字もないとき（バイト列が1通りに決まるとき）と、
 * EUC-JP の文章として成り立つ読み方がないときは null（呼び出し側が、これまでの読み方で読む）。
 *
 * EUC-JP の文字は2バイトずつなので、ASCII で区切られた範囲の中では、文字の区切りが範囲の先頭から
 * 2バイトずつ進む。Shift_JIS として読めなかった箇所の「�」は1バイトか2バイトの欠けで、
 * どちらかによって後ろの区切りが変わる。成り立つ読み方（どの組も EUC-JP の文字になり、範囲の終わりで
 * 区切りが合うもの）をすべて調べ、どの読み方でも同じ文字になる箇所だけを読む。読み方によって
 * 文字が変わる箇所と、片方のバイトしか残っていない文字は「�」にして、元の文章にない文字を出さない。
 * 日本語らしさの点数では選ばない（漢字の多い文章で、別の文字を選んでしまうため）。ただし、かなの数が
 * ほかの読み方より KANA_MARGIN 以上少ない読み方は、成り立たないものとして捨てる（区切りがずれた読み方は、
 * かなの並ぶ部分が漢字や記号の並びになる）。これがないと、欠けのあとに続く長い部分がまるごと「�」になる。
 *
 * 同じ文字に Shift_JIS のバイト列が2つある文字（IBM拡張漢字）では、文字の区切りが同じまま、2通りの文章が
 * 同じ表示になる。その文字の2バイトが、前の文字の2バイト目と次の文字の1バイト目に当たるときは、前後の
 * 2文字が違う（「博物」と「縛罟」、「既存」と「喜Ω」。1文字目は同じ区の漢字、2文字目は1バイト目が 1C だけ
 * 離れた文字）。2バイトがちょうど1文字に当たるときは、その1文字だけが違う（「邊」と「綷」。1バイト目が
 * ED・EE の第2水準の漢字と、FA〜FC の規格の外の文字）。どちらの場合も、その2バイトのなかで始まる文字
 * （前者は2文字目、後者はその1文字）の種類（charKind）が違うときだけ、よりありふれた種類になるほうで読む
 * （ありふれた文字 ＞ まれな文字 ＞ 規格の外の文字。「野澤」は、もう片方の2文字目が規格の外の文字になるので
 * 「野澤」と読み、「渡邊」は「渡邊」と読む）。同じ種類のとき（「作り」と「笹占」、「丁目」と「注移」）は
 * 選ばずに「�」にする。限界: 元の文章の側がまれな種類のとき（2文字目が第2水準の漢字の「寺澤」。もう片方は
 * 「試歎」。規格の外の文字の「濵」は「輳」）は、誤ったほうを選ぶ。
 */
function rereadShiftJisAsEucJp(text: string): string | null {
	const table = getTable('shift_jis');
	const { alternatives } = getShiftJisReading();
	const cells: RereadCell[] = [];
	let ambiguous = false;
	for (const char of text) {
		const cp = char.codePointAt(0) as number;
		if (cp === REPLACEMENT) {
			const last = cells[cells.length - 1];
			if (last?.kind === 'gap') last.single = false;
			else cells.push({ kind: 'gap', single: true });
			ambiguous = true;
		} else if (cp < 0x80) {
			cells.push({ kind: 'ascii', text: char });
		} else {
			const known = table.get(cp);
			if (!known) return null;
			const others = alternatives.get(cp);
			if (others) ambiguous = true;
			cells.push({
				kind: 'bytes',
				options: others ? [known, ...others] : [known],
			});
		}
	}
	if (!ambiguous) return null;

	// ASCII の文字のところでは、どの読み方でも文字の区切りがそろう。ASCII で区切られた範囲ごとに、別々に読む
	// （ある範囲で決められないことが、ほかの範囲の読み方に響かないようにする）。
	let out = '';
	let start = 0;
	for (let i = 0; i <= cells.length; i++) {
		const cell = cells[i];
		if (cell !== undefined && cell.kind !== 'ascii') continue;
		if (i > start) {
			const part = rereadRange(cells.slice(start, i));
			if (part === null) return null;
			out += part;
		}
		if (cell !== undefined) out += cell.text;
		start = i + 1;
	}
	return out;
}

/**
 * 1つの範囲で持つ読み方の数（単位の数 ×（隠れた ASCII の数の上限 + 1））の上限。
 * 「字A」を 1,000 回並べた表示（2,000 単位 × 1,001）で約 0.1 秒・約 40MB かかる。入力の上限の長さ（2万文字）に、
 * 上限ぎりぎりの範囲が ASCII で区切られて並んでも 0.1 秒ほどで終わるように、その20分の1にしている。
 */
const REREAD_RANGE_BUDGET = 100_000;

/** rereadShiftJisAsEucJp の、ASCII で区切られた1つの範囲（ASCII の単位を含まない）を読む。 */
function rereadRange(cells: readonly RereadCell[]): string | null {
	// 隠れた ASCII の数は、多くても、ASCII のバイトを含む読み方を持つ単位の数まで。
	let hiddenLimit = 0;
	for (const cell of cells) {
		if (
			cell.kind === 'bytes' &&
			cell.options.some((option) => option.some((byte) => byte < 0x80))
		) {
			hiddenLimit++;
		}
	}
	// 読み方は「単位 × 隠れた ASCII の数」ごとに持つので、その積が大きすぎる範囲は読まない（呼び出し側が、
	// これまでの読み方で読む）。ASCII の区切りのない数千文字に、該当する文字が数百あるような範囲だけが当たる。
	if (cells.length * (hiddenLimit + 1) > REREAD_RANGE_BUDGET) return null;
	const noReading = (): number[] => new Array(hiddenLimit + 1).fill(-1);

	// 前から: それぞれの単位の前でありうる状態と、そこからの読み方。
	const stepsAt: RereadStep[][] = [];
	let states: number[] = [AT_BOUNDARY];
	for (let i = 0; i < cells.length; i++) {
		const nextIsBytes = cells[i + 1]?.kind === 'bytes';
		const steps: RereadStep[] = [];
		const next = new Set<number>();
		for (const from of states) {
			for (const step of rereadSteps(cells[i], from, nextIsBytes)) {
				steps.push(step);
				next.add(step.to);
			}
		}
		if (next.size === 0) return null;
		stepsAt.push(steps);
		states = [...next];
	}
	if (!states.includes(AT_BOUNDARY)) return null;

	// 後ろから: それぞれの状態から最後まで読み切れるか。読み切れるなら、そこから先の読み方のかなの数の最大を、
	// 隠れた ASCII（表示の1文字の2バイト目を ASCII として読んだ箇所）の数ごとに持つ。読み方がなければ -1。
	const restAt: Map<number, number[]>[] = new Array(cells.length + 1);
	const atEnd = noReading();
	atEnd[0] = 0;
	restAt[cells.length] = new Map([[AT_BOUNDARY, atEnd]]);
	for (let i = cells.length - 1; i >= 0; i--) {
		const cell = cells[i];
		if (cell.kind === 'bytes' && cell.options.length > 1) {
			// 同じ状態から最後まで読める読み方のうち、ここで始まる文字がいちばんありふれた種類になるものを残し、
			// それよりまれな種類になる読み方は捨てる。種類の分からない読み方は、残すだけで手がかりにしない。
			const commonest = new Map<number, number>();
			for (const step of stepsAt[i]) {
				const kind = charKind(step.started);
				if (kind === KIND_UNKNOWN || !restAt[i + 1].has(step.to)) continue;
				const current = commonest.get(step.from);
				if (current === undefined || kind < current) {
					commonest.set(step.from, kind);
				}
			}
			if (commonest.size > 0) {
				stepsAt[i] = stepsAt[i].filter((step) => {
					const kind = charKind(step.started);
					const limit = commonest.get(step.from);
					return kind === KIND_UNKNOWN || limit === undefined || kind <= limit;
				});
			}
		}
		const rest = new Map<number, number[]>();
		for (const step of stepsAt[i]) {
			const after = restAt[i + 1].get(step.to);
			if (after === undefined) continue;
			let kana = rest.get(step.from);
			if (kana === undefined) {
				kana = noReading();
				rest.set(step.from, kana);
			}
			for (let hidden = 0; hidden + step.hidden <= hiddenLimit; hidden++) {
				if (after[hidden] < 0) continue;
				const total = hidden + step.hidden;
				kana[total] = Math.max(kana[total], step.kana + after[hidden]);
			}
		}
		restAt[i] = rest;
	}
	const whole = restAt[0].get(AT_BOUNDARY);
	if (whole === undefined) return null;
	// かながいちばん多い読み方の、かなの数。
	const most = Math.max(...whole);
	// 隠れた ASCII がいちばん少ない読み方の、その数と、かなの数。
	const fewest = fewestHidden(whole);
	// 「�」が1バイトか2バイトかで文字の区切りが1バイトずれた読み方は、ふつうは範囲の終わりで区切りが合わずに
	// 成り立たない。ところが、同じ範囲に「2バイト目を ASCII として読める文字」（表示の漢字のなかに英字などが
	// 隠れている、という読み方ができる文字）があると、そこで区切りが合ってしまい、「�」からその文字までが
	// 決められなくなる（「京都の逞しい職人」の表示は、「逞」を「2バイト目が FB の文字＋E」と読むこともできる）。
	// 隠れた ASCII がいちばん少ない読み方のほうが、それより多い読み方よりかなが多いときは、少ない読み方だけを残す
	// （区切りがずれた読み方では、かなが別の文字になる）。かなの数が同じか少ないとき（「文字Aの件」は、英字の
	// 隠れている読み方のほうが正しく、かなも多い）は、どちらとも決めずに、食い違う箇所を「�」にする。
	const fewestOnly = whole.every(
		(kana, hidden) => hidden <= fewest || kana < whole[fewest],
	);

	// 前から: 最後まで読み切れる読み方だけをたどり、単位ごとに出す文字を決める。
	// soFar は、状態ごとに、ここまでの隠れた ASCII の数の最小と、かなの数の最大（別々の読み方のものでよい）。
	let out = '';
	let soFar = new Map<number, { hidden: number; kana: number }>([
		[AT_BOUNDARY, { hidden: 0, kana: 0 }],
	]);
	for (let i = 0; i < cells.length; i++) {
		const next = new Map<number, { hidden: number; kana: number }>();
		let common: string | undefined;
		let ascii = '';
		let same = true;
		let sameAscii = true;
		for (const step of stepsAt[i]) {
			const before = soFar.get(step.from);
			const after = restAt[i + 1].get(step.to);
			if (before === undefined || after === undefined) continue;
			const hidden = before.hidden + step.hidden;
			const reached = before.kana + step.kana;
			const current = next.get(step.to);
			next.set(step.to, {
				hidden: Math.min(hidden, current?.hidden ?? hidden),
				kana: Math.max(reached, current?.kana ?? reached),
			});
			// 隠れた ASCII が、いちばん少ない読み方より多くなるなら、この読み方は捨てる。
			if (fewestOnly && hidden + fewestHidden(after) > fewest) continue;
			// ここを通る読み方のうち、かながいちばん多いものでも足りなければ、この読み方は捨てる。
			if (reached + Math.max(...after) <= most - KANA_MARGIN) continue;
			if (common === undefined) {
				common = step.text;
				ascii = asciiOnly(step.text);
			} else if (step.text !== common) {
				same = false;
				if (asciiOnly(step.text) !== ascii) sameAscii = false;
			}
		}
		if (common === undefined) return null;
		// 読み方によって文字が変わる箇所は「�」。続けて読まれた ASCII は、どの読み方でも同じときだけ残す。
		out += same ? common : sameAscii ? `\ufffd${ascii}` : '\ufffd';
		soFar = next;
	}
	return out;
}

const ESC = '\u001b';

const MIDDLE_DOT = '・';
const MIDDLE_DOT_CODE_POINT = 0x30fb;
/** UTF-8 のかなを Shift_JIS として読むと必ず現れる文字。 */
const SJIS_MOJIBAKE_PATTERN = /[縺繧繝]/;

/**
 * ISO-2022-JP（JIS）のエスケープ文字（ESC）が抜けて「$B...(B」のように見えるテキストを戻す。
 * 該当する並びがなければ null。
 */
function restoreIso2022Jp(text: string): string | null {
	// ESC が残っている場合も同じ処理に乗せる。
	const source = text.replaceAll(ESC, '');
	if (!/\$[@B]/.test(source)) return null;
	let out = '';
	let i = 0;
	let converted = false;
	// 閉じが見つからなかった走査の終端（開始位置の偶奇ごと）。同じ偶奇でこれより手前から
	// 始めても同じ並びをたどって同じ場所で止まるので、走査し直さない（全体を線形時間に保つ）。
	const failedUntil = [0, 0];
	while (i < source.length) {
		const start = source.startsWith('$B', i) || source.startsWith('$@', i);
		if (!start || i + 2 < failedUntil[i % 2]) {
			out += source[i];
			i++;
			continue;
		}
		// 2バイト文字の区間。2文字ずつ進み、区切りの位置にある「(B」「(J」で終わる。
		let j = i + 2;
		let body = '';
		let closed = false;
		while (j + 1 < source.length) {
			const pair = source.slice(j, j + 2);
			if (pair === '(B' || pair === '(J') {
				closed = true;
				break;
			}
			const a = pair.charCodeAt(0);
			const b = pair.charCodeAt(1);
			if (a < 0x21 || a > 0x7e || b < 0x21 || b > 0x7e) break;
			body += pair;
			j += 2;
		}
		// 閉じの「(B」がない並びは、「$Bill」のような普通の英数字と区別できないので対象にしない。
		if (body === '' || !closed) {
			if (!closed) failedUntil[i % 2] = j;
			out += source[i];
			i++;
			continue;
		}
		const bytes = [0x1b, 0x24, 0x42];
		for (let k = 0; k < body.length; k++) bytes.push(body.charCodeAt(k));
		bytes.push(0x1b, 0x28, 0x42);
		out += collapseReplacement(decodeBytes('iso-2022-jp', bytes));
		converted = true;
		i = j + 2;
	}
	return converted ? out : null;
}

function describe(attempt: Attempt): string {
	const actual = MOJIBAKE_ENCODING_LABELS[attempt.actual];
	if (attempt.actual === 'iso-2022-jp') {
		return `${actual} の文章が、切り替えの制御文字が抜けたまま表示された文字化け`;
	}
	const shownAs = MOJIBAKE_ENCODING_LABELS[attempt.shownAs];
	const base = `${actual} の文章を ${shownAs} として読み込んだ文字化け`;
	return attempt.times > 1 ? `${base}（${attempt.times}回重なったもの）` : base;
}

/** 候補として採用する最低の改善幅（入力の点数との差）。 */
const MIN_SCORE_GAIN = 0.5;
/** 候補として採用する最低の点数。入力の点数が極端に低いときに、別の文字化けを候補にしない。 */
const MIN_SCORE = 0.5;
/** UTF-8 を Windows-1252 として読んだ文字化けに並ぶ文字（ã・â・Ã・Â など）。 */
const LATIN_MOJIBAKE_PATTERN =
	/[\u00c2\u00c3\u00e2-\u00e9][\u0080-\u00ff\u0152-\u2122]/g;
/** 欠けた箇所（�）が、結果のASCII以外の文字に占める割合の上限。 */
const MAX_LOST_RATIO = 0.5;
/** UTF-8 として欠けなく読み直せた候補を優先するための加点。 */
const CLEAN_UTF8_BONUS = 3;
/** 最上位の候補からこの点数以上離れた候補は出さない。 */
const MAX_RANK_GAP = 1.5;
/**
 * 「�」（U+FFFD、UTF-8 で EF BF BD）が、さらに別の文字コードで読まれた跡。
 * EUC-JP なら「鐃緒申」、Windows-1252 なら「ï¿½」、Shift_JIS なら「ｿｽ」（BF BD。前に「�」や「・」が付くこともある）になる。
 * 「ｿｽ」は EUC-JP の「申」を Shift_JIS として読んだ表示でもあるので、2回以上続くときだけ跡とみなす。
 */
const GARBLED_REPLACEMENT_PATTERN =
	/鐃緒申|鐃[\ufffd・]|ï¿½|(?:[\ufffd・]?ｿｽ){2,}/g;

/**
 * 「�」（EF BF BD）を Shift_JIS として読んだ表示のうち、EF BF がまとめて1つの記号になる読み方の並び。
 * ブラウザ（WHATWG Encoding）は EF BF を「�」に、Windows は「・」に置き換え、BD は半角の「ｽ」になる。
 * 同じ並びは、全角の「］」や半角の「ｽ」（UTF-8 で EF BC BD・EF BD BD）を Shift_JIS として読んだ表示でもあり、
 * 1回だけなら、Shift_JIS の「漆」（8E BD）の前の文字が読めなかった表示（EUC-JP として開いたもの）でもある。
 * そのため GARBLED_REPLACEMENT_PATTERN には入れず、2回以上続き、しかも入力のほかの部分に
 * 読み直せる文字がないときだけ、跡として扱う（analyzeMojibake の traceOnly）。
 * 「続く」は、GARBLED_REPLACEMENT_PATTERN の跡を取り除いたあとの並びで数える。「�ｽ鐃緒申�ｽ」は、
 * あいだの「鐃緒申」を除くと「�ｽ�ｽ」になるので、続いているものとして扱う
 * （あいだにあるのは跡だけなので、どちらにしても元に戻せない）。
 */
const SJIS_READ_REPLACEMENT_PATTERN = /(?:[\ufffd・]ｽ){2,}/g;

/** 「�」が別の文字コードで読まれた跡と同じ並びを含むか。 */
function hasGarbledReplacement(text: string): boolean {
	return text.search(GARBLED_REPLACEMENT_PATTERN) !== -1;
}

function isTableEncoding(
	encoding: MojibakeEncoding,
): encoding is TableEncoding {
	return (
		encoding === 'shift_jis' ||
		encoding === 'euc-jp' ||
		encoding === 'windows-1252'
	);
}

/**
 * 候補が、入力にある跡と同じ並びを、前後とつながった文字の一部として読み直せているか。
 * 候補に跡が残っていれば false。欠けのない候補は true。欠けのある候補は、
 * 候補と同じ読み方（shownAs のバイト列を actual として読む）でバイトの並びをたどって調べる。
 * 跡と同じ並びのバイトから「�」が出ず、しかも前か後ろの文字とつながって読めていれば true
 * （EUC-JP の「種申」= BC EF BF BD を Windows-1252 として読んだ「¼ï¿½」は、「ï」が前の「¼」とつながる）。
 * このとき、欠けは別の箇所にある。
 * 跡の並びだけで文字の区切りがそろう読み方（「ｿｽｿｽ」を EUC-JP の「申申」と読む、など）は false。
 * どんな文章の横でも成り立つので、文章の一部として読めた根拠にならない。
 */
function readsTraceAsText(
	input: string,
	candidate: MojibakeCandidate,
): boolean {
	if (hasGarbledReplacement(candidate.text)) return false;
	if (candidate.lostCount === 0) return true;
	const { actual, shownAs } = candidate;
	// UTF-8 として読む候補では、跡の並びは「�」そのもの（EF BF BD）に戻るので、文字にはならない。
	// 入力に「�」があるときは、reinterpret が区切りごとに読み方を選ぶため、バイトの並びをたどらない。
	if (
		(actual !== 'shift_jis' && actual !== 'euc-jp') ||
		!isTableEncoding(shownAs) ||
		input.includes('\ufffd')
	) {
		return false;
	}
	const decoder = new TextDecoder(actual);
	const read = (bytes: number[]) =>
		decoder.decode(Uint8Array.from(bytes), { stream: true });
	let position = 0;
	// 直前のバイトが、文字の途中で読みかけのままか（次のバイトとつながって1文字になる。結果は、続きを読むと決まる）。
	let pending = false;
	for (const match of input.matchAll(GARBLED_REPLACEMENT_PATTERN)) {
		const before = encodeWith(input.slice(position, match.index), shownAs);
		if (before.length > 0) {
			// 最後の1バイトを分けて読み、跡の直前が文字の途中かを調べる。
			const head = read(before.slice(0, -1));
			const tail = read(before.slice(-1));
			if (pending && `${head}${tail}`.startsWith('\ufffd')) return false;
			pending = tail === '';
		}
		const startsInside = pending;
		const bytes = encodeWith(match[0], shownAs);
		const body = read(bytes.slice(0, -1));
		const last = read(bytes.slice(-1));
		if (body.includes('\ufffd') || last.includes('\ufffd')) return false;
		pending = last === '';
		// 前の文字の続きから始まらず、後ろの文字へも続かないなら、跡の並びだけで区切りがそろっている。
		if (!startsInside && !pending) return false;
		position = match.index + match[0].length;
	}
	const after = decoder.decode(
		Uint8Array.from(encodeWith(input.slice(position), shownAs)),
	);
	return !(pending && after.startsWith('\ufffd'));
}

function countScored(text: string): number {
	let count = 0;
	for (const char of text) {
		if (charWeight(char.codePointAt(0) as number) !== null) count++;
	}
	return count;
}

/**
 * EUC-JP の文章を Shift_JIS として読んだ表示に現れる文字だけでできているか。
 * EUC-JP の2バイトの文字は A1〜FE のバイトだけでできているので、Shift_JIS として読むと、半角カタカナ・
 * 半角の記号（U+FF61〜U+FF9F）、1バイト目が E0 以上の文字（第2水準の漢字・IBM拡張漢字・私用領域の文字）、
 * 「�」のどれかになる。ASCII はそのまま残る。漢字や私用領域の文字がまじる表示は、半角カタカナも
 * 含むときだけ当てはまるものとする（半角カタカナのない表示は、ふつうの文章と区別できない）。
 */
function looksLikeEucJpReadAsShiftJis(text: string): boolean {
	const table = getTable('shift_jis');
	const { alternatives } = getShiftJisReading();
	let halfWidthKatakana = false;
	let others = false;
	for (const char of text) {
		const cp = char.codePointAt(0) as number;
		if (cp < 0x80 || cp === REPLACEMENT) continue;
		if (cp >= 0xff61 && cp <= 0xff9f) {
			halfWidthKatakana = true;
			continue;
		}
		const bytes = table.get(cp);
		if (bytes?.length !== 2) return false;
		// 「￢」「∵」のように、復元用の表のバイト列は 81 で始まるが、E0 以上で始まる別のバイト列も持つ文字がある。
		// EUC-JP の半角カタカナ（8E で始まる2バイト）と3バイトの文字（8F で始まる）は、1バイト目が 8E・8F の漢字になる。
		if (
			bytes[0] < 0xe0 &&
			bytes[0] !== 0x8e &&
			bytes[0] !== THREE_BYTE_FIRST &&
			!alternatives.get(cp)?.some((option) => option[0] >= 0xe0)
		) {
			return false;
		}
		others = true;
	}
	return halfWidthKatakana || !others;
}

function countKanji(text: string): number {
	let count = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code >= 0x4e00 && code <= 0x9fff) count++;
	}
	return count;
}

/**
 * 半角カタカナの並ぶ表示を「Shift_JIS の文章を EUC-JP として読んだもの」とみなすときの、漢字の数の上限。
 * この読み方では、半角カタカナ1文字が、Shift_JIS で1バイト目が 8E の漢字（「実」「写」「漆」など）
 * 1文字になる。文章がこの漢字ばかりでできていることは考えにくいので、短い語（「実写」など）だけを候補にする。
 * 半角カタカナが並ぶ表示の多くは、EUC-JP の文章を Shift_JIS として読んだもの。
 */
const MAX_KANJI_FROM_HALF_WIDTH_KATAKANA = 2;
/** 逆向きの読み方の候補を、正しい向きの候補のすぐ下に置くときの、順位の点数の差。 */
const REVERSE_RANK_STEP = 0.01;

/**
 * 文字化けしたテキストから、元の文の候補を日本語らしい順に返す。
 * 入力は変更しない。
 */
export function analyzeMojibake(input: string): MojibakeResult {
	if (input.trim() === '') {
		return { candidates: [], reasons: ['empty'], inputScore: 0 };
	}
	if (input.length > MAX_MOJIBAKE_INPUT_LENGTH) {
		return { candidates: [], reasons: ['too-long'], inputScore: 0 };
	}

	const inputScore = japaneseScore(input);
	// 「�」が別の文字コードで読まれた跡を除いた残り。跡があれば、その部分は元に戻らない。
	const rest = input.replace(GARBLED_REPLACEMENT_PATTERN, '');
	const garbledReplacement = rest.length !== input.length;
	// 「�ｽ�ｽ」「・ｽ・ｽ」の並びも除いた残り。
	const restWithoutRuns = rest.replace(SJIS_READ_REPLACEMENT_PATTERN, '');
	// 跡のほかが ASCII だけなら、文字コードの読み直しは跡を別の文字にするだけ（「ï¿½」を EUC-JP として
	// 読んだ「鐃緒申」、「�ｽ�ｽ」を EUC-JP の表示とみなした「�漆�漆」など）なので試さない。
	// ASCII だけでできた JIS の並び（$B...(B）は、下で戻す。
	const traceOnly =
		restWithoutRuns.length !== input.length &&
		!hasNonAscii(restWithoutRuns.replace(/\ufffd/g, ''));
	// 跡のほかに残る文字。「�ｽ�ｽ」の並びを跡として扱うのは、ほかに読み直せる文字がないときだけ。
	const outsideTraces = traceOnly ? restWithoutRuns : rest;
	const attempts: Attempt[] = [];
	// EUC-JP と Shift_JIS の取り違えの候補の作り方（下の2つ）は、跡を含まない入力だけで変える。
	// 跡として知らせるかは、欠けのない候補があるかで決まるので、跡を含む入力で候補を変えると、その判定も変わってしまう。
	const rereadEucJp = !garbledReplacement;
	const eucJpDisplay = rereadEucJp && looksLikeEucJpReadAsShiftJis(input);
	// 半角カタカナが並ぶ表示（EUC-JP の文章を Shift_JIS として読んだもの）は、文字の区切りと、
	// 複数のバイト列を持つ文字の戻し方を、EUC-JP の決まりから決める。決まりに当てはまらない並び
	// （EUC-JP の文章ではない、途中で切れている、など）は、ほかの組み合わせと同じ読み方のまま。
	const eucJpReread =
		rereadEucJp && hasNonAscii(input) && !traceOnly
			? rereadShiftJisAsEucJp(input)
			: null;
	// EUC-JP として読み直した結果に、同じ表示になる読み方が2通りあって決められない箇所（「�」）があるか。
	// 入力に「�」がないのに読み直した結果に「�」があれば、その箇所。
	const ambiguousReread =
		(eucJpReread?.includes('\ufffd') ?? false) && !input.includes('\ufffd');

	if (hasNonAscii(input) && !traceOnly) {
		for (const pair of PAIRS) {
			const reread =
				pair.shownAs === 'shift_jis' && pair.actual === 'euc-jp'
					? eucJpReread
					: null;
			// Windows は Shift_JIS として読めないバイトを「・」に置き換える（「繝・せ繝・」「縺ｧ縺・」など）。
			// 本物の「・」（UTF-8 の 81 45 の並び。「チE」など）とは入力から区別できず、
			// 置き換えのほうがずっと多いので、UTF-8 に戻すときは常に欠けとして扱い、誤った文字を作らない。
			const text =
				reread !== null
					? collapseReplacement(reread)
					: reinterpret(
							input,
							pair.shownAs,
							pair.actual,
							pair.shownAs === 'shift_jis' && pair.actual === 'utf-8'
								? MIDDLE_DOT_CODE_POINT
								: undefined,
						);
			// EUC-JP の文章を Shift_JIS として読んだ表示（半角カタカナの並び。漢字や私用領域の文字がまじることもある）
			// では、逆向き（Shift_JIS の文章を EUC-JP として読んだ）の候補を、欠けがなく漢字が少ないときだけ出す。
			// この読み方では、半角カタカナだけが決まった漢字になり、入力の「�」や漢字は読めずに残るので、
			// 元の文章にない文字の並びになる。
			if (
				eucJpDisplay &&
				pair.shownAs === 'euc-jp' &&
				pair.actual === 'shift_jis' &&
				(input.includes('\ufffd') ||
					ambiguousReread ||
					text.includes('\ufffd') ||
					countKanji(text) > MAX_KANJI_FROM_HALF_WIDTH_KATAKANA)
			) {
				continue;
			}
			attempts.push({ ...pair, times: 1, text });
			// UTF-8 を Windows-1252 として読んで保存し直す取り違えは、2〜3回重なることがある。
			if (pair.shownAs === 'windows-1252' && pair.actual === 'utf-8') {
				let current = text;
				for (let times = 2; times <= 3; times++) {
					if (!hasNonAscii(current) || countReplacement(current) > 0) break;
					current = reinterpret(current, pair.shownAs, pair.actual);
					attempts.push({ ...pair, times, text: current });
				}
			}
		}
	}

	const jis = restoreIso2022Jp(input);
	if (jis !== null) {
		attempts.push({
			actual: 'iso-2022-jp',
			shownAs: 'utf-8',
			times: 1,
			text: jis,
		});
	}

	const seen = new Set<string>([input]);
	const ranked: {
		candidate: MojibakeCandidate;
		rank: number;
		cleanUtf8: boolean;
	}[] = [];
	for (const attempt of attempts) {
		if (seen.has(attempt.text)) continue;
		const lostCount = countReplacement(attempt.text);
		const scored = countScored(attempt.text);
		const lostRatio = lostCount / Math.max(1, scored + lostCount);
		if (lostRatio > MAX_LOST_RATIO) continue;
		const score = japaneseScore(attempt.text);
		// UTF-8 として1か所も欠けずに読み直せた場合は、偶然では起きにくいので点数の差を問わない。
		const cleanUtf8 =
			attempt.actual === 'utf-8' &&
			lostCount === 0 &&
			scored > 0 &&
			score >= inputScore;
		if (
			!cleanUtf8 &&
			(score < MIN_SCORE || score < inputScore + MIN_SCORE_GAIN)
		) {
			continue;
		}
		seen.add(attempt.text);
		ranked.push({
			cleanUtf8,
			// 2バイトの並びは偶然 UTF-8 として成立しやすいので、加点は3バイト以上の文字があるときだけ。
			rank:
				score +
				(cleanUtf8 && hasWideChar(attempt.text) ? CLEAN_UTF8_BONUS : 0) -
				3 * lostRatio,
			candidate: {
				id:
					attempt.times > 1
						? `${attempt.actual}@${attempt.shownAs}x${attempt.times}`
						: `${attempt.actual}@${attempt.shownAs}`,
				text: attempt.text,
				actual: attempt.actual,
				shownAs: attempt.shownAs,
				times: attempt.times,
				description: describe(attempt),
				lostCount,
				score,
			},
		});
	}

	if (eucJpDisplay) {
		// 逆向きの読み方の候補（短い語だけが残っている）は、正しい向きの候補より上に置かない。
		const same = ranked.find(
			(item) => item.candidate.id === 'euc-jp@shift_jis',
		);
		const reverse = ranked.find(
			(item) => item.candidate.id === 'shift_jis@euc-jp',
		);
		if (same && reverse && reverse.rank >= same.rank) {
			reverse.rank = same.rank - REVERSE_RANK_STEP;
		}
	}
	ranked.sort(
		(a, b) => b.rank - a.rank || a.candidate.lostCount - b.candidate.lostCount,
	);
	const best = ranked[0]?.rank ?? 0;
	const top = ranked
		.filter((item) => item.cleanUtf8 || best - item.rank <= MAX_RANK_GAP)
		.slice(0, MAX_MOJIBAKE_CANDIDATES)
		.map((item) => item.candidate);

	const reasons: MojibakeReason[] = [];
	const completeCandidates = top.filter(
		(candidate) => candidate.lostCount === 0,
	);
	const complete = completeCandidates.length > 0;
	if (traceOnly) {
		// 跡のほかに読み直せる文字がない。候補が出るとしても JIS の並びを戻したものだけで、跡はそのまま残る。
		reasons.push('replacement-garbled');
	} else if (garbledReplacement) {
		// 跡と同じ並びが、文字化けの一部のこともある。EUC-JP の「居申」（B5 EF BF BD）を Windows-1252 として読むと
		// 「µï¿½」になり、「�」の跡と同じ「ï¿½」を含む。欠けのない候補がどれも、その並びを別の文字として
		// 読み直せていれば（候補に跡が残っていなければ）、跡ではないので知らせない。
		// 跡がそのまま残る候補（ISO-2022-JP の部分だけを戻した候補など）があるうちは、欠けがなくても知らせる。
		// 欠けのある候補しかないときは、どの候補も、その並びを前後とつながった文字の一部として読めていれば
		// 知らせない（欠けは別の箇所にある。末尾の文字を選び損ねた貼り付けなど）。候補がなければ、跡として知らせる。
		const deciding = complete ? completeCandidates : top;
		const traceResolved =
			deciding.length > 0 &&
			deciding.every((candidate) => readsTraceAsText(input, candidate));
		if (!traceResolved) reasons.push('replacement-garbled');
	}
	if (!complete) {
		if (outsideTraces.includes('�')) reasons.push('has-replacement');
		if (/\?{3,}/.test(input)) reasons.push('has-question-marks');
		if ((input.match(LATIN_MOJIBAKE_PATTERN)?.length ?? 0) >= 2) {
			reasons.push('latin-incomplete');
		}
		if (input.includes(MIDDLE_DOT) && SJIS_MOJIBAKE_PATTERN.test(input)) {
			reasons.push('has-middle-dot');
		}
		if (reasons.length === 0) {
			if (
				ambiguousReread &&
				(top.length === 0 ||
					top.some((candidate) => candidate.id === 'euc-jp@shift_jis'))
			) {
				// 入力に欠けはなく、同じ表示になる読み方が2通りあって決められない箇所だけが「�」になっている。
				reasons.push('ambiguous-reading');
			} else if (top.length > 0) {
				reasons.push('partial-loss');
			} else {
				reasons.push(hasNonAscii(input) ? 'no-pattern' : 'ascii-only');
			}
		}
	}

	return { candidates: top, reasons, inputScore };
}

export const MOJIBAKE_REASON_MESSAGES: Record<MojibakeReason, string> = {
	empty: '',
	'too-long': `入力が長すぎます。${MAX_MOJIBAKE_INPUT_LENGTH.toLocaleString('ja-JP')}文字以内に分けて貼り付けてください。`,
	'ascii-only':
		'英数字と記号だけのテキストには、文字コードの取り違えによる文字化けは含まれません。「%E3%81%82」や「\\u3042」のような表記は、URLデコードやUnicode変換で戻せます。',
	'has-replacement':
		'「�」は、読み取れなかったデータが置き換えられた記号です。その部分の元のデータは残っていないため、復元できません。文字化けする前のファイルやメールを、正しい文字コードで開き直してください。',
	'replacement-garbled':
		'「鐃緒申」「ï¿½」「ｿｽｿｽ」のような並びは、読み取れなかったデータがいちど「�」に置き換えられ、それがさらに別の文字コードで読み込まれた跡です。その部分の元のデータは残っていないため、復元できません。文字化けする前のファイルやメールを、正しい文字コードで開き直してください。',
	'has-question-marks':
		'「???」のように「?」へ置き換わった文字は、保存や送信の時点で元のデータが失われているため、復元できません。',
	'latin-incomplete':
		'「ã」「â」「Ã」などが並ぶ文字化けは、間にある目に見えない文字（制御文字）がコピーのときに抜けると復元できません。文字化けしている画面で範囲を選び直して、コピーし直してください。',
	'has-middle-dot':
		'Windows は、読み取れなかったデータを「・」に置き換えて表示します。元のデータと区別できないため、入力の「・」の箇所は復元できません（候補では「�」で示します）。文字化けする前のファイルやメールを、正しい文字コードで開き直してください。',
	'partial-loss':
		'入力の一部が欠けている（文字の途中で切れている、表示のときに一部の文字が消えた、など）ため、「�」の箇所は復元できません。文字化けしている範囲を選び直して、コピーし直してください。',
	'ambiguous-reading':
		'この表示になる元の文章が2通りあり、表示からは決められない箇所があります（EUC-JP の文章を Shift_JIS として読み込むと、別々の漢字の並びが同じ表示になることがあります）。その箇所は「�」で示し、候補に出せる文字が残らないときは候補を出しません。文字化けする前のファイルやメールを、正しい文字コードで開き直してください。',
	'no-pattern':
		'対応している文字コードの取り違えには当てはまりませんでした。文字化けしていないか、途中で一部の文字が失われている可能性があります。',
};

/**
 * 文字化けを作るときの入力の上限（UTF-16 のコード単位数）。
 * 文字化けした表示は最大で3倍の長さになるので、作った結果をそのまま復元に渡しても
 * MAX_MOJIBAKE_INPUT_LENGTH を超えない長さにしている。
 */
export const MAX_GARBLE_INPUT_LENGTH = 5000;

/** 文字化けを作るときに、元の文章を保存する文字コード。 */
export type GarbleSourceEncoding = 'utf-8' | 'shift_jis' | 'euc-jp';
/** 文字化けを作るときに、読み違える側の文字コード。 */
export type GarbleReaderEncoding = 'shift_jis' | 'windows-1252' | 'utf-8';

/**
 * 文字化けを作る組み合わせ（保存した文字コード → 読み違えた文字コード）。よく見かける順。
 * 読み違えた側が UTF-8 のものは、読めないデータが「�」に置き換わるので、表示からは元に戻せない。
 */
export const GARBLE_PATTERNS: readonly {
	actual: GarbleSourceEncoding;
	shownAs: GarbleReaderEncoding;
}[] = [
	{ actual: 'utf-8', shownAs: 'shift_jis' },
	{ actual: 'utf-8', shownAs: 'windows-1252' },
	{ actual: 'shift_jis', shownAs: 'windows-1252' },
	{ actual: 'euc-jp', shownAs: 'windows-1252' },
	{ actual: 'euc-jp', shownAs: 'shift_jis' },
	{ actual: 'shift_jis', shownAs: 'utf-8' },
	{ actual: 'euc-jp', shownAs: 'utf-8' },
];

/**
 * 作った文字化けを analyzeMojibake に渡したときに、元の文章へ戻せるか。
 * - full: 候補のなかに、元の文章と完全に一致するものがある
 * - partial: 同じ組み合わせの候補が、欠けた箇所（�）と、保存したときに変わった文字
 *   （「?」になった文字、別の文字と同じデータになった文字）を除いて元の文章と一致する
 * - none: それ以外（候補が出ない、別の文字の並びになる、など）
 */
export type GarbleRestore = 'full' | 'partial' | 'none';

/** 保存すると別の文字と同じデータになる文字（from）と、そのデータを読み直したときの文字（to）。 */
export type GarbleAlteredChar = { from: string; to: string };

export type GarbledText = {
	/** 組み合わせを表す安定したID。復元の候補と同じ形式（例: `utf-8@shift_jis`）。 */
	id: string;
	/** 元の文章を保存した文字コード。 */
	actual: GarbleSourceEncoding;
	/** 読み違えた（表示に使った）文字コード。 */
	shownAs: GarbleReaderEncoding;
	/** 文字化けした表示。 */
	text: string;
	/** 「何を何として読み違えたか」の説明。復元の候補と同じ文言。 */
	description: string;
	restore: GarbleRestore;
	/**
	 * 保存すると別の文字と同じデータになり、元に戻しても元の文字にならない文字（「¥」→「\」、「〜」→「～」など）。
	 * 文章に出てきた順で、同じ文字は1回だけ入る。UTF-8 で保存する組み合わせと、対象の文字がない文章では空。
	 */
	altered: GarbleAlteredChar[];
	/**
	 * 元に戻らない箇所の数（連続する欠けは1か所と数える）。
	 * partial のときは復元の候補で欠ける箇所、none のときは表示に現れる「�」の箇所。full のときは 0。
	 */
	lostCount: number;
	/**
	 * partial の欠けが、同じ表示になる文章が2通りあって決められない箇所によるものか
	 * （復元の理由が ambiguous-reading。EUC-JP の文章を Shift_JIS として読んだ表示の「作り」と「笹占」など）。
	 * このとき、表示に「�」はない。
	 */
	ambiguous: boolean;
	/** 保存する文字コードで表せず「?」に置き換えた文字の数。 */
	unsupportedCount: number;
	/**
	 * 表示に含まれる、目に見えない文字や画面に表示できない文字の数
	 * （改行・タブ以外の制御文字、ゼロ幅の文字、文字の方向を変える文字、U+00AD、私用領域、
	 * ふつうの空白と見分けがつかない空白（U+00A0 や幅のある空白）など）。
	 * 手で打ち直すと、抜けたり別の文字になったりして、元に戻せなくなる。
	 */
	hiddenCount: number;
};

export type GarbleReason = 'empty' | 'too-long' | 'ascii-only';

export type GarbleResult = {
	results: GarbledText[];
	/** 文字化けを作らなかった理由。作った場合は null。 */
	reason: GarbleReason | null;
};

const QUESTION_MARK = 0x3f;

let shiftJisSaveTable: ByteTable | undefined;

/**
 * Shift_JIS で保存するときの表。
 * 「髙」「﨑」などは NEC選定IBM拡張（ED・EE で始まる）と IBM拡張（FA〜FC で始まる）の両方にあり、
 * Windows もブラウザ（WHATWG Encoding）も IBM拡張のバイト列で書き出すので、それに合わせる。
 * 復元用の表（getTable）は、UTF-8 に現れうる ED・EE のほうを使う。
 */
function getShiftJisSaveTable(): ByteTable {
	if (shiftJisSaveTable) return shiftJisSaveTable;
	const table: ByteTable = new Map(getTable('shift_jis'));
	for (let lead = 0xfa; lead <= 0xfc; lead++) {
		for (let trail = 0x40; trail <= 0xfc; trail++) {
			if (trail === 0x7f) continue;
			const cp = singleCodePoint(decodeBytes('shift_jis', [lead, trail]));
			if (cp === null) continue;
			const current = table.get(cp);
			if (current && (current[0] === 0xed || current[0] === 0xee)) {
				table.set(cp, [lead, trail]);
			}
		}
	}
	shiftJisSaveTable = table;
	return table;
}

/**
 * 保存用の表（TextDecoder から作った逆引き表）にはないが、Shift_JIS・EUC-JP で保存するとバイト列に書かれる文字。
 * 右の文字と同じバイト列で保存する。ブラウザはそのバイト列を右の文字として読むので、元に戻しても元の文字にはならない。
 * - 「¥」「‾」「−」: ブラウザのエンコーダー（WHATWG Encoding）が、このバイト列で書く
 * - 「〜」「‖」「¢」「£」「¬」: JIS X 0208 にある文字で、JIS の規格の対応（Python の shift_jis・euc_jp など）では
 *   このバイト列で書く。ブラウザと Windows は、同じバイト列を全角の「～」「∥」「￠」「￡」「￢」として読む
 * 「—」（U+2014）は、どちらの対応でも書けないので入れない（「?」になる）。
 */
const SAVED_AS_OTHER_CHAR: ReadonlyMap<number, number> = new Map([
	[0x00a5, 0x005c], // ¥ → \
	[0x203e, 0x007e], // ‾ → ~
	[0x2212, 0xff0d], // − → －
	[0x301c, 0xff5e], // 〜 → ～
	[0x2016, 0x2225], // ‖ → ∥
	[0x00a2, 0xffe0], // ¢ → ￠
	[0x00a3, 0xffe1], // £ → ￡
	[0x00ac, 0xffe2], // ¬ → ￢
]);

/**
 * 文章を指定の文字コードで保存したときのバイト列。
 * 表せない文字は「?」にして数える。別の文字と同じバイト列で保存した文字は、その対応を altered に入れる。
 */
function encodeForSave(
	text: string,
	encoding: GarbleSourceEncoding,
): {
	bytes: Uint8Array;
	unsupportedCount: number;
	altered: GarbleAlteredChar[];
} {
	if (encoding === 'utf-8') {
		return {
			bytes: new TextEncoder().encode(text),
			unsupportedCount: 0,
			altered: [],
		};
	}
	const table =
		encoding === 'shift_jis' ? getShiftJisSaveTable() : getTable(encoding);
	const bytes: number[] = [];
	let unsupportedCount = 0;
	const altered = new Map<string, string>();
	for (const char of text) {
		const cp = char.codePointAt(0) as number;
		if (cp < 0x80) {
			bytes.push(cp);
			continue;
		}
		let mapped = table.get(cp);
		if (!mapped) {
			const savedAs = SAVED_AS_OTHER_CHAR.get(cp);
			if (savedAs !== undefined) {
				mapped = savedAs < 0x80 ? [savedAs] : table.get(savedAs);
				if (mapped) altered.set(char, String.fromCodePoint(savedAs));
			}
		}
		if (mapped) {
			for (const b of mapped) bytes.push(b);
		} else {
			bytes.push(QUESTION_MARK);
			unsupportedCount++;
		}
	}
	return {
		bytes: Uint8Array.from(bytes),
		unsupportedCount,
		altered: [...altered].map(([from, to]) => ({ from, to })),
	};
}

/**
 * 復元の候補が、欠けた箇所（�）だけを除いて期待する文章と一致するか。
 * 「�」の並びは、期待する文章の1文字以上に当たるものとして照合する。
 */
function matchesExceptLost(candidate: string, expected: string): boolean {
	const parts = candidate.split(/\ufffd+/);
	if (parts.length === 1) return candidate === expected;
	const first = parts[0];
	const last = parts[parts.length - 1];
	if (!expected.startsWith(first) || !expected.endsWith(last)) return false;
	let position = first.length;
	for (let i = 1; i < parts.length - 1; i++) {
		// 「�」は1文字以上に当たるので、次の断片は1文字以上あけた位置から探す。
		const found = expected.indexOf(parts[i], position + 1);
		if (found === -1) return false;
		position = found + parts[i].length;
	}
	return position + 1 <= expected.length - last.length;
}

/**
 * 目に見えない文字や、画面に表示できない文字（1文字ずつ）。
 * - 制御文字（U+0000〜U+001F、U+007F〜U+009F）。改行・復帰・タブは、見える形で表示されるので除く
 * - 既定では表示されない文字（ゼロ幅の文字、文字の方向を変える文字、U+00AD、異体字セレクタなど）
 * - 行・段落の区切り（U+2028・U+2029）と、注釈の区切り（U+FFF9〜U+FFFB）
 * - ふつうの空白と見分けがつかない空白（改行しない空白 U+00A0、幅のある空白 U+2000〜U+200A・U+202F・U+205F、
 *   オガム文字の空白 U+1680）。手で打ち直すと、別の空白になる。
 *   キーボードで打てる、ふつうの空白（U+0020）と全角の空白（U+3000）は除く
 * - 私用領域（U+E000〜U+F8FF と、第15・16面）
 */
const HIDDEN_CHAR_PATTERN =
	/(?![\t\n\r \u3000])[\p{Cc}\p{Co}\p{Zl}\p{Zp}\p{Zs}\p{Default_Ignorable_Code_Point}\ufff9-\ufffb]/gu;

function countHidden(text: string): number {
	return text.match(HIDDEN_CHAR_PATTERN)?.length ?? 0;
}

/**
 * 文章を、文字コードを取り違えて読んだときの表示（文字化け）に変換する。
 * 組み合わせごとに、作った表示を analyzeMojibake に渡して、元の文章へ戻せるかも確かめて返す。
 * 入力は変更しない。
 */
export function garbleText(input: string): GarbleResult {
	if (input.trim() === '') return { results: [], reason: 'empty' };
	if (input.length > MAX_GARBLE_INPUT_LENGTH) {
		return { results: [], reason: 'too-long' };
	}
	// 先頭の BOM は読み直しのときに取り除かれるので、元の文章には含めない。
	const source = input.replace(/^\ufeff+/, '');
	// ASCII はどの文字コードでも同じバイトなので、読み違えても表示が変わらない。
	if (!hasNonAscii(source)) return { results: [], reason: 'ascii-only' };

	const results: GarbledText[] = [];
	for (const { actual, shownAs } of GARBLE_PATTERNS) {
		const { bytes, unsupportedCount, altered } = encodeForSave(source, actual);
		const text = decodeBytes(shownAs, bytes);
		// 保存したデータが英数字と記号だけになった組み合わせ（表せる文字がひとつもなく、すべて「?」になった、など）は
		// 文字化けにならない。出さなかった組み合わせの説明は garbleSkippedNote が返す。
		if (text === source || !hasNonAscii(text)) continue;

		const id = `${actual}@${shownAs}`;
		// 欠けなく読み直せた場合の文章。保存できなかった文字は「?」、別の文字と同じデータで保存した文字はその文字になる。
		const saved =
			unsupportedCount === 0 && altered.length === 0
				? source
				: decodeBytes(actual, bytes);
		const { candidates, reasons } = analyzeMojibake(text);
		let restore: GarbleRestore = 'none';
		let lostCount = countReplacement(collapseReplacement(text));
		let ambiguous = false;
		if (candidates.some((candidate) => candidate.text === source)) {
			restore = 'full';
			lostCount = 0;
		} else {
			// 同じ組み合わせの候補が出ても、別の文字の並びになっていれば「戻せる」とは扱わない。
			const same = candidates.find((candidate) => candidate.id === id);
			if (same && matchesExceptLost(same.text, saved)) {
				restore = 'partial';
				lostCount = same.lostCount;
				// ambiguous-reading は、EUC-JP の文章を Shift_JIS として読んだ候補の欠けにだけ付く理由。
				ambiguous =
					actual === 'euc-jp' &&
					shownAs === 'shift_jis' &&
					reasons.includes('ambiguous-reading');
			}
		}
		results.push({
			id,
			actual,
			shownAs,
			text,
			description: describe({ actual, shownAs, times: 1, text }),
			restore,
			altered,
			lostCount,
			ambiguous,
			unsupportedCount,
			hiddenCount: countHidden(text),
		});
	}
	return { results, reason: null };
}

/**
 * 一部の組み合わせしか作れなかったときに、件数の文のあとへ続ける説明。
 * すべて作れたときと、ひとつも作っていないとき（理由は GARBLE_REASON_MESSAGES で出す）は空文字。
 * 保存したデータが英数字と記号だけになる文字コード（表せる文字がひとつもない、「¥」が「\」と同じデータになる、など）は、
 * どう読み違えても表示が変わらないので、garbleText は結果に出さない。
 * データが英数字と記号だけになるかどうかは、保存する文字コードだけで決まる。
 * だから、結果にない保存側の文字コードが、作れなかった文字コードになる。
 */
export function garbleSkippedNote(result: GarbleResult): string {
	const missing = GARBLE_PATTERNS.length - result.results.length;
	if (result.results.length === 0 || missing === 0) return '';
	const made = new Set(result.results.map((item) => item.actual));
	const skipped = [
		...new Set(GARBLE_PATTERNS.map(({ actual }) => actual)),
	].filter((actual) => !made.has(actual));
	const names = skipped
		.map((actual) => MOJIBAKE_ENCODING_LABELS[actual])
		.join('・');
	return `残りの${missing}通り（${names} で保存する場合）は作れません。保存すると、どの文字も英数字か記号（表せない文字は「?」）になり、読み違えても文字化けしないためです。`;
}

export const GARBLE_REASON_MESSAGES: Record<GarbleReason, string> = {
	empty: '',
	'too-long': `入力が長すぎます。${MAX_GARBLE_INPUT_LENGTH.toLocaleString('ja-JP')}文字以内に分けて入力してください。`,
	'ascii-only':
		'英数字と記号だけの文章は、どの文字コードでも同じデータになるため、文字化けしません。ひらがな・カタカナ・漢字などを含む文章を入力してください。',
};

/** 作った文字化けが元に戻せるかの、短い表示。 */
export function garbleRestoreLabel(item: GarbledText): string {
	if (item.restore === 'full') return '元に戻せます';
	if (item.restore === 'partial') {
		if (item.lostCount > 0) return `一部が欠けます（${item.lostCount}か所）`;
		// 欠けも「?」もなく、別の文字と同じデータで保存した文字だけが違う。
		if (item.unsupportedCount === 0 && item.altered.length > 0) {
			return '一部が別の文字になります';
		}
		return '一部が欠けます';
	}
	return '元に戻せません';
}

/** 文字のコードポイントの表記（例: U+00A5）。 */
function codePointLabel(char: string): string {
	const cp = char.codePointAt(0) as number;
	return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * 作った文字化けについての注意書き。
 * garbleText が返す結果では、元に戻せない・一部が欠ける結果に必ず理由が1つ以上入る。
 * 欠けなく元に戻せて、見えない文字もない結果では空になる。
 */
export function garbleNotes(item: GarbledText): string[] {
	const notes: string[] = [];
	const hasReplacement = item.text.includes('\ufffd');
	if (item.unsupportedCount > 0) {
		notes.push(
			`${MOJIBAKE_ENCODING_LABELS[item.actual]} にない文字が${item.unsupportedCount}文字あり、「?」に置き換えました。この文字は元に戻せません。`,
		);
	}
	if (item.altered.length > 0) {
		// 見た目が似た文字が多いので（「〜」と「～」など）、コードポイントを添える。
		const pairs = item.altered
			.map(
				({ from, to }) =>
					`「${from}」（${codePointLabel(from)}）は「${to}」（${codePointLabel(to)}）`,
			)
			.join('、');
		notes.push(
			`${MOJIBAKE_ENCODING_LABELS[item.actual]} で保存すると、${pairs}と同じデータになります。元に戻しても、元の文字にはなりません。`,
		);
	}
	if (item.restore === 'partial') {
		// partial で欠けの数が 0 になるのは、「?」に置き換えた文字や、別の文字と同じデータで保存した文字だけが
		// 違うときで、その理由は上で入れている。
		if (item.lostCount > 0) {
			notes.push(
				item.ambiguous
					? '同じ表示になる文章が2通りあり、表示からは決められない箇所は、元に戻せません。'
					: '読めなかったデータが「�」に置き換わった箇所は、元に戻せません。',
			);
		}
	} else if (item.restore === 'none') {
		notes.push(
			hasReplacement
				? '読めなかったデータが「�」に置き換わっているため、この表示からは元に戻せません。'
				: 'このツールでは、この表示から元の文章を特定できません。',
		);
	}
	if (hasReplacement && item.shownAs === 'shift_jis') {
		notes.push('Windows のアプリでは、「�」の箇所が「・」と表示されます。');
	}
	if (item.hiddenCount > 0) {
		notes.push(
			`目に見えない文字や、画面に表示できない文字が${item.hiddenCount}個含まれています。手で打ち直さず、コピーボタンでコピーしてください。`,
		);
	}
	return notes;
}
