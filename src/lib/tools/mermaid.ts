import type {
	InitializeConfig,
	MermaidConfig,
	MermaidError,
	Prepared,
} from 'mermaid';
import { exceedsMaxCharacters } from '../string-length.ts';
import { INVALID_XML_CHARS, svgToPngBlob } from '../svg-export.ts';
import { parseColor, rgbToHex } from './color.ts';
import { contrast, suitsDarkBackground } from './mermaid-background.ts';
import {
	hasMath,
	hasMisreadUnderscore,
	removeUndrawableLabelMarkup,
} from './mermaid-labels.ts';
import { explainMermaidLimit } from './mermaid-limits.ts';

/**
 * Mermaidレンダリング・エクスポート共通ロジック
 * 完全クライアントサイド・securityLevel: 'strict' で動作
 */

export const MAX_INPUT_LENGTH = 100_000;

export const SAMPLE_MERMAID_CODES: Record<
	string,
	{ label: string; code: string }
> = {
	flowchart: {
		label: 'フローチャート',
		code: `flowchart TD
    A[ユーザー登録申請] --> B{入力検証}
    B -->|OK| C[認証コード送信]
    B -->|NG| D[エラーメッセージ表示]
    C --> E[本登録完了]`,
	},
	sequence: {
		label: 'シーケンス図',
		code: `sequenceDiagram
    actor ユーザー
    participant ブラウザ
    participant サーバー
    ユーザー->>ブラウザ: ログインボタン押下
    ブラウザ->>サーバー: 認証リクエスト
    サーバー-->>ブラウザ: トークン発行
    ブラウザ-->>ユーザー: ダッシュボード表示`,
	},
	classDiagram: {
		label: 'クラス図',
		code: `classDiagram
    class ユーザー {
        +String 氏名
        +String メールアドレス
        +ログイン() boolean
    }
    class 注文 {
        +int 注文番号
        +Date 注文日時
        +決済処理()
    }
    ユーザー "1" --> "*" 注文 : 発注する`,
	},
	stateDiagram: {
		label: 'ステート図',
		code: `stateDiagram-v2
    [*] --> 申請中
    申請中 --> 審査中 : 書類受理
    審査中 --> 承認 : 合格
    審査中 --> 却下 : 不備
    承認 --> [*]
    却下 --> [*]`,
	},
	erDiagram: {
		label: 'ER図',
		code: `erDiagram
    CUSTOMER ||--o{ ORDER : "注文する"
    ORDER ||--|{ ORDER_ITEM : "含む"
    PRODUCT ||--o{ ORDER_ITEM : "参照される"`,
	},
	gantt: {
		label: 'ガントチャート',
		code: `gantt
    title 開発マイルストーン
    dateFormat YYYY-MM-DD
    section 企画
    要件定義 :done, des1, 2026-03-01, 2026-03-10
    UI設計   :active, des2, 2026-03-11, 2026-03-20
    section 実装
    機能開発 :crit, dev1, 2026-03-21, 2026-04-10
    テスト   :test1, 2026-04-11, 10d`,
	},
};

/**
 * モノクロテーマ（ライト/ダーク）用の Mermaid テーマ変数。
 * サイトのライト/ダークモードに追従させるため 'base' テーマへ上書き適用する。
 */
export const MONO_THEME_VARIABLES = {
	light: {
		background: '#ffffff',
		primaryColor: '#f5f5f5',
		primaryTextColor: '#171717',
		primaryBorderColor: '#262626',
		lineColor: '#404040',
		secondaryColor: '#e5e5e5',
		tertiaryColor: '#d4d4d4',
		textColor: '#171717',
		mainBkg: '#f5f5f5',
		nodeTextColor: '#171717',
		clusterBkg: '#e5e5e5',
		clusterBorder: '#737373',
		edgeLabelBackground: '#ffffff',
		actorBkg: '#f5f5f5',
		actorBorder: '#262626',
		actorTextColor: '#171717',
		actorLineColor: '#404040',
		signalColor: '#262626',
		signalTextColor: '#171717',
		labelBoxBkgColor: '#f5f5f5',
		labelBoxBorderColor: '#262626',
		labelTextColor: '#171717',
		noteBkgColor: '#e5e5e5',
		noteBorderColor: '#737373',
		noteTextColor: '#171717',
	},
	dark: {
		background: '#171717',
		primaryColor: '#262626',
		primaryTextColor: '#f5f5f5',
		primaryBorderColor: '#a3a3a3',
		lineColor: '#a3a3a3',
		secondaryColor: '#404040',
		tertiaryColor: '#525252',
		textColor: '#f5f5f5',
		mainBkg: '#262626',
		nodeTextColor: '#f5f5f5',
		clusterBkg: '#404040',
		clusterBorder: '#a3a3a3',
		edgeLabelBackground: '#171717',
		actorBkg: '#262626',
		actorBorder: '#a3a3a3',
		actorTextColor: '#f5f5f5',
		actorLineColor: '#a3a3a3',
		signalColor: '#d4d4d4',
		signalTextColor: '#f5f5f5',
		labelBoxBkgColor: '#262626',
		labelBoxBorderColor: '#a3a3a3',
		labelTextColor: '#f5f5f5',
		noteBkgColor: '#404040',
		noteBorderColor: '#a3a3a3',
		noteTextColor: '#f5f5f5',
		// 指定しないと、Mermaid が mainBkg を明るくした色（ER図の奇数行が #e5e5e5）を作り、文字が読めない
		rowOdd: '#262626',
		rowEven: '#333333',
		// 指定しないと、ガントチャートの週末などの帯が #eeeeee になり、その上に出たタスク名が読めない
		excludeBkgColor: '#404040',
		// 指定しないと、完了の棒が明るい灰色になり、中のタスク名が読めない
		doneTaskBkgColor: '#404040',
		taskTextOutsideColor: '#f5f5f5',
	},
} as const;

