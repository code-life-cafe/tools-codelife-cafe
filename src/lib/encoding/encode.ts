import Encoding from 'encoding-japanese';
import type { EncodingType } from './types';

/** 変換先の文字コードで表せない文字の1種類ぶん */
export interface UnrepresentableSample {
	char: string;
	/** 例: U+1F600 */
	codePoint: string;
	/** その文字の出現回数 */
	count: number;
	/** 最初に出てくる行（1始まり） */
	line: number;
}

export interface UnrepresentableReport {
	/** 表せない文字の出現回数の合計 */
	count: number;
	/** 表せない文字の種類の数 */
	kinds: number;
	/** 最初に出てくる順の例（maxSamples 種類まで） */
	samples: UnrepresentableSample[];
}

const EMPTY_REPORT: UnrepresentableReport = { count: 0, kinds: 0, samples: [] };

/** どの文字も表せる文字コード（Unicode 系） */
const UNICODE_ENCODINGS: ReadonlySet<EncodingType> = new Set([
	'UTF8',
	'UTF16',
	'UTF16BE',
	'UTF16LE',
	'UNICODE',
]);

/** 文字列を、指定の文字コードのバイト列にする。表せない文字は「?」になる。 */
export function encodeText(text: string, encoding: EncodingType): number[] {
	return Encoding.convert(Encoding.stringToCode(text), {
		to: encoding,
		from: 'UNICODE',
		type: 'array',
	});
}

/** encoding-japanese は、変換先にない文字を「?」（0x3F）に置き換える。それを1文字ずつ確かめる。 */
function isUnrepresentable(char: string, encoding: EncodingType): boolean {
	if (char === '?') return false;
	const bytes = encodeText(char, encoding);
	return bytes.length === 0 || bytes.every((byte) => byte === 0x3f);
}

/**
 * 変換先の文字コードで表せない文字（変換すると「?」になる文字）を探す。
 * 見た目の近い別の文字へ置き換わる文字（〜 → ～ など）は、読める形で残るので対象にしない。
 */
export function findUnrepresentableChars(
	text: string,
	encoding: EncodingType,
	maxSamples = 5,
): UnrepresentableReport {
	if (UNICODE_ENCODINGS.has(encoding)) return EMPTY_REPORT;

	// 1回目: ASCII 以外の文字の種類を集め、種類ごとに1回だけ変換を試す。
	const distinct = new Set<string>();
	for (const char of text) {
		if (char.charCodeAt(0) > 0x7f) distinct.add(char);
	}
	const bad = new Set<string>();
	for (const char of distinct) {
		if (isUnrepresentable(char, encoding)) bad.add(char);
	}
	if (bad.size === 0) return EMPTY_REPORT;

	// 2回目: 出現回数と、最初に出てくる行を数える。
	const found = new Map<string, UnrepresentableSample>();
	let count = 0;
	let line = 1;
	let previous = '';
	for (const char of text) {
		if (char === '\n' && previous === '\r') {
			// CRLF は CR の時点で数えた
		} else if (previous === '\n' || previous === '\r') {
			line++;
		}
		previous = char;
		if (!bad.has(char)) continue;
		count++;
		const sample = found.get(char);
		if (sample) {
			sample.count++;
		} else {
			found.set(char, {
				char,
				codePoint: `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`,
				count: 1,
				line,
			});
		}
	}
	return {
		count,
		kinds: found.size,
		samples: [...found.values()].slice(0, maxSamples),
	};
}
