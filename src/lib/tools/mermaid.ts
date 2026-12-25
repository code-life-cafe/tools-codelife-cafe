import type { MermaidConfig } from 'mermaid';
import { exceedsMaxCharacters } from '../string-length.ts';
import { INVALID_XML_CHARS, svgToPngBlob } from '../svg-export.ts';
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
	},
} as const;

// 「ダーク」の、週末などの帯。Mermaid 12.4.1 の色（#9f9558）では、その上に出たタスク名（lightgrey）が読めない。
// 色合いを変えずに、名前との比が 4.5 になる暗さまで下げる。
const DARK_THEME_VARIABLES = { excludeBkgColor: '#3b3821' };

// Mermaid 12.4.1 は、ガントチャートの棒の外に出たタスク名でも、リンク付き（濃い紺）と「ダーク」の進行中のものには、
// 棒の中と同じ色を使う。暗い背景では読めないので、棒の外のほかの名前と同じ色にする。棒の中の色は変えない。
const outsideTaskCss = (kind: string, color: string) =>
	`.taskTextOutsideLeft${kind}, .taskTextOutsideRight${kind} { fill: ${color} !important; }`;

/** 配色の設定。暗い背景では読めない、ガントチャートの色を補う。own は、図の中で指定した色 */
function themeConfig(
	theme: MermaidConfig['theme'],
	themeVariables?: Record<string, string>,
	own?: MermaidConfig['themeVariables'],
): MermaidConfig {
	const isDark = theme === 'dark';
	const outsideColor = isDark
		? 'lightgrey'
		: themeVariables === MONO_THEME_VARIABLES.dark
			? MONO_THEME_VARIABLES.dark.textColor
			: undefined;
	const themeCSS = [
		isDark && outsideTaskCss('[class*="active"]:not(.clickable)', 'lightgrey'),
		// 図の中でリンクの色を指定した図は、その色のまま描く
		outsideColor &&
			!own?.taskTextClickableColor &&
			outsideTaskCss('.clickable', outsideColor),
	]
		.filter(Boolean)
		.join('\n');
	return {
		theme,
		themeVariables: {
			...(isDark && DARK_THEME_VARIABLES),
			...themeVariables,
			...own,
		},
		themeCSS: themeCSS || undefined,
	};
}

/** Mermaid 11.17.2 の src/preprocess.ts の cleanupText と同じ順序で正規化する。 */
function normalizeMermaidText(code: string): string {
	return code
		.replace(/\r\n?/g, '\n')
		.replace(
			/<(\w+)([^>]*)>/g,
			(_match, tag: string, attributes: string) =>
				`<${tag}${attributes.replace(/="([^"]*)"/g, "='$1'")}>`,
		);
}

// Mermaid 11.17.2: chunk-DU6HZSFF.mjs の directiveRegex と同一。
// removeDirectives は行頭に限定せず、複数行も含め global に除去する。
const MERMAID_DIRECTIVE_REGEX =
	/%{2}{\s*(?:(\w+)\s*:|(\w+))\s*(?:(\w+)|((?:(?!}%{2}).|\r?\n)*))?\s*(?:}%{2})?/gi;
// 同版のfrontMatterRegex。ディレクティブより先に除去する。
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
	// cleanupText はコメント除去・構文解析より前に適用される。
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

/**
 * CSPに加え、描画と同じ前処理・parser が生成したDBで画像を事前拒否する。
 * 未対応の図種/API は文字列検査へ戻す。不正な構文は同検査で拒否する。
 * flowchart / sequence の必要なDBを取得できない場合は描画を許可しない。
 */
export async function assertMermaidDiagramNoExternalImages(
	code: string,
	diagram?: { type: string; db: unknown },
): Promise<void> {
	const db = diagram?.db;
	if (db && typeof db === 'object' && 'getVertices' in db) {
		// swimlaneもFlowDBを使う。図種名で対象を限定しない（F11）。
		if (typeof db.getVertices !== 'function') {
			throw new Error('図の画像検査に失敗したため、描画を中止しました。');
		}
		const vertices: unknown = db.getVertices();
		if (!(vertices instanceof Map)) {
			throw new Error('図の画像検査に失敗したため、描画を中止しました。');
		}
		for (const vertex of vertices.values()) {
			if (!vertex || typeof vertex !== 'object') {
				throw new Error('図の画像検査に失敗したため、描画を中止しました。');
			}
			assertNoMermaidImageMetadata(vertex);
		}
	} else if (diagram?.type.startsWith('flowchart')) {
		throw new Error('図の画像検査に失敗したため、描画を中止しました。');
	} else {
		await assertMermaidNoExternalImages(code);
	}

	if (diagram?.type === 'sequence') {
		if (
			!db ||
			typeof db !== 'object' ||
			!('getActors' in db) ||
			typeof db.getActors !== 'function'
		) {
			throw new Error('図の画像検査に失敗したため、描画を中止しました。');
		}
		const actors: unknown = db.getActors();
		if (!(actors instanceof Map)) {
			throw new Error('図の画像検査に失敗したため、描画を中止しました。');
		}
		for (const actor of actors.values()) {
			const properties: unknown = actor?.properties;
			if (
				!properties ||
				typeof properties !== 'object' ||
				!('icon' in properties)
			)
				continue;
			// Mermaidはtrim後の先頭@だけを埋め込み画像として扱い、他はdrawImageへ渡す（F12）。
			if (
				typeof properties.icon !== 'string' ||
				!properties.icon.trim().startsWith('@')
			) {
				throw new Error(
					'外部リソースの取得を防ぐため、シーケンス図のアイコン（icon）には@で始まる埋め込み識別子だけを指定してください。',
				);
			}
		}
	}
}