// 暗いモノクロの、指定しないと読めない文字の色。
// MONO_THEME_VARIABLES に入れると、図の中の指定（themeVariables の packet の欄など）より優先されてしまう
const DARK_MONO_TEXT = {
	// パケット図の題と番号は、背景に直接載るのに、黒くなる
	packetTitleColor: '#f5f5f5',
	packetStartByteColor: '#f5f5f5',
	packetEndByteColor: '#f5f5f5',
	// 年表・マインドマップ・ツリーマップの箱のうち、この番号だけが明るい灰色になる
	cScaleLabel8: 'black',
};
// 暗いモノクロの背景に直接載る、C4 の境界の名前の色
const DARK_C4_BOUNDARY_TEXT = '#a3a3a3';

// 図の中でだけ指定できる暗い配色。週末などの帯が明るいままで、その上に出たタスク名が読めない
const OTHER_DARK_GANTT = {
	excludeBkgColor: '#303030',
	taskTextOutsideColor: 'lightgrey',
};

// v13 は、同じ配色でもガントチャートの棒と帯の色を変えた。v12 までの色に戻す。
// v12 の色では棒の中の名前が読めないところ（「標準」の通常の棒の白い字）だけ、名前の色を変えている
const GANTT_THEME_VARIABLES: Record<string, Record<string, string>> = {
	classic: {
		sectionBkgColor: 'rgba(102, 102, 255, 0.49)',
		sectionBkgColor2: '#fff400',
		taskBkgColor: '#8a90dd',
		taskBorderColor: '#534fbc',
		taskTextColor: 'black',
		taskTextDarkColor: 'black',
		taskTextOutsideColor: 'black',
		activeTaskBkgColor: '#bfc7ff',
		activeTaskBorderColor: '#534fbc',
	},
	'classic-dark': {
		sectionBkgColor: '#b4ac76',
		altSectionBkgColor: '#333333',
		sectionBkgColor2: '#eae8d9',
		// v12 の色（#9f9558）では、週末などの帯の上に出た名前が読めない。
		// 色合いを変えずに、名前との比が 4.5 になる暗さまで下げる
		excludeBkgColor: '#3b3821',
		taskBkgColor: '#595c5c',
		taskBorderColor: '#ffffff',
		taskTextColor: '#e2dcd6',
		taskTextDarkColor: '#2c2c2c',
		taskTextOutsideColor: 'lightgrey',
		activeTaskBkgColor: '#81b1db',
		activeTaskBorderColor: '#ffffff',
		doneTaskBkgColor: 'lightgrey',
		critBkgColor: '#e83737',
		critBorderColor: '#e83737',
	},
	forest: {
		sectionBkgColor: '#6eaa49',
		taskBkgColor: '#487e3a',
		taskBorderColor: '#13540c',
		taskTextColor: 'white',
		activeTaskBkgColor: '#cde498',
		activeTaskBorderColor: '#13540c',
		// パケット図の箱。v13 は、どの明るい配色でも灰色にする
		packetBlockFillColor: '#cde498',
	},
	'neo-dark': OTHER_DARK_GANTT,
	'redux-dark': OTHER_DARK_GANTT,
	'redux-dark-color': OTHER_DARK_GANTT,
};

// 年表・マインドマップ・ツリーマップ（cScaleLabel）と、Gitグラフ（gitBranchLabel）は、番号ごとに箱の色が
// 決まっている。v12 から続く文字の色のうち、箱の色に近くて読めない番号だけを、黒か白に替える。
// マインドマップの中心は、gitBranchLabel0 で描かれる
const LABEL_THEME_VARIABLES: Record<string, Record<string, string>> = {
	classic: {
		cScaleLabel0: 'black',
		cScaleLabel3: 'black',
		gitBranchLabel3: 'black',
	},
	'classic-dark': {
		gitBranchLabel0: 'black',
		gitBranchLabel2: 'black',
		gitBranchLabel3: 'white',
		gitBranchLabel4: 'white',
		gitBranchLabel6: 'black',
		gitBranchLabel7: 'black',
	},
	forest: {
		gitBranchLabel0: 'black',
		gitBranchLabel3: 'black',
		gitBranchLabel5: 'white',
	},
};

// ダークの同じ文字の色は、図の種類で分ける。年表は、cScaleLabel11 を横軸と点線にも使う。
// ツリーマップは、箱が半透明で暗い背景が透けるので、もとの色で読める
const DARK_SCALE_LABELS: Record<string, Record<string, string>> = {
	mindmap: { cScaleLabel7: 'white', cScaleLabel11: 'white' },
	timeline: { cScaleLabel7: 'white' },
};

