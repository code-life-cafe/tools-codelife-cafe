import { caesarCipher, getMaxShift } from '../cipher/caesar.ts';
import { kanaGridDecode, kanaGridEncode } from '../cipher/kana-grid.ts';
import { morseDecode, morseEncode } from '../cipher/morse.ts';
import {
	describeCodeDecodeNotice,
	describeCodeEncodeNotice,
	describeMorseDecodeNotice,
	describeMorseEncodeNotice,
} from '../cipher/notices.ts';
import { numberDecode, numberEncode } from '../cipher/number.ts';
import { reverseString } from '../cipher/reverse.ts';
import { rot13 } from '../cipher/rot13.ts';
import type {
	CipherDirection,
	MorseMode,
	NumberCharset,
} from '../cipher/types.ts';
import { defineMcpTool } from '../webmcp/define-tool.ts';
import {
	describeLocalTool,
	limitOutput,
	MCP_MAX_TEXT_LENGTH,
} from '../webmcp/text-tool.ts';
import { scoredCaesarCandidates } from './caesar-score.ts';

const METHODS = [
	'caesar',
	'rot13',
	'reverse',
	'morse',
	'kana-grid',
	'number',
] as const;
type CipherMethod = (typeof METHODS)[number];

const DIRECTIONS = ['encode', 'decode'] as const;
const MORSE_MODES = ['intl', 'wabun'] as const;
const CHARSETS = ['kana', 'latin'] as const;

/** かなを含む入力のシフト上限（ひらがな・カタカナ46文字の並び）。 */
const MAX_KANA_SHIFT = 45;

/** 最大45通りの候補をすべて返しても1MiBに収まる長さ（かな5,000文字×45件で約680KB）。 */
export const MAX_CRACK_CAESAR_LENGTH = 5_000;
const MAX_CRACK_CANDIDATES = MAX_KANA_SHIFT;
const DEFAULT_CRACK_CANDIDATES = 10;

const MCP_WABUN_SWITCH_HINT =
	'欧文（英数字）の符号を戻す場合は、morseMode を intl にしてください。';

interface ConvertCipherInput {
	text: string;
	method: CipherMethod;
	direction: CipherDirection;
	shift?: number;
	morseMode: MorseMode;
	charset: NumberCharset;
}

interface ConvertCipherOutput {
	output: string;
	notes: string[];
}

function requireText(text: string): void {
	if (!text.trim()) throw new Error('変換するテキストを入力してください。');
}

function convert(input: ConvertCipherInput): ConvertCipherOutput {
	const { text, direction } = input;
	switch (input.method) {
		case 'caesar': {
			if (input.shift === undefined) {
				throw new Error(
					'method が caesar のときは shift（ずらす文字数）を指定してください。',
				);
			}
			const maxShift = getMaxShift(text);
			if (input.shift > maxShift) {
				throw new Error(
					`shift は1〜${maxShift}で指定してください（かなを含む入力は45まで、英字だけの入力は25まで）。`,
				);
			}
			return {
				output: caesarCipher(text, { shift: input.shift, direction }).output,
				notes: [],
			};
		}
		case 'rot13':
			return { output: rot13(text).output, notes: [] };
		case 'reverse':
			return { output: reverseString(text).output, notes: [] };
		case 'morse': {
			if (direction === 'encode') {
				const r = morseEncode(text, input.morseMode);
				return { output: r.output, notes: notes(describeMorseEncodeNotice(r)) };
			}
			const r = morseDecode(text, input.morseMode);
			return {
				output: r.output,
				notes: notes(
					describeMorseDecodeNotice(r, input.morseMode, MCP_WABUN_SWITCH_HINT),
				),
			};
		}
		case 'kana-grid': {
			if (direction === 'encode') {
				const r = kanaGridEncode(text);
				return { output: r.output, notes: notes(describeCodeEncodeNotice(r)) };
			}
			const r = kanaGridDecode(text);
			return { output: r.output, notes: notes(describeCodeDecodeNotice(r)) };
		}
		case 'number': {
			if (direction === 'encode') {
				const r = numberEncode(text, input.charset);
				return { output: r.output, notes: notes(describeCodeEncodeNotice(r)) };
			}
			const r = numberDecode(text, input.charset);
			return { output: r.output, notes: notes(describeCodeDecodeNotice(r)) };
		}
	}
}

function notes(notice: string): string[] {
	return notice ? [notice] : [];
}

export const convertCipherMcpTool = defineMcpTool<
	ConvertCipherInput,
	ConvertCipherOutput
