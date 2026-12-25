import { exceedsMaxCharacters } from '../string-length.ts';
/**
 * Mermaidコード内の修正履歴
 */
export interface RepairChange {
	lineNumber: number;
	rule: string;
	description: string;
	original: string;
	fixed: string;
}

/**
 * 自動修復結果
 */
export interface MermaidRepairResult {
	originalCode: string;
	repairedCode: string;
	isModified: boolean;
	changes: RepairChange[];
	/** 入力が上限を超えた等で修復を実行しなかった場合の理由 */
	error?: string;
}

/** 修復を受け付ける入力の最大文字数（超える入力は修復せずそのまま返す） */
export const MAX_REPAIR_INPUT_LENGTH = 100_000;

/**
 * サポートするMermaidダイアグラム宣言の先頭パターン
 */
const DIAGRAM_HEADER_REGEX =
	/^(?:(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)\b|sequenceDiagram\b|classDiagram(?:-v2)?\b|stateDiagram(?:-v2)?\b|erDiagram\b|gantt\b|pie(?:\s+title)?\b|gitGraph\b|mindmap\b|quadrantChart\b|timeline\b|C4(?:Context|Container|Component|Dynamic|Deployment)\b|sankey-beta\b|kanban\b|architecture-beta\b|block-beta\b|packet-beta\b|requirementDiagram\b)/i;

// 宣言だけの行で見分ける種類。journey や block は会話文にも出てくる語なので、
// 行の途中まででは決めず、見出しの「Architecture」とも区別する（Mermaid の宣言は、大文字と小文字を分ける）
const BARE_HEADER_REGEX =
	/^(?:flowchart(?:-elk)?|graph|agentflow|swimlane|journey|xychart|sankey|packet|block|architecture|radar|treemap|treeView|ishikawa|venn|eventmodeling|usecase|wardley|cynefin|railroad(?:-(?:ebnf|abnf|peg))?)(?:-beta)?(?:\s+(?:TB|TD|BT|RL|LR|horizontal|vertical))?\s*;?$/;

/** Mermaidが解釈するfrontmatterのトップレベルキー */
const FRONTMATTER_KEY_REGEX =
	/^(?:"(?:title|config|displayMode)"|'(?:title|config|displayMode)'|title|config|displayMode)\s*:(?:\s|$)/;

/**
 * `---` で囲まれたブロックが、Mermaidのfrontmatterとして保持してよいか判定する。
 * 会話文の区切り線と区別するため、先頭の字下げ位置にある行はすべてMermaidのキー
 * （title / config / displayMode）であること、それより深い字下げ行は値の続きとして許容する。
 * キー行・コメント行・空行以外の字下げなし行（会話文など）が含まれる場合は保持しない。
 */
function isMermaidFrontmatterBody(body: string[]): boolean {
	const content = body.filter((l) => l.trim() !== '' && !/^\s*#/.test(l));
	if (content.length === 0) return false;
	const indentOf = (l: string) => l.length - l.trimStart().length;
	const baseIndent = indentOf(content[0]);
	let hasKey = false;
	for (const line of content) {
		const indent = indentOf(line);
		if (indent < baseIndent) return false;
		if (indent > baseIndent) continue;
		if (!FRONTMATTER_KEY_REGEX.test(line.trimStart())) return false;
		hasKey = true;
	}
	return hasKey;
}

/**
 * 図の種類を宣言する行のindexを返す。なければ -1。
 * frontmatter の config には、図の種類と同じ名前の欄（gantt: など）を書けるので、中を読み飛ばす。
 */
function findDiagramHeader(lines: string[]): number {
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (DIAGRAM_HEADER_REGEX.test(line) || BARE_HEADER_REGEX.test(line)) {
			return i;
		}
		if (line !== '---') continue;
		let end = i + 1;
		while (end < lines.length && lines[end].trim() !== '---') end++;
		if (
			end < lines.length &&
			isMermaidFrontmatterBody(lines.slice(i + 1, end))
		) {
			i = end;
		}
	}
	return -1;
}

/**
 * ダイアグラム宣言の直前にあるYAML frontmatter（--- ... ---）の開始行indexを返す。
 * 宣言行(headerIndex)の直前が閉じ `---` で、それより上に開き `---` がある場合のみ該当。
 */
function findFrontmatterStart(lines: string[], headerIndex: number): number {
	let end = headerIndex - 1;
	// 宣言との間の空行・Mermaidコメント(%%)は読み飛ばす
	while (end >= 0 && /^(?:%%.*)?$/.test(lines[end].trim())) end--;
	if (end < 1 || lines[end].trim() !== '---') return -1;
	for (let start = end - 1; start >= 0; start--) {
		if (lines[start].trim() === '---') {
			return isMermaidFrontmatterBody(lines.slice(start + 1, end)) ? start : -1;
		}
	}
	return -1;
}

// Mermaid が設定として読み飛ばす範囲（mermaid の directiveRegex と同じ書き方）
const DIRECTIVE_REGEX =
	/%%\{\s*(?:\w+\s*:|\w+)\s*(?:\w+|(?:(?!\}%%).|\r?\n)*)?\s*(?:\}%%)?/g;

/** Mermaid が、設定（%%{init: …}%%）・コメント・空行として読み飛ばす範囲か */
function isSkippedByMermaid(text: string): boolean {
	// 閉じていない設定は、続く図の行まで設定として読まれる
	const directives = `${text}\nflowchart`.match(DIRECTIVE_REGEX) ?? [];
	if (directives.some((directive) => !directive.endsWith('}%%'))) return false;
	return (
		text
			// 「%%」だけの行は、修復で空行にする。設定を除いて「%%」だけが残る行は、直せない
			.replace(/^[^\S\r\n\u2028\u2029]*%%$/gm, '')
			.replace(DIRECTIVE_REGEX, '')
			.split('\n')
			.every((line) => /^\s*(?:%%[^{]|$)/.test(line))
	);
}

/**
 * 図の開始行indexを返す。宣言(headerIndex)の前に続く設定・コメント・frontmatterは、
 * 会話文ではなく図の一部とみなす。Mermaid が読み飛ばせない書き方は、残すと図を描けなくなるので含めない。
 */
function findDiagramStart(lines: string[], headerIndex: number): number {
	let start = headerIndex;
	for (let i = headerIndex - 1; i >= 0; i--) {
		if (lines[i].trim() === '') continue;
		if (!isSkippedByMermaid(lines[i])) {
			// 設定は複数行に分けて書けるので、終わりの行から始まりの %%{ まで戻る
			const end = i;
			while (i > 0 && !lines[i].trimStart().startsWith('%%{')) i--;
			if (!isSkippedByMermaid(lines.slice(i, end + 1).join('\n'))) break;
		}
		start = i;
	}
	const frontmatterStart = findFrontmatterStart(lines, start);
	return frontmatterStart >= 0 ? frontmatterStart : start;
}

/** 図の行にはなく、説明の文にだけある書き方。見出しと箇条書きは、文と並んでいるときだけ説明とみなす */
const SENTENCE = /。[）」』)]*$/;
const NOTE_MARK = /^(?:#+\s|\*\*|[-*・※]\s?|\d+[.)．]\s)|[:：]$/;
/** 説明の文にはなく、図の行にだけある書き方。「確認する。 → 完了する。」と「A（確認する。）」は、箱の文字 */
const DIAGRAM_SYNTAX =
	/--|==|-\.|~~~|[[\]{}|";]|:::|^%%|^acc(?:Title|Descr)|ー[>＞]|。\s*→|^\w+\s*[(（].*[)）]$/;

/**
 * フローチャートの後ろに、空行をはさんで付いた説明の文を探す。
 * 「。」で終わる行は、引用符やかっこがなければ、Mermaid では構文エラーになる。
 */
function findClosingText(lines: string[]): {
	/** 始めの行。説明の文がなければ、行の数 */
	start: number;
	/** 取り除いてよいか。図の行と見分けられない文は、消さない */
	isCertain: boolean;
} {
	const header = findDiagramHeader(lines);
	let start = lines.length;
	let hasSentence = false;
	if (!/^\s*(?:flowchart|graph)\b/i.test(lines[header] ?? '')) {
		return { start, isCertain: false };
	}
	for (let i = lines.length - 1; i > header; i--) {
		const line = lines[i].trim();
		if (line === '') {
			if (hasSentence) start = i;
			continue;
		}
		const isMarked = NOTE_MARK.test(line);
		const isSentence =
			SENTENCE.test(line) && (isMarked || !/^\s/.test(lines[i]));
		if (DIAGRAM_SYNTAX.test(line) || !(isMarked || isSentence)) break;
		hasSentence ||= isSentence;
	}
	const body = lines.slice(header + 1, start).filter((line) => line.trim());
	const isFlat = body.some((line) => /^(?!%%)\S/.test(line));
	// 字下げのない図の後ろの → のある文と、図に出てくる名前で始まる「受付 → 確認する。」「受付（確認する。）」は、図の行かもしれない
	const closing = lines.slice(start).map((line) => line.trim());
	const names = new Set(
		closing.flatMap((line) =>
			[/^([^\s、。→]+)\s*→/, /^([^\s、。(（]+)\s*[(（].*[)）]$/].flatMap(
				(pattern) => pattern.exec(line)?.[1] ?? [],
			),
		),
	);
	const isAmbiguous =
		(isFlat && closing.some((line) => line.includes('→'))) ||
		// 説明の文にしては多すぎる
		names.size > 100 ||
		[...names].some((name) => body.some((line) => line.includes(name)));
	return {
		start,
		isCertain: start < lines.length && body.length > 0 && !isAmbiguous,
	};
}

/**
 * AIが出力したMarkdownコードフェンスや前後の会話テキストを検出し、
 * 純粋なMermaidコードブロックを抽出する
 */
export function extractMermaidCode(
	rawText: string,
	/** true なら、図の後ろの説明の文も外す。図の行かもしれないので、外さないと描けないときだけ使う */
	dropsClosingText = false,
): {
	code: string;
	extracted: boolean;
	fenceRemoved: boolean;
} {
	const trimmed = rawText.trim();
	let code = trimmed;
	let fenceRemoved = false;
	let extracted = false;

	// 1. ```mermaid ... ``` を優先探索（複数コードブロックがあってもmermaid指定を優先）
	const mermaidFenceMatch = /```mermaid\s*([\s\S]*?)```/i.exec(code);
	if (mermaidFenceMatch?.[1]) {
		code = mermaidFenceMatch[1].trim();
		fenceRemoved = true;
		extracted = true;
	} else {
		// mermaid指定がない場合、ダイアグラム宣言を含む ``` ... ``` を探索
		const allFencesRegex = /```(?:[a-zA-Z0-9_-]+)?\s*([\s\S]*?)```/gi;
		let fenceMatch: RegExpExecArray | null = allFencesRegex.exec(code);
		while (fenceMatch !== null) {
			const candidate = fenceMatch[1].trim();
			const candidateLines = candidate.split(/\r?\n/);
			const headerIndex = findDiagramHeader(candidateLines);
			if (
				headerIndex >= 0 &&
				findDiagramStart(candidateLines, headerIndex) === 0
			) {
				code = candidate;
				fenceRemoved = true;
				extracted = true;
				break;
			}
			fenceMatch = allFencesRegex.exec(code);
		}

		if (!extracted) {
			// 先頭の ```mermaid や ``` のみの除去
			if (/^```(?:mermaid)?\s*/i.test(code)) {
				code = code.replace(/^```(?:mermaid)?\s*/i, '');
				fenceRemoved = true;
			}
			if (/```\s*$/.test(code)) {
				code = code.replace(/```\s*$/, '');
				fenceRemoved = true;
			}
		}
	}

	// 2. 前後の会話テキストのトリム（厳格なMermaid宣言行で検出）
	const lines = code.split(/\r?\n/);
	const diagramStart = findDiagramStart(lines, findDiagramHeader(lines));
	if (diagramStart > 0) {
		lines.splice(0, diagramStart);
		extracted = true;
	}

	// 末尾の会話文（典型的なAIの挨拶・確認文）をトリム
	while (lines.length > 1) {
		const lastLine = lines[lines.length - 1].trim();
		if (!lastLine) {
			lines.pop();
			continue;
		}
		if (
			/^(?:以上(?:です|となります|でございます)?|ご確認(?:ください|よろしく|お願い)|いかがでしょうか)[。！!]*$/i.test(
				lastLine,
			)
		) {
			lines.pop();
			extracted = true;
			continue;
		}
		break;
	}
	const closingText = findClosingText(lines);
	if (closingText.isCertain && dropsClosingText) {
		lines.splice(closingText.start);
		extracted = true;
	}

	return {
		code: lines.join('\n').trim(),
		extracted,
		fenceRemoved,
	};
}

// 語の区切りにある、対の二重引用符。文字にはさまれた引用符（彼は“はい”と言う、“春”（仮））は本文とみなす
const DOUBLE_QUOTED =
	/(?<![\p{L}\p{N}）］｝」])(?:"[^"]*"|["“”][^"“”]*["“”])(?![\p{L}\p{N}（［｛「])/gu;

