/**
 * Mermaid v13 が描けないラベルの書き方を、描く直前に本文から外す。
 * v13 がラベルで読む HTML は br・b・i などだけで、ほかのタグとアイコンの指定は、書いたとおりの文字で図に出る。
 * v12 までは HTML として描き、タグは見えず、アイコンは空白になっていた。同じように、文字だけを残す。
 */

/** v12 までが、ラベルを HTML で描いていた図の種類。シーケンス図などは、v12 でもタグが文字のまま出ていた */
const HTML_LABEL_TYPES =
	/^(?:agentflow|block|classDiagram|er|flowchart|kanban|mindmap|requirement|stateDiagram|swimlane|usecase)(?![a-z])/;

/** 前後で行が変わるタグ */
const LINE_TAGS =
	'blockquote|center|div|h[1-6]|hr|li|ol|p|pre|table|tbody|td|th|thead|tr|ul';
const TEXT_TAGS = 'big|code|font|img|kbd|mark|samp|small|span|tt';
const ATTRIBUTES = String.raw`(?:\s+[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))*`;
// <<table>> は、クラス図の種類。List<Table> のような型の名前は、大文字で始まる。
// 書き間違いの </br> を、v13 は改行せずに読み飛ばす
const TAG = String.raw`(?<!<)(?:</?(?:${LINE_TAGS}|${TEXT_TAGS})${ATTRIBUTES}\s*/?>|</br\s*>)(?!>)`;
const ICON = String.raw`\bfa[bdklrs]?:fa-[\w-]+[ \t]*(?![ \t])`;
const PART = String.raw`[ \t]*(?:${TAG}|${ICON}|<br\s*/?>)`;
/** 続けて書いた、描けないタグとアイコンのまとまり。間の改行のタグも含める */
const RUN = `(?:${TAG}|${ICON})(?:${PART})*(?!${PART})`;

// ラベルの囲みや線（-- 文字 -->）の内側と、行や太字などの始まり・終わり
const OPEN = String.raw`(?<=(?:[[({|"'\`][/\\]?|--|==|-\.)[ \t]*)`;
const CLOSE = String.raw`(?=[ \t]*(?:[/\\]?["'\`\])}|]|--|==|\.-))`;
const START = String.raw`(?<=(?:^|[ \t]:|<\w[^<>]*>)[ \t]*)`;
const END = '(?=[ \\t]*(?:$|</))';

const LABEL_PARTS = new RegExp(
	[
		// 外さない所: 先頭の設定（frontmatter）、%%{ … }%%、コメント、リンク先を書く行、図形として描くアイコンの欄
		String.raw`(?<![\s\S])\s*---[ \t]*$[\s\S]*?^[ \t]*---[ \t]*$`,
		String.raw`%%\{[\s\S]*?(?:\}%%|(?![\s\S]))`,
		'^[ \\t]*%%.*',
		String.raw`^[ \t]*(?:callback|click|link)[ \t].*`,
		String.raw`\bicon[ \t]*:[ \t]*["']?[^"',}\s]*`,
		String.raw`(^[ \t]*::icon\([^)\r\n]*\)[ \t]*$)`,
		`(?=[<f])(?:(${OPEN}${RUN}${CLOSE}|${START}(?:${ICON})+(?=$))|((?:${OPEN}|${START})${RUN}|${RUN}(?:${CLOSE}|${END}))|(${RUN}))`,
	].join('|'),
	'gm',
);
const LINE_BREAK = new RegExp(`</?(?:${LINE_TAGS})\\b|</br`);
const MARKUP = new RegExp(`${TAG}|${ICON}`, 'g');

/** 図に文字のまま出るタグとアイコンの指定を外した、描くためだけの本文 */
export function removeUndrawableLabelMarkup(
	code: string,
	diagramType: string,
): string {
	if (!HTML_LABEL_TYPES.test(diagramType)) return code;
	return code.replace(
		LABEL_PARTS,
		(
			part: string,
			iconLine: string | undefined,
			wholeLabel: string | undefined,
			atEdge: string | undefined,
			inside: string | undefined,
		) => {
			// ラベルが空になると、読めない図になる
			if (wholeLabel) return '#160;';
			if (iconLine || atEdge) return '';
			if (!inside) return part;
			return LINE_BREAK.test(inside) ? '<br>' : inside.replace(MARKUP, '');
		},
	);
}

const CJK_UNDERSCORE =
	/(?![a-z])\p{L}_[\p{L}\p{N}]|[\p{L}\p{N}]_(?![a-z])\p{L}/iu;

/**
 * 日本語の隣の「_」と、同じ行の別の「_」があるか。
 * v13 は状態遷移図やER図などで、これを強調の記号と読み違え、「T_受注_明細」を「T受注明細」と描く。
 */
export function hasMisreadUnderscore(code: string): boolean {
	return code
		.split('\n')
		.some(
			(line) =>
				CJK_UNDERSCORE.test(line) &&
				line.indexOf('_') !== line.lastIndexOf('_'),
		);
}
