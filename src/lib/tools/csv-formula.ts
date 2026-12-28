// CSV/TSVを表計算ソフトで開いたときの数式評価を防ぐ（純粋関数のみ）

/** 数式として解釈され得る先頭文字（半角・全角） */
const FORMULA_PREFIX = /^[=+\-@\t\r\n＝＋－＠]/;

/**
 * 符号と数字・区切り記号（電話番号・UNIXタイムの各ツールが半角へ直す全角を含む）だけの値。
 * 数式として評価されても関数呼び出しや外部参照にならないため、
 * 「+81 90-1234-5678」や「-100」は元の表記のまま残す。
 */
const NUMERIC_ONLY = /^[+\-＋－][0-9０-９ \u3000().（）．\-－ー−‐―﹣]*$/;

/**
 * 利用者の入力をそのままセルへ書き出すときに使う。
 * 数式として評価され得る値の先頭に ' を付け、文字列として扱わせる。
 */
export function neutralizeCsvFormula(value: string): string {
	if (!isCsvFormulaLike(value)) return value;
	return `'${value}`;
}

/** 表計算ソフトで開くと、数式として評価され得る値かどうか */
export function isCsvFormulaLike(value: string): boolean {
	return FORMULA_PREFIX.test(value) && !NUMERIC_ONLY.test(value);
}
