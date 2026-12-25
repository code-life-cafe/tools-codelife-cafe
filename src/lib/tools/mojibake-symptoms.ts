/**
 * 文字化けの見た目・原因・元に戻せるかの早見表（/mojibake/ に表示する）。
 *
 * ここに書いた例が、このツールで実際にそのとおりに動くこと（「貼り付けて戻せる」例は
 * 元の文章が最上位の候補になる、「戻せない」「文字化けではない」例は候補が出ずに理由が出る）は、
 * tests/unit/mojibake-symptoms.test.ts と tests/e2e/mojibake.spec.ts で確かめている。
 * 行や例を変えるときは、テストも合わせて確認する。
 */

/**
 * - restorable: このページに貼り付けて元に戻せる
 * - unrestorable: 元のデータが失われていて、表示からは戻せない
 * - not-mojibake: 文字化けではない（データは壊れていない）
 */
export type MojibakeSymptomKind =
	'restorable' | 'unrestorable' | 'not-mojibake';

export type MojibakeSymptom = {
	id: string;
	/**
	 * 表示の例。そのままコピーして貼り付けられるよう、目に見える文字だけにする
	 * （Windows-1252 として読んだ文字化けは、文によっては見えない制御文字が混ざる）。
	 */
	examples: readonly string[];
	/** 先頭の例の、元の文章。restorable のときだけ持つ。 */
	original?: string;
	/** 見分け方（どんな文字が並ぶか）。 */
	look: string;
	/** 原因。 */
	cause: string;
	kind: MojibakeSymptomKind;
	/** 元に戻せるかの結論。 */
	verdict: string;
	/** 対処。 */
	action: string;
	/** 対処で案内する別のツール。 */
	link?: { href: string; label: string };
};

export const MOJIBAKE_SYMPTOMS: readonly MojibakeSymptom[] = [
	{
		id: 'utf8-as-sjis',
		examples: ['縺薙ｓ縺ｫ縺｡縺ｯ'],
		original: 'こんにちは',
		look: '「縺」「繧」「繝」のような画数の多い漢字と、半角カタカナが並ぶ',
		cause: 'UTF-8 の文章を Shift_JIS として開いた',
		kind: 'restorable',
		verdict: '戻せる（文章では一部が欠けやすい）',
		action:
			'このページの「文字化けを元に戻す」に貼り付けます。「�」や「・」に置き換わった箇所は戻りません。',
	},
	{
		id: 'utf8-as-latin',
		examples: ['æ—¥æœ¬èªž'],
		original: '日本語',
		look: '「ã」「â」「æ」のようなアクセント付きのアルファベットと、記号が並ぶ',
		cause: 'UTF-8 の文章を Windows-1252（ISO-8859-1）として開いた',
		kind: 'restorable',
		verdict: '戻せる',
		action:
			'貼り付けて戻します。間にある目に見えない文字がコピーのときに抜けると、その箇所は欠けます。',
	},
	{
		id: 'sjis-as-latin',
		examples: ['‚±‚ñ‚É‚¿‚Í'],
		original: 'こんにちは',
		look: '「‚」「ƒ」と、記号やアクセント付きのアルファベットが交互に並ぶ',
		cause: 'Shift_JIS の文章を Windows-1252 として開いた',
		kind: 'restorable',
		verdict: '戻せる',
		action: '貼り付けて戻します。',
	},
	{
		id: 'eucjp-as-latin',
		examples: ['¤³¤ó¤Ë¤Á¤Ï'],
		original: 'こんにちは',
		look: '「¤」「¥」と、記号やアクセント付きのアルファベットが交互に並ぶ',
		cause: 'EUC-JP の文章を Windows-1252 として開いた',
		kind: 'restorable',
		verdict: '戻せる',
		action: '貼り付けて戻します。',
	},
	{
		id: 'eucjp-as-sjis',
		examples: ['･ﾆ･ｹ･ﾈ'],
		original: 'テスト',
		look: '半角カタカナと「･」「､」が並ぶ',
		cause: 'EUC-JP の文章を Shift_JIS として開いた',
		kind: 'restorable',
		verdict: '戻せる（欠ける・戻せないこともある）',
		action:
			'貼り付けて戻します。漢字の一部は「�」に置き換わり、その箇所と前後の文字は欠けます。同じ表示になる文章が2通りあって決められない箇所も「�」になります。欠けが多いときや、漢字の並びによっては、候補が出ないこともあります。「・」に置き換わった表示では、そのあとが別の文字になることがあります。',
	},
	{
		id: 'jis-escape-lost',
		examples: ['$B$3$s$K$A$O(B'],
		original: 'こんにちは',
		look: '「$B」で始まり「(B」で終わる、英数字と記号の並び',
		cause:
			'ISO-2022-JP（JIS）のメールで、文字の種類を切り替える合図（制御文字）が抜けた',
		kind: 'restorable',
		verdict: '戻せる',
		action: '貼り付けて戻します。',
	},
	{
		id: 'legacy-as-utf8',
		examples: ['����ɂ���'],
		look: '「�」がたくさん並ぶ',
		cause: 'Shift_JIS や EUC-JP の文章を UTF-8 として開いた',
		kind: 'unrestorable',
		verdict: '表示からは戻せない',
		action:
			'読めなかったデータが「�」に置き換わっています。元のファイルを、Shift_JIS や EUC-JP を指定して開き直します。CSV ファイルは次のツールで直せます。',
		link: { href: '/csv-fixer/', label: 'CSV文字化け修復' },
	},
	{
		id: 'question-marks',
		examples: ['???'],
		look: '「?」が続く',
		cause: 'その文字を表せない文字コードで保存・送信された',
		kind: 'unrestorable',
		verdict: '戻せない',
		action:
			'保存や送信の時点で、元のデータが失われています。UTF-8 で保存し直すか、送り直してもらいます。',
	},
	{
		id: 'replacement-garbled',
		examples: ['鐃緒申鐃緒申', 'ï¿½ï¿½', 'ｿｽｿｽ'],
		look: '「鐃緒申」「ï¿½」「ｿｽ」が繰り返し並ぶ',
		cause:
			'読めなかったデータがいちど「�」に置き換えられ、さらに別の文字コードで開かれた',
		kind: 'unrestorable',
		verdict: '戻せない',
		action:
			'元のデータは残っていません。文字化けする前のファイルやメールを、正しい文字コードで開き直します。',
	},
	{
		id: 'tofu',
		examples: ['□□□'],
		look: '「□」のような四角が並ぶ',
		cause: '文字化けではなく、その文字を表示できるフォントがない',
		kind: 'not-mojibake',
		verdict: 'データは壊れていない',
		action:
			'別のフォントやアプリ、端末で表示します。絵文字や、新しく追加された漢字で起きます。',
	},
	{
		id: 'url-encoded',
		examples: ['%E3%81%93%E3%82%93'],
		look: '「%」と英数字2文字の組が並ぶ',
		cause: '文字化けではなく、URLエンコードという別の表記',
		kind: 'not-mojibake',
		verdict: '別のツールで戻せる',
		action: 'URLデコードで元の文字に戻します。',
		link: { href: '/url-encoder/', label: 'URLエンコード/デコード' },
	},
	{
		id: 'unicode-escape',
		examples: ['\\u3053\\u3093'],
		look: '「\\u」と英数字4文字の組が並ぶ',
		cause: '文字化けではなく、Unicodeエスケープという別の表記',
		kind: 'not-mojibake',
		verdict: '別のツールで戻せる',
		action: 'Unicodeエスケープを文字に戻します。',
		link: { href: '/unicode-converter/', label: 'ユニコード変換' },
	},
];
