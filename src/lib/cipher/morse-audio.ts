// モールス符号を音で再生するための時間割を作る（純粋関数。音を鳴らす処理はUI側）

import { normalizeMorseCode } from './morse.ts';

export type MorseSpeed = 'slow' | 'normal' | 'fast';

/** 再生の速さ。wpm は「PARIS」を1分間に送る回数（短点1つ = 1.2 / wpm 秒）。 */
export const MORSE_SPEEDS: ReadonlyArray<{
	value: MorseSpeed;
	label: string;
	wpm: number;
}> = [
	{ value: 'slow', label: 'ゆっくり', wpm: 8 },
	{ value: 'normal', label: '標準', wpm: 15 },
	{ value: 'fast', label: '速い', wpm: 22 },
];

/** 一度に再生する短点・長点の上限。超えた分は再生しない。 */
export const MAX_MORSE_TONES = 2000;

export type MorseTone = {
	/** 鳴らし始める時刻（秒。再生開始からの経過） */
	start: number;
	/** 鳴らす長さ（秒） */
	duration: number;
};

export type MorseTimeline = {
	tones: MorseTone[];
	/** 最後の音が鳴り終わるまでの長さ（秒） */
	duration: number;
	/** 上限を超えて途中で打ち切ったか */
	truncated: boolean;
};

/**
 * 符号の文字列（「.」「-」、文字の区切りは空白、語の区切りは「/」）を音の時間割にする。
 * 長点は短点3つ分、符号の間は1つ分、文字の間は3つ分、語の間は7つ分。
 * 符号以外の文字は無視する。
 */
export function buildMorseTimeline(
	code: string,
	wpm: number,
	maxTones: number = MAX_MORSE_TONES,
): MorseTimeline {
	const unit = 1.2 / wpm;
	const tones: MorseTone[] = [];
	let time = 0;
	// 次の音の前に空ける長さ（短点いくつ分か）。最初の音の前は空けない
	let gap = 0;
	let truncated = false;

	for (const char of normalizeMorseCode(code)) {
		if (char === '.' || char === '-') {
			if (tones.length >= maxTones) {
				truncated = true;
				break;
			}
			time += gap * unit;
			const duration = (char === '.' ? 1 : 3) * unit;
			tones.push({ start: time, duration });
			time += duration;
			gap = 1;
		} else if (tones.length > 0) {
			if (char === '/') {
				gap = 7;
			} else if (/\s/.test(char)) {
				gap = Math.max(gap, 3);
			}
		}
	}

	return { tones, duration: time, truncated };
}

/** 再生できる符号（短点か長点）が1つでもあるか。 */
export function hasMorseTones(code: string): boolean {
	return /[.-]/.test(normalizeMorseCode(code));
}