/** 図の中で指定したテーマ。図の種類の欄（flowchart など）の指定は、全体の指定より優先される */
function findOwnTheme(
	config: MermaidConfig,
	diagramType: string,
): MermaidConfig['theme'] {
	const type = diagramType.toLowerCase();
	// 種類の名前には、flowchart-v2・classDiagram のように、欄の名前の後ろに文字が付くものがある
	const section = Object.entries(config).find(
		([key, value]) => value?.theme && type.startsWith(key.toLowerCase()),
	);
	return section?.[1].theme ?? config.theme;
}

// Mermaid の設定と図種ごとの DB は共有される。初期化・解析・検査・描画を
// 一続きで直列化し、別リクエストの設定/DB で判定してしまう競合を防ぐ。
let mermaidRenderQueue: Promise<unknown> = Promise.resolve();

/**
 * MermaidコードをSVG文字列としてレンダリングする
 */
export async function renderMermaidSvg(
	code: string,
	containerId: string,
	theme: 'default' | 'dark' | 'forest' | 'base' = 'default',
	themeVariables?: Record<string, string>,
	renderLimits?: {
		maxEdges: number;
		maxTextSize: number;
		htmlLabels?: boolean;
	},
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
	const mermaidModule = await import('mermaid');
	const mermaid = mermaidModule.default;

	const rendering = mermaidRenderQueue.then(async () => {
		// 図の設定（テーマの色など）が不正で描画に失敗すると、その設定が Mermaid に残り、
		// 次の initialize も同じ理由で失敗する。前の図の設定を捨ててから始める。
		mermaid.mermaidAPI.reset();
		const siteConfig: MermaidConfig = {
			startOnLoad: false,
			securityLevel: 'strict',
			// Mermaid v12 は既定を ELK レイアウト・neo 外観に変えた。
			// 既存の図の見た目と初回描画の転送量（ELK chunk）を保つため、v11 と同じ既定を明示する。
			// 図ごとの frontmatter / init で layout・look を指定した場合はそちらが優先される。
			layout: 'dagre',
			look: 'classic',
			// 角の丸い箱などの輪郭は、乱数で描かれる。同じ図はいつも同じ絵にして、自動修復の前後を比べられるようにする
			handDrawnSeed: 1,
			...themeConfig(theme, themeVariables),
			...renderLimits,
			fontFamily:
				'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif',
		};
		mermaid.initialize(siteConfig);

		// parse と render は同じ processAndSetConfigs を通る。
		// getDiagramFromText 単独では directive/frontmatter の設定を適用しない。
		const { config, diagramType } = await mermaid.parse(code);
		// 図の中でテーマを指定した図は、その配色だけで描く。画面側の色も渡すと、
		// Mermaid が両方を混ぜて、背景と同じ色の文字ができる。
		const ownTheme = findOwnTheme(config, diagramType);
		let ownBackground: string | undefined;
		if (ownTheme) {
			mermaid.initialize({
				...siteConfig,
				...themeConfig(ownTheme, undefined, config.themeVariables),
			});
			ownBackground = mermaid.mermaidAPI.getConfig().themeVariables.background;
		} else if (config.themeVariables?.taskTextClickableColor) {
			// 図の中の色を themeVariables にも足すと、そこから計算し直されて、ほかの色も変わる
			const { themeCSS } = themeConfig(
				theme,
				themeVariables,
				config.themeVariables,
			);
			mermaid.initialize({ ...siteConfig, themeCSS });
		}
		const diagram =
			typeof mermaid.mermaidAPI?.getDiagramFromText === 'function'
				? await mermaid.mermaidAPI.getDiagramFromText(code)
				: undefined;
		// 元の code を渡すことで render と同じ preprocessDiagram →
		// Diagram.fromText（encodeEntities・parser）を通った DB を検査する。
		await assertMermaidDiagramNoExternalImages(code, diagram);

		const renderId = `mermaid-render-${containerId}-${Date.now()}`;
		try {
			const { svg } = await mermaid.render(renderId, code);
			return ownBackground === undefined ? { svg } : { svg, ownBackground };
		} catch (error) {
			// 失敗すると、Mermaid は作業用の要素とエラー図を、ページの下に残す。エラーの文は枠に出すので取り除く
			document.getElementById(`d${renderId}`)?.remove();
			throw error;
		}
	});
	// 拒否された図が後続の正常な描画を止めないよう、待機列だけを回復する。
	mermaidRenderQueue = rendering.catch(() => undefined);
	return rendering;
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
 * renderMermaidSvg の戻り値はHTMLの表記（<br> など）を含み、そのまま保存するとXMLとして壊れる。
 * 画面ではCSPが外部の画像などを止めるが、保存したファイルにはCSPが付かないので、参照を取り除く。
 */
export function serializeMermaidSvg(svgElement: SVGSVGElement): string {
	const saved = svgElement.cloneNode(true) as SVGSVGElement;
	// template の中身は、画面に出ず querySelectorAll でも見つからないのに、ファイルには書き出される
	for (const template of saved.querySelectorAll('template')) template.remove();
	for (const element of [saved, ...saved.querySelectorAll('*')]) {
		removeExternalReferences(element);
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
	// viewBox を持たない図（info）は、SVGの既定の大きさ 300×150 で保存する
	const viewBox = svgElement.viewBox.baseVal;
	const width = viewBox?.width || 300;
	const height = viewBox?.height || 150;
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
