// モールス符号を光（画面の点滅・スマホのライト）で送るための計算（純粋関数。光らせる処理はUI側）

import type { MorseTimeline } from './morse-audio.ts';

export type MorseFlashSpeed = 'slow' | 'normal';

/**
 * 点滅の速さ。音とは別に持つ。
 * 短点が続くと1回の点滅は短点2つ分の長さになり、6 WPM で1秒に2.5回。
 * 光に敏感な人の発作を避けるため、どの1秒間にも3回を超えて光らせない（WCAG 2.3.1）。
 * 音の「ゆっくり」（8 WPM）でも1秒に約3.3回になるので、これより速い項目を足さない。
 */
export const MORSE_FLASH_SPEEDS: ReadonlyArray<{
	value: MorseFlashSpeed;
	label: string;
	wpm: number;
}> = [
	{ value: 'slow', label: 'ゆっくり', wpm: 4 },
	{ value: 'normal', label: '標準', wpm: 6 },
];

/** 再生開始からの秒数で、光らせる時刻かどうかを返す。 */
export function isMorseLit(
	{ tones }: Pick<MorseTimeline, 'tones'>,
	seconds: number,
): boolean {
	// seconds 以前に始まる最後の符号を二分探索する（画面の書き換えのたびに呼ばれるため）
	let low = 0;
	let high = tones.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (tones[middle].start <= seconds) low = middle + 1;
		else high = middle;
	}
	const tone = tones[low - 1];
	return tone !== undefined && seconds < tone.start + tone.duration;
}
