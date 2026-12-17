import {
	COMBINING_DAKUTEN,
	COMBINING_HANDAKUTEN,
	DAKUTEN,
	HANDAKUTEN,
} from './kana.ts';
import type {
	MorseDecodeResult,
	MorseEncodeResult,
	MorseMode,
} from './types.ts';

const MORSE_TABLE: Record<string, string> = {
	// Letters
	A: '.-',
	B: '-...',
	C: '-.-.',
	D: '-..',
	E: '.',
	F: '..-.',
	G: '--.',
	H: '....',
	I: '..',
	J: '.---',
	K: '-.-',
	L: '.-..',
	M: '--',
	N: '-.',
	O: '---',
	P: '.--.',
	Q: '--.-',
	R: '.-.',
	S: '...',
	T: '-',
	U: '..-',
	V: '...-',
	W: '.--',
	X: '-..-',
	Y: '-.--',
	Z: '--..',
	// Digits
	'0': '-----',
	'1': '.----',
	'2': '..---',
	'3': '...--',
	'4': '....-',
	'5': '.....',
	'6': '-....',
	'7': '--...',
	'8': '---..',
	'9': '----.',
	// Punctuation
	'.': '.-.-.-',
	',': '--..--',
	'?': '..--..',
	"'": '.----.',
	'!': '-.-.--',
	'/': '-..-.',
	'(': '-.--.',
	')': '-.--.-',
	'&': '.-...',
	':': '---...',
	';': '-.-.-.',
	'=': '-...-',
	'+': '.-.-.',
	'-': '-....-',
	_: '..--.-',
	'"': '.-..-.',
	$: '...-..-',
	'@': '.--.-.',
};

/** 欧文と和文で共通の数字の符号。 */
const DIGITS = '0123456789';

/**
 * 和文モールス符号（無線局運用規則 別表第一号の和文。イロハ48字、濁点・半濁点、長音、
 * 区切点、段落、括弧）。数字は欧文と同じ符号を使う。
 * 濁点・半濁点は独立した符号で、かなの後ろに続けて送る（ガ = カ + 濁点）。
 */
const WABUN_KANA_TABLE: Record<string, string> = {
	イ: '.-',
	ロ: '.-.-',
	ハ: '-...',
	ニ: '-.-.',
	ホ: '-..',
	ヘ: '.',
	ト: '..-..',
	チ: '..-.',
	リ: '--.',
	ヌ: '....',
	ル: '-.--.',
	ヲ: '.---',
	ワ: '-.-',
	カ: '.-..',
	ヨ: '--',
	タ: '-.',
	レ: '---',
	ソ: '---.',
	ツ: '.--.',
	ネ: '--.-',
	ナ: '.-.',
	ラ: '...',
	ム: '-',
	ウ: '..-',
	ヰ: '.-..-',
	ノ: '..--',
	オ: '.-...',
	ク: '...-',
	ヤ: '.--',
	マ: '-..-',
	ケ: '-.--',
	フ: '--..',
	コ: '----',
	エ: '-.---',
	テ: '.-.--',
	ア: '--.--',
	サ: '-.-.-',
	キ: '-.-..',
	ユ: '-..--',
	メ: '-...-',
	ミ: '..-.-',
	シ: '--.-.',
	ヱ: '.--..',
	ヒ: '--..-',
	モ: '-..-.',
	セ: '.---.',
	ス: '---.-',
	ン: '.-.-.',
	[DAKUTEN]: '..',
	[HANDAKUTEN]: '..--.',
};

/** 和文の記号（長音、区切点、段落、下向き括弧、上向き括弧）。 */
const WABUN_SYMBOL_TABLE: Record<string, string> = {
	ー: '.--.-',
	'、': '.-.-.-',
	'」': '.-.-..',
	'（': '-.--.-',
	'）': '.-..-.',
};

const WABUN_TABLE: Record<string, string> = {
	...WABUN_KANA_TABLE,
	...WABUN_SYMBOL_TABLE,
	...Object.fromEntries(Array.from(DIGITS, (d) => [d, MORSE_TABLE[d]])),
};

/** 小書きのカタカナ → 大きいカタカナ（和文モールスに小書きの符号はない）。 */
const SMALL_KATAKANA: Record<string, string> = {
	ァ: 'ア',
	ィ: 'イ',
	ゥ: 'ウ',
	ェ: 'エ',
	ォ: 'オ',
	ッ: 'ツ',
	ャ: 'ヤ',
	ュ: 'ユ',
	ョ: 'ヨ',
	ヮ: 'ワ',
	ヵ: 'カ',
	ヶ: 'ケ',
};

/** 入力で受け付ける、和文の符号を持つ文字の別表記。 */
const WABUN_ALIASES: Record<string, string> = {
	[COMBINING_DAKUTEN]: DAKUTEN,
	[COMBINING_HANDAKUTEN]: HANDAKUTEN,
	'(': '（',
	')': '）',
};

function reverseTable(table: Record<string, string>): Record<string, string> {
	return Object.fromEntries(
		Object.entries(table).map(([char, morse]) => [morse, char]),
	);
}

const REVERSE_TABLES: Record<MorseMode, Record<string, string>> = {
	intl: reverseTable(MORSE_TABLE),
	wabun: reverseTable(WABUN_TABLE),
};

export type MorseTableGroup = {
	id: 'latin' | 'kana' | 'digit' | 'symbol';
	entries: readonly (readonly [char: string, code: string])[];
};