// 図の中で指定しても色が変わらない、大きさと書体の設定（fontSize・fontFamily・strokeWidth など）の名前。
// v13 の色の設定に、この終わり方の名前はない。ほかの名前は、色の指定とみなす
const SIZE_OR_FONT_VARIABLE =
	/(?:size|family|weight|width|height|radius|padding)$/i;

// C4 の箱のうち、白い文字が読めない、薄い色のもの。色は v13 の既定と同じ。v13 が文字の色を
// 白と c4ElementAltTextColor から選ぶのは、箱の色を設定で渡したときだけなので、同じ色を渡す
const C4_LIGHT_BOXES = {
	container: '#438DD5',
	component: '#85BBF0',
	external_system: '#999999',
	external_container: '#B3B3B3',
	external_component: '#CCCCCC',
};
const C4_BOX_COLORS = Object.fromEntries(
	Object.entries(C4_LIGHT_BOXES).flatMap(([kind, color]) =>
		['', '_db', '_queue'].map((shape) => [`${kind}${shape}_bg_color`, color]),
	),
);

// v12 と v13 で同じ配色を指す名前と、v13 で付いた名前（classic は「標準」、classic-dark は「ダーク」）
const V13_THEMES = [
	'base',
	'classic',
	'classic-dark',
	'forest',
	'neo',
	'neo-dark',
	'neutral',
	'redux',
	'redux-color',
	'redux-dark',
	'redux-dark-color',
];
const DARK_THEMES = [
	'classic-dark',
	'neo-dark',
	'redux-dark',
	'redux-dark-color',
];

/** v12 までと同じ配色で描く、v13 のテーマ名。v13 の default と dark は新しい配色を指す */
function toV13Theme(theme: string): string {
	if (theme === 'dark') return 'classic-dark';
	// 知らない名前も、v12 までは「標準」の配色で描かれた
	return V13_THEMES.includes(theme) ? theme : 'classic';
}

/**
 * Mermaid v12 までの前処理（cleanupText）と同じ正規化。
 * v13 はコードを書き換えず、改行・設定・コメントをその場で読み分ける。文字列の検査は、
 * v12 までの読み方で現れる画像も拒否し続ける。v13 の読み方では、図の中身と、描いた図の検査が拒否する
 */
function normalizeMermaidText(code: string): string {
	return code
		.replace(/\r\n?/g, '\n')
		.replace(
			/<(\w+)([^>]*)>/g,
			(_match, tag: string, attributes: string) =>
				`<${tag}${attributes.replace(/="([^"]*)"/g, "='$1'")}>`,
		);
}

// v12 までの directiveRegex と同一。行頭に限らず、複数行のものも、閉じていないものも設定として除去する。
// v13（@mermaid-js/core の preprocess/directives.js）が設定として読み飛ばす範囲も、これと同じ。
const MERMAID_DIRECTIVE_REGEX =
	/%{2}{\s*(?:(\w+)\s*:|(\w+))\s*(?:(\w+)|((?:(?!}%{2}).|\r?\n)*))?\s*(?:}%{2})?/gi;
// v12 までの frontMatterRegex と同一。ディレクティブより先に除去する。
// v13 では、その前に空行・コメント・設定だけの行があっても、frontmatter として読まれる。
const MERMAID_FRONTMATTER_REGEX =
	/^([^\S\n\r]*)-{3}\s*[\n\r](.*?)[\n\r]\1-{3}\s*[\n\r]+/s;

function assertNoMermaidImageMetadata(node: unknown): void {
	if (!node || typeof node !== 'object') return;
	if ('img' in node) {
		throw new Error(
			'外部リソースの取得を防ぐため、画像構文（img）は利用できません。',
		);
	}
	if ('icon' in node) {
		// flowchart の icon は pack:name の識別子のみ許可する。
		// URL・相対パス・非文字列を、取得先として解釈させない。
		const icon = node.icon;
		if (
			typeof icon !== 'string' ||
			!/^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(icon) ||
			/^(?:https?|ftp|file|data|blob|javascript):/i.test(icon)
		) {
			throw new Error(
				'外部リソースの取得を防ぐため、アイコン（icon）にURLは指定できません。',
			);
		}
	}
}

