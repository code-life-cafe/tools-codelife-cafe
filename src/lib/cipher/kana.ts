// かなの前処理（五十音座標・文字↔数字で共有。純粋関数）

/** 結合用の濁点・半濁点（NFDで分解したときに基字の後ろへ付く） */
export const COMBINING_DAKUTEN = '\u3099';
export const COMBINING_HANDAKUTEN = '\u309A';
/** 単独で表示する濁点・半濁点 */
export const DAKUTEN = '゛';
export const HANDAKUTEN = '゜';

const SMALL_TO_LARGE: Record<string, string> = {
	ぁ: 'あ',
	ぃ: 'い',
	ぅ: 'う',
	ぇ: 'え',
	ぉ: 'お',
	っ: 'つ',
	ゃ: 'や',
	ゅ: 'ゆ',
	ょ: 'よ',
	ゎ: 'わ',
};

export type BaseKana = {
	/** ひらがなの清音・濁点記号・その他の文字が1文字ずつ並んだ文字列 */
	text: string;
	/** 小書きのかな（ゃ・っ など）を大きいかなに読み替えたか */
	smallKanaConverted: boolean;
};

/**
 * 入力を「ひらがなの清音 + 結合用の濁点・半濁点」の並びにそろえる。
 * - カタカナ・半角カナはひらがなにする
 * - 濁音・半濁音は基字と濁点・半濁点に分ける（が → か + 濁点）
 * - 小書きのかなは大きいかなに読み替える
 * かな以外の文字はそのまま残す（扱いは呼び出し側が決める）。
 */
export function toBaseKana(input: string): BaseKana {
	// 単独の濁点・半濁点は、互換分解で空白が混ざらないよう先に結合用へ置き換える
	const prepared = input
		.replaceAll(DAKUTEN, COMBINING_DAKUTEN)
		.replaceAll(HANDAKUTEN, COMBINING_HANDAKUTEN)
		.replaceAll('ﾞ', COMBINING_DAKUTEN)
		.replaceAll('ﾟ', COMBINING_HANDAKUTEN);

	let text = '';
	let smallKanaConverted = false;
	for (const original of prepared) {
		const code = original.codePointAt(0) ?? 0;
		// 半角カナ（U+FF66〜U+FF9D）だけを全角へ。全角英数字などはここで変えない
		const widened =
			code >= 0xff66 && code <= 0xff9d ? original.normalize('NFKC') : original;
		for (const char of widened.normalize('NFD')) {
			const point = char.codePointAt(0) ?? 0;
			// カタカナ（ァ〜ヶ）をひらがなへ
			const hiragana =
				point >= 0x30a1 && point <= 0x30f6
					? String.fromCodePoint(point - 0x60)
					: char;
			const large = SMALL_TO_LARGE[hiragana];
			if (large) {
				smallKanaConverted = true;
				text += large;
			} else {
				text += hiragana;
			}
		}
	}
	return { text, smallKanaConverted };
}

/**
 * 基字と結合用の濁点・半濁点を結合する（か + 濁点 → が）。
 * 結合できずに残った濁点・半濁点は、単独の記号（゛・゜）にして見えるようにする。
 */
export function composeKana(text: string): string {
	return text
		.normalize('NFC')
		.replaceAll(COMBINING_DAKUTEN, DAKUTEN)
		.replaceAll(COMBINING_HANDAKUTEN, HANDAKUTEN);
}