>({
	toolId: 'cipher',
	name: 'convert_cipher',
	description: describeLocalTool(
		'Encode or decode text with classic puzzle ciphers that use no secret key: Caesar shift (English letters and Japanese kana, shift 1-25, or 1-45 when the text contains kana), ROT13, reversed text, Morse code (international or Japanese wabun), the Japanese gojūon grid code (two digits per kana, e.g. あ=11), and letter numbering (A=1-Z=26 or あ=1-ん=46). Not for securing data. Returns the result and notes in Japanese about characters that could not be converted.',
		'秘密の鍵を使わない、謎解き・遊び向けの暗号でテキストを変換・復号する。シーザー暗号（英字とかな。シフトは1〜25、かなを含むと1〜45）、ROT13、逆さ文字、モールス符号（欧文・和文）、五十音座標（かな1文字を2桁、例: あ=11）、文字↔数字（A=1〜Z=26、あ=1〜ん=46）に対応。データの保護には使えない。結果と、変換できなかった文字などの注意（日本語）を返す。',
	),
	params: {
		text: {
			type: 'string',
			maxLength: MCP_MAX_TEXT_LENGTH,
			description: `Text to convert, up to ${MCP_MAX_TEXT_LENGTH.toLocaleString('en-US')} characters. For decoding Morse, separate letters with spaces and words with "/" / 変換するテキスト（${MCP_MAX_TEXT_LENGTH.toLocaleString('ja-JP')}文字まで）。モールスの復号では文字を空白、単語を「/」で区切る`,
		},
		method: {
			type: 'string',
			enum: METHODS,
			description:
				'caesar, rot13, reverse, morse, kana-grid (gojūon grid code), or number (letter numbering) / 方式（シーザー・ROT13・逆さ文字・モールス・五十音座標・文字↔数字）',
		},
		direction: {
			type: 'string',
			enum: DIRECTIONS,
			required: false,
			default: 'encode',
			description:
				'encode (text to cipher) or decode (cipher to text). Ignored by rot13 and reverse, which are their own inverse / encode（暗号にする）または decode（元に戻す）。ROT13と逆さ文字は同じ操作で戻るため無視する',
		},
		shift: {
			type: 'integer',
			required: false,
			minimum: 1,
			maximum: MAX_KANA_SHIFT,
			description:
				'Caesar only, required: how many letters to shift (1-25, or 1-45 when the text contains kana) / シーザー暗号で必須。ずらす文字数（1〜25、かなを含むと1〜45）',
		},
		morseMode: {
			type: 'string',
			enum: MORSE_MODES,
			required: false,
			default: 'intl',
			description:
				'Morse only: intl (international, letters and digits) or wabun (Japanese kana) / モールスのみ。intl（欧文）または wabun（和文）',
		},
		charset: {
			type: 'string',
			enum: CHARSETS,
			required: false,
			default: 'kana',
			description:
				'Letter numbering only: kana (あ=1-ん=46) or latin (A=1-Z=26) / 文字↔数字のみ。kana（あ=1〜ん=46）または latin（A=1〜Z=26）',
		},
	},
	returns: {
		output: {
			type: 'string',
			description: 'Converted text / 変換結果',
		},
		notes: {
			type: 'array',
			description:
				'Notes in Japanese, e.g. characters that were skipped or codes replaced with "?" / 除外した文字や「?」に置き換えた符号などの注意（日本語）',
		},
	},
	annotations: { readOnlyHint: true },
	handler(input) {
		requireText(input.text);
		return limitOutput(convert(input));
	},
});

interface CrackCaesarInput {
	text: string;
	limit: number;
}

interface CrackCaesarOutput {
	candidates: { shift: number; output: string; score: number }[];
	totalShifts: number;
}

export const crackCaesarMcpTool = defineMcpTool<
	CrackCaesarInput,
	CrackCaesarOutput
>({
	toolId: 'cipher',
	name: 'crack_caesar',
	description: describeLocalTool(
		'Decode a Caesar cipher whose shift is unknown by trying every shift (25 for English-only text, 45 when it contains Japanese kana). Returns the candidates that look most like natural Japanese or English first, with the shift and a score. The score is a heuristic: check the candidates yourself.',
		'シフト量がわからないシーザー暗号を、すべてのシフト（英字だけなら25通り、かなを含むと45通り）で戻し、日本語・英語として読みやすい順に候補を返す（シフト量と点数付き）。点数は目安なので、候補は自分で確かめる。',
	),
	params: {
		text: {
			type: 'string',
			maxLength: MAX_CRACK_CAESAR_LENGTH,
			description: `Caesar-encrypted text, up to ${MAX_CRACK_CAESAR_LENGTH.toLocaleString('en-US')} characters / シーザー暗号の文（${MAX_CRACK_CAESAR_LENGTH.toLocaleString('ja-JP')}文字まで）`,
		},
		limit: {
			type: 'integer',
			required: false,
			minimum: 1,
			maximum: MAX_CRACK_CANDIDATES,
			default: DEFAULT_CRACK_CANDIDATES,
			description: `Number of candidates to return (1-${MAX_CRACK_CANDIDATES}, default ${DEFAULT_CRACK_CANDIDATES}) / 返す候補の数（1〜${MAX_CRACK_CANDIDATES}、既定${DEFAULT_CRACK_CANDIDATES}）`,
		},
	},
	returns: {
		candidates: {
			type: 'array',
			description:
				'Candidates as {shift, output, score}, highest score first / 候補（シフト量・復号した文・点数）。点数の高い順',
		},
		totalShifts: {
			type: 'integer',
			description:
				'Number of shifts tried (25 or 45) / 試したシフトの数（25または45）',
		},
	},
	annotations: { readOnlyHint: true },
	handler(input) {
		requireText(input.text);
		const candidates = scoredCaesarCandidates(input.text, 'score');
		return limitOutput({
			candidates: candidates.slice(0, input.limit).map((c) => ({
				shift: c.shift,
				output: c.output,
				score: c.score,
			})),
			totalShifts: candidates.length,
		});
	},
});