/** 正規化の前後それぞれに適用する、拡張ノードの画像検査。 */
async function assertNoImagesInMermaidSource(code: string): Promise<void> {
	// Mermaid同様、行頭の %% だけを除去し、%%{ ディレクティブは残す。
	// 空行をまたぐ \s* の再探索を避け、コメント除去も線形時間にする。
	const source = code.replace(/^[^\S\r\n\u2028\u2029]*%%(?!{)[^\n]+\n?/gm, '');
	let metadataStart = -1;
	let quoted = false;
	let yamlModule: typeof import('js-yaml') | undefined;
	for (let index = 0; index < source.length; index++) {
		const char = source[index];
		// 通常ラベルや引用符内も含め、どの位置の @{ も検査する。
		// 入れ子は解釈が曖昧なため拒否し、同じ末尾を繰り返し探索しない。
		if (char === '@' && source[index + 1] === '{') {
			if (metadataStart !== -1) {
				throw new Error('拡張ノードの構文を確認してください。');
			}
			metadataStart = index + 2;
			quoted = false;
			index++;
			continue;
		}
		if (metadataStart === -1) continue;
		// Mermaidの拡張ノードと同様、二重引用符内の } は終端にしない。
		if (char === '"') quoted = !quoted;
		if (char !== '}' || quoted) continue;
		const metadata = source.slice(metadataStart, index);
		metadataStart = -1;
		// Mermaidのlexerは引用ラベル内の改行を <br/> に正規化する。
		const normalized = metadata.replace(/"[^"]*"/g, (quoted) =>
			quoted.replace(/\n\s*/g, '<br/>'),
		);
		// Mermaidと同じJSON_SCHEMAで、引用キーやエスケープも解釈する。
		const yaml = normalized.includes('\n')
			? `${normalized}\n`
			: `{\n${normalized}\n}`;
		// Mermaidと同じく描画前に遅延ロードし、初期バンドルへ含めない。
		yamlModule ??= await import('js-yaml');
		let node: unknown;
		try {
			node = yamlModule.load(yaml, { schema: yamlModule.JSON_SCHEMA });
		} catch {
			throw new Error('拡張ノードの構文を確認してください。');
		}
		assertNoMermaidImageMetadata(node);
	}
	if (metadataStart !== -1) {
		throw new Error('拡張ノードの構文を確認してください。');
	}
}

/** imgを含む拡張ノードは、描画中にImage.srcへ渡されるため事前に拒否する。 */
export async function assertMermaidNoExternalImages(
	code: string,
): Promise<void> {
	await assertNoImagesInMermaidSource(code);
	// v12 までの cleanupText は、コメント除去・構文解析より前に適用された。
	// 正規化で現れる画像も、逆に隠れる画像も許可しない。
	const normalized = normalizeMermaidText(code);
	if (normalized !== code) await assertNoImagesInMermaidSource(normalized);
	// F10: @ と { の間などのディレクティブを除去すると画像構文が現れる。
	// cleanupText → frontmatter除去 → directive除去 → コメント除去の順序を守る。
	// title内の未閉鎖 %%{ により本文の検査が消えることを防ぐ（F11）。
	const withoutDirectives = normalized
		.replace(MERMAID_FRONTMATTER_REGEX, '')
		.replace(MERMAID_DIRECTIVE_REGEX, '');
	if (withoutDirectives !== normalized) {
		await assertNoImagesInMermaidSource(withoutDirectives);
	}
}

const IMAGE_CHECK_FAILED = '図の画像検査に失敗したため、描画を中止しました。';

/**
 * 描画と同じ前処理・parser を通った図の中身で、画像を拒否する。
 * flowchart / sequence の中身を取得できない場合は描画を許可しない。
 */
export function assertMermaidModelNoExternalImages(
	diagramType: string,
	model: unknown,
): void {
	const { vertices, participants } = (model ?? {}) as {
		vertices?: unknown;
		participants?: unknown;
	};
	// swimlaneもflowchartと同じ中身を持つ。図種名で対象を限定しない（F11）。
	if (vertices !== undefined || diagramType.startsWith('flowchart')) {
		if (!Array.isArray(vertices)) throw new Error(IMAGE_CHECK_FAILED);
		for (const vertex of vertices) {
			if (!vertex) throw new Error(IMAGE_CHECK_FAILED);
			assertNoMermaidImageMetadata(vertex);
		}
	}
	if (diagramType === 'sequence') {
		if (!Array.isArray(participants)) throw new Error(IMAGE_CHECK_FAILED);
		for (const participant of participants) {
			const icon: unknown = participant?.properties?.icon;
			if (icon === undefined) continue;
			if (typeof icon !== 'string' || !icon.trim().startsWith('@')) {
				throw new Error(
					'外部リソースの取得を防ぐため、シーケンス図のアイコン（icon）には@で始まる埋め込み識別子だけを指定してください。',
				);
			}
		}
	}
}

/**
 * 描いた図を、ページに入れる前に調べる。図の種類や書き方の抜け道によらない、最後の検査。
 * Mermaid v13 の出力で外部のファイルを読み込める要素は image だけで、文字の「<」は必ず &lt; になる。
 */