/** 符号表（対応表・解説ページの表示用）。変換に使う表そのものから作る。 */
export function morseTable(mode: MorseMode): MorseTableGroup[] {
	const digit = Array.from(DIGITS, (d) => [d, MORSE_TABLE[d]] as const);
	if (mode === 'wabun') {
		return [
			{ id: 'kana', entries: Object.entries(WABUN_KANA_TABLE) },
			{ id: 'symbol', entries: Object.entries(WABUN_SYMBOL_TABLE) },
			{ id: 'digit', entries: digit },
		];
	}
	const entries = Object.entries(MORSE_TABLE);
	return [
		{ id: 'latin', entries: entries.filter(([c]) => /^[A-Z]$/.test(c)) },
		{ id: 'digit', entries: digit },
		{ id: 'symbol', entries: entries.filter(([c]) => !/^[A-Z0-9]$/.test(c)) },
	];
}

function isHiragana(code: number): boolean {
	return code >= 0x3041 && code <= 0x3096;
}

/**
 * 和文で1文字を符号の並びにする。符号にできない文字は null。
 * ひらがな・半角カナはカタカナとして、濁音・半濁音は「基字 + 濁点／半濁点」として、
 * 小書きのかなは大きいかなとして扱う。
 */
function wabunCodes(char: string): { codes: string[]; small: boolean } | null {
	// 単独の濁点・半濁点（゛・゜・ﾞ・ﾟ）は、互換分解で空白が混ざるので先に置き換える
	const direct =
		char === DAKUTEN || char === 'ﾞ'
			? DAKUTEN
			: char === HANDAKUTEN || char === 'ﾟ'
				? HANDAKUTEN
				: null;
	// NFKC で半角カナ・全角数字を標準の形にし、NFD で濁音を基字と濁点に分ける
	const units = direct ?? char.normalize('NFKC').normalize('NFD');
	const codes: string[] = [];
	let small = false;
	for (const unit of units) {
		const code = unit.codePointAt(0) ?? 0;
		let key = isHiragana(code) ? String.fromCodePoint(code + 0x60) : unit;
		if (Object.hasOwn(SMALL_KATAKANA, key)) {
			key = SMALL_KATAKANA[key];
			small = true;
		}
		if (Object.hasOwn(WABUN_ALIASES, key)) key = WABUN_ALIASES[key];
		if (!Object.hasOwn(WABUN_TABLE, key)) return null;
		codes.push(WABUN_TABLE[key]);
	}
	return codes.length > 0 ? { codes, small } : null;
}

function intlCodes(char: string): { codes: string[]; small: boolean } | null {
	const key = /^[a-z]$/.test(char) ? char.toUpperCase() : char;
	return Object.hasOwn(MORSE_TABLE, key)
		? { codes: [MORSE_TABLE[key]], small: false }
		: null;
}

export function morseEncode(
	input: string,
	mode: MorseMode = 'intl',
): MorseEncodeResult {
	const words = input.split(/\s+/);
	const unsupported: string[] = [];
	const toCodes = mode === 'wabun' ? wabunCodes : intlCodes;
	let smallKanaConverted = false;

	const encodedWords = words.map((word) => {
		const codes: string[] = [];
		for (const char of word) {
			const result = toCodes(char);
			if (!result) {
				unsupported.push(char);
				continue;
			}
			if (result.small) smallKanaConverted = true;
			for (const code of result.codes) codes.push(code);
		}
		return codes.join(' ');
	});

	// Filter out empty words and join with ' / '
	const output = encodedWords.filter(Boolean).join(' / ');

	return {
		output,
		algorithm: 'morse',
		inputLength: input.length,
		outputLength: output.length,
		unsupportedChars: [...new Set(unsupported)],
		unsupportedCount: unsupported.length,
		smallKanaConverted,
	};
}

/**
 * 符号の表記ゆれをそろえる（「・」「－」「ー」「_」や全角の「／」で書かれた符号を受け付ける）。
 * 変換表の照合と音の再生で共有する。
 */
export function normalizeMorseCode(input: string): string {
	return input
		.replace(/[・･•·．]/g, '.')
		.replace(/[－ー―—–−‐_]/g, '-')
		.replace(/[／|｜]/g, '/');
}

/** 和文の復号結果で、基字の後ろの濁点・半濁点を1文字にまとめる（カ゛ → ガ）。 */
function composeVoicedKana(text: string): string {
	return text.replace(/(.)([゛゜])/gu, (match, base: string, mark: string) => {
		const composed = (
			base + (mark === DAKUTEN ? COMBINING_DAKUTEN : COMBINING_HANDAKUTEN)
		).normalize('NFC');
		return Array.from(composed).length === 1 ? composed : match;
	});
}

export function morseDecode(
	input: string,
	mode: MorseMode = 'intl',
): MorseDecodeResult {
	// Morse decoder needs to handle words split by ' / ' and letters split by ' '
	const words = input.split(/[/／|｜]/).map((w) => w.trim());
	const unknown: string[] = [];
	const table = REVERSE_TABLES[mode];

	const decodedWords = words.map((word) => {
		const decoded = word
			.split(/\s+/)
			.map((morseChar) => {
				if (!morseChar) return '';
				const code = normalizeMorseCode(morseChar);
				const char = Object.hasOwn(table, code) ? table[code] : undefined;
				if (char === undefined) {
					unknown.push(morseChar);
					return '?';
				}
				return char;
			})
			.join('');
		return mode === 'wabun' ? composeVoicedKana(decoded) : decoded;
	});

	const output = decodedWords.filter(Boolean).join(' ');

	return {
		output,
		algorithm: 'morse',
		inputLength: input.length,
		outputLength: output.length,
		unknownCodes: [...new Set(unknown)],
		unknownCount: unknown.length,
	};
}