/**
 * スマートクォート（“” ‘’）を標準のクォート（" '）に置換する
 */
export function normalizeSmartQuotes(
	line: string,
	/** 図の種類の宣言 */
	header = '',
): string {
	// 引用符が文字の一部にならない図では、「顧客“1”」のように文字に付いていても囲み
	const quotes = /^(?:classDiagram|gitGraph)/i.test(header)
		? /"[^"]*"|[“”]/g
		: DOUBLE_QUOTED;
	return line
		.replace(quotes, (quoted) =>
			quoted.length === 1 ? '"' : `"${quoted.slice(1, -1)}"`,
		)
		.replace(/[‘’]/g, "'");
}

const LABEL_PAIRS: Record<string, string> = {
	'[': ']',
	'(': ')',
	'{': '}',
	'|': '|',
};

/** 箱や線の文字の始めに、同じ行で閉じていない引用符（A[“1行目）があるか */
function hasUnclosedQuote(text: string): boolean {
	const quotes = [...text.matchAll(/["“”]/g)];
	const at = quotes.at(-1)?.index;
	if (at === undefined || quotes.length % 2 === 0) return false;
	const before = text.slice(0, at).trimEnd();
	const after = text.slice(at + 1);
	if (/(?:--|==|-\.)$/.test(before)) return !/--|==|\.-/.test(after);
	const open = before.slice(-1);
	const close = LABEL_PAIRS[open];
	if (!close) return false;
	// 「A[“受付(窓口)」の () は文字の一部。箱が同じ行で終わるなら、引用符の閉じ忘れ
	let depth = 1;
	for (const char of after) {
		if (char === close) depth--;
		else if (char === open) depth++;
		if (depth === 0) return false;
	}
	return true;
}

/** 図の記号ではない行（コメントと、読み上げ用の題名・説明）を true にする */
function markNotes(lines: string[]): boolean[] {
	let inDescription = false;
	return lines.map((line) => {
		inDescription ||= /^[ \t]*accDescr\s*\{/.test(line);
		const isNote =
			inDescription ||
			/^\s*%%(?!\{)|^[ \t]*acc(?:Title|Descr)\s*[:：]/.test(line);
		inDescription &&= !line.includes('}');
		return isNote;
	});
}

/** 最初に変わった所が、つないだ行（下の joinQuotedLines）の何行目か。0 から数える */
function findChangedLine(before: string, after: string): number {
	let at = 0;
	while (at < before.length && before[at] === after[at]) at++;
	return before.slice(0, at).split('\n').length - 1;
}

/** 引用符の中で改行した文字（A["1行目 ⏎ 2行目"]）の行を、1行につなぐ */
function joinQuotedLines(lines: string[]): string[] {
	const notes = markNotes(lines);
	const groups: string[][] = [];
	/** 最後の組の中で、閉じていない引用符のある行の番号。なければ -1 */
	let openedAt = -1;
	for (const [i, line] of lines.entries()) {
		if (openedAt < 0) groups.push([]);
		const group = groups[groups.length - 1];
		group.push(line);
		if (notes[i]) continue;
		const close = openedAt < 0 ? -1 : line.search(/["“”]/);
		if (openedAt >= 0 && close < 0) continue;
		openedAt = hasUnclosedQuote(line.slice(close + 1)) ? group.length - 1 : -1;
	}
	// 最後まで閉じなければ、引用符の閉じ忘れ
	const unquoted =
		openedAt < 0 ? [] : groups[groups.length - 1].splice(openedAt + 1);
	return [...groups.map((group) => group.join('\n')), ...unquoted];
}

/**
 * `A -- text --> B` 形式のエッジラベル本文を protect で置換する。
 * 以前の正規表現
 *   (?<![-=.>])((?:--|==|-\.)\s+)([^\n]*?)(\s+)(?=<終端コネクタ>)
 * と同じ結果を、単一パスで返す。未対応の開始 `--` ごとに後続を再走査すると
 * 二乗時間になるため、終端コネクタ位置を先に1回だけ収集し、開始位置の
 * 単調増加に合わせて cursor で消費する。
 *   終端コネクタ: -{2,}[>xo]? / ={2,}[>xo]? / -?\.+->[xo]? / \.- / → / ー+[>＞]
 */
export function protectDashedEdgeLabels(
	s: string,
	protect: (label: string) => string,
): string {
	const n = s.length;
	const isWs = (i: number): boolean => /\s/.test(s[i]);

	// '.' / 'ー' の連続の直後が "->" / ">＞" かを後ろから1回で求める（連続長に依存しない）
	const dotOk = new Uint8Array(n + 1);
	const dashOk = new Uint8Array(n + 1);
	for (let i = n - 1; i >= 0; i--) {
		if (s[i] === '.') {
			dotOk[i] =
				s[i + 1] === '.' ? dotOk[i + 1] : s.startsWith('->', i + 1) ? 1 : 0;
		} else if (s[i] === 'ー') {
			dashOk[i] =
				s[i + 1] === 'ー'
					? dashOk[i + 1]
					: s[i + 1] === '>' || s[i + 1] === '＞'
						? 1
						: 0;
		}
	}
	const isConnector = (c: number): boolean => {
		switch (s[c]) {
			case '-':
				return s[c + 1] === '-' || (s[c + 1] === '.' && dotOk[c + 1] === 1);
			case '=':
				return s[c + 1] === '=';
			case '.':
				return dotOk[c] === 1 || s[c + 1] === '-';
			case '→':
				return true;
			case 'ー':
				return dashOk[c] === 1;
			default:
				return false;
		}
	};

	// 直前が空白で始まる終端コネクタ位置、空白連続の開始位置、次の改行位置
	const closers: number[] = [];
	const wsStart = new Int32Array(n);
	for (let i = 0; i < n; i++) {
		wsStart[i] = isWs(i) ? (i > 0 && isWs(i - 1) ? wsStart[i - 1] : i) : i;
		if (i > 0 && isWs(i - 1) && isConnector(i)) closers.push(i);
	}
	const nextNewline = new Int32Array(n + 1);
	nextNewline[n] = n;
	for (let i = n - 1; i >= 0; i--) {
		nextNewline[i] = s[i] === '\n' ? i : nextNewline[i + 1];
	}

	let out = '';
	let last = 0;
	let cursor = 0;
	let i = 0;
	while (i < n - 2) {
		const isOpen =
			(s.startsWith('--', i) ||
				s.startsWith('==', i) ||
				s.startsWith('-.', i)) &&
			(i === 0 || !'-=.>'.includes(s[i - 1]));
		if (!isOpen || !isWs(i + 2)) {
			i++;
			continue;
		}
		let w = i + 2;
		while (w < n && isWs(w)) w++;
		while (cursor < closers.length && closers[cursor] <= w) cursor++;

		let textEnd = -1;
		let closer = -1;
		let textStart = w;
		if (cursor < closers.length) {
			const c = closers[cursor];
			const t = wsStart[c - 1];
			if (nextNewline[w] >= t) {
				textEnd = t;
				closer = c;
			}
		}
		if (closer === -1 && w < n && w - (i + 2) >= 2 && isConnector(w)) {
			// 開始直後の空白を1文字だけ後ろへ譲り、本文が空のラベルとして扱う
			textStart = w - 1;
			textEnd = w - 1;
			closer = w;
		}
		if (closer === -1) {
			i++;
			continue;
		}
		out += s.slice(last, textStart) + protect(s.slice(textStart, textEnd));
		last = textEnd;
		i = closer;
	}
	return out + s.slice(last);
}

/** withProtectedStrings が、引用符で囲まれた文字の代わりに置くマーカーの始まり */
const STRING_MARKER = '__MERMAID_STR_';

/**
 * 文字列リテラル（"..." / '...'）を一時保護し、構文位置のみを処理するヘルパー
 */
function markerPrefix(line: string, kind: string): string {
	// 行内の `__MERMAID_<kind>_<n>_` 形式の nonce を1回の線形走査で集め、
	// 最小の未使用 nonce を接頭辞に使う。接頭辞は行内に現れないため衝突せず、
	// 長さは出現数の桁数程度（入力サイズの対数）で、アンダースコア列の長さに依存しない。
	const used = new Set<string>();
	for (const m of line.matchAll(new RegExp(`__MERMAID_${kind}_(\\d+)_`, 'g'))) {
		used.add(m[1]);
	}
	let nonce = 0;
	while (used.has(String(nonce))) nonce++;
	return `__MERMAID_${kind}_${nonce}_`;
}

/**
 * `${prefix}<数字>__` 形式のマーカーを values の値へ戻す。
 * 接頭辞長に比例する巨大なRegExpをコンパイルせず、indexOfで線形に走査する。
 */
function restoreMarkers(
	text: string,
	prefix: string,
	values: readonly string[],
): string {
	let out = '';
	let pos = 0;
	while (pos < text.length) {
		const at = text.indexOf(prefix, pos);
		if (at === -1) break;
		const digitsStart = at + prefix.length;
		let end = digitsStart;
		while (
			end < text.length &&
			text.charCodeAt(end) >= 48 &&
			text.charCodeAt(end) <= 57
		) {
			end++;
		}
		if (end > digitsStart && text.startsWith('__', end)) {
			out += text.slice(pos, at);
			out += values[Number(text.slice(digitsStart, end))] ?? '';
			pos = end + 2;
		} else {
			out += text.slice(pos, at + 1);
			pos = at + 1;
		}
	}
	return out + text.slice(pos);
}

/** 中のかっこの対が、合っていないか */
function breaksBrackets(text: string): boolean {
	let depth = 0;
	for (const char of text) {
		if ('[({［（｛'.includes(char)) depth++;
		else if ('])}］）｝'.includes(char) && --depth < 0) return true;
	}
	return depth > 0;
}

/**
 * 従来の引用文字列regexと同じマッチ範囲を、未閉じ入力も線形で求める。
 * ただし「予算('24年度) → 決算('25年度)」のように、かっこをまたぐ ' は、年の省略とみなす。
 */
export function protectQuotedStrings(
	line: string,
	protect: (literal: string) => string,
): string {
	if (!line.includes('"') && !line.includes("'")) return line;
	const n = line.length;
	const doubleEnds = new Int32Array(n + 1).fill(-1);
	const singleEnds = new Int32Array(n + 1).fill(-1);
	const barriers = new Int32Array(n + 1).fill(-1);
	/** 位置の後ろから、次の ' までの、かっこの対が合っていれば 1 */
	const isBalanced = new Uint8Array(n);
	let backslashes = 0;
	for (let i = 0; i < n; i++) {
		const char = line[i];
		if (char === '\\') {
			backslashes++;
			continue;
		}
		if (backslashes % 2 === 0) {
			if (char === '"') doubleEnds[i] = i;
			if (char === "'") singleEnds[i] = i;
		} else if ('\r\n\u2028\u2029'.includes(char)) barriers[i] = i;
		backslashes = 0;
	}
	/** 後ろから数えた、閉じていないかっこの数。始めのかっこのほうが多くなったら NaN で、もう合わない */
	let depth = 0;
	for (let i = n - 1; i >= 0; i--) {
		isBalanced[i] = depth === 0 ? 1 : 0;
		if (singleEnds[i] === i) depth = 0;
		else if ('])}］）｝'.includes(line[i])) depth++;
		else if ('[({［（｛'.includes(line[i])) depth = depth > 0 ? depth - 1 : NaN;
		if (doubleEnds[i] < 0) doubleEnds[i] = doubleEnds[i + 1];
		if (singleEnds[i] < 0) singleEnds[i] = singleEnds[i + 1];
		if (barriers[i] < 0) barriers[i] = barriers[i + 1];
	}
	const parts: string[] = [];
	let start = 0;
	for (let i = 0; i < n; i++) {
		if (line[i] !== '"' && line[i] !== "'") continue;
		const end = (line[i] === '"' ? doubleEnds : singleEnds)[i + 1];
		const barrier = barriers[i + 1];
		if (end < 0 || (barrier >= 0 && barrier < end)) continue;
		if (line[i] === "'" && !isBalanced[i]) continue;
		parts.push(line.slice(start, i), protect(line.slice(i, end + 1)));
		start = end + 1;
		i = end;
	}
	parts.push(line.slice(start));
	return parts.join('');
}

function withProtectedStrings(
	line: string,
	transformSyntax: (syntaxOnlyLine: string) => string,
): string {
	const literals: string[] = [];
	const prefix = markerPrefix(line, 'STR');
	const protectedLine = protectQuotedStrings(line, (match) => {
		literals.push(match);
		return `${prefix}${literals.length - 1}__`;
	});

	const transformed = transformSyntax(protectedLine);

	return restoreMarkers(transformed, prefix, literals);
}

/**
 * ノード定義 `ID<開き括弧>本文<閉じ括弧>` の本文を protect の戻り値へ置換する。
 * 以前の正規表現
 *   (\b[A-Za-z0-9_]+|[^\s\->|;:[({]+)(\[{1,2}|\({1,2}|\{{1,2}|\[\([/\\<]|>)([\s\S]*?)
 *   (\]{1,2}|\){1,2}|\}{1,2}|[/\\>]\)\])(?=<後続>)
 * と同じ結果を線形時間で返す。旧実装は未対応の開き括弧ごとに後続全体を再走査し、
 * 長いID連続でも開始位置ごとに短いIDへバックトラックしていた。
 *   - 閉じ括弧の候補（括弧種別 + 後続lookahead成立）は開き側と無関係なので、
 *     位置ごとに1回だけ求め、各開き括弧は「oEnd以降で最初の候補」をO(1)で引く。
 *   - IDは開き括弧の直前まで続く連続(最大長)以外は必ず失敗するため、
 *     各開始位置の候補は高々2つ(ASCII語連続 / 除外文字を含まない連続)で、
 *     開き括弧位置ごとの結果はメモ化する。
 */
export function protectNodeLabelBodies(
	s: string,
	protect: (content: string) => string,
	/** 箱のIDに使えない文字 */
	excluded = '->|;:[({',
): string {
	if (
		!(
			s.includes('[') ||
			s.includes('(') ||
			s.includes('{') ||
			s.includes('>')
		) ||
		!(s.includes(']') || s.includes(')') || s.includes('}'))
	)
		return s;
	const n = s.length;
	const code = (i: number): number => s.charCodeAt(i);
	const isAsciiWord = (i: number): boolean => {
		const c = code(i);
		return (
			(c >= 48 && c <= 57) ||
			(c >= 65 && c <= 90) ||
			(c >= 97 && c <= 122) ||
			c === 95
		);
	};
	const wsTest = /\s/;
	const isWs = new Uint8Array(n + 1);
	for (let i = 0; i < n; i++) isWs[i] = wsTest.test(s[i]) ? 1 : 0;

	// 後ろ向きに各種連続の終端を求める
	const wsEnd = new Int32Array(n + 2);
	const wordEnd = new Int32Array(n + 2); // [\w-] の連続
	const idEnd = new Int32Array(n + 2); // [A-Za-z0-9_] の連続
	const classEnd = new Int32Array(n + 2); // [^\s\->|;:[({] の連続
	const dashOk = new Uint8Array(n + 2); // ー+ の直後が > / ＞
	wsEnd[n] = wsEnd[n + 1] = wordEnd[n] = wordEnd[n + 1] = n;
	idEnd[n] = idEnd[n + 1] = classEnd[n] = classEnd[n + 1] = n;
	for (let i = n - 1; i >= 0; i--) {
		wsEnd[i] = isWs[i] ? wsEnd[i + 1] : i;
		wordEnd[i] = isAsciiWord(i) || s[i] === '-' ? wordEnd[i + 1] : i;
		idEnd[i] = isAsciiWord(i) ? idEnd[i + 1] : i;
		classEnd[i] = isWs[i] || excluded.includes(s[i]) ? i : classEnd[i + 1];
		if (s[i] === 'ー') {
			dashOk[i] =
				s[i + 1] === 'ー'
					? dashOk[i + 1]
					: s[i + 1] === '>' || s[i + 1] === '＞'
						? 1
						: 0;
		}
	}

	// 後続lookahead: (?::::[\w-]+)?\s*(?:[\w-]+@\s*)?(?:接続子|区切り|行末)
	const altAt = new Uint8Array(n + 1);
	const altPrefix = new Int32Array(n + 2);
	for (let z = 0; z <= n; z++) {
		let ok = z === n;
		if (!ok) {
			const c = s[z];
			const c1 = s[z + 1];
			ok =
				(c === '-' && (c1 === '-' || c1 === '.')) ||
				(c === '=' && c1 === '=') ||
				(c === '~' && c1 === '~' && s[z + 2] === '~') ||
				(c === '<' && (c1 === '-' || c1 === '=')) ||
				((c === 'o' || c === 'x') &&
					((c1 === '-' && s[z + 2] === '-') ||
						(c1 === '=' && s[z + 2] === '='))) ||
				c === '→' ||
				c === '&' ||
				c === ';' ||
				(c === 'ー' && dashOk[z] === 1);
		}
		altAt[z] = ok ? 1 : 0;
		altPrefix[z + 1] = altPrefix[z] + altAt[z];
	}
	/** クラス名の後: \s*(?:[\w-]+@\s*)?ALT */
	const afterClass = (y: number): boolean => {
		const w = wsEnd[y];
		if (altAt[w]) return true;
		if (w < n) {
			const we = wordEnd[w];
			if (we > w && we < n && s[we] === '@') return altAt[wsEnd[we + 1]] === 1;
		}
		return false;
	};
	const lookaheadOk = (x: number): boolean => {
		if (afterClass(x)) return true;
		if (s.startsWith(':::', x)) {
			const y0 = x + 3;
			const we0 = wordEnd[y0];
			if (we0 > y0) {
				// クラス名 = y0 から k(>=1) 文字。名前の途中(y<we0)では語連続が we0 まで続く
				const lo = y0 + 1;
				const hi = we0 - 1;
				if (hi >= lo) {
					const atSign =
						we0 < n && s[we0] === '@' && altAt[wsEnd[we0 + 1]] === 1;
					if (atSign || altPrefix[hi + 1] - altPrefix[lo] > 0) return true;
				}
				if (afterClass(we0)) return true;
			}
		}
		return false;
	};

	// 閉じ括弧の候補長(0=候補なし)と、位置以降で最初の候補位置
	const closeLen = new Uint8Array(n + 1);
	const nextClose = new Int32Array(n + 2).fill(-1);
	for (let e = n - 1; e >= 0; e--) {
		const c = s[e];
		let len = 0;
		if (c === ']' || c === ')' || c === '}') {
			if (s[e + 1] === c && lookaheadOk(e + 2)) len = 2;
			else if (lookaheadOk(e + 1)) len = 1;
		} else if (
			(c === '/' || c === '\\' || c === '>') &&
			s[e + 1] === ')' &&
			s[e + 2] === ']' &&
			lookaheadOk(e + 3)
		) {
			len = 3;
		}
		closeLen[e] = len;
		nextClose[e] = len > 0 ? e : nextClose[e + 1];
	}

	// 開き括弧位置ごとの結果(メモ化): [oEnd, closeStart] / null
	const memo = new Map<number, [number, number] | null>();
	const openAt = (q: number): [number, number] | null => {
		const cached = memo.get(q);
		if (cached !== undefined) return cached;
		const c = s[q];
		const ends: number[] = [];
		if (c === '[' || c === '(' || c === '{') {
			if (s[q + 1] === c) ends.push(q + 2);
			ends.push(q + 1);
			if (c === '[' && s[q + 1] === '(' && '/\\<'.includes(s[q + 2] ?? '')) {
				ends.push(q + 3);
			}
		} else if (c === '>') {
			ends.push(q + 1);
		}
		let result: [number, number] | null = null;
		for (const oEnd of ends) {
			const e = oEnd <= n ? nextClose[oEnd] : -1;
			if (e !== -1) {
				result = [oEnd, e];
				break;
			}
		}
		memo.set(q, result);
		return result;
	};

	let out = '';
	let last = 0;
	let p = 0;
	while (p < n) {
		const q1 =
			isAsciiWord(p) && (p === 0 || !isAsciiWord(p - 1)) ? idEnd[p] : -1;
		const q2 = classEnd[p] > p ? classEnd[p] : -1;
		let q = q1;
		let m = q1 > p && q1 < n ? openAt(q1) : null;
		if (!m && q2 > p && q2 < n && q2 !== q1) {
			q = q2;
			m = openAt(q2);
		}
		if (!m) {
			p++;
			continue;
		}
		const [oEnd, e] = m;
		const len = closeLen[e];
		out += s.slice(last, q) + s.slice(q, oEnd);
		out += protect(s.slice(oEnd, e));
		out += s.slice(e, e + len);
		last = e + len;
		p = last;
	}
	return out + s.slice(last);
}

/**
 * 未クォートのノード定義（[...]、(...)、{...}等）のラベル本文を一時保護するヘルパー
 */
function withProtectedNodeLabels(
	line: string,
	transformSyntax: (syntaxOnlyLine: string) => string,
	excluded?: string,
): string {
	const labels: string[] = [];
	const prefix = markerPrefix(line, 'LABEL');
	// ノードID + 開き括弧 + 中身 + 閉じ括弧
	// 例: A[ラベル], node1(ラベル), A{ラベル}, A([ラベル]), A[[ラベル]], A((ラベル))
	// 閉じ括弧の直後は、インラインクラス（:::name）に続いて接続子・区切り・行末のいずれかが続く場合に限る。
	// 接続子: -- / -. / == / ~~~（不可視リンク）/ <- <=（双方向）/ o-- x--（丸・バツ端）/ 全角矢印
	const protectedLine = protectNodeLabelBodies(
		line,
		(content) => {
			labels.push(content);
			return `${prefix}${labels.length - 1}__`;
		},
		excluded,
	);

	const transformed = transformSyntax(protectedLine);

	return restoreMarkers(transformed, prefix, labels);
}

const ACTOR_CHAR = /^[\p{L}\p{N}\p{M}_. -]$/u;
const WS_CHAR = /^\s$/;
const NOTE_PREFIX = /Note\s+(?:left of|right of|over)/iuy;

/**
 * 図種不明の単一行から、sequenceのメッセージ/Note行を推測して [全体, 見出し, 本文] を返す。
 * 以前の正規表現
 *   ^(\s*(?:ACT\s*ARROW\s*ACT|Note\s+(?:left of|right of|over)\s+[^:：]+)\s*[:：])([\s\S]+)$   (iu)
 * と同じ結果を、バックトラックなしの線形時間で返す。
 *   - 見出しに使える文字(空白・actor文字・矢印・Note句)はコロンを含まないため、
 *     見出しの終端は常に「最初のコロン」で、本文は1文字以上必要。
 *   - 見出し部分が `ACT \s* ARROW \s* ACT` または `Note ...` の言語に属するかは、
 *     コードポイントを1回走査するNFA(状態集合)で判定する。
 */
export function matchHeaderlessSequence(
	line: string,
): [string, string, string] | null {
	let colon = -1;
	for (let i = 0; i < line.length; i++) {
		const c = line[i];
		if (c === ':' || c === '：') {
			colon = i;
			break;
		}
	}
	if (colon === -1 || colon === line.length - 1) return null;
	const head = line.slice(0, colon);

	// Note (left of|right of|over) の直後は空白1文字以上 + 1文字以上(コロン以外)
	let lead = 0;
	while (lead < head.length && WS_CHAR.test(head[lead])) lead++;
	NOTE_PREFIX.lastIndex = lead;
	const note = NOTE_PREFIX.exec(head);
	let matched = false;
	if (note) {
		const end = note.index + note[0].length;
		matched = end + 2 <= head.length && WS_CHAR.test(head[end]);
	}

	if (!matched) {
		// 状態: 0 先頭の空白 / 1 ACT1 / 2 ACT1後の空白 / 3 矢印の1文字目後
		// 4 矢印の2文字目以降(R+) / 5 ー+ / 6 矢印後の空白 / 7 ACT2 / 8 末尾の空白
		const Q0 = 1;
		const Q1 = 2;
		const Q2 = 4;
		const A1 = 8;
		const A2 = 16;
		const D1 = 32;
		const E = 64;
		const T = 128;
		const U = 256;
		let state = Q0;
		for (const ch of head) {
			const ws = WS_CHAR.test(ch);
			const act = ACTOR_CHAR.test(ch);
			const gt = ch === '>' || ch === '＞';
			let next = 0;
			if (state & Q0) {
				if (ws) next |= Q0;
				if (act) next |= Q1;
			}
			if (state & Q1) {
				if (act) next |= Q1;
				if (ws) next |= Q2;
			}
			if (state & (Q1 | Q2)) {
				if (ws) next |= Q2;
				if ('-<\\/('.includes(ch)) next |= A1;
				if (ch === '→') next |= E;
				if (ch === 'ー') next |= D1;
			}
			if (state & (A1 | A2)) {
				if ('-><xX)oO+(|/\\'.includes(ch)) next |= A2;
			}
			if (state & D1) {
				if (ch === 'ー') next |= D1;
				if (gt) next |= E;
			}
			if (state & (E | A2)) {
				if (ws) next |= E;
				if (act) next |= T;
			}
			if (state & T) {
				if (act) next |= T;
				if (ws) next |= U;
			}
			if (state & U && ws) next |= U;
			state = next;
			if (state === 0) break;
		}
		matched = (state & (T | U)) !== 0;
	}
	if (!matched) return null;
	return [line, line.slice(0, colon + 1), line.slice(colon + 1)];
}

const BRACKETS: Record<string, string> = { '[': ']', '(': ')', '{': '}' };
const FULL_WIDTH_BRACKETS = '［］（）｛｝';
/** 全角のかっこを半角にした写し。文字の位置は変わらない */
const toHalfBrackets = (text: string) =>
	text.replace(
		/[［］（）｛｝]/g,
		(char) => '[](){}'[FULL_WIDTH_BRACKETS.indexOf(char)],
	);

/** ["…"] と、平行四辺形などの [/"…"/]。引用符の中のかっこは数えない */
const QUOTED_GROUP =
	/\[\s*(?:[/\\]\s*)?"[^"]*"\s*(?:[/\\]\s*)?\]|\(\s*"[^"]*"\s*\)|\{\s*"[^"]*"\s*\}/y;

/** 始めのかっこの位置から、対になる終わりのかっこの位置を引く表。閉じ忘れたかっこは入れない */
function matchBrackets(text: string, brackets = BRACKETS): Map<number, number> {
	const pairs = new Map<number, number>();
	const opened: Record<string, number[]> = {};
	for (const close of Object.values(brackets)) opened[close] = [];
	for (let index = 0; index < text.length; index++) {
		const close = brackets[text[index]];
		if (close) {
			QUOTED_GROUP.lastIndex = index;
			if (QUOTED_GROUP.test(text)) {
				pairs.set(index, QUOTED_GROUP.lastIndex - 1);
				index = QUOTED_GROUP.lastIndex - 1;
			} else opened[close].push(index);
			continue;
		}
		const start = opened[text[index]]?.pop();
		if (start !== undefined) pairs.set(start, index);
	}
	return pairs;
}

/** かっこの対の中（始めと終わりのかっこは除く）にある位置を 1 にする */
function markEnclosed(text: string, brackets = BRACKETS): Uint8Array {
	const enclosed = new Uint8Array(text.length);
	const depth = new Int32Array(text.length + 1);
	for (const [start, end] of matchBrackets(text, brackets)) {
		depth[start + 1]++;
		depth[end]--;
	}
	for (let index = 0, sum = 0; index < text.length; index++) {
		sum += depth[index];
		enclosed[index] = sum > 0 ? 1 : 0;
	}
	return enclosed;
}

/** 箱の終わりの後ろに続くもの（線、区切り、色や形の指定、線の名前、別のかっこ） */
const AFTER_NODE =
	/\s*(?:$|[-=~<→&;%:：@[({]|ー+[>＞]|[xo](?:--|==|-\.)|[\w-]+@)/uy;

/**
 * 線でつないだ箱の、全角のかっこが、箱の囲みか。
 * 「受付（申請書）」の（）と、「SNS（広告）運用」「お客 様［仮］」のかっこは、文字とみなす。
 */
function isFlowShape(
	text: string,
	start: number,
	end: number,
	isDoubled: boolean,
): boolean {
	AFTER_NODE.lastIndex = end + 1;
	if (!AFTER_NODE.test(text)) return false;
	const before = text[start - 1] ?? '';
	if (before === '@') return true;
	if (text[start] === '（' && !isDoubled) return /[A-Za-z0-9_]/.test(before);
	let at = start;
	while (
		at > 0 &&
		isReadableName(text[at - 1]) &&
		!/[-.]-/.test(text.slice(at - 2, at))
	)
		at--;
	if (at === start) return false;
	while (at > 0 && /\s/.test(text[at - 1])) at--;
	// 名前の前にあるのは、行の始めか、線や区切りか、線の文字を保護した印
	return /^$|[-=~>＞→.&;|_]$|[-=.][xo]$/.test(
		text.slice(Math.max(at - 2, 0), at),
	);
}

/** 線でつないだ箱の、始めと終わりの一方か両方が全角のかっこを、囲みなら半角にする */
function replaceFlowBrackets(line: string): string {
	// 旗の形（A>文字］）は、始めのかっこがないので、組にする前に直す
	const text = line.replace(/(?<=\w)(>[^>[\]［］]*)］/g, '$1]');
	const half = toHalfBrackets(text);
	if (half === text) return text;
	const pairs = matchBrackets(half);
	const enclosed = markEnclosed(half);
	const isFull = (at: number) => text[at] !== half[at];
	const chars = text.split('');
	for (const [start, end] of pairs) {
		if (enclosed[start]) continue;
		// 「A（（中心））」「A([確認］)」は二重のかっこの形。「A［（仮）］」「A[［仮］]」の、中のかっこは文字
		let depth = 1;
		while (
			pairs.get(start + depth) === end - depth &&
			(!isFull(start + depth) ||
				(half[start + depth] === half[start] &&
					(half[start] === '{' ||
						isFull(start + depth - 1) ||
						isFull(end - depth + 1))) ||
				text.startsWith(STRING_MARKER, start + depth + 1))
		)
			depth++;
		if (!isFlowShape(text, start, end, depth > 1)) continue;
		for (let i = 0; i < depth; i++) {
			chars[start + i] = half[start + i];
			chars[end - i] = half[end - i];
		}
	}
	return replaceNodes(chars.join(''), WIDE_FLOW_JOINT, replaceOuterBrackets);
}

/** 「B（1）受付)」「A（受付(窓口）」のように、かっこの数が合わない箱は、外側の1組を囲みとみなして半角にする */
function replaceOuterBrackets(node: string): string {
	// 名前の前に、線の文字（|はい|）を保護した印が付くことがある
	const [, head, open, inner, close, rest] =
		/^(\s*(?:__\w+__\s+)?\w+)([[({［（｛])(.*)([\])}］）｝])(\s*(?::::[\s\S]*)?)$/.exec(
			node,
		) ?? [];
	if (!open || BRACKETS[toHalfBrackets(open)] !== toHalfBrackets(close))
		return node;
	const pairs = matchBrackets(toHalfBrackets(node));
	if (pairs.size * 2 === node.replace(/[^[\](){}［］（）｛｝]/g, '').length)
		return node;
	return head + toHalfBrackets(open) + inner + toHalfBrackets(close) + rest;
}

/**
 * 構文位置にある全角記号を半角に置換する。
 * 【重要制約】クォートされた文字列およびノードラベル本文内の「：」「（）」などの日本語本文は一切変更しない。
 */
function replaceFullWidthBrackets(
	text: string,
	open: string,
	close: string,
	opening: string,
	closing: string,
	requireId: boolean,
	/** true なら、中のかっこの対を数え、A（（中心））も二重のかっこの形にする */
	nested: boolean,
): string {
	if (!text.includes(open) || !text.includes(close)) return text;
	const pairs = nested ? matchBrackets(text, { [open]: close }) : undefined;
	const nextClose = new Int32Array(text.length + 1).fill(-1);
	for (let index = text.length - 1; index >= 0; index--)
		nextClose[index] = text[index] === close ? index : nextClose[index + 1];
	const enclosed = markEnclosed(text);
	const parts: string[] = [];
	let start = 0;
	for (let index = 0; index < text.length; index++) {
		if (text[index] !== open) continue;
		const end = pairs?.get(index) ?? nextClose[index + 1];
		if (end < 0) break;
		const before = text[index - 1] ?? '';
		if (
			(requireId && !/[A-Za-z0-9_]/.test(before)) ||
			// 「A[案1（仮）]」の（）は文字。「A{｛甲｝}」と、中が引用符で囲まれたものは、囲み
			(enclosed[index] &&
				before !== opening &&
				!text.startsWith(STRING_MARKER, index + 1))
		) {
			continue;
		}
		let depth = 1;
		while (pairs?.get(index + depth) === end - depth) depth++;
		parts.push(
			text.slice(start, index),
			opening.repeat(depth),
			text.slice(index + depth, end - depth + 1),
			closing.repeat(depth),
		);
		start = end + 1;
		index = end;
	}
	parts.push(text.slice(start));
	return parts.join('');
}

type DiagramKind =
	| 'sequence'
	| 'er'
	| 'gantt'
	| 'timeline'
	| 'journey'
	/** 箱と線の図 */
	| 'flow'
	/** 行がそのまま文字になる図 */
	| 'outline'
	| 'other';

/** 行の先頭から続く、図にそのまま出る本文 */
const LEADING_TEXT: Partial<Record<DiagramKind, RegExp>> = {
	// ブロックの見出しと、参加者を囲む枠の色と名前。
	// 枠の名前の（）を半角にすると、色の rgb(...) との境目が分からなくなる
	sequence:
		/^\s*(?:(?:loop|alt|else|opt|par|and|critical|option|break)\b|box\s+(?:rgb|hsl)a?\([^)），]*\)).*$/i,
	// 題名と区切りの行と、作業の名前（「10：30 朝礼 :a1, 2026-03-01, 1d」など）。
	// 半角のコロンが時刻（10:00）にしかなければ、名前との区切りは全角のほう
	gantt:
		/^\s*(?:title|section)\s.*$|^(?!\s*click\s)[^:]*(?=:)(?!(?<=\d):\d\d(?![\da-z]))/i,
	// 時期と出来事
	timeline: /^\s*(?:title|section)\s.*$|^.*:.*$/i,
	// 作業の名前。後ろに点数が続く。名前の最後の文字は、区切りの全角コロンを直す手がかりに残す
	journey: /^\s*(?:title|section)\s.*$|^.*(?=\S\s*[:：]\s*\d+\s*(?:[:：]|$))/i,
};

/** 線になる記号。全角の矢印も含む */
const LINK_LIKE = /--|==|-\.|~~~|→|ー[>＞]/;
/** 文字のある線（--甲-->）。始めの記号・文字・終わりの記号に分ける */
const TEXT_LINK =
	/^([xo<]?(?:--|==|-\.))([^-=.>xo][\s\S]*?)((?:(?<!-)--+[-xo>]|(?<!=)==+[=xo>]|(?<!\.)\.+-[xo>]?)(?:\s*\|[^|\n]*\|)?)$/;

/** 箱の名前に使える文字 */
const NAME_CHARS = String.raw`\p{L}\w.,:+'/&%#?!*$\-`;
/** 線の文字「はい→確認」の中で、線の終わりになる →。隣に空白があるか、後ろがそのまま箱として読める */
const ENDS_LINK = new RegExp(
	String.raw`\s→|→(?:\s|[${NAME_CHARS}]+\s*(?:$|[[({<&;])|[\w-]+[［（｛][^［］（）｛｝]*[］）｝]\s*(?:$|[<&;:]))`,
	'u',
);

/** 線のない図。→ は、いつも文字 */
const LINELESS_KINDS: ReadonlySet<DiagramKind | undefined> = new Set([
	'gantt',
	'timeline',
	'journey',
	'outline',
]);

const FLOW_HEADER = /^(?:flowchart|graph|swimlane|agentflow)/i;

function getDiagramKind(header: string): DiagramKind {
	if (/^sequenceDiagram\b/i.test(header)) return 'sequence';
	if (/^erDiagram\b/i.test(header)) return 'er';
	if (/^gantt\b/i.test(header)) return 'gantt';
	if (/^timeline\b/i.test(header)) return 'timeline';
	if (/^journey\b/i.test(header)) return 'journey';
	if (/^(?:mindmap|kanban)\b/i.test(header)) return 'outline';
	if (FLOW_HEADER.test(header)) return 'flow';
	return 'other';
}

/** 図の種類が kind か。header は宣言の行で、空なら種類が分からないので、どの種類ともみなす */
function isKind(header: string, kind: RegExp): boolean {
	return header === '' || kind.test(header);
}

function readLeadingText(line: string, kind: DiagramKind = 'other'): string {
	return LEADING_TEXT[kind]?.exec(line)?.[0] ?? '';
}

/** 行頭の全角スペースを、同じ幅の半角スペースにする。引用符の中で改行した行も直す */
function normalizeIndent(line: string): string {
	return line.replace(/^　+/gm, (spaces) => '  '.repeat(spaces.length));
}

/** 「ーー＞」「-ー>」「--＞」「-.-＞」のような、全角や長音の混ざった線の終わりを、半角にする */
function normalizeArrows(syntax: string): string {
	return syntax
		.replace(/ーー＞/g, '-->')
		.replace(/ーー>>/g, '-->>')
		.replace(/(?<!ー)ー+(?=>)/g, '--')
		.replace(/(--|==|\.-)＞/g, '$1>');
}

export function replaceSyntaxZenkaku(
	line: string,
	diagramKind?: DiagramKind,
	/** true なら、フローチャートの線でつないだ箱の「受付：確認」や「受付［申請書］」も読み分ける */
	readsBareText = false,
): string {
	// 囲みのない行は、「SNS（広告）」も文字で、丸い箱ではない。root は、中心の箱に付ける名前
	if (
		diagramKind === 'outline' &&
		!/[［｛]|^\s*root（[^（）]+）\s*$/.test(line)
	) {
		return normalizeIndent(line);
	}
	// 枠の見出しは、図にそのまま出る文字。subgraph ID［見出し］は、かっこを直す
	if (diagramKind === 'flow' && /^\s*subgraph\s[^;］]*$/.test(line)) {
		return normalizeIndent(line);
	}
	const text = readLeadingText(line, diagramKind);
	if (text !== '') {
		const rest = replaceSyntaxZenkaku(line.slice(text.length), 'other');
		return normalizeIndent(text) + rest;
	}
	// Sequenceのメッセージ/Noteはコロン以降が本文。構文修復はその手前だけに適用する。
	// 図種がsequenceと確定していれば、actor IDや矢印の許容リストは不要。
	// Lexerと同様、コロンから本文を切り出す。図種不明の単一行だけは推測する。
	let sequence: [string, string, string] | null = null;
	if (diagramKind === 'sequence' || diagramKind === 'er') {
		// ER図は、コロンの後ろが線の名前。引用符の中と、箱の飾りのコロンは区切りではない
		const m = line.match(
			diagramKind === 'er'
				? /^(?!\s*(?:style|class|classDef)\s)((?:[^":：\n]|:::)*[:：])([\s\S]+)$/
				: /^([^:：\n]*[:：])([\s\S]+)$/,
		);
		sequence = m ? [m[0], m[1], m[2]] : null;
	} else if (diagramKind === undefined) {
		sequence = matchHeaderlessSequence(line);
	}
	if (sequence) {
		return withProtectedStrings(sequence[2], (body) => {
			// セミコロンは次の文の開始。Mermaidの文字参照（#59;など）の
			// 終端とクォート内のセミコロンはメッセージ本文に残す。
			const separators = [...body.matchAll(/#[\w]+;|;/g)].filter(
				(match) => match[0] === ';',
			);
			// 「ー＞＞」は「->>」、「ーー＞＞」は「-->>」。名前の終わりの「ー」とは区別できないので、カタカナの後ろは直さない
			const head =
				diagramKind === 'sequence'
					? sequence[1].replace(
							/((?<![ァ-ヺー])ー{1,2}|-{1,2})(＞{1,2})/g,
							(_, dashes, heads) =>
								'-'.repeat(dashes.length) + '>'.repeat(heads.length),
						)
					: sequence[1];
			let result = replaceSyntaxZenkaku(head, 'other');
			let start = 0;
			for (let i = 0; i <= separators.length; i++) {
				const end = separators[i]?.index ?? body.length;
				const statement = body.slice(start, end);
				result +=
					i === 0 ? statement : replaceSyntaxZenkaku(statement, diagramKind);
				if (i < separators.length) result += ';';
				start = end + 1;
			}
			return result;
		});
	}
	return withProtectedStrings(line, (syntaxLine) => {
		// 1. 全角スペース（インデント・矢印周辺）
		let res = normalizeIndent(syntaxLine);
		res = res.replace(/　+/g, (spaces, offset, source) => {
			const after = offset + spaces.length;
			return source.startsWith('--', after) ||
				source.startsWith('==', after) ||
				source.startsWith('-.->', after)
				? ' '
				: spaces;
		});
		res = res.replace(/(?:-->|---|==>|-\.->|--|==)　+/g, (m) =>
			m.replace(/　/g, ' '),
		);

		// 2. 全角矢印・長音混入矢印はラベル本文を保護してから置換する（下記の4.）

		// 線の文字 -->|OK（良い）| は、かっこも矢印も本文なので、最後まで保護する
		const linkTexts: string[] = [];
		const linkPrefix = markerPrefix(res, 'LINK');
		res = res.replace(/(?<=[-=>.ox~→＞])\|[^|\n]*\|/g, (text) => {
			linkTexts.push(text);
			return `${linkPrefix}${linkTexts.length - 1}__`;
		});
		const isFlow = diagramKind === 'flow';
		/** 線でつないだ箱の行か */
		const isLinked =
			isFlow &&
			readsBareText &&
			!/^\s*subgraph\s/.test(res) &&
			LINK_LIKE.test(res);
		// A -- 案1（仮） --> B の文字も同じ。かっこをまたぐものは、箱の中の文字
		const lineTexts: string[] = [];
		const linePrefix = markerPrefix(res, 'LINE');
		if (isLinked) {
			const protectText = (label: string) => {
				if (breaksBrackets(label)) return label;
				lineTexts.push(label);
				return `${linePrefix}${lineTexts.length - 1}__`;
			};
			res = protectDashedEdgeLabels(res, protectText);
			// 線の終わりが全角のままだと、次の線までを、線の文字と読んでしまう
			const enclosed = markEnclosed(toHalfBrackets(res));
			// 「A>データー>]」の、旗の形の箱の中の ー> は文字
			let flagEnd = 0;
			let nextBracket = 0;
			res = res.replace(
				/(?<=[\p{L}\p{N}_])(?<!ー)>|(?:--|==|(?<!ー)ー+)[>＞]/gu,
				(match, at, source) => {
					if (at < flagEnd) return match;
					if (match !== '>')
						return enclosed[at] ? match : normalizeArrows(match);
					nextBracket = Math.max(nextBracket, at);
					while (/[^[\]［]/.test(source[nextBracket] ?? '[')) nextBracket++;
					if (source[nextBracket] === ']') flagEnd = nextBracket;
					return match;
				},
			);
			// 空白のない A --案1（仮）--> B も同じ
			res = replaceNodes(
				res,
				FLOW_JOINT,
				(node) => node,
				(link) =>
					link.replace(TEXT_LINK, (match, start, label, end) =>
						label.includes(linePrefix) ||
						(start.endsWith('--') && ENDS_LINK.test(label))
							? match
							: `${start}${protectText(label)}${end}`,
					),
			);
			res = replaceFlowBrackets(res);
		}

		// 3. ノード定義括弧の全角ブラケット・全角丸括弧・全角波括弧を半角化
		for (const [open, close, opening, closing, requireId] of isLinked
			? []
			: ([
					['［', '］', '[', ']', true],
					['（', '）', '(', ')', true],
					['｛', '｝', '{', '}', true],
					['｛', '｝', '{', '}', false],
				] as const)) {
			res = replaceFullWidthBrackets(
				res,
				open,
				close,
				opening,
				closing,
				requireId,
				isFlow,
			);
		}

		// 箱の後ろの、色などを指定する :::。箱の中の「(仮) ：：：」は文字
		const enclosed = markEnclosed(res);
		// 日本語の名前は、箱の終わりを見分ける下の4.のために、英数字の印に置き換えておく
		const classNames: string[] = [];
		const classPrefix = markerPrefix(res, 'CLASS');
		res = res.replace(
			/(?<=[\])}])(?:\s*[:：]){3}\s*([\p{L}\p{N}_]*)/gu,
			(match, name, offset) => {
				if (enclosed[offset]) return match;
				if (!NON_ASCII.test(name)) return `:::${name}`;
				classNames.push(name);
				return `:::${classPrefix}${classNames.length - 1}__`;
			},
		);

		// 4. ノードラベル本文を保護した上で、構文位置の矢印・コロン・カンマを置換
		res = withProtectedNodeLabels(
			res,
			(nodeProtected) => {
				let s = nodeProtected;

				// 構文位置の全角矢印・長音混入矢印（ノードラベル本文は上記で保護済み。
				// A -- text --> B 形式の text も保護して、構文部分だけを置換する）
				const edgeLabels: string[] = [];
				const edgePrefix = markerPrefix(s, 'EDGE');
				const protectEdgeLabel = (label: string) => {
					edgeLabels.push(label);
					return `${edgePrefix}${edgeLabels.length - 1}__`;
				};
				s = protectDashedEdgeLabels(s, protectEdgeLabel);
				s = normalizeArrows(s);
				if (!LINELESS_KINDS.has(diagramKind)) s = s.replace(/→/g, '-->');
				s = restoreMarkers(s, edgePrefix, edgeLabels);
				s = restoreMarkers(s, linePrefix, lineTexts);

				// 構文位置の全角コロン（ラベル本文は上記で保護済み）と、gantt の全角カンマ
				const replaceSeparators = (syntax: string) =>
					syntax
						.replace(/(>>|-->>|->|-->|--|==|--x|-x)：/g, '$1: ')
						.replace(/(\S)\s*：\s*/g, '$1: ')
						.replace(/，/g, ', ');
				// 線でつないだ箱の「受付：確認」は、文字
				return isLinked
					? replaceNodes(
							s,
							FLOW_JOINT,
							(node, inLink) => (inLink ? node : replaceSeparators(node)),
							replaceSeparators,
						)
					: replaceSeparators(s);
				// 太い線（==>）の > は、旗の形（A>文字]）の始まりではない
			},
			isLinked ? '=->|;:[({' : undefined,
		);

		res = restoreMarkers(res, classPrefix, classNames);
		// 箱の中の文字「A[甲 -- 乙 --> 丙]」も、線の文字として保護している
		res = restoreMarkers(res, linePrefix, lineTexts);
		return restoreMarkers(res, linkPrefix, linkTexts);
	});
}

/**
 * 箱1つの `ID<open>本文<close>` の本文を fn(本文, open) の戻り値へ置換する。正規表現
 *   (\b[A-Za-z0-9_]+)<open>([\s\S]*?)<close>(?=\s*(?::::|(?::\d+\s*)?$))
 * と同じ結果を線形時間で返す。
 *   - IDは語連続の先頭(\b)から連続の終端までで、直後が open のときだけ成立する
 *     （語連続の途中や短いIDは必ず失敗するため試さない）。
 *   - 閉じ括弧の候補（後続lookahead成立）を位置ごとに1回だけ求め、
 *     各開き括弧は「本文開始以降で最初の候補」を事前計算から引く。
 *   - 本文先頭（空白・複合形状の内側括弧を除く）の二重引用符がノード終端で
 *     閉じている場合だけ、その区間内の閉じ括弧を飛ばす。それ以外は従来の判定を使う。
 */
function replaceBracketedNodes(
	s: string,
	/** 箱の始めの記号と、終わりの記号 */
	shapes: Record<string, string>,
	/** IDの最後の文字。英数字のほかに、日本語も使える図がある */
	idChar: RegExp,
	fn: (content: string, open: string) => string,
): string {
	const n = s.length;
	const isWord = (i: number): boolean => idChar.test(s[i]);
	const wsTest = /\s/;
	const wsEnd = new Int32Array(n + 2);
	wsEnd[n] = wsEnd[n + 1] = n;
	const idEnd = new Int32Array(n + 2);
	idEnd[n] = idEnd[n + 1] = n;
	const nextQuote = new Int32Array(n + 2).fill(-1);
	for (let i = n - 1; i >= 0; i--) {
		wsEnd[i] = wsTest.test(s[i]) ? wsEnd[i + 1] : i;
		idEnd[i] = isWord(i) ? idEnd[i + 1] : i;
		nextQuote[i] = s[i] === '"' ? i : nextQuote[i + 1];
	}
	// 箱の後ろに続くもの: 色や形の指定（:::、@{）、ブロック図の幅（:2）、線の名前（e1@）、終わり
	const follow = /:::|@\{|(?::\d+(?!\d)\s*)?(?:[\p{L}\p{N}_-]+@)?$/uy;
	const followOk = (x: number): boolean => {
		const z = wsEnd[x];
		follow.lastIndex = z;
		return follow.test(s);
	};
	const closes: Record<string, Int32Array> = {};
	for (const close of new Set(Object.values(shapes))) {
		const nextClose = new Int32Array(n + 2).fill(-1);
		for (let e = n - 1; e >= 0; e--) {
			nextClose[e] = s[e] === close && followOk(e + 1) ? e : nextClose[e + 1];
		}
		closes[close] = nextClose;
	}

	let out = '';
	let last = 0;
	let p = 0;
	while (p < n) {
		if (!isWord(p) || (p > 0 && isWord(p - 1))) {
			// 引用符の中（矢印の形の箱 x<["API(v2 まで)"]>(right) など）に、箱はない
			p = Math.max(p, s[p] === '"' ? nextQuote[p + 1] : -1) + 1;
			continue;
		}
		const re = idEnd[p];
		const close = shapes[s[re]];
		if (close && closes[close][re + 1] !== -1) {
			let e = closes[close][re + 1];
			let bodyStart = wsEnd[re + 1];
			const innerClose =
				s[bodyStart] === '[' ? ']' : s[bodyStart] === '(' ? ')' : '';
			if (innerClose) bodyStart = wsEnd[bodyStart + 1];
			const quoteEnd = s[bodyStart] === '"' ? nextQuote[bodyStart + 1] : -1;
			if (quoteEnd !== -1) {
				const afterQuote = wsEnd[quoteEnd + 1];
				const end = innerClose ? afterQuote + 1 : afterQuote;
				// 別ノードの開始引用符や本文途中の生の引用符を閉じ引用符にしない。
				if (
					(!innerClose || s[afterQuote] === innerClose) &&
					s[end] === close &&
					followOk(end + 1)
				) {
					e = end;
				}
			}
			out += s.slice(last, re + 1) + fn(s.slice(re + 1, e), s[re]) + close;
			last = e + 1;
			p = last;
		} else {
			p = re;
		}
	}
	return out + s.slice(last);
}

/** 箱の始めの記号ごとの、複合括弧の形状の、内側の括弧 */
const INNER_BRACKETS: Record<string, string[]> = {
	'[': ['[', '('],
	'(': ['((', '(', '['],
	'{': ['{'],
};

/**
 * 複合括弧の形状（円 ((x)) / 二重の円 (((x))) / サブルーチン [[x]] / スタジアム ([x]) /
 * 円柱 [(x)] / 六角形 {{x}}）の内側括弧を取り除いた本文を返す。形状でなければ null。
 */
function splitCompoundShape(
	content: string,
	outer: string,
): { inner: string; open: string; close: string } | null {
	const pairs = matchBrackets(content);
	const end = content.length - 1;
	for (const open of INNER_BRACKETS[outer] ?? []) {
		// 「(甲)と(乙)」のように、始めと終わりが別の組なら、括弧は文字
		if (![...open].every((char, i) => content[i] === char)) continue;
		if (![...open].every((_, i) => pairs.get(i) === end - i)) continue;
		const inner = content.slice(open.length, -open.length);
		return { inner, open, close: content.slice(-open.length) };
	}
	return null;
}

/** 平行四辺形 [/x/]・[\x\] と台形 [/x\]・[\x/] の、斜めの線を取り除いた本文を返す。形状でなければ null */
function splitSlantedShape(
	content: string,
	outer: string,
): { inner: string; open: string; close: string } | null {
	const [, open, inner, close] =
		/^([/\\])([\s\S]+)([/\\])$/.exec(outer === '[' ? content : '') ?? [];
	return inner ? { inner, open, close } : null;
}

const SAFE_SHAPE_INNER = /^[\p{L}\p{N}_]+$/u;
// フローチャートの予約語。引用符なしでは構文エラーになり得る
const RESERVED_SHAPE_WORDS =
	/^(end|graph|flowchart|subgraph|direction|class|classDef|click|style|linkStyle|default|call|href|interpolate)$/i;

function quoteShapeInner(inner: string, isBlock: boolean): string {
	const trimmed = inner.trim();
	if (trimmed === '') return inner;
	const isQuoted = trimmed.length >= 2 && /^".*"$/s.test(trimmed);
	const body = isQuoted ? trimmed.slice(1, -1) : trimmed;
	// 先頭と末尾だけが ` の本文は Mermaid の Markdown 文字列として有効
	const isMarkdownString = /^`[^`]+`$/.test(body);
	// 単一の正しい引用符文字列だけをそのまま保持する（対にならない ` を含む場合を除く）
	if (/^"[^"]*"$/.test(trimmed) && (isMarkdownString || !body.includes('`'))) {
		return inner;
	}
	// 許可リスト方式: 文字・数字・アンダースコアのみで予約語でない本文だけ素通しし、
	// それ以外（生の引用符・先頭記号・予約語など）は本文全体をクォートする
	if (
		!isQuoted &&
		!isBlock &&
		SAFE_SHAPE_INNER.test(trimmed) &&
		!RESERVED_SHAPE_WORDS.test(trimmed)
	) {
		return inner;
	}
	const safe = body.replace(/"/g, "'");
	// 対にならない ` は Markdown 文字列の開始と解釈されるため実体参照にする
	return `"${isMarkdownString ? safe : safe.replace(/`/g, '#96;')}"`;
}

/** 英数字と記号のほかの文字（日本語など） */
const NON_ASCII = /[^\s!-~]/;

const DATE_WITH_WEEKDAY = /(\d{4}-\d{2}-\d{2})\s*\([日月火水木金土]\)/g;

/** ID[...] などの箱のラベルを、必要なときだけ引用符で囲む */
function quoteBracketedLabels(node: string, header: string): string {
	const isBlock = /^block/i.test(header);
	const isFlow = FLOW_HEADER.test(header);
	return replaceBracketedNodes(
		node,
		// A>文字] は、旗の形
		isFlow ? { ...BRACKETS, '>': ']' } : { '[': ']', '(': ')' },
		isFlow ? /[^\s!-/:-@[-^`{-~]/ : /\w/,
		(content, open) => {
			const shape =
				splitCompoundShape(content, open) ??
				(isFlow || isBlock ? splitSlantedShape(content, open) : null);
			if (shape) {
				const body = quoteShapeInner(shape.inner, isBlock);
				return `${shape.open}${body}${shape.close}`;
			}
			const trimmed = content.trim();
			// マインドマップなどの [/"文字"/] は、斜めの線と引用符も文字
			const quoted = open === '[' ? /^[/\\]?\s*".*"\s*[/\\]?$/s : /^".*"$/s;
			if (quoted.test(trimmed)) return content;
			const needsQuotes =
				open === '[' || open === '('
					? // ブロック図は、引用符のない文字を描けない
						isBlock || /[()[\]{}|;/:,\s]/.test(trimmed)
					: // 日付の曜日は、あとで取り除く
						UNREADABLE_TEXT.test(trimmed.replace(DATE_WITH_WEEKDAY, '$1'));
			return needsQuotes ? `"${trimmed.replace(/"/g, "'")}"` : content;
		},
	);
}

/** 引用符がないと、Mermaid が文字として読めない記号 */
const UNREADABLE_TEXT = /[()[\]{}|"]/;

/** 文字を、引用符で囲む。中の " は、図では " のまま出る書き方にする */
function quoteText(text: string): string {
	return `"${text.trim().replace(/"/g, '#quot;')}"`;
}

/** 線の文字 -->|確認(目視)| を、必要なときだけ引用符で囲む */
function quoteLinkText(link: string): string {
	// 「A[甲]&B[乙]」は、& の前後に空白がないと、箱を並べる記号として読めない
	if (link === '&') return ' & ';
	const text = /\|([^|]*)\|$/.exec(link)?.[1];
	if (text === undefined || !UNREADABLE_TEXT.test(text)) return link;
	if (/\|\s*"[^"]*"\s*\|$/.test(link)) return link;
	return `${link.slice(0, -text.length - 1)}${quoteText(text)}|`;
}

/** 枠の見出しを、必要なときだけ引用符で囲む。subgraph ID [見出し] の ID は、線がつながる名前なので残す */
function quoteSubgraphTitle(line: string): string {
	const [, start, title] = /^(\s*subgraph\s+)([^\s";][^;]*)$/.exec(line) ?? [];
	if (!title) return line;
	const [, id, label] = /^([^\s[("]+)\s*(\[[\s\S]*\])\s*$/.exec(title) ?? [];
	if (id) return `${start}${id}${label}`;
	return isReadableName(title.replace(/\s/g, ''))
		? line
		: `${start}${quoteText(title)}`;
}

// 箱をつなぐ線。文字付きの線（-- はい -->）は、文字の後ろの記号までを1つの線とみなす（Mermaid と同じ）
const LINKS = [
	'--+[-xo>]|--(?:"[^"]*"|[^-"]|-(?!-))*?--+[-xo>]',
	'==+[=xo>]|==(?:"[^"]*"|[^="]|=(?!=))*?==+[=xo>]',
	String.raw`-?(?<!\.)\.+-[xo>]?|-\.(?:"[^"]*"|[^."-]|-(?!\.)|\.(?!-))*?(?<!\.)\.+-[xo>]?`,
	'~{3,}',
].join('|');
/** 箱の間にあるもの（線と、箱を並べる記号） */
const JOINT = String.raw`(?:(?<!\w)[xo]|<)?(?:${LINKS})(?:\s*\|(?:\s*"[^"]*"\s*|[^|\n]*)\|)?|;|\s&(?=\s)|&(?<=[\])}]\s*&)|--|==|-\.`;
/** 行の終わりのコメント */
const COMMENT = String.raw`(?<=[\s\])};])%%(?!\{)[^\n]*`;
const FLOW_JOINT = new RegExp(`${COMMENT}|${JOINT}`, 'y');
/** 半角にする前の、全角の矢印も線とみなす */
const WIDE_FLOW_JOINT = new RegExp(`→|${FLOW_JOINT.source}`, 'y');
/** ブロック図は、箱を空白で区切って並べる */
const BLOCK_JOINT = new RegExp(String.raw`${JOINT}|\s+`, 'y');
/** 旗の形。A>文字] */
const FLAG = />[^>[\]]*\]/y;

/**
 * 行を先頭から読んで、引用符とかっこの組（enclosed）と、joint に当たる所を探す。
 * 組の中の「書類 & 面接」や「A --> B」は、文字の一部なので、読み飛ばす。
 */
function* readParts(
	line: string,
	joint: RegExp,
): Generator<{ start: number; end: number; enclosed: boolean }> {
	const pairs = matchBrackets(line);
	const matchAt = (pattern: RegExp, at: number) => {
		pattern.lastIndex = at;
		return pattern.test(line) ? pattern.lastIndex : -1;
	};
	for (let start = 0; start < line.length; start++) {
		let close = pairs.get(start) ?? -1;
		if (line[start] === '"') close = line.indexOf('"', start + 1);
		if (line[start] === '>') close = matchAt(FLAG, start) - 1;
		const enclosed = close > start;
		const end = enclosed ? close + 1 : matchAt(joint, start);
		if (end <= start) continue;
		yield { start, end, enclosed };
		start = end - 1;
	}
}

/** 行を、箱と、箱の間にあるものに分ける。箱は偶数番目 */
function splitNodes(line: string, joint = FLOW_JOINT): string[] {
	const parts: string[] = [];
	let last = 0;
	for (const { start, end, enclosed } of readParts(line, joint)) {
		if (enclosed) continue;
		parts.push(line.slice(last, start), line.slice(start, end));
		last = end;
	}
	parts.push(line.slice(last));
	return parts;
}

/** splitNodes で分けたものが、線のある文（; で区切る）にあるか。線の文字の閉じ忘れ（A -- 文字）は、線ではない */
function markLinked(parts: string[]): boolean[] {
	const linked: boolean[] = [];
	let hasLink = false;
	for (let i = 1; i <= parts.length; i += 2) {
		const joint = parts[i] ?? ';';
		hasLink ||= !/^(?:;|\s?&|%%|(?:--|==|-\.)$)/.test(joint);
		if (joint !== ';') continue;
		while (linked.length <= i) linked.push(hasLink);
		hasLink = false;
	}
	return linked;
}

/** 箱を fn の、箱の間にあるものを fnJoint の戻り値に置き換える */
function replaceNodes(
	line: string,
	joint: RegExp,
	fn: (node: string, isLinked: boolean) => string,
	fnJoint = (between: string) => between,
): string {
	const parts = splitNodes(line, joint);
	const linked = markLinked(parts);
	return parts
		.map((part, i) => (i % 2 ? fnJoint(part) : fn(part, linked[i])))
		.join('');
}

/** 行の終わりのコメントを分ける。Mermaid が読み飛ばすのは、行の始めからのコメントだけ */
function splitTrailingComment(line: string): string[] {
	const parts = splitNodes(line);
	const at = parts.findIndex((part, i) => i % 2 === 1 && /^%%/.test(part));
	if (at < 0) return [line];
	const indent = /^\s*/.exec(line)?.[0] ?? '';
	return [
		parts.slice(0, at).join('').trimEnd(),
		`${indent}${parts.slice(at).join('')}`,
	];
}

/**
 * 箱の後ろに続く、色（:::）・幅（:2）・形（@{）・線の名前（e1@）の指定。
 * 色と幅は、最後の文字まで読む。途中で切って読み直すと、時間が長さの2乗になる
 */
const NODE_SUFFIX =
	/^(?::::[^\s:;@]+(?![^\s:;@])|:\d+(?!\d))?\s*(?:@\{[\s\S]*|[^\s"@]+@)?$/;

/**
 * 「東京(本社)」のような、名前と、かっこの中の文字に分ける。後ろに、色や線の名前などの指定が続くことがある。
 * かっこの閉じ忘れは、最後のかっこまでを文字とみなす。
 */
function readNamedText(
	node: string,
): { name: string; text: string; suffix: string } | null {
	const open = node.search(/[[({|>"]/);
	const name = node.slice(0, open).trimStart();
	// 英数字だけの名前（node1、api-server）は、箱を指すための名前で、図に出す文字ではない
	if (node[open] !== '(' || /^[\w-]*$/.test(name)) return null;
	const close = matchBrackets(node).get(open) ?? node.lastIndexOf(')');
	const text = node.slice(open + 1, close);
	const suffix = node.slice(close + 1);
	if (close <= open + 1 || /^\s*"[^"]*"\s*$/.test(text)) return null;
	return NODE_SUFFIX.test(suffix) ? { name, text, suffix } : null;
}

/** そのまま描ける書き方の「東京(本社)」か。名前や文字に、空白やかっこがあると、構文エラーになる */
function isReadableNamedText({ name, text }: { name: string; text: string }) {
	return !/\s/.test(name) && !/[()"]/.test(text);
}

/** 行がそのまま文字になる図の「東京(本社)」。::icon(…) は、絵の指定 */
const OUTLINE_TEXT = /^(\s*)(?![\w-]+\(|::)([^\s[({]+)\(([^()"]+)\)(?=\s*$)/;
/** 箱を名前で指す図で、名前に使う番号（1.1） */
const NUMBERING = /^\d+(?:\.\d+)+$/;

/** フローチャートの「1.1(要件定義)」「開始([開始])」「開始((開始))」のような、名前と文字を分けた書き方か */
function isNamedNode(name: string, text: string): boolean {
	return NUMBERING.test(name) || splitCompoundShape(text.trim(), '(') !== null;
}

/** 箱の名前に使えない文字 */
const NOT_IN_NAME = new RegExp(
	String.raw`[^${NAME_CHARS}]|[\u{10000}-\u{10ffff}]`,
	'gu',
);

function isReadableName(name: string): boolean {
	return name.search(NOT_IN_NAME) < 0;
}

/** 「在庫あり？」「お客 様」のような、囲みがなく、名前としても読めない文字。後ろは readNamedText と同じ */
function readBareText(node: string): { text: string; suffix: string } | null {
	const at = node.search(/:::|@\{|\s[^\s"@]+@$/);
	const text = (at < 0 ? node : node.slice(0, at)).trim();
	const suffix = node.slice(node.indexOf(text) + text.length);
	if (/["[\](){}|<>]/.test(text) || isReadableName(text)) return null;
	// 図の種類の宣言（flowchart TD）は、箱ではない
	if (/^(?:flowchart|graph|swimlane|agentflow)\s/.test(text)) return null;
	return NODE_SUFFIX.test(suffix) ? { text, suffix } : null;
}

/** 図に出す文字から作る、箱の名前。「東京(本社)」は「東京」を使う */
function toBoxName(label: string): string {
	return `node_${label.split('(')[0].trim().replace(NOT_IN_NAME, '_')}`;
}

/** 囲んだ箱に付ける名前 */
export interface BoxNames {
	/** 図に出す文字（空白を除く）から、名前を引く表 */
	byText: Map<string, string>;
	/** 名前ごとの、使った数 */
	counts: Map<string, number>;
	/** 「東京(本社)」を囲んだ箱があったか。空白のある名前は、どの図でも囲むので数えない */
	hasQuotedNames: boolean;
	/** 囲んだあとで、ひし形などに形を変えた箱の名前 */
	reshaped: Set<string>;
}

/** 前に囲んだ node_東京["東京(本社)"] を、形を変えたものも読む。直したコードをエディタに反映して、続きを書いた図で使う */
function readBoxNames(lines: string[]): BoxNames {
	const boxes: BoxNames = {
		byText: new Map(),
		counts: new Map(),
		hasQuotedNames: false,
		reshaped: new Set(),
	};
	for (const line of lines) {
		for (const [, id, open, quoted, text = quoted] of line.matchAll(
			/(?<=^|[\s;&>|]|(?:--|==|\.-|~~)[xo]?)(node_(?:(?!--|==|-\.|~~|:::)[^\s"[\](){}|;>])+)(?:([[({>/\\]+)(?:"([^"]+)"|([^"[\](){}|]+)))?/g,
		)) {
			// 文字を書き換えた箱の名前も、ほかの箱には使わない
			boxes.counts.set(id, 1);
			const label = text?.replaceAll('#quot;', '"') ?? '';
			const base = toBoxName(label);
			if (base === 'node_' || !id.startsWith(base)) continue;
			boxes.byText.set(label.replace(/\s/g, ''), id);
			if (open !== '[') boxes.reshaped.add(id);
			boxes.hasQuotedNames ||= /^[^\s(]+\(/.test(label);
		}
	}
	return boxes;
}

/** 図に出す文字が同じ箱には同じ名前を、違う箱には違う名前を付ける */
function nameBox(boxes: BoxNames, label: string): string {
	const key = label.replace(/\s/g, '');
	const known = boxes.byText.get(key);
	if (known) return known;
	const base = toBoxName(label);
	let count = boxes.counts.get(base) ?? 0;
	let id = base;
	while (boxes.counts.has(id)) id = `${base}_${++count}`;
	boxes.counts.set(base, Math.max(count, 1));
	boxes.counts.set(id, boxes.counts.get(id) ?? 1);
	boxes.byText.set(key, id);
	return id;
}

/** 文字を囲んだ箱。形を変えた箱は、四角に戻さないように、名前だけで指す */
function writeBox(boxes: BoxNames, label: string): string {
	const id = nameBox(boxes, label);
	return boxes.reshaped.has(id) ? id : `${id}[${quoteText(label)}]`;
}

/**
 * フローチャートの「東京(本社)」は、名前（東京）と文字（本社）を分ける正しい書き方でも、
 * 1つの文字の囲み忘れでもある。分けて書いた図なら true。どちらかは、図のほかの所から決める。
 */
function separatesNamesFromText(
	lines: string[],
	readsBareText: boolean,
): boolean {
	const notes = markNotes(lines);
	const names = new Set<string>();
	/** 「判定{OK?}」のような、囲み忘れではない形があるか */
	let hasNamedShape = false;
	/** 「在庫あり？」のような、名前を付けずに文字だけで書いた箱があるか */
	let hasBareText = false;
	const references: string[] = [];
	for (const [index, line] of lines.entries()) {
		if (notes[index] || /^\s*subgraph\b/.test(line)) continue;
		const parts = splitNodes(
			replaceSyntaxZenkaku(normalizeSmartQuotes(line), 'flow', readsBareText),
		);
		const linked = markLinked(parts);
		for (const [i, node] of parts.entries()) {
			if (i % 2) continue;
			if (readsBareText && linked[i] && readBareText(node)) {
				hasBareText = true;
				continue;
			}
			const named = readNamedText(node);
			if (named && !isNamedNode(named.name, named.text)) {
				// 「受付(受付を開始)」は、文字のほうに名前も書いてある
				if (isReadableNamedText(named) && named.text.includes(named.name)) {
					return true;
				}
				names.add(named.name.trim());
				continue;
			}
			// 文字を取り除いて、名前と形だけにする。() は、囲み忘れかもしれない形
			let outline = '';
			let last = 0;
			for (const { start, end, enclosed } of readParts(node, FLOW_JOINT)) {
				if (!enclosed) continue;
				const group = node.slice(start, end);
				outline += node.slice(last, start);
				outline += /^\([^"[(]*$/.test(group) ? '()' : '[]';
				last = end;
			}
			outline += node.slice(last);
			const words = outline.trim().split(/[\s,]+/);
			// classDef の行と、class の最後は、箱ではなく色の組の名前
			if (words[0] === 'classDef') continue;
			if (words[0] === 'class') words.pop();
			for (const word of words) {
				const [, id, shape = ''] =
					/^(.*?)(:::.*|@\{.*|[[({].*)?$/.exec(word) ?? [];
				if (shape.startsWith('()')) continue;
				hasNamedShape ||= NON_ASCII.test(id) && /^[[({]/.test(shape);
				references.push(id);
			}
		}
	}
	// 名前だけで箱を指しているか、どの箱も名前と文字を分けている
	return (
		references.some((id) => names.has(id)) || (hasNamedShape && !hasBareText)
	);
}

/**
 * ノードラベル内に未クォートの丸括弧・角括弧・セミコロン・スラッシュ等が含まれている場合、
 * ラベル全体を安全に ["..."] で囲む
 */
export function safeQuoteNodeLabels(
	line: string,
	/** 図の種類の宣言。その種類にない書き方は直さない */
	header = '',
	/** false なら、そのままでは描けない図だけに要る、引用符で囲む修復をしない */
	quoteLabels = true,
	/** false なら、「東京(本社)」を1つの文字とみなさない */
	quoteNames = true,
	/** ほかの行で囲んだ箱の名前 */
	boxes = readBoxNames([]),
	/** true なら、線でつないだ「在庫あり？」も囲む */
	readsBareText = false,
): string {
	let res = line;
	const kind = getDiagramKind(header);
	const isBlock = /^block/i.test(header);
	const isFlow = kind === 'flow';
	const joint = isBlock ? BLOCK_JOINT : FLOW_JOINT;
	// 色の指定の rgb(...) と、マインドマップの ::icon(...) は、箱ではない
	const hasNodes = !/^\s*(?:::|(?:style|classDef|linkStyle)\s)/.test(line);

	if (isFlow && quoteLabels) res = quoteSubgraphTitle(res);

	// 1. 囲み忘れた「東京(本社)」や「在庫あり？」を、1つの文字として囲む
	if (kind === 'outline') {
		// 名前は図に出ず、ほかの行からも指さないので、名前のつもりでは書かない
		res = res.replace(OUTLINE_TEXT, (match, space, name, text) =>
			text.trim() === name
				? match
				: `${space}${writeBox(boxes, `${name}(${text})`)}`,
		);
	} else if (
		isKind(header, FLOW_HEADER) ||
		(quoteLabels && isBlock && hasNodes)
	) {
		// 空白のある名前などは、そのままでは描けない図にしかない
		const readsAnyName =
			isFlow &&
			quoteLabels &&
			hasNodes &&
			!/^\s*(?:subgraph|direction|class|click)\s/.test(res);
		res = replaceNodes(res, joint, (node, isLinked) => {
			const space = /^\s*/.exec(node)?.[0] ?? '';
			const bare =
				readsAnyName && readsBareText && isLinked ? readBareText(node) : null;
			if (bare) return `${space}${writeBox(boxes, bare.text)}${bare.suffix}`;
			const named = readNamedText(node);
			if (!named || !(readsAnyName || isReadableNamedText(named))) return node;
			const { name, text, suffix } = named;
			const id = name.trim();
			// 名前と文字を分けた書き方。空白のある名前は、名前としては読めないので、文字とみなす
			if (
				!isBlock &&
				(isNamedNode(name, text) || (!quoteNames && !/\s/.test(name)))
			) {
				return `${space}${id}(${text})${suffix}`;
			}
			return !isBlock && text.trim() === name
				? node
				: `${space}${writeBox(boxes, `${name}(${text})`)}${suffix}`;
		});
	}

	// 2. ID[...] や ID(...) などのラベルを囲む
	if (
		quoteLabels &&
		hasNodes &&
		isKind(
			header,
			/^(?:flowchart|graph|swimlane|agentflow|mindmap|kanban|block|usecase)/i,
		)
	) {
		res = replaceNodes(
			res,
			joint,
			(node) => quoteBracketedLabels(node, header),
			isFlow ? quoteLinkText : undefined,
		);
	}
	// クラス図の表示名と、空白などのあるER図の別名は、引用符がないと構文エラーになる
	if (quoteLabels && /^(?:classDiagram|erDiagram)/i.test(header)) {
		res = res.replace(
			kind === 'er'
				? /^(\s*[\w-]+)\[(?!\s*")(.+)\](?=\s*(?:\{\s*)?$)/
				: /^(\s*class\s[^["]+)\[(?!\s*")(.+)\](?=\s*(?::::[\w-]+\s*)?(?:\{\s*)?$)/,
			(match, name, label) =>
				kind === 'er' && /^[\p{L}\p{N}_-]+$/u.test(label)
					? match
					: `${name}["${label.trim().replace(/"/g, "'")}"]`,
		);
	}

	// 3. ER図の未クォート日本語リレーション名
	const unquoted = res.lastIndexOf('"') + 1;
	res =
		res.slice(0, unquoted) +
		res
			.slice(unquoted)
			.replace(
				/(\|\|--o\{|\|\|--\|\||\}\|--o\{|\}\|--\|\|)\s*([A-Za-z0-9_]+(?::::[^\s:]+)?)\s*:(?!:)([^\n\r]+)$/,
				(match, rel, entity, rest) => {
					const label = rest.trim();
					// 空白のある名前は、そのまま描けても、2語目からが別の箱になる
					return label !== '' && (quoteLabels || /[\s()]/.test(label))
						? `${rel} ${entity} : "${label}"`
						: match;
				},
			);

	// 4. 日付に付いた曜日 (月) (火) などを除去
	// ガントチャートは、描けても期間を読み違える。ほかの図は、引用符で囲めなかったものが構文エラーになる
	if (quoteLabels || kind === 'gantt') {
		const text = readLeadingText(res, kind);
		res =
			text +
			withProtectedStrings(res.slice(text.length), (syntaxLine) =>
				syntaxLine.replace(DATE_WITH_WEEKDAY, '$1'),
			);
	}

	return res;
}

interface BlockScope {
	type: 'subgraph' | 'brace' | 'sequence_block';
	indent: string;
}

/**
 * 未完了ブロック（subgraphのend閉じ忘れ、class/stateの{}閉じ忘れ）を
 * ネストスタックに基づいて堅牢に追跡・補完する
 */
export function autoCloseBlocks(
	lines: string[],
	/** 図の種類の宣言。シーケンス図のほかでは、行の先頭の loop や break は本文 */
	header = '',
): {
	lines: string[];
	added: string[];
} {
	const hasSequenceBlocks = isKind(header, /^sequenceDiagram/i);
	const result = [...lines];
	const added: string[] = [];
	const stack: (BlockScope & { closed: boolean })[] = [];
	const endScopes: number[] = [];
	const braceScopes: number[] = [];
	const pushScope = (scope: BlockScope) => {
		const index = stack.push({ ...scope, closed: false }) - 1;
		(scope.type === 'brace' ? braceScopes : endScopes).push(index);
	};

	for (const rawLine of result) {
		const line = rawLine.trim();
		// コメント行 %% はスキップ
		if (line.startsWith('%%')) continue;

		const indentMatch = rawLine.match(/^(\s*)/);
		const indent = indentMatch ? indentMatch[1] : '';

		// 1. subgraph 開始
		if (/^subgraph\b/.test(line)) {
			pushScope({ type: 'subgraph', indent });
			continue;
		}

		// 2. sequenceDiagram のブロック構文 (opt, alt, loop, rect, par, critical, break)
		if (
			hasSequenceBlocks &&
			/^(?:opt|alt|loop|rect|par|critical|break)\b/.test(line)
		) {
			pushScope({ type: 'sequence_block', indent });
			continue;
		}

		// 3. 中括弧ブロック開始 (class ... { / state ... {) ※同一行で閉じていないもの
		if (/^(?:class|state)\b.*\{$/.test(line)) {
			pushScope({ type: 'brace', indent });
			continue;
		}

		// 4. end 終了行
		if (line === 'end') {
			const index = endScopes.pop();
			if (index !== undefined) stack[index].closed = true;
			continue;
		}

		// 5. } 終了行
		if (line === '}') {
			const index = braceScopes.pop();
			if (index !== undefined) stack[index].closed = true;
		}
	}

	// スタックに残っている未終了ブロックを後ろから補完
	while (stack.length > 0) {
		const unclosed = stack.pop();
		if (!unclosed) break;
		if (unclosed.closed) continue;

		if (unclosed.type === 'subgraph' || unclosed.type === 'sequence_block') {
			const indent = unclosed.indent || '    ';
			result.push(`${indent}end`);
			added.push(`末尾に閉じタグ \`end\` を補完しました`);
		} else if (unclosed.type === 'brace') {
			const indent = unclosed.indent || '';
			result.push(`${indent}}`);
			added.push(`末尾に閉じ括弧 \`}\` を補完しました`);
		}
	}

	return { lines: result, added };
}

/**
 * 直す範囲。extract は会話文と囲みを外すだけ、indent は全角の空白の字下げも直し、
 * symbols は記号も直し、labels はブロックの閉じ忘れも補って、ラベルも引用符で囲む。
 * blocks と all は、そのままでは描けない図に使う。線でつないだ、文字だけの箱も読み分けて、
 * blocks は記号とブロックの閉じ忘れを、all はすべてを直す
 */
export type RepairScope =
	'extract' | 'indent' | 'symbols' | 'labels' | 'blocks' | 'all';

const ZENKAKU_DESCRIPTION =
	'構文位置の全角記号（矢印・括弧・コロン・スペース）を半角に置換しました';

const SAFE_QUOTES_DESCRIPTION =
	'特殊記号や括弧を含むノードラベルを安全に二重引用符で囲みました';

/**
 * Mermaidコード全体の自動修復を実行するメイン純粋関数
 */
export function repairMermaidCode(
	rawInput: string,
	scope: RepairScope = 'all',
	dropsClosingText = false,
): MermaidRepairResult {
	if (exceedsMaxCharacters(rawInput, MAX_REPAIR_INPUT_LENGTH)) {
		return {
			originalCode: rawInput,
			repairedCode: rawInput,
			isModified: false,
			changes: [],
			error: `入力が大きすぎるため自動修復を行いませんでした（上限${MAX_REPAIR_INPUT_LENGTH.toLocaleString('ja-JP')}文字）`,
		};
	}
	const changes: RepairChange[] = [];

	// Step 1: フェンス・会話文の抽出
	const {
		code: extractedCode,
		extracted,
		fenceRemoved,
	} = extractMermaidCode(rawInput, dropsClosingText);
	if (fenceRemoved || extracted) {
		changes.push({
			lineNumber: 1,
			rule: 'extract-diagram',
			description:
				'Markdownコードフェンスまたは前後の会話テキストを除去しました',
			original: rawInput.slice(0, 40),
			fixed: extractedCode.slice(0, 40),
		});
	}
	if (scope === 'extract') {
		return {
			originalCode: rawInput,
			repairedCode: extractedCode,
			isModified: extractedCode !== rawInput.trim(),
			changes,
		};
	}

	const codeLines = extractedCode.split(/\r?\n/);
	const headerIndex = findDiagramHeader(codeLines);
	const diagramHeader = codeLines[headerIndex]?.trim();
	// 同じ「actor arrow actor:」形でも、flowchartではclass指定等の構文。
	// 実際の図種が分かる場合はsequenceの本文保護を他の文法へ適用しない。
	const diagramKind =
		diagramHeader === undefined ? undefined : getDiagramKind(diagramHeader);
	const processedLines: string[] = [];
	// 宣言より前のfrontmatter・設定・コメントは、文言や設定の値を改変しない
	const preambleEnd = Math.max(headerIndex, 0);
	// 本文が行の先頭から続く図（シーケンス図など）には、引用符で囲む箱がない
	const rawLines = LEADING_TEXT[diagramKind ?? 'other']
		? codeLines
		: [
				...codeLines.slice(0, preambleEnd),
				...joinQuotedLines(codeLines.slice(preambleEnd)),
			];
	const quoteLabels = scope === 'labels' || scope === 'all';
	const readsBareText = scope === 'blocks' || scope === 'all';
	/** 前の行で始まった線の文字（A -- 1行目 ⏎ 2行目 --> B）の続きか */
	let isInLinkText = false;
	const boxes = readBoxNames(rawLines.slice(preambleEnd));
	const quoteNames =
		!isKind(diagramHeader ?? '', FLOW_HEADER) ||
		boxes.hasQuotedNames ||
		!separatesNamesFromText(rawLines.slice(preambleEnd), readsBareText);
	const notes = markNotes(rawLines.slice(preambleEnd));
	const closingText = findClosingText(rawLines);
	/** 名前として読めない文字だけの行。線でつないだ箱と同じ文字なら、あとで箱にする */
	const loneTexts: { index: number; lineNumber: number; line: string }[] = [];
	let nextLineNumber = 1;

	for (let i = 0; i < rawLines.length; i++) {
		const origLine = rawLines[i];
		const lineNumber = nextLineNumber;
		nextLineNumber += origLine.split('\n').length;
		let curLine = origLine;
		if (i < preambleEnd) {
			// 後ろに1文字もない「%%」は、Mermaid がコメントとして読み飛ばさない
			if (curLine.trimStart() === '%%') {
				curLine = '';
				changes.push({
					lineNumber,
					rule: 'empty-comment',
					description: '中身のないコメント（%%）の行を空行にしました',
					original: '%%',
					fixed: '(空行)',
				});
			}
			processedLines.push(curLine);
			continue;
		}

		const isNote = notes[i - preambleEnd];
		if (isNote || scope === 'indent') {
			// 読み上げ用の「accDescr：説明」は、コロンだけを直す
			if (!isNote) curLine = normalizeIndent(origLine);
			else if (scope !== 'indent')
				curLine = origLine.replace(/^(\s*acc\w+\s*)：\s*/, '$1: ');
			if (curLine !== origLine) {
				changes.push({
					lineNumber: lineNumber + findChangedLine(origLine, curLine),
					rule: 'zenkaku-syntax',
					description: ZENKAKU_DESCRIPTION,
					original: origLine.trim(),
					fixed: curLine.trim(),
				});
			}
			processedLines.push(curLine);
			continue;
		}

		// 行の終わりのコメントを、次の行に分ける
		const [statement, comment] =
			diagramKind === 'flow' && quoteLabels
				? splitTrailingComment(curLine)
				: [curLine];
		if (comment !== undefined) {
			changes.push({
				lineNumber: lineNumber + findChangedLine(curLine, statement),
				rule: 'trailing-comment',
				description: '行の終わりのコメント（%%）を次の行に分けました',
				original: curLine.trim(),
				fixed: `${statement.trim()}\n${comment.trim()}`,
			});
			curLine = statement;
		}

		// Step 2: スマートクォート正規化（構文位置のみ）
		const head = readLeadingText(curLine, diagramKind);
		const normalizedQuote =
			head + normalizeSmartQuotes(curLine.slice(head.length), diagramHeader);
		if (normalizedQuote !== curLine) {
			changes.push({
				lineNumber: lineNumber + findChangedLine(curLine, normalizedQuote),
				rule: 'smart-quotes',
				description:
					'スマートクォート（“” ‘’）を標準の半角引用符に置換しました',
				original: curLine.trim(),
				fixed: normalizedQuote.trim(),
			});
			curLine = normalizedQuote;
		}

		// Step 3: 全角記号の置換（構文位置のみ）
		const readsText = readsBareText && !isInLinkText && i < closingText.start;
		const syntaxNormalized = replaceSyntaxZenkaku(
			normalizeIndent(curLine),
			diagramKind,
			readsText,
		);
		if (syntaxNormalized !== curLine) {
			changes.push({
				lineNumber: lineNumber + findChangedLine(curLine, syntaxNormalized),
				rule: 'zenkaku-syntax',
				description: ZENKAKU_DESCRIPTION,
				original: curLine.trim(),
				fixed: syntaxNormalized.trim(),
			});
			curLine = syntaxNormalized;
		}

		// Step 4: 未クォートノードラベルの安全なクォート
		const quotedLine = safeQuoteNodeLabels(
			curLine,
			diagramHeader,
			quoteLabels,
			quoteNames,
			boxes,
			readsText,
		);
		if (quotedLine !== curLine) {
			changes.push({
				lineNumber: lineNumber + findChangedLine(curLine, quotedLine),
				rule: 'safe-quotes',
				description: SAFE_QUOTES_DESCRIPTION,
				original: curLine.trim(),
				fixed: quotedLine.trim(),
			});
			curLine = quotedLine;
		}

		if (diagramKind === 'flow' && readsBareText) {
			const lastJoint = splitNodes(curLine).at(-2);
			if (lastJoint) isInLinkText = /^(?:--|==|-\.)$/.test(lastJoint);
			if (readsText && quoteLabels && readBareText(origLine)) {
				const line = normalizeIndent(origLine);
				loneTexts.push({ index: processedLines.length, lineNumber, line });
			}
		}

		processedLines.push(curLine);
		if (comment !== undefined) processedLines.push(comment);
	}

	for (const { index, lineNumber, line } of loneTexts) {
		if (!boxes.byText.has(line.replace(/\s/g, ''))) continue;
		processedLines[index] = line.replace(/\S.*/, (text) =>
			writeBox(boxes, text),
		);
		changes.push({
			lineNumber,
			rule: 'safe-quotes',
			description: SAFE_QUOTES_DESCRIPTION,
			original: line.trim(),
			fixed: processedLines[index].trim(),
		});
	}
	changes.sort((a, b) => a.lineNumber - b.lineNumber);

	// Step 5: ブロックの閉じ忘れ補完（宣言より前は対象外、図本文のみに適用）
	const preambleLines = processedLines.slice(0, preambleEnd);
	const bodyLines = processedLines.slice(preambleEnd);
	const { lines: closedBody, added } =
		scope === 'indent' || scope === 'symbols'
			? { lines: bodyLines, added: [] }
			: autoCloseBlocks(bodyLines, diagramHeader);
	const finalLines = [...preambleLines, ...closedBody];
	for (const [index, addMsg] of added.entries()) {
		changes.push({
			lineNumber: nextLineNumber + index,
			rule: 'auto-close',
			description: addMsg,
			original: '(未終了ブロック)',
			fixed: closedBody[bodyLines.length + index],
		});
	}

	const repairedCode = finalLines.join('\n');
	const isModified = repairedCode !== rawInput.trim();

	return {
		originalCode: rawInput,
		repairedCode,
		isModified,
		changes,
	};
}
