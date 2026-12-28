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

/**
 * 安全な範囲でのminify: `//`・`/* *‍/`コメントの削除と、文字列外の水平空白の単一空白化のみ行う。
 * ASIを保つため、コメント内も含めて改行は保持する。
 * 文字列（'・"・`）内のコメント記号や空白は変更しない。
 */
export function minifyJs(code: string): string {
	let out = '';
	// 末尾の空白1つは書き込まずに保留する。改行の直前なら捨て、それ以外は次の文字の前に書く。
	// （出力全体を毎回走査すると、入力の長さの2乗の時間がかかる）
	let pendingSpace = false;
	let endsWithLineBreak = false;
	let quote: "'" | '"' | '`' | null = null;
	let inLineComment = false;
	let inBlockComment = false;

	const append = (text: string) => {
		out += pendingSpace ? ` ${text}` : text;
		pendingSpace = false;
		endsWithLineBreak = false;
	};

	for (let i = 0; i < code.length; i++) {
		const ch = code[i];
		const next = code[i + 1];

		// コメント中の改行もASIに影響する。文字列内は後続のquote分岐で保持する。
		if (!quote && /[\r\n\u2028\u2029]/.test(ch)) {
			pendingSpace = false;
			out += ch;
			endsWithLineBreak = true;
			inLineComment = false;
			continue;
		}
		if (inLineComment) continue;
		if (inBlockComment) {
			if (ch === '*' && next === '/') {
				inBlockComment = false;
				i++;
			}
			continue;
		}
		if (quote) {
			if (ch === '\\' && next !== undefined) {
				append(ch + next);
				i++;
				continue;
			}
			append(ch);
			if (ch === quote) quote = null;
			continue;
		}

		if (ch === "'" || ch === '"' || ch === '`') {
			quote = ch;
			append(ch);
			continue;
		}
		if (ch === '/' && next === '/') {
			inLineComment = true;
			i++;
			continue;
		}
		if (ch === '/' && next === '*') {
			// コメントを空白として扱い、前後のトークンの結合を防ぐ。
			if (!endsWithLineBreak) pendingSpace = true;
			inBlockComment = true;
			i++;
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

const LINE_BREAK = /[\r\n\u2028\u2029]/;

/**
 * 簡易整形: 文字列外の `;`・`{`・`}` の後（`}` は前後）に改行を挿入し、
 * `{` の深さに応じてインデントする。複雑な構文（forの`;`区切り等）では不十分な場合がある。
 *
 * 元のコードの改行は残す。空白に置き換えると、行コメントが後ろの行を飲み込み、
 * セミコロンを省略した行がつながって、コードの意味が変わる（#1073）。
 * 文字列とコメントの中身は変えない。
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
	let quote: "'" | '"' | '`' | null = null;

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
		const ch = code[i];
		const next = code[i + 1];

		// 文字列の外の `\` は正規表現の中のエスケープ。`\/\//` をコメントと取り違えない
		if (ch === '\\' && next !== undefined) {
			append(ch + next);
			i++;
			continue;
		}
		if (quote) {
			append(ch);
			if (ch === quote) quote = null;
			continue;
		}
		if (ch === "'" || ch === '"' || ch === '`') {
			quote = ch;
			append(ch);
			continue;
		}
		if (ch === '/' && (next === '/' || next === '*')) {
			let end = i + 2;
			if (next === '/') {
				while (end < code.length && !LINE_BREAK.test(code[end])) end++;
			} else {
				const close = code.indexOf('*/', end);
				end = close === -1 ? code.length : close + 2;
			}
			append(code.slice(i, end));
			i = end - 1;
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
	// 引用符が閉じていないときは、末尾の空白も文字列の中身なのでそのまま残す
	pushChunk(quote ? current : trimEndSpaces(current));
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