export function assertMermaidSvgNoExternalImages(svg: string): void {
	if (/<image\b(?![^>]* href="data:)/.test(svg)) {
		throw new Error('外部リソースの取得を防ぐため、画像は利用できません。');
	}
}

// v13 は、リンク付きのタスク名を、どの配色でもこの色で描く
const GANTT_LINK_COLOR = '#003163';

/** 棒の中の、リンク付きのタスク名の色。棒の色の上で読めないときだけ、黒か白に替える */
function readableLinkColor(barColor = ''): string {
	// 棒の色は、図の中でも指定できる。色の名前で読めないと困るのは、v13 の「重要」の既定の色だけ
	const bar = parseColor(barColor === 'red' ? '#f00' : barColor)?.rgb;
	// 半透明の棒は、後ろの色しだいで見え方が変わる。v12 までと同じ色のままにする
	if (!bar || (bar.alpha ?? 1) < 1) return GANTT_LINK_COLOR;
	const contrastWith = (red: number, green: number, blue: number) =>
		contrast([red, green, blue], [bar.r, bar.g, bar.b]);
	if (contrastWith(0, 49, 99) >= 4.5) return GANTT_LINK_COLOR;
	return contrastWith(255, 255, 255) > contrastWith(0, 0, 0)
		? 'white'
		: 'black';
}

/**
 * ガントチャートのタスク名のうち、配色の設定では色を変えられないものを、読める色に替える。
 * v13 は、リンク付きの名前の色を固定し、進行中の名前は棒の外でも棒の中と同じ色で描く。
 * outsideColor は、暗い背景の配色での、棒の外のほかの名前の色。明るい背景では、どちらの名前もそのまま読める
 */
function recolorGanttLabels(svg: string, outsideColor?: string): string {
	const bars = new Map<string, string>();
	for (const [, id, color] of svg.matchAll(
		/<rect class="task [^>]* data-id="([^"]*)"[^>]* fill="([^"]*)"/g,
	)) {
		bars.set(id, color);
	}
	return svg.replace(
		/(<text class="([^"]*)"[^>]* data-id="([^"]*)" fill=")[^"]*/g,
		(label, start: string, classes: string, id: string) => {
			const isLink = classes.includes('clickable');
			if (classes.includes('taskTextOutside')) {
				return outsideColor && (isLink || classes.includes('active'))
					? start + outsideColor
					: label;
			}
			return isLink ? start + readableLinkColor(bars.get(id)) : label;
		},
	);
}

/**
 * ガントチャートの右端の節目（ひし形）の名前を、ひし形の左に離す。v13 は、名前を左右のどちらに出すかと
 * その位置を、別々の幅から決める。食い違うと、右に出すはずの位置から左へ書かれて、ひし形に重なる。
 * ひし形と背景にまたがる名前は、どの色でも読めない
 */
function separateMilestoneLabels(svg: string): string {
	const lefts = new Map<string, number>();
	for (const [, id, x] of svg.matchAll(
		/<rect class="task milestone [^>]* data-id="([^"]*)"[^>]* x="([^"]*)"/g,
	)) {
		lefts.set(id, Number(x));
	}
	return svg.replace(
		/(<text class="[^"]*\btaskTextOutsideLeft [^>]* data-id="([^"]*)"[^>]* x=")([^"]*)/g,
		(label, start: string, id: string, x: string) => {
			const left = lefts.get(id);
			// 5 は、v13 が棒と名前の間に空ける幅
			return left !== undefined && Number(x) > left
				? `${start}${left - 5}`
				: label;
		},
	);
}

/**
 * C4 の境界の名前を、暗い背景の上でも読める色に替える。配色の設定（c4BoundaryColor）では、線の色も一緒に変わる。
 * 図の本文で塗った境界と、その中の境界の名前は、塗った色の上に載るので、Mermaid が選んだ色のままにする
 */
function recolorC4Boundaries(svg: string, color: string): string {
	// 塗った境界の四角の左・上・右・下。外側の境界は、その中の境界より先に描かれる
	const painted: number[][] = [];
	let isOnPaint = false;
	return svg.replace(
		/<g class="c4-boundary[^>]*><rect x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)"[^>]* fill="([^"]*)|(<text class="c4-boundary-[^>]* fill=")#444444/g,
		(tag, x, y, width, height, fill, name) => {
			if (name) return isOnPaint ? tag : name + color;
			if (fill !== 'none') painted.push([+x, +y, +x + +width, +y + +height]);
			isOnPaint = painted.some(
				([left, top, right, bottom]) =>
					left <= +x && +x < right && top <= +y && +y < bottom,
			);
			return tag;
		},
	);
}

/** 暗い背景（#171717）の上で見える、比が 3 以上の色。色合いの差が残るよう、赤・緑・青に同じ値を足す */
function visibleOnDark(color: string): string {
	const rgb = parseColor(color)?.rgb;
	if (!rgb || contrast([rgb.r, rgb.g, rgb.b], [23, 23, 23]) >= 3) return color;
	return visibleOnDark(rgbToHex({ r: rgb.r + 5, g: rgb.g + 5, b: rgb.b + 5 }));
}

/**
 * マインドマップの枝の線と、Gitグラフの線と点のうち、暗い背景に溶けて見えないものを、見える明るさにする。
 * 配色の設定（cScale0・git0 など）では、同じ色で描かれる名前の箱も一緒に変わる
 */
function brightenBranchLines(svg: string): string {
	return svg.replace(
		/<path [^>]*class="(?:arrow|edge) [^>]*>|<circle class="commit commit\d+"[^>]*>/g,
		(line) =>
			line.replace(
				/( (?:fill|stroke)=")(#[^"]*)/g,
				(_match, start: string, color: string) => start + visibleOnDark(color),
			),
	);
}

/**
 * 読み上げに使う名前のない図に、名前を付ける。図の中で名前（accTitle）を付けた図は、その名前のままにする。
 * v13 が付ける img の役割では、中の文字とリンクが読み上げに出ないので、v12 までと同じ役割に戻す
 */
function nameMermaidSvg(svg: string): string {
	return svg
		.replace(
			/^<svg (?![^>]*aria-labelledby=)/,
			'<svg aria-label="Mermaidの図" ',
		)
		.replace(/^(<svg [^>]*)role="img"/, '$1role="graphics-document document"');
}

