/**
 * Mermaid v13 が描けないラベルの書き方を、描く直前に本文から外す。
 * v13 がラベルで読む HTML は br・b・i などだけで、ほかのタグとアイコンの指定は、書いたとおりの文字で図に出る。
 * v12 までは HTML として描き、タグは見えず、アイコンは空白になっていた。同じように、文字だけを残す。
 */

/** v12 までが、ラベルを HTML で描いていた図の種類。シーケンス図などは、v12 でもタグが文字のまま出ていた */
const HTML_LABEL_TYPES =
	/^(?:agentflow|block|classDiagram|er|flowchart|kanban|mindmap|requirement|stateDiagram|swimlane|usecase)(?![a-z])/;

/**
 * 式（$$…$$）を組んで描く図か。v12 までが式を組んでいたのは、上の種類とシーケンス図だけ。
 * ほかの種類の図と、1つだけの $$ は、文字のまま出ていた
 */
export function hasMath(code: string, diagramType: string): boolean {
	return (
		code.split('$$').length > 2 &&
		(HTML_LABEL_TYPES.test(diagramType) || diagramType === 'sequence')
	);
}

/** 前後で行が変わるタグ */
const LINE_TAGS =
	'blockquote|center|div|h[1-6]|hr|li|ol|p|pre|table|tbody|td|th|thead|tr|ul';
const TEXT_TAGS = 'big|code|font|img|kbd|mark|samp|small|span|tt';
const ATTRIBUTES = String.raw`(?:\s+[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))*`;
// 字下げや区切りには、全角の空白も使われる
const GAP = String.raw`[^\S\r\n]*`;
// <<table>> は、クラス図の種類。List<Table> のような型の名前は、大文字で始まる。
// 書き間違いの </br> を、v13 は改行せずに読み飛ばす
const TAG = String.raw`(?<!<)(?:</?(?:${LINE_TAGS}|${TEXT_TAGS})${ATTRIBUTES}\s*/?>|</br\s*>)(?!>)`;
const ICON = String.raw`\bfa[bdklrs]?:fa-[\w-]+${GAP}(?![^\S\r\n])`;
const PART = String.raw`${GAP}(?:${TAG}|${ICON}|<br\s*/?>)`;
/** 続けて書いた、描けないタグとアイコンのまとまり。間の改行のタグも含める */
const RUN = `(?:${TAG}|${ICON})(?:${PART})*(?!${PART})`;

// 旗の形（A>文字]）と、雲・爆発の形（a)文字( と a))文字((）の囲み。
// タグの終わりや矢印の「>」と、文字の中のかっこは、囲みとみなさない
const SHAPE_OPEN = String.raw`(?<!<[^<>]*|[-\s<>=.])>|^[^()"\r\n]*\)\)?`;
const SHAPE_CLOSE = String.raw`\(\(?${GAP}$`;
// ラベルの囲みや線（-- 文字 -->）の内側と、行や太字などの始まり・終わり
const OPEN = String.raw`(?<=(?:[[({|"'\`][/\\]?|--|==|-\.|${SHAPE_OPEN})${GAP})`;
const CLOSE = String.raw`(?=${GAP}(?:[/\\]?["'\`\])}|]|--|==|\.-|${SHAPE_CLOSE}))`;
const START = String.raw`(?<=(?:^|\s:|<\w[^<>]*>)${GAP})`;
const END = `(?=${GAP}(?:$|</))`;

const LABEL_PARTS = new RegExp(
	[
		// 外さない所: 先頭の設定（frontmatter）、%%{ … }%%、コメント、リンク先を書く行、図形として描くアイコンの欄
		String.raw`(?<![\s\S])\s*---${GAP}$[\s\S]*?^${GAP}---${GAP}$`,
		String.raw`%%\{[\s\S]*?(?:\}%%|(?![\s\S]))`,
		`^${GAP}%%.*`,
		// 箱の名前が link などの行（link --> 乙["丙"]）は、リンク先を書く行ではない
		String.raw`^${GAP}(?:callback|click|link)[^\S\r\n]+(?![ox]?(?:--|==|-\.)|[&:<|}~])\S[^"\r\n]*".*`,
		String.raw`\bicon["']?${GAP}:${GAP}["']?[\w-]+:[\w-]+(?=["']?${GAP}(?:[,}]|$))`,
		String.raw`(^${GAP}::icon\([^)\r\n]*\)${GAP}$)`,
		// 先に f を確かめるのは、空白が長く続く所で、前の空白を何度も読み直さないため
		String.raw`(?=f)(?<=^${GAP}subgraph[^\S\r\n]${GAP})((?:${ICON})+)$`,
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
			subgraphTitle: string | undefined,
			wholeLabel: string | undefined,
			atEdge: string | undefined,
			inside: string | undefined,
		) => {
			// ラベルが空になると、読めない図になる
			if (wholeLabel) return '#160;';
			// subgraph の見出しの #160; は、引用符の中でだけ読める
			if (subgraphTitle) return '"#160;"';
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
