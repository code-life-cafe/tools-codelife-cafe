import type {
	CodeDecodeResult,
	CodeEncodeResult,
	MorseDecodeResult,
	MorseEncodeResult,
	MorseMode,
} from './types.ts';

// 画面の注意書きとWebMCPの notes で同じ文を使う（#925）

const NOTICE_CHAR_LIMIT = 10;

function summarize(items: string[]): string {
	const shown = items.slice(0, NOTICE_CHAR_LIMIT).map((c) => `「${c}」`);
	const rest = items.length - NOTICE_CHAR_LIMIT;
	return rest > 0 ? `${shown.join('')}ほか${rest}種類` : shown.join('');
}

export function describeMorseEncodeNotice(r: MorseEncodeResult): string {
	const parts: string[] = [];
	if (r.unsupportedCount > 0) {
		parts.push(
			`一部の文字は変換されません（${r.unsupportedCount}件を除外）: ${summarize(r.unsupportedChars)}。結果は入力の一部を欠いた不完全なものです。`,
		);
	}
	if (r.smallKanaConverted) {
		parts.push(
			'小書きのかな（ャ・ッ など）は大きいかなとして符号化しました。符号から戻すと大きいかなになります。',
		);
	}
	return parts.join(' ');
}

/** 画面向けの、和文で欧文の符号を戻そうとしたときの案内。 */
export const MORSE_WABUN_SWITCH_HINT =
	'欧文（英数字）の符号を戻す場合は、「符号の種類」を欧文に切り替えてください。';

export function describeMorseDecodeNotice(
	r: MorseDecodeResult,
	mode: MorseMode,
	wabunSwitchHint: string = MORSE_WABUN_SWITCH_HINT,
): string {
	if (r.unknownCount === 0) return '';
	const base = `未定義の符号が${r.unknownCount}件あり「?」に置き換えました: ${summarize(r.unknownCodes)}。`;
	return mode === 'wabun'
		? `${base}${wabunSwitchHint}`
		: `${base}出力の「?」には、正規の疑問符（..--..）と未定義の符号が混在している場合があります。`;
}

export function describeCodeEncodeNotice(r: CodeEncodeResult): string {
	const parts: string[] = [];
	if (r.unsupportedCount > 0) {
		parts.push(
			`一部の文字は変換されません（${r.unsupportedCount}件を除外）: ${summarize(r.unsupportedChars)}。結果は入力の一部を欠いた不完全なものです。`,
		);
	}
	if (r.smallKanaConverted) {
		parts.push(
			'小書きのかな（ゃ・っ など）は大きいかなとして変換しました。数字から戻すと大きいかなになります。',
		);
	}
	return parts.join(' ');
}

export function describeCodeDecodeNotice(r: CodeDecodeResult): string {
	if (r.unknownCount === 0) return '';
	return `文字にできない部分が${r.unknownCount}件あり「?」に置き換えました: ${summarize(r.unknownCodes)}。`;
}
