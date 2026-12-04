// number-draft.ts — 数値入力欄の下書き（入力途中の文字列）を扱う純粋関数。
// 入力のたびに値を丸めると、Backspaceで空にできず「3」の後ろに「12」と打つと
// 「312」が上限に張り付く（#801）。入力途中は文字列のまま保持し、範囲内の整数だけを確定する。

import { clamp } from './math.ts';

/** 下書きが [min, max] の整数ならその値、そうでなければ null（確定しない） */
export function parseDraftInteger(
	draft: string,
	min: number,
	max: number,
): number | null {
	const trimmed = draft.trim();
	if (!/^-?\d+$/.test(trimmed)) return null;
	const value = Number(trimmed);
	if (!Number.isSafeInteger(value) || value < min || value > max) return null;
	return value;
}

/**
 * フォーカスを外したときに確定する値。範囲外の整数は範囲内に丸め、
 * 空や数値でない下書きは直前の値に戻す。
 */
export function settleDraftInteger(
	draft: string,
	current: number,
	min: number,
	max: number,
): number {
	const trimmed = draft.trim();
	if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return clamp(current, min, max);
	return clamp(Math.trunc(Number(trimmed)), min, max);
}
