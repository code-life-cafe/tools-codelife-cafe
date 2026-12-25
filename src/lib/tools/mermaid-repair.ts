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

/**
 * AIが出力したMarkdownコードフェンスや前後の会話テキストを検出し、
 * 純粋なMermaidコードブロックを抽出する
 */
export function extractMermaidCode(rawText: string): {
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
			inDescription || /^\s*%%(?!\{)|^[ \t]*acc(?:Title|Descr)\s*:/.test(line);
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

/** 従来の引用文字列regexと同じマッチ範囲を、未閉じ入力も線形で求める。 */
export function protectQuotedStrings(
	line: string,
	protect: (literal: string) => string,
): string {
	if (!line.includes('"') && !line.includes("'")) return line;
	const n = line.length;
	const doubleEnds = new Int32Array(n + 1).fill(-1);
	const singleEnds = new Int32Array(n + 1).fill(-1);
	const barriers = new Int32Array(n + 1).fill(-1);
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
	for (let i = n - 1; i >= 0; i--) {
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
	const excluded = '->|;:[({';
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
): string {
	const labels: string[] = [];
	const prefix = markerPrefix(line, 'LABEL');
	// ノードID + 開き括弧 + 中身 + 閉じ括弧
	// 例: A[ラベル], node1(ラベル), A{ラベル}, A([ラベル]), A[[ラベル]], A((ラベル))
	// 閉じ括弧の直後は、インラインクラス（:::name）に続いて接続子・区切り・行末のいずれかが続く場合に限る。
	// 接続子: -- / -. / == / ~~~（不可視リンク）/ <- <=（双方向）/ o-- x--（丸・バツ端）/ 全角矢印
	const protectedLine = protectNodeLabelBodies(line, (content) => {
		labels.push(content);
		return `${prefix}${labels.length - 1}__`;
	});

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

/** 半角のかっこの対の中にある位置を 1 にする */
function markEnclosed(text: string): Uint8Array {
	const enclosed = new Uint8Array(text.length);
	const opened: Record<string, number[]> = { ']': [], ')': [], '}': [] };
	const pairs: Record<string, string> = { '[': ']', '(': ')', '{': '}' };
	const depth = new Int32Array(text.length + 1);
	for (let index = 0; index < text.length; index++) {
		const char = text[index];
		if (char in pairs) opened[pairs[char]].push(index);
		const start = opened[char]?.pop();
		if (start === undefined) continue;
		depth[start]++;
		depth[index]--;
	}
	for (let index = 0, sum = 0; index < text.length; index++) {
		sum += depth[index];
		enclosed[index] = sum > 0 ? 1 : 0;
	}
	return enclosed;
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
): string {
	if (!text.includes(open) || !text.includes(close)) return text;
	const nextClose = new Int32Array(text.length + 1).fill(-1);
	for (let index = text.length - 1; index >= 0; index--)
		nextClose[index] = text[index] === close ? index : nextClose[index + 1];
	const enclosed = markEnclosed(text);
	const parts: string[] = [];
	let start = 0;
	for (let index = 0; index < text.length; index++) {
		const before = text[index - 1] ?? '';
		if (
			text[index] !== open ||
			(requireId && !/[A-Za-z0-9_]/.test(before)) ||
			// 「A[案1（仮）]」の（）は文字。「A{｛甲｝}」と、中が引用符で囲まれたものは、囲み
			(enclosed[index] &&
				before !== opening &&
				!text.startsWith(STRING_MARKER, index + 1))
		)
			continue;
		const end = nextClose[index + 1];
		if (end < 0) break;
		parts.push(
			text.slice(start, index),
			opening,
			text.slice(index + 1, end),
			closing,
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

/** 線のない図。→ は、いつも文字 */
const LINELESS_KINDS: ReadonlySet<DiagramKind | undefined> = new Set([
	'gantt',
	'timeline',
	'journey',
	'outline',
]);

function getDiagramKind(header: string): DiagramKind {
	if (/^sequenceDiagram\b/i.test(header)) return 'sequence';
	if (/^erDiagram\b/i.test(header)) return 'er';
	if (/^gantt\b/i.test(header)) return 'gantt';
	if (/^timeline\b/i.test(header)) return 'timeline';
	if (/^journey\b/i.test(header)) return 'journey';
	if (/^(?:mindmap|kanban)\b/i.test(header)) return 'outline';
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

export function replaceSyntaxZenkaku(
	line: string,
	diagramKind?: DiagramKind,
): string {
	// 囲みのない行は、「SNS（広告）」も文字で、丸い箱ではない。root は、中心の箱に付ける名前
	if (
		diagramKind === 'outline' &&
		!/[［｛]|^\s*root（[^（）]+）\s*$/.test(line)
	) {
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
			let result = replaceSyntaxZenkaku(sequence[1], 'other');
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

		// 3. ノード定義括弧の全角ブラケット・全角丸括弧・全角波括弧を半角化
		res = replaceFullWidthBrackets(res, '［', '］', '[', ']', true);
		res = replaceFullWidthBrackets(res, '（', '）', '(', ')', true);
		res = replaceFullWidthBrackets(res, '｛', '｝', '{', '}', true);
		res = replaceFullWidthBrackets(res, '｛', '｝', '{', '}', false);

		// 箱の後ろの、色などを指定する :::。箱の中の「(仮) ：：：」は文字
		const enclosed = markEnclosed(res);
		res = res.replace(/(?<=[\])}])(?:\s*[:：]){3}\s*/g, (colons, offset) =>
			enclosed[offset] ? colons : ':::',
		);

		// 4. ノードラベル本文を保護した上で、構文位置の矢印・コロン・カンマを置換
		res = withProtectedNodeLabels(res, (nodeProtected) => {
			let s = nodeProtected;

			// 構文位置の全角矢印・長音混入矢印（ノードラベル本文は上記で保護済み。
			// エッジラベルの本文も保護して、構文部分だけを置換する。
			// 対象: 接続子直後の |...| と、A -- text --> B 形式の text）
			const edgeLabels: string[] = [];
			const edgePrefix = markerPrefix(s, 'EDGE');
			const protectEdgeLabel = (label: string) => {
				edgeLabels.push(label);
				return `${edgePrefix}${edgeLabels.length - 1}__`;
			};
			s = s.replace(/(?<=[-=>.ox~→＞])\|[^|\n]*\|/g, protectEdgeLabel);
			s = protectDashedEdgeLabels(s, protectEdgeLabel);
			s = s.replace(/ーー＞/g, '-->');
			s = s.replace(/ーー>>/g, '-->>');
			s = s.replace(/ー+/g, (marks, offset, source) =>
				source[offset + marks.length] === '>' ? '--' : marks,
			);
			s = s.replace(/--＞/g, '-->');
			if (!LINELESS_KINDS.has(diagramKind)) s = s.replace(/→/g, '-->');
			s = s.replace(/==＞/g, '==>');
			s = restoreMarkers(s, edgePrefix, edgeLabels);

			// 構文位置の全角コロン（ラベル本文は上記で保護済み）
			s = s.replace(/(>>|-->>|->|-->|--|==|--x|-x)：/g, '$1: ');
			s = s.replace(/(\S)\s*：\s*/g, '$1: ');

			// gantt: 全角カンマ
			s = s.replace(/，/g, ', ');

			return s;
		});

		return res;
	});
}

/**
 * 箱1つの `ID<open>本文<close>` を fn(id, 本文) の戻り値へ置換する。正規表現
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
	open: string,
	close: string,
	fn: (id: string, content: string) => string,
): string {
	if (!s.includes(open) || !s.includes(close)) return s;
	const n = s.length;
	const isWord = (i: number): boolean => {
		const c = s.charCodeAt(i);
		return (
			(c >= 48 && c <= 57) ||
			(c >= 65 && c <= 90) ||
			(c >= 97 && c <= 122) ||
			c === 95
		);
	};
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
	const follow = /:::|@\{|(?::\d+\s*)?(?:[\p{L}\p{N}_-]+@)?$/uy;
	const followOk = (x: number): boolean => {
		const z = wsEnd[x];
		follow.lastIndex = z;
		return follow.test(s);
	};
	const nextClose = new Int32Array(n + 2).fill(-1);
	for (let e = n - 1; e >= 0; e--) {
		nextClose[e] = s[e] === close && followOk(e + 1) ? e : nextClose[e + 1];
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
		if (s[re] === open && re + 1 <= n && nextClose[re + 1] !== -1) {
			let e = nextClose[re + 1];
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
			out += s.slice(last, p) + fn(s.slice(p, re), s.slice(re + 1, e));
			last = e + 1;
			p = last;
		} else {
			p = re;
		}
	}
	return out + s.slice(last);
}

/**
 * 複合括弧の形状（円 ((x)) / サブルーチン [[x]] / スタジアム ([x]) / 円柱 [(x)]）の
 * 内側括弧を取り除いた本文を返す。形状でなければ null。
 * 本文側に同種の括弧が残る場合はネストの判別ができないため形状とみなさない。
 */
function splitCompoundShape(
	content: string,
): { inner: string; open: string; close: string } | null {
	const pairs: Record<string, string> = { '(': ')', '[': ']' };
	const open = content[0];
	const close = pairs[open];
	if (!close || !content.endsWith(close) || content.length < 2) return null;
	const inner = content.slice(1, -1);
	// 引用符で囲まれた本文は括弧を含んでいても曖昧さがない
	const quoted = /^\s*"[^"]*"\s*$/.test(inner);
	if (!quoted && (inner.includes(open) || inner.includes(close))) return null;
	return { inner, open, close };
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

/** ID[...] と ID(...) のラベルを、必要なときだけ引用符で囲む */
function quoteBracketedLabels(node: string, isBlock: boolean): string {
	let res = node;
	// ブロック図は、引用符のない文字を描けない
	const needsQuotes = (label: string) =>
		isBlock || /[()[\]{}|;/:,\s]/.test(label);

	// 1. 角括弧ノード: ID[...] を安全にクォート
	res = replaceBracketedNodes(res, '[', ']', (id, content) => {
		const shape = splitCompoundShape(content);
		if (shape) {
			const body = quoteShapeInner(shape.inner, isBlock);
			return `${id}[${shape.open}${body}${shape.close}]`;
		}
		const trimmed = content.trim();
		// [/"文字"/] と [\"文字"\] は、引用符で囲んだ文字のある平行四辺形と台形
		if (/^[/\\]?\s*".*"\s*[/\\]?$/s.test(trimmed)) {
			return `${id}[${content}]`;
		}
		if (needsQuotes(trimmed)) {
			return `${id}["${trimmed.replace(/"/g, "'")}"]`;
		}
		return `${id}[${content}]`;
	});

	// 2. 丸括弧ノード（角丸ノード）: ID(...)
	res = replaceBracketedNodes(res, '(', ')', (id, content) => {
		const shape = splitCompoundShape(content);
		if (shape) {
			const body = quoteShapeInner(shape.inner, isBlock);
			return `${id}(${shape.open}${body}${shape.close})`;
		}
		const trimmed = content.trim();
		if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
			return `${id}(${content})`;
		}
		if (needsQuotes(trimmed)) {
			return `${id}("${trimmed.replace(/"/g, "'")}")`;
		}
		return `${id}(${content})`;
	});

	return res;
}

/** 引用符とかっこの組。中の「書類 & 面接」や「A --> B」は、文字の一部 */
const ENCLOSED = [
	'"[^"]*"',
	...[String.raw`\[\]`, String.raw`\(\)`, String.raw`\{\}`].map((pair) => {
		const [open, close] = [pair.slice(0, 2), pair.slice(2)];
		// ["…"] と、引用符の外にもう1つ記号がある [("…")] や [/"…"/]
		const quoted = String.raw`${open}\s*(?:[[({/\\]\s*)?"[^"]*"\s*(?:[\])}/\\]\s*)?${close}`;
		// 「売上[万円] & 利益」のように、同じ形のかっこが中に1段あるものまで。
		// 1つの箱を2とおりに読ませると、閉じ忘れの後ろの箱の数だけ、時間が倍になる
		return `${quoted}|${open}(?:${quoted}|(?!${quoted})${open}[^${pair}]*${close}|[^${pair}])*${close}`;
	}),
].join('|');

// 箱をつなぐ線。文字付きの線（-- はい -->）は、文字の後ろの記号までを1つの線とみなす（Mermaid と同じ）
const LINKS = [
	'--+[-xo>]|--(?:"[^"]*"|[^-"]|-(?!-))*?--+[-xo>]',
	'==+[=xo>]|==(?:"[^"]*"|[^="]|=(?!=))*?==+[=xo>]',
	String.raw`-?(?<!\.)\.+-[xo>]?|-\.(?:"[^"]*"|[^."-]|-(?!\.)|\.(?!-))*?(?<!\.)\.+-[xo>]?`,
	'~{3,}',
].join('|');
/** 箱の間にあるもの（線と、箱を並べる記号） */
const JOINT = String.raw`(?:(?<!\w)[xo]|<)?(?:${LINKS})(?:\s*\|(?:\s*"[^"]*"\s*|[^|\n]*)\|)?|;|\s&(?=\s)|--|==|-\.`;
const FLOW_JOINT = new RegExp(`${ENCLOSED}|(${JOINT})`, 'g');
/** ブロック図は、箱を空白で区切って並べる */
const BLOCK_JOINT = new RegExp(String.raw`${ENCLOSED}|(${JOINT}|\s+)`, 'g');

/** 行を、箱と、箱の間にあるものに分ける。箱は偶数番目 */
function splitNodes(line: string, joint = FLOW_JOINT): string[] {
	const parts: string[] = [];
	let start = 0;
	for (const { 1: between, index } of line.matchAll(joint)) {
		if (between === undefined) continue;
		parts.push(line.slice(start, index), between);
		start = index + between.length;
	}
	parts.push(line.slice(start));
	return parts;
}

/** 箱だけを fn の戻り値に置き換える */
function replaceNodes(
	line: string,
	joint: RegExp,
	fn: (node: string) => string,
): string {
	return splitNodes(line, joint)
		.map((part, i) => (i % 2 ? part : fn(part)))
		.join('');
}

// 「東京(本社)」のような、名前と、かっこの中の文字。後ろに、色や線の名前などの指定が続くことがある。
// 英数字だけの名前（node1、api-server）は、箱を指すための名前で、図に出す文字ではない
const NAMED_TEXT =
	/^(\s*)(?![\w-]+\()([^\s[({|>]+)\(([^()"]+)\)(?=(?::::[^\s:;@]+|:\d+)?\s*(?:@\{[\s\S]*|[^\s"@]+@)?$)/;
/** 行がそのまま文字になる図の「東京(本社)」。::icon(…) は、絵の指定 */
const OUTLINE_TEXT = /^(\s*)(?![\w-]+\(|::)([^\s[({]+)\(([^()"]+)\)(?=\s*$)/;
/** 箱を名前で指す図で、名前に使う番号（1.1） */
const NUMBERING = /^\d+(?:\.\d+)+$/;

/** フローチャートの「1.1(要件定義)」や「開始([開始])」のような、名前と文字を分けた書き方か */
function isNamedNode(name: string, text: string): boolean {
	return NUMBERING.test(name) || text.trimStart().startsWith('[');
}

const FLOW_HEADER = /^(?:flowchart|graph|swimlane|agentflow)/i;
/** 箱の文字。A>文字] は、旗の形 */
const ENCLOSED_TEXT = new RegExp(String.raw`${ENCLOSED}|>[^>[\]]*\]`, 'g');

/** 前に囲んだ node_東京["東京(本社)"] がある行か */
function hasQuotedName(line: string): boolean {
	return [...line.matchAll(/\["([^"()]+)\([^"()]+\)"\]/g)].some(
		({ 1: name, index }) => line.slice(0, index).endsWith(`node_${name}`),
	);
}

/**
 * フローチャートの「東京(本社)」は、名前（東京）と文字（本社）を分ける正しい書き方でも、
 * 1つの文字の囲み忘れでもある。分けて書いた図なら true。どちらかは、図のほかの所から決める。
 */
function separatesNamesFromText(lines: string[]): boolean {
	// 直したコードをエディタに反映して、続きを書いた図
	if (lines.some(hasQuotedName)) return false;
	const notes = markNotes(lines);
	const names = new Set<string>();
	const references: string[] = [];
	for (const [index, line] of lines.entries()) {
		if (notes[index] || /^\s*subgraph\b/.test(line)) continue;
		const nodes = splitNodes(
			replaceSyntaxZenkaku(normalizeSmartQuotes(line), 'other'),
		).filter((_, i) => i % 2 === 0);
		for (const node of nodes) {
			const [, , name, text] = NAMED_TEXT.exec(node) ?? [];
			if (name && !isNamedNode(name, text)) {
				// 「受付(受付を開始)」は、文字のほうに名前も書いてある
				if (text.includes(name)) return true;
				names.add(name);
				continue;
			}
			// 文字を取り除いて、名前と形だけにする。() は、囲み忘れかもしれない形
			const outline = node.replace(ENCLOSED_TEXT, (group) =>
				/^\([^"[(]*$/.test(group) ? '()' : '[]',
			);
			const words = outline.trim().split(/[\s,]+/);
			// classDef の行と、class の最後は、箱ではなく色の組の名前
			if (words[0] === 'classDef') continue;
			if (words[0] === 'class') words.pop();
			for (const word of words) {
				const [, id, shape = ''] =
					/^(.*?)(:::.*|@\{.*|[[({].*)?$/.exec(word) ?? [];
				if (shape.startsWith('()')) continue;
				// 「判定{OK?}」のような、囲み忘れではない形がある
				if (NON_ASCII.test(id) && /^[[({]/.test(shape)) return true;
				references.push(id);
			}
		}
	}
	// 名前だけで箱を指している
	return references.some((id) => names.has(id));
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
): string {
	let res = line;
	const kind = getDiagramKind(header);
	const isBlock = /^block/i.test(header);
	const joint = isBlock ? BLOCK_JOINT : FLOW_JOINT;
	// 色の指定の rgb(...) と、マインドマップの ::icon(...) は、箱ではない
	const hasNodes = !/^\s*(?:::|(?:style|classDef|linkStyle)\s)/.test(line);

	// 1. 囲み忘れた「東京(本社)」を、1つの文字として囲む
	const quoteText = (
		match: string,
		space: string,
		name: string,
		text: string,
	) =>
		text.trim() === name && !isBlock
			? match
			: `${space}node_${name}["${name}(${text})"]`;
	if (kind === 'outline') {
		// 名前は図に出ず、ほかの行からも指さないので、名前のつもりでは書かない
		res = res.replace(OUTLINE_TEXT, quoteText);
	} else if (isKind(header, FLOW_HEADER)) {
		res = replaceNodes(res, joint, (node) =>
			node.replace(NAMED_TEXT, (match, space, name, text) => {
				if (quoteNames && !isNamedNode(name, text)) {
					return quoteText(match, space, name, text);
				}
				// 名前と文字を分けた「受付(書類[原本]を預かる)」は、文字だけを囲む。([開始]) は、形
				return quoteLabels && /^\s*[^\s[].*?[[\]{}|]/s.test(text)
					? `${space}${name}("${text}")`
					: match;
			}),
		);
	} else if (quoteLabels && isBlock && hasNodes) {
		res = replaceNodes(res, joint, (node) =>
			node.replace(NAMED_TEXT, quoteText),
		);
	}

	// 2. ID[...] と ID(...) のラベルを囲む
	if (
		quoteLabels &&
		hasNodes &&
		isKind(
			header,
			/^(?:flowchart|graph|swimlane|agentflow|mindmap|kanban|block|usecase)/i,
		)
	) {
		res = replaceNodes(res, joint, (node) =>
			quoteBracketedLabels(node, isBlock),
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
				syntaxLine.replace(/(\d{4}-\d{2}-\d{2})\s*\([日月火水木金土]\)/g, '$1'),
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
 * symbols は記号も直し、blocks はブロックの閉じ忘れも補い、all はラベルも引用符で囲む
 */
export type RepairScope = 'extract' | 'indent' | 'symbols' | 'blocks' | 'all';

const ZENKAKU_DESCRIPTION =
	'構文位置の全角記号（矢印・括弧・コロン・スペース）を半角に置換しました';

/**
 * Mermaidコード全体の自動修復を実行するメイン純粋関数
 */
export function repairMermaidCode(
	rawInput: string,
	scope: RepairScope = 'all',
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
	} = extractMermaidCode(rawInput);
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
	const quoteNames =
		!isKind(diagramHeader ?? '', FLOW_HEADER) ||
		!separatesNamesFromText(rawLines.slice(preambleEnd));
	const notes = markNotes(rawLines.slice(preambleEnd));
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

		if (notes[i - preambleEnd]) {
			processedLines.push(curLine);
			continue;
		}

		if (scope === 'indent') {
			curLine = normalizeIndent(origLine);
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
		const syntaxNormalized = replaceSyntaxZenkaku(
			normalizeIndent(curLine),
			diagramKind,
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
			scope === 'all',
			quoteNames,
		);
		if (quotedLine !== curLine) {
			changes.push({
				lineNumber: lineNumber + findChangedLine(curLine, quotedLine),
				rule: 'safe-quotes',
				description:
					'特殊記号や括弧を含むノードラベルを安全に二重引用符で囲みました',
				original: curLine.trim(),
				fixed: quotedLine.trim(),
			});
			curLine = quotedLine;
		}

		processedLines.push(curLine);
	}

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