/** 図の中で指定したテーマ。図の種類の欄（flowchart など）の指定は、全体の指定より優先される */
function findOwnTheme(
	config: MermaidConfig,
	diagramType: string,
): string | undefined {
	const type = diagramType.toLowerCase();
	// 種類の名前には、flowchart-v2・classDiagram のように、欄の名前の後ろに文字が付くものがある
	const section = Object.entries(config).find(
		([key, value]) =>
			typeof value?.theme === 'string' && type.startsWith(key.toLowerCase()),
	);
	const theme = section?.[1].theme ?? config.theme;
	// 文字列でないテーマは、Mermaid が読み飛ばす
	return typeof theme === 'string' ? theme : undefined;
}

/**
 * MermaidコードをSVG文字列としてレンダリングする
 */
export async function renderMermaidSvg(
	code: string,
	containerId: string,
	theme: 'default' | 'dark' | 'forest' | 'base' = 'default',
	themeVariables?: Record<string, string>,
	renderLimits?: { maxEdges: number; maxTextSize: number },
): Promise<{
	svg: string;
	/** 図の中でテーマを指定しているときの、そのテーマの背景色 */
	ownBackground?: string;
}> {
	if (exceedsMaxCharacters(code, MAX_INPUT_LENGTH)) {
		throw new Error(
			`入力サイズが上限（${MAX_INPUT_LENGTH.toLocaleString()}文字）を超えています。`,
		);
	}

	await assertMermaidNoExternalImages(code);
	const { default: sharedMermaid, createMathMermaid } = await import(
		'./mermaid-engine.ts'
	);
	let mermaid = sharedMermaid;

	// 大きすぎる図で画面が固まらないよう、v12 と同じ上限にする。v12 で矢印の上限（500本）が効いていたのは
	// フローチャートの仲間だけなので、ほかの種類は v13 の既定と同じ 5,000 本にする
	const limitsOf = (diagramType: string) => ({
		maxEdges: /^(?:flowchart|swimlane|agentflow)/.test(diagramType)
			? 500
			: 5_000,
		maxTextSize: 50_000,
		...renderLimits,
	});
	const own = await mermaid.parse(code).catch((error: MermaidError) =>
		explainMermaidLimit(
			error,
			// 種類で変わるのは矢印の上限だけ。文字が多すぎる図は、種類を調べることもできない
			limitsOf(error.limit === 'maxEdges' ? mermaid.detectType(code) : ''),
		),
	);
	// WebMCP の上限（文字と矢印の数）では、式を組む時間を抑えられない（64文字の図で、画面が7秒止まる）ので、
	// 文字のまま描く。v12 までの WebMCP は、フローチャートは同じで、シーケンス図の式だけを組んでいた
	if (!renderLimits && hasMath(code, own.diagramType)) {
		mermaid = await createMathMermaid();
	}
	const limits = limitsOf(own.diagramType);
	const explainLimit = (error: MermaidError) =>
		explainMermaidLimit(error, limits);

	// 図の中でテーマを指定した図は、その配色だけで描く。画面側の色も渡すと、
	// Mermaid が両方を混ぜて、背景と同じ色の文字ができる。
	const ownTheme = findOwnTheme(own.config, own.diagramType);
	const v13Theme = toV13Theme(ownTheme ?? theme);
	// 図の中で色を指定した図は、箱の色も変わりうる。こちらで選んだ文字の色は混ぜない
	const hasOwnColors = Object.keys(own.config.themeVariables ?? {}).some(
		(name) => !SIZE_OR_FONT_VARIABLE.test(name),
	);
	const isDarkMono = !ownTheme && themeVariables === MONO_THEME_VARIABLES.dark;
	const colors: Record<string, string> = {
		...GANTT_THEME_VARIABLES[v13Theme],
		...(!hasOwnColors && {
			...LABEL_THEME_VARIABLES[v13Theme],
			...(v13Theme === 'classic-dark' && DARK_SCALE_LABELS[own.diagramType]),
			c4ElementAltTextColor: '#171717',
			...(isDarkMono && DARK_MONO_TEXT),
		}),
		...(!ownTheme && themeVariables),
		// v13 のブロック図の円柱は、ふたの分の高さが足りず、文字がふたの線に重なる
		...(own.diagramType === 'block' && { cylinderPaddingY: '20' }),
	};
	const isDark = DARK_THEMES.includes(v13Theme) || isDarkMono;
	const config: InitializeConfig = {
		securityLevel: 'strict',
		theme: v13Theme as MermaidConfig['theme'],
		// 図の中の dark なども上の名前に読み替えて渡すので、図の中の指定は使わせない
		secure: ['theme'],
		themeVariables: colors,
		// v13 の既定は、角ばった線と、左右に広がるマインドマップ。v12 までの見た目に合わせる
		curve: 'basis',
		mindmap: { layout: 'dagre' },
		// v13 のER図の線は直角に曲がる。既定の間隔（80）では箱のすぐ手前で曲がり、端の印（丸や縦棒）が
		// 線から離れる
		er: { rankSpacing: 120 },
		// v12 までの C4 の図は、画面の幅で折り返した。v13 は幅を見ないので、入る数を渡す。
		// 箱1つは、余白を入れて幅316。4つは、もともとの上限
		c4: {
			...(!hasOwnColors && C4_BOX_COLORS),
			c4ShapeInRow: Math.min(
				4,
				Math.max(
					1,
					Math.floor((globalThis.screen?.availWidth ?? Infinity) / 316),
				),
			),
		},
		// 領域の境目の波は、描くたびに変わる id から形が決まる。同じ図はいつも同じ絵にして、
		// 自動修復の前後を比べられるようにする
		cynefin: { seed: 1 },
		fontFamily:
			'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif',
		// 保存した図をブラウザ以外で開いても色が出るよう、CSS の変数ではなく実際の色で書き出す
		output: { cssVariables: false },
		// 図の種類によっては、ラベルを Markdown として読むのが既定
		...(hasMisreadUnderscore(code) && { markdownAlwaysOn: false }),
		...limits,
	};

	const prepared: Prepared = await mermaid
		.prepare(code, { config })
		.catch(explainLimit);
	assertMermaidModelNoExternalImages(own.diagramType, prepared.parse.model);
	let drawnCode = removeUndrawableLabelMarkup(code, own.diagramType);
	if (drawnCode !== code) {
		// 書き換えで画像の構文が現れることもあるので、書き換えた後も同じように調べる
		await assertMermaidNoExternalImages(drawnCode);
		const rewritten = await mermaid
			.prepare(drawnCode, { config })
			.catch(() => undefined);
		if (rewritten) {
			assertMermaidModelNoExternalImages(
				own.diagramType,
				rewritten.parse.model,
			);
		} else {
			// 書き換えたせいで読めなくなった図は、タグなどが文字で出ても、書いたとおりの本文で描く
			drawnCode = code;
		}
	}
	const rendered = await mermaid
		.render(`mermaid-render-${containerId}-${Date.now()}`, drawnCode, {
			config,
			// v13 は、幅を渡さないと 1200 で組む。狭い画面で文字が小さくなりすぎないよう、v12 までと同じく
			// ページの幅で組む。ほかの図は、渡すと v12 までと違う向きに組み替わる
			availableWidth:
				own.diagramType === 'gantt'
					? globalThis.document?.body.clientWidth
					: undefined,
		})
		.catch(explainLimit);
	assertMermaidSvgNoExternalImages(rendered.svg);
	const ownBackground: string =
		prepared.config.themeVariables?.background ??
		(DARK_THEMES.includes(v13Theme) ? '#333333' : '#ffffff');
	let { svg } = rendered;
	if (rendered.diagramType === 'gantt') {
		svg = separateMilestoneLabels(
			recolorGanttLabels(svg, isDark ? colors.taskTextOutsideColor : undefined),
		);
	} else if (rendered.diagramType === 'c4' && isDarkMono && !hasOwnColors) {
		svg = recolorC4Boundaries(svg, DARK_C4_BOUNDARY_TEXT);
	} else if (
		['gitGraph', 'mindmap'].includes(rendered.diagramType) &&
		isDark &&
		!hasOwnColors &&
		// 図の中でテーマを指定した図の背景は、線の色でも決まる。深いマインドマップは、暗い線がよく見えるよう
		// 明るい背景に置かれるので、もとの線の色で選び、暗い背景に置かれる図だけを替える。
		// 画面のない所（単体テスト）では測れないので、暗い背景とみなす
		(!ownTheme ||
			!globalThis.document ||
			suitsDarkBackground(svg, ownBackground))
	) {
		svg = brightenBranchLines(svg);
	}
	svg = nameMermaidSvg(svg);
	return ownTheme ? { svg, ownBackground } : { svg };
}

