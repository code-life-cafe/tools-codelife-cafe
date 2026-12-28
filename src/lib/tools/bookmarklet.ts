export type Direction = 'encode' | 'decode';

export interface EncodeOptions {
	iife: boolean;
	minify: boolean;
	externalScriptUrl?: string;
}

export interface DecodeOptions {
	beautify: boolean;
	/** 整形結果の文字数の上限。超えると失敗を返す（省略時は上限なし）。 */
	maxBeautifiedLength?: number;
}

export type EncodeResult =
	{ ok: true; output: string } | { ok: false; error: string };

export type DecodeResult =
	{ ok: true; output: string } | { ok: false; error: string };

const BOOKMARKLET_PREFIX = 'javascript:';
const INDENT_UNIT = '  ';

/** 入力が `javascript:` で始まればデコード、それ以外はエンコードと判定する */
export function detectDirection(input: string): Direction {
	return /^\s*javascript:/i.test(input) ? 'decode' : 'encode';
}

export function isValidExternalScriptUrl(url: string): boolean {
	const trimmed = url.trim();
	try {
		const parsed = new URL(trimmed);
		return (
			(parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
			!/[\s'\\]/.test(trimmed)
		);
	} catch {
		return false;
	}
}

/** コードを即時実行関数（IIFE）でラップする */
export function wrapIIFE(code: string): string {
	return `(() => {\n${code}\n})();`;
}

/** 外部スクリプトを非同期ロードするコード片を生成する（ユーザーコードの前に挿入） */
export function buildExternalScriptSnippet(url: string): string {
	const safeUrlLiteral = JSON.stringify(new URL(url.trim()).href);
	return `var s=document.createElement('script');s.src=${safeUrlLiteral};document.body.appendChild(s);`;
}

type OpaqueKind =
	'string' | 'template' | 'regex' | 'lineComment' | 'blockComment';

/** 整形・圧縮で中身を変えない範囲（`end` はその次の位置）。 */
interface OpaqueSegment {
	kind: OpaqueKind;
	start: number;
	end: number;
}

const LINE_BREAK = /[\r\n\u2028\u2029]/;
const WORD_CHAR = /[\w$\u0080-\uffff]/;
// 直後の `/` が割り算ではなく正規表現の始まりになる語
const KEYWORDS_BEFORE_REGEX = new Set([
	'return',
	'typeof',
	'instanceof',
	'in',
	'of',
	'new',
	'delete',
	'void',
	'throw',
	'case',
	'do',
	'else',
	'yield',
	'await',
]);
const LONGEST_KEYWORD = 10;

/**
 * 文字列・テンプレート文字列・正規表現・コメントの範囲を、先頭から順に返す。
 * 入れ子のテンプレート文字列（`${...}` の中のバッククォート）は、外側の1つの範囲にまとめる。
 *
 * `/` が割り算か正規表現かは、直前の語で決める（構文解析はしない）。
 * 値の後ろ（名前・数値・`)`・`]`・`++`・`--`・文字列・正規表現）は割り算、それ以外は正規表現。
 * `if (a) /b/.test(c)` のように `)` の直後に書いた正規表現は、割り算として読む（#1078 に残した限界）。
 * 行の中に閉じる `/` がなければ割り算として読み、その行では正規表現を探さない
 * （探し直すと、時間が入力の長さの2乗になる）。
 */
function findOpaqueSegments(code: string): OpaqueSegment[] {
	const segments: OpaqueSegment[] = [];
	// テンプレート文字列の入れ子。数値は `${` の中の `{` の深さ、-1 は地の文
	const templates: number[] = [];
	let templateStart = 0;
	let regexAllowed = true;
	let wordStart = -1;
	let noRegexBefore = 0;

	const push = (kind: OpaqueKind, start: number, end: number) => {
		if (templates.length === 0) segments.push({ kind, start, end });
	};
	const endWord = (end: number) => {
		if (wordStart === -1) return;
		const afterDot = code[wordStart - 1] === '.';
		regexAllowed =
			!afterDot &&
			end - wordStart <= LONGEST_KEYWORD &&
			KEYWORDS_BEFORE_REGEX.has(code.slice(wordStart, end));
		wordStart = -1;
	};

	let i = 0;
	while (i < code.length) {
		const ch = code[i];

		if (templates.length > 0 && templates[templates.length - 1] === -1) {
			// テンプレート文字列の地の文
			if (ch === '\\') {
				i += 2;
			} else if (ch === '`') {
				templates.pop();
				i++;
				push('template', templateStart, i);
				regexAllowed = false;
			} else if (ch === '$' && code[i + 1] === '{') {
				templates.push(0);
				regexAllowed = true;
				i += 2;
			} else {
				i++;
			}
			continue;
		}

		// 数値の中の `.`（`1.5`・`1.`）は語の続きとして読む
		const inNumber = wordStart !== -1 && /\d/.test(code[wordStart]);
		if (WORD_CHAR.test(ch) || (ch === '.' && inNumber)) {
			if (wordStart === -1) wordStart = i;
			i++;
			continue;
		}
		endWord(i);

		if (/\s/.test(ch)) {
			i++;
			continue;
		}
		if (ch === '\\') {
			// 文字列の外の `\`（名前の中の `\u0061` など）。次の文字を引用符として読まない
			regexAllowed = false;
			i += 2;
			continue;
		}
		if (ch === "'" || ch === '"') {
			let end = i + 1;
			while (end < code.length && code[end] !== ch) {
				end += code[end] === '\\' ? 2 : 1;
			}
			end = Math.min(end + 1, code.length);
			push('string', i, end);
			regexAllowed = false;
			i = end;
			continue;
		}
		if (ch === '`') {
			if (templates.length === 0) templateStart = i;
			templates.push(-1);
			i++;
			continue;
		}
		if (ch === '/' && code[i + 1] === '/') {
			let end = i + 2;
			while (end < code.length && !LINE_BREAK.test(code[end])) end++;
			push('lineComment', i, end);
			i = end;
			continue;
		}
		if (ch === '/' && code[i + 1] === '*') {
			const close = code.indexOf('*/', i + 2);
			const end = close === -1 ? code.length : close + 2;
			push('blockComment', i, end);
			i = end;
			continue;
		}
		if (ch === '/' && regexAllowed && i >= noRegexBefore) {
			let end = i + 1;
			let inClass = false;
			let closed = false;
			while (end < code.length && !LINE_BREAK.test(code[end])) {
				const c = code[end];
				if (c === '\\') {
					end += 2;
					continue;
				}
				if (c === '[') inClass = true;
				else if (c === ']') inClass = false;
				else if (c === '/' && !inClass) {
					closed = true;
					break;
				}
				end++;
			}
			if (closed) {
				end++;
				while (end < code.length && WORD_CHAR.test(code[end])) end++;
				push('regex', i, end);
				regexAllowed = false;
				i = end;
				continue;
			}
			noRegexBefore = end;
		}

		if (templates.length > 0) {
			if (ch === '{') templates[templates.length - 1]++;
			else if (ch === '}') {
				if (templates[templates.length - 1] === 0) {
					// `${...}` の終わり。地の文へ戻る
					templates.pop();
					i++;
					continue;
				}
				templates[templates.length - 1]--;
			}
		}
		if (ch === ')' || ch === ']') regexAllowed = false;
		else if ((ch === '+' || ch === '-') && code[i - 1] === ch) {
			// `i++ / 2` の後置。前置の `++` の直後に正規表現を書くことはない
			regexAllowed = false;
		} else regexAllowed = true;
		i++;
	}
	// 閉じていないテンプレート文字列は、最後までを1つの範囲にする
	if (templates.length > 0) {
		segments.push({ kind: 'template', start: templateStart, end: code.length });
	}
	return segments;
}

/**
 * 安全な範囲でのminify: `//`・`/* *‍/`コメントの削除と、文字列外の水平空白の単一空白化のみ行う。
 * ASIを保つため、コメント内も含めて改行は保持する。
 * 文字列（'・"・`）と正規表現の中のコメント記号や空白は変更しない（範囲の決め方は `findOpaqueSegments`）。
 */
export function minifyJs(code: string): string {
	let out = '';
	// 末尾の空白1つは書き込まずに保留する。改行の直前なら捨て、それ以外は次の文字の前に書く。
	// （出力全体を毎回走査すると、入力の長さの2乗の時間がかかる）
	let pendingSpace = false;
	let endsWithLineBreak = false;
	const segments = findOpaqueSegments(code);
	let segmentIndex = 0;

	const append = (text: string) => {
		out += pendingSpace ? ` ${text}` : text;
		pendingSpace = false;
		endsWithLineBreak = false;
	};
	const appendLineBreak = (ch: string) => {
		pendingSpace = false;
		out += ch;
		endsWithLineBreak = true;
	};

	for (let i = 0; i < code.length; i++) {
		const segment = segments[segmentIndex];
		if (segment && segment.start === i) {
			segmentIndex++;
			if (segment.kind === 'blockComment') {
				// コメントを空白として扱い、前後のトークンの結合を防ぐ。
				if (!endsWithLineBreak) pendingSpace = true;
				// コメント中の改行もASIに影響する。
				for (let j = i; j < segment.end; j++) {
					if (LINE_BREAK.test(code[j])) appendLineBreak(code[j]);
				}
			} else if (segment.kind !== 'lineComment') {
				append(code.slice(i, segment.end));
			}
			i = segment.end - 1;
			continue;
		}

		const ch = code[i];
		if (LINE_BREAK.test(ch)) {
			appendLineBreak(ch);
			continue;
		}
		if (/\s/.test(ch)) {
			if (!endsWithLineBreak) pendingSpace = true;
			continue;
		}
		append(ch);
	}

	return out.trim();
}

/** 整形結果が `maxLength` を超えたときに `beautifyJs` が投げる。 */
export class BeautifyTooLargeError extends Error {}

function trimEndSpaces(text: string): string {
	let end = text.length;
	while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) end--;
	return end === text.length ? text : text.slice(0, end);
}

/**
 * 簡易整形: 文字列外の `;`・`{`・`}` の後（`}` は前後）に改行を挿入し、
 * `{` の深さに応じてインデントする。複雑な構文（forの`;`区切り等）では不十分な場合がある。
 *
 * 元のコードの改行は残す。空白に置き換えると、行コメントが後ろの行を飲み込み、
 * セミコロンを省略した行がつながって、コードの意味が変わる（#1073）。
 * 文字列・正規表現・コメントの中身は変えない（範囲の決め方は `findOpaqueSegments`）。
 *
 * `{` が連続する入力では字下げが積み重なり、結果が入力の長さの2乗になる。
 * `maxLength` を渡すと、途中の長さがそれを超えた時点で `BeautifyTooLargeError` を投げる。
 */
export function beautifyJs(
	code: string,
	maxLength = Number.POSITIVE_INFINITY,
): string {
	// 改行で区切った断片ごとに持つ（出力全体を毎回走査すると2乗以上の時間がかかる）
	const chunks: string[] = [];
	let current = '';
	// 出力の最後の1文字（先頭では空）。current を毎回読むと長い1行で2乗時間になる
	let last = '';
	// chunks を改行でつないだときの長さ（最後の改行を含む）
	let length = 0;
	let depth = 0;
	const segments = findOpaqueSegments(code);
	let segmentIndex = 0;
	let unclosed = false;

	const append = (text: string) => {
		current += text;
		last = text[text.length - 1];
	};
	const pushChunk = (chunk: string) => {
		// 文字列やコメントを含む断片は空にならないので、ここで捨てるのは整形で不要になった空行だけ
		if (chunk.trim() === '') return;
		chunks.push(chunk);
		length += chunk.length + 1;
		if (length - 1 > maxLength) throw new BeautifyTooLargeError();
	};
	const breakLine = () => {
		pushChunk(trimEndSpaces(current));
		current = INDENT_UNIT.repeat(depth);
		last = '\n';
	};

	for (let i = 0; i < code.length; i++) {
		const segment = segments[segmentIndex];
		if (segment && segment.start === i) {
			segmentIndex++;
			append(code.slice(i, segment.end));
			i = segment.end - 1;
			unclosed = segment.kind === 'string' || segment.kind === 'template';
			continue;
		}
		unclosed = false;

		const ch = code[i];
		const next = code[i + 1];

		// 文字列の外の `\`（名前の中の `\u0061` など）は、次の文字と組でそのまま残す
		if (ch === '\\' && next !== undefined) {
			append(ch + next);
			i++;
			continue;
		}
		if (ch === '{') {
			append(ch);
			depth++;
			breakLine();
			continue;
		}
		if (ch === '}') {
			depth = Math.max(depth - 1, 0);
			breakLine();
			append(ch);
			breakLine();
			continue;
		}
		if (ch === ';') {
			append(ch);
			breakLine();
			continue;
		}
		if (LINE_BREAK.test(ch)) {
			// 空行のたびに字下げを作って捨てると、深い入れ子では時間が深さ×行数になる
			if (last !== '\n') breakLine();
			continue;
		}
		if (/\s/.test(ch)) {
			// 出力の先頭、改行・字下げの直後、空白の直後には空白を足さない
			if (last === '' || last === '\n' || last === ' ') continue;
			append(' ');
			continue;
		}
		append(ch);
	}
	// 文字列で終わるときは、末尾の空白も文字列の中身（引用符が閉じていない）なのでそのまま残す
	pushChunk(unclosed ? current : trimEndSpaces(current));
	return chunks.join('\n');
}

/**
 * JS → Bookmarklet変換。IIFEラップ → minify → 外部スクリプト挿入 → URIエンコードの順で処理する。
 */
export function encodeBookmarklet(
	code: string,
	options: EncodeOptions,
): EncodeResult {
	if (!code.trim()) {
		return { ok: false, error: 'JavaScriptコードを入力してください。' };
	}

	let externalSnippet = '';
	const externalUrl = options.externalScriptUrl?.trim();
	if (externalUrl) {
		if (!isValidExternalScriptUrl(externalUrl)) {
			return {
				ok: false,
				error:
					'外部スクリプトのURLは http:// または https:// で始まる必要があります。',
			};
		}
		externalSnippet = buildExternalScriptSnippet(externalUrl);
	}

	let body = code;
	if (options.iife) body = wrapIIFE(body);
	if (options.minify) body = minifyJs(body);

	const combined = externalSnippet + body;

	let encoded: string;
	try {
		encoded = encodeURIComponent(combined);
	} catch {
		return { ok: false, error: 'エンコードに失敗しました。' };
	}

	return { ok: true, output: `${BOOKMARKLET_PREFIX}${encoded}` };
}

/**
 * Bookmarklet → JS変換。`javascript:` 除去 → URIデコード → 必要に応じて簡易整形の順で処理する。
 */
export function decodeBookmarklet(
	input: string,
	options: DecodeOptions,
): DecodeResult {
	const trimmed = input.trim();
	if (!trimmed) {
		return {
			ok: false,
			error: 'bookmarkletのURLまたはコードを入力してください。',
		};
	}

	const stripped = trimmed.replace(/^javascript:/i, '');

	let decoded: string;
	try {
		decoded = decodeURIComponent(stripped);
	} catch {
		return {
			ok: false,
			error: '不正なURIエンコードです。bookmarkletの形式を確認してください。',
		};
	}

	if (!options.beautify) return { ok: true, output: decoded };
	try {
		return {
			ok: true,
			output: beautifyJs(decoded, options.maxBeautifiedLength),
		};
	} catch (error) {
		if (!(error instanceof BeautifyTooLargeError)) throw error;
		return {
			ok: false,
			error:
				'整形後のコードが大きすぎます。波括弧の入れ子が深すぎないか確認してください。',
		};
	}
}
