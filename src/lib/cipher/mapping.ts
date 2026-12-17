// 対応表（どの文字がどの文字・数字になるか）を作る（純粋関数）
// 表は実際の変換関数から作り、表示と変換結果が食い違わないようにする。

import { caesarCipher, HIRAGANA } from './caesar.ts';
import { DAKUTEN, HANDAKUTEN } from './kana.ts';
import {
	KANA_GRID_DAKUTEN_CODE,
	KANA_GRID_HANDAKUTEN_CODE,
	KANA_GRID_ROWS,
} from './kana-grid.ts';
import { morseTable } from './morse.ts';
import { numberCharsetLetters } from './number.ts';
import type { CipherDirection, MorseMode, NumberCharset } from './types.ts';

export type MappingPair = { from: string; to: string };
export type MappingGroup = {
	id: 'latin' | 'kana' | 'digit' | 'symbol';
	label: string;
	pairs: MappingPair[];
};

const LATIN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function caesarPairs(
	letters: string,
	shift: number,
	direction: CipherDirection,
): MappingPair[] {
	return Array.from(letters, (from) => ({
		from,
		to: caesarCipher(from, { shift, direction }).output,
	}));
}

/** シーザー暗号の対応表。英字26文字と、かな46文字（カタカナも同じ並び） */
export function caesarMapping(
	shift: number,
	direction: CipherDirection,
): MappingGroup[] {
	return [
		{
			id: 'kana',
			label: 'かな（46文字。カタカナも同じ並び）',
			pairs: caesarPairs(HIRAGANA, shift, direction),
		},
		{
			id: 'latin',
			label: '英字（26文字。小文字も同じ並び）',
			pairs: caesarPairs(LATIN, shift, direction),
		},
	];
}

/** ROT13 の対応表（英字26文字） */
export function rot13Mapping(): MappingGroup[] {
	return [
		{
			id: 'latin',
			label: '英字（26文字。小文字も同じ並び）',
			pairs: caesarPairs(LATIN, 13, 'encode'),
		},
	];
}

/** 五十音座標の対応表（かな → 2桁の数字） */
export function kanaGridMapping(): MappingGroup[] {
	const pairs: MappingPair[] = [];
	for (const { row, chars } of KANA_GRID_ROWS) {
		chars.forEach((char, index) => {
			if (char) pairs.push({ from: char, to: `${row}${index + 1}` });
		});
	}
	pairs.push({ from: DAKUTEN, to: KANA_GRID_DAKUTEN_CODE });
	pairs.push({ from: HANDAKUTEN, to: KANA_GRID_HANDAKUTEN_CODE });
	return [{ id: 'kana', label: 'かな → 2桁の数字（行・段）', pairs }];
}

/** 文字↔数字の対応表（文字 → 番号） */
export function numberMapping(charset: NumberCharset): MappingGroup[] {
	const pairs = Array.from(numberCharsetLetters(charset), (from, index) => ({
		from,
		to: String(index + 1),
	}));
	return [
		charset === 'latin'
			? { id: 'latin', label: '英字 → 番号（A=1 … Z=26）', pairs }
			: { id: 'kana', label: 'かな → 番号（あ=1 … ん=46）', pairs },
	];
}

const MORSE_GROUP_LABELS: Record<
	MorseMode,
	Record<MappingGroup['id'], string>
> = {
	intl: {
		latin: '英字（26文字。小文字も同じ符号）',
		kana: '',
		digit: '数字',
		symbol: '記号',
	},
	wabun: {
		latin: '',
		kana: 'かな（イロハ順。ひらがなも同じ符号）と濁点・半濁点',
		digit: '数字（欧文と同じ符号）',
		symbol: '記号（長音・区切点・段落・括弧）',
	},
};

/** モールス符号の対応表（文字 → 符号） */
export function morseMapping(mode: MorseMode): MappingGroup[] {
	return morseTable(mode).map((group) => ({
		id: group.id,
		label: MORSE_GROUP_LABELS[mode][group.id],
		pairs: group.entries.map(([from, to]) => ({ from, to })),
	}));
}