// ファイルを読み込む属性と、フォームの送信先
const RESOURCE_ATTRIBUTES = new Set([
	'action',
	'background',
	'href',
	'poster',
	'src',
	'srcset',
]);
// CSS の参照。正しく閉じた url(…) は、中身（1〜3番目）を見て決める。閉じ方がおかしい url(…) と、
// 文字列だけでも外部のファイルを読み込む image-set(…)・@import は、使う図がまずないので、中を見ずに外す
const CSS_REFERENCE =
	/@import|url\([ \t\r\n]*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^ \t\r\n"'()]+))[ \t\r\n]*(?:\)|$)|url\(\s*(?:"[^"]*"?|'[^']*'?|[^)]*)\s*\)?|(?:-webkit-)?image-set\((?:[^()]|\([^()]*\))*\)?/gi;
// 開いても通信しない参照。同じファイルの中（#…）、埋め込んだSVG画像の中（%23…）、埋め込みの画像（data:…）。
// % で始まる参照は、外部のサーバーを指せない。data: に #… が付くと、Firefox は画像ではなく文書として開き、
// その中に書かれた外部のファイルも読み込むので、残さない
const LOCAL_CSS_REFERENCE = /^\s*(?:[#%]|data:[^#]*$)/i;
// 参照の中の、別の参照。前後のコメントや引用符しだいで、ブラウザが中の参照のほうを読む
const NESTED_CSS_REFERENCE = /@import|url\((?!\s*["']?%)|image-set\(/i;
// エスケープ1つ（文字列の途中の改行を消す「\」も）、またはふつうの1文字
const CSS_CHARACTER =
	/\\(?:([\da-f]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\s\S]))|[\s\S]/gi;

/** CSS の中の、外部のファイルへの参照を none に替える（@import は @none に）。ほかの部分は変えない */
export function removeExternalCssUrls(source: string): string {
	// 保存するときに消える文字（toSvgBlob）が url( の途中にあると、消えた後で参照に戻る。先に消してから探す
	const css = source.replace(INVALID_XML_CHARS, '');
	if (!/[(@]/.test(css)) return css;
	// \75rl(…) のようなエスケープも、ブラウザは url(…) と読む。
	// エスケープを1文字に直した写しで参照を探し、元の文字列の同じ場所だけを替える
	const parts: string[] = [];
	let plain = '';
	for (const [part, hex, char] of css.matchAll(CSS_CHARACTER)) {
		parts.push(part);
		const escaped = hex
			? String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10ffff))
			: char;
		// エスケープで書いた引用符やかっこは区切りにならないので、_ に替えておく
		plain += escaped ? (/[\w#:/.-]/.test(escaped) ? escaped : '_') : part;
	}
	for (const match of plain.matchAll(CSS_REFERENCE)) {
		const target = match[1] ?? match[2] ?? match[3] ?? '';
		if (
			LOCAL_CSS_REFERENCE.test(target) &&
			!NESTED_CSS_REFERENCE.test(target)
		) {
			continue;
		}
		parts.fill('', match.index, match.index + match[0].length);
		// 知らない名前の規則は、ブラウザが丸ごと無視する
		parts[match.index] = match[0].startsWith('@') ? '@none' : 'none';
	}
	return parts.join('');
}

/** ファイルを開いても通信せず、保存しても指す先が変わらない参照か */
function isKeptReference(tag: string, name: string, value: string): boolean {
	// リンクは、押すまで通信しない。ただし、保存のときに消える文字が「:」より前にあると、
	// 画面では無効なリンクが、消えた後で javascript: などのリンクに変わる
	if (tag === 'a' && name === 'href') {
		return value.split(':')[0].search(INVALID_XML_CHARS) === -1;
	}
	// srcset は、複数の参照を並べて書ける
	if (name === 'srcset') return false;
	// 動画と音声は、埋め込み（data:）でも、中身が再生リストだと、外部のファイルを読み込むブラウザがありうる。
	// 画面ではCSPが止めていて再生できないので、外しても見え方は変わらない
	if (name === 'src' && ['audio', 'source', 'video'].includes(tag)) {
		return false;
	}
	// 同じファイルの中の参照（#…）と、埋め込みの画像
	return /^\s*(?:#|data:)/i.test(value);
}

function removeExternalReferences(element: Element): void {
	if (element.localName === 'style') {
		element.textContent = removeExternalCssUrls(element.textContent ?? '');
	}
	for (const attribute of [...element.attributes]) {
		const { value } = attribute;
		// xlink:href も href として扱う
		const name = attribute.name.replace(/^.*:/, '');
		if (!RESOURCE_ATTRIBUTES.has(name)) {
			attribute.value = removeExternalCssUrls(value);
		} else if (!isKeptReference(element.localName, name, value)) {
			element.removeAttributeNode(attribute);
		}
	}
}

/**
 * プレビュー中の図を、ファイルとして開けるSVG文字列にする。
 * 画面ではCSPが外部の画像などを止めるが、保存したファイルにはCSPが付かないので、参照を取り除く。
 * v13 が描く図に、取り除く参照は見つかっていない。assertMermaidSvgNoExternalImages と二重の守りとして残す。
 * background を渡すと、図の後ろをその色で塗る。CSS の背景を読まないソフトでも見えるよう、四角形で入れる。
 */
export function serializeMermaidSvg(
	svgElement: SVGSVGElement,
	background?: string,
): string {
	const saved = svgElement.cloneNode(true) as SVGSVGElement;
	// template の中身は、画面に出ず querySelectorAll でも見つからないのに、ファイルには書き出される
	for (const template of saved.querySelectorAll('template')) template.remove();
	for (const element of [saved, ...saved.querySelectorAll('*')]) {
		removeExternalReferences(element);
	}
	if (background) {
		const { x, y, width, height } = svgElement.viewBox.baseVal;
		const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
		for (const [name, value] of Object.entries({ x, y, width, height })) {
			rect.setAttribute(name, String(value));
		}
		rect.setAttribute('fill', background);
		// 読み上げに使う題と説明は、先頭に置く決まりなので、その後ろに入れる
		saved.insertBefore(rect, saved.querySelector(':scope > :not(title, desc)'));
	}
	return new XMLSerializer().serializeToString(saved);
}

/**
 * プレビュー中の図をPNGにする。
 * 大きさは図そのもの（viewBox）から決め、プレビューの拡大率や表示・非表示に左右されないようにする。
 */
export function mermaidSvgToPng(
	svgElement: SVGSVGElement,
	background: string,
): Promise<Blob> {
	const { width, height } = svgElement.viewBox.baseVal;
	// Mermaidの出力は width="100%" で高さの指定がなく、そのままでは画像としての大きさが決まらない
	const sized = svgElement.cloneNode(true) as SVGSVGElement;
	sized.setAttribute('width', String(width));
	sized.setAttribute('height', String(height));
	return svgToPngBlob(serializeMermaidSvg(sized), {
		width,
		height,
		scale: 2,
		background,
	});
}
