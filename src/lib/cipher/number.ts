// 文字↔数字（文字を並び順の番号に置き換える。純粋関数）
// 英字は A=1 … Z=26（A1Z26）、かなは あ=1 … ん=46（シーザー暗号と同じ46文字の順）。
// かなの濁点・半濁点は、数字の後ろに「゛」「゜」を付けて表す（が → 6゛）。

import { HIRAGANA } from './caesar.ts';
import {
	COMBINING_DAKUTEN,
	COMBINING_HANDAKUTEN,
	composeKana,
	DAKUTEN,
	HANDAKUTEN,
	toBaseKana,
} from './kana.ts';
import type {
	NumberCharset,
	NumberDecodeResult,
	NumberEncodeResult,
} from './types.ts';

const LATIN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** 全角数字（０〜９）を半角にする。日本語IMEのまま数字を打った入力を受けるため */
export function toHalfwidthDigits(input: string): string {
	return input.replace(/[０-９]/g, (digit) =>
		String.fromCharCode(digit.charCodeAt(0) - 0xfee0),
	);
}

// 日本語IMEで「-」を打つと出やすい文字（全角ハイフンマイナス・長音・マイナス記号・ハイフン）
const HYPHEN_LIKE = /[－ー−‐‑]/g;

/** 番号の入力の全角数字・全角の区切りを半角にそろえる */
function normalizeNumberInput(input: string): string {
	return toHalfwidthDigits(input)
		.replace(HYPHEN_LIKE, '-')
		.replaceAll('／', '/')
		.replaceAll('，', ',')
		.replaceAll('．', '.');
}

export function numberCharsetLetters(charset: NumberCharset): string {
	return charset === 'latin' ? LATIN : HIRAGANA;
}

/**
 * 文字を番号にする。番号は「-」、単語（空白で区切られた部分）は半角スペースで区切る。
 * 選んだ文字種にない文字は除外し、unsupportedChars で知らせる。
 */
export function numberEncode(
	input: string,
	charset: NumberCharset,
): NumberEncodeResult {
	const letters = numberCharsetLetters(charset);
	const unsupported: string[] = [];
	let smallKanaConverted = false;

	const words = input.split(/\s+/).map((word) => {
		const tokens: string[] = [];
		if (charset === 'latin') {
			for (const char of word) {
				const index = /^[a-z]$/i.test(char)
					? letters.indexOf(char.toUpperCase())
					: -1;
				if (index === -1) unsupported.push(char);
				else tokens.push(String(index + 1));
			}
			return tokens.join('-');
		}

		const base = toBaseKana(word);
		if (base.smallKanaConverted) smallKanaConverted = true;
		// 直前の文字が番号になったときだけ、濁点・半濁点をその番号に付ける
		let canAttachMark = false;
		for (const char of base.text) {
			if (char === COMBINING_DAKUTEN || char === COMBINING_HANDAKUTEN) {
				const mark = char === COMBINING_DAKUTEN ? DAKUTEN : HANDAKUTEN;
				if (canAttachMark) {
					tokens[tokens.length - 1] += mark;
					canAttachMark = false;
				} else {
					unsupported.push(mark);
				}
				continue;
			}
			const index = letters.indexOf(char);
			if (index === -1) {
				unsupported.push(char);
				canAttachMark = false;
			} else {
				tokens.push(String(index + 1));
				canAttachMark = true;
			}
		}
		return tokens.join('-');
	});
	const output = words.filter(Boolean).join(' ');

	return {
		output,
		algorithm: 'number',
		inputLength: input.length,
		outputLength: output.length,
		unsupportedChars: [...new Set(unsupported)],
		unsupportedCount: unsupported.length,
		smallKanaConverted,
	};
}

/**
 * 番号を文字に戻す。番号は「-」「,」「、」「・」「.」で区切る。空白と「/」は単語の区切りとして空白にする。
 * 全角数字と全角の区切り（－ ー − ‐、／、，、．）は半角と同じように読む。
 * 範囲外の番号・番号として読めない部分は「?」に置き換え、unknownCodes で知らせる。
 */
export function numberDecode(
	input: string,
	charset: NumberCharset,
): NumberDecodeResult {
	const letters = numberCharsetLetters(charset);
	const unknown: string[] = [];
	const tokenPattern =
		charset === 'kana' ? /^([0-9]+)([゛゜\u3099\u309A]?)$/ : /^([0-9]+)()$/;

	const words = normalizeNumberInput(input)
		.split(/[\s/]+/)
		.map((word) => {
			let decoded = '';
			for (const token of word.split(/[-,、・.]+/)) {
				if (!token) continue;
				const match = tokenPattern.exec(token);
				const index = match ? Number(match[1]) - 1 : -1;
				const letter = index >= 0 ? letters[index] : undefined;
				if (!match || letter === undefined) {
					unknown.push(token);
					decoded += '?';
					continue;
				}
				decoded += letter;
				const mark = match[2];
				if (mark === DAKUTEN || mark === COMBINING_DAKUTEN) {
					decoded += COMBINING_DAKUTEN;
				} else if (mark === HANDAKUTEN || mark === COMBINING_HANDAKUTEN) {
					decoded += COMBINING_HANDAKUTEN;
				}
			}
			return charset === 'kana' ? composeKana(decoded) : decoded;
		});
	const output = words.filter(Boolean).join(' ');

	return {
		output,
		algorithm: 'number',
		inputLength: input.length,
		outputLength: output.length,
		unknownCodes: [...new Set(unknown)],
		unknownCount: unknown.length,
	};
}
