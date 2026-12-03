// 五十音表の座標（2桁の数字）とかなの相互変換（純粋関数）
// 1桁目が行（あ行=1 … ら行=9、わ行=0）、2桁目が段（あ段=1 … お段=5）。
// ポケベルの2タッチ入力のかな部分と同じ並びで、濁点は04、半濁点は05を基字の後ろに置く。

import {
	COMBINING_DAKUTEN,
	COMBINING_HANDAKUTEN,
	composeKana,
	toBaseKana,
} from './kana.ts';
import { toHalfwidthDigits } from './number.ts';
import type { KanaGridDecodeResult, KanaGridEncodeResult } from './types.ts';

/** 行の数字と、その行の1〜5段目の文字（空文字は対応なし） */
export const KANA_GRID_ROWS: ReadonlyArray<{
	row: string;
	chars: readonly [string, string, string, string, string];
}> = [
	{ row: '1', chars: ['あ', 'い', 'う', 'え', 'お'] },
	{ row: '2', chars: ['か', 'き', 'く', 'け', 'こ'] },
	{ row: '3', chars: ['さ', 'し', 'す', 'せ', 'そ'] },
	{ row: '4', chars: ['た', 'ち', 'つ', 'て', 'と'] },
	{ row: '5', chars: ['な', 'に', 'ぬ', 'ね', 'の'] },
	{ row: '6', chars: ['は', 'ひ', 'ふ', 'へ', 'ほ'] },
	{ row: '7', chars: ['ま', 'み', 'む', 'め', 'も'] },
	{ row: '8', chars: ['や', '', 'ゆ', '', 'よ'] },
	{ row: '9', chars: ['ら', 'り', 'る', 'れ', 'ろ'] },
	{ row: '0', chars: ['わ', 'を', 'ん', '', ''] },
];

export const KANA_GRID_DAKUTEN_CODE = '04';
export const KANA_GRID_HANDAKUTEN_CODE = '05';

const CHAR_TO_CODE = new Map<string, string>();
const CODE_TO_CHAR = new Map<string, string>();
for (const { row, chars } of KANA_GRID_ROWS) {
	chars.forEach((char, index) => {
		if (!char) return;
		const code = `${row}${index + 1}`;
		CHAR_TO_CODE.set(char, code);
		CODE_TO_CHAR.set(code, char);
	});
}
CHAR_TO_CODE.set(COMBINING_DAKUTEN, KANA_GRID_DAKUTEN_CODE);
CHAR_TO_CODE.set(COMBINING_HANDAKUTEN, KANA_GRID_HANDAKUTEN_CODE);
CODE_TO_CHAR.set(KANA_GRID_DAKUTEN_CODE, COMBINING_DAKUTEN);
CODE_TO_CHAR.set(KANA_GRID_HANDAKUTEN_CODE, COMBINING_HANDAKUTEN);

/**
 * かなを2桁の数字にする。数字は半角スペース、単語（空白で区切られた部分）は「 / 」で区切る。
 * 対応しない文字（漢字・英数字・長音・記号）は除外し、unsupportedChars で知らせる。
 */
export function kanaGridEncode(input: string): KanaGridEncodeResult {
	const unsupported: string[] = [];
	let smallKanaConverted = false;

	const words = input.split(/\s+/).map((word) => {
		const base = toBaseKana(word);
		if (base.smallKanaConverted) smallKanaConverted = true;
		const codes: string[] = [];
		for (const char of base.text) {
			const code = CHAR_TO_CODE.get(char);
			if (code) codes.push(code);
			else unsupported.push(char);
		}
		return codes.join(' ');
	});
	const output = words.filter(Boolean).join(' / ');

	return {
		output,
		algorithm: 'kana-grid',
		inputLength: input.length,
		outputLength: output.length,
		unsupportedChars: [...new Set(unsupported)],
		unsupportedCount: unsupported.length,
		smallKanaConverted,
	};
}

/**
 * 2桁の数字をかなに戻す。数字は続けて書いても、空白で区切ってもよい。「/」は空白にする。
 * 表にない2桁・余った1桁は「?」に置き換え、unknownCodes で知らせる。数字以外の文字はそのまま残す。
 * 全角数字と「／」は半角と同じように読む。
 */
export function kanaGridDecode(input: string): KanaGridDecodeResult {
	const unknown: string[] = [];

	const words = toHalfwidthDigits(input)
		.replaceAll('／', '/')
		.split('/')
		.map((word) => {
			let decoded = '';
			for (const token of word.split(/\s+/)) {
				let index = 0;
				while (index < token.length) {
					const first = token[index];
					if (!/[0-9]/.test(first)) {
						decoded += first;
						index += 1;
						continue;
					}
					const second = token[index + 1];
					if (second === undefined || !/[0-9]/.test(second)) {
						unknown.push(first);
						decoded += '?';
						index += 1;
						continue;
					}
					const code = first + second;
					const char = CODE_TO_CHAR.get(code);
					if (char === undefined) {
						unknown.push(code);
						decoded += '?';
					} else {
						decoded += char;
					}
					index += 2;
				}
			}
			return composeKana(decoded);
		});
	const output = words.filter(Boolean).join(' ');

	return {
		output,
		algorithm: 'kana-grid',
		inputLength: input.length,
		outputLength: output.length,
		unknownCodes: [...new Set(unknown)],
		unknownCount: unknown.length,
	};
}
