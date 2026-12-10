/**
 * XML整形・圧縮と、XML⇔JSON変換（純粋関数）。
 * ブラウザの DOMParser に頼らず自前で解析する（Node の単体テストで検証でき、
 * DTD の実体展開など外部への参照を一切行わないため）。
 */

/** 入力の文字数の上限 */
export const MAX_INPUT_LENGTH = 2_000_000;
/** 要素のネストの上限 */
export const MAX_DEPTH = 200;

export type XmlAttribute = { name: string; value: string };

export type XmlNode =
	| {
			type: 'element';
			name: string;
			attributes: XmlAttribute[];
			children: XmlNode[];
			/** <a/> の形で書かれていたか */
			selfClosing: boolean;
	  }
	/** value は実体参照を解釈していない、元の表記のままの文字列 */
	| { type: 'text'; value: string }
	| { type: 'cdata'; value: string }
	| { type: 'comment'; value: string }
	/** <?target data?>。XML宣言（<?xml ...?>）もここに入る */
	| { type: 'instruction'; value: string }
	| { type: 'doctype'; value: string };

export type XmlElement = Extract<XmlNode, { type: 'element' }>;

export type XmlDocument = {
	/** ルート要素の前後にある宣言・コメント等を含む、文書直下のノード */
	children: XmlNode[];
	root: XmlElement;
};

export class XmlParseError extends Error {
	readonly line: number;
	readonly column: number;
	constructor(message: string, line: number, column: number) {
		super(`${message}（${line}行目 ${column}文字目）`);
		this.line = line;
		this.column = column;
	}
}

// XML 1.0（第5版）の NameStartChar / NameChar。全角スペース（U+3000）や U+2000 台の空白・記号、× ÷ は名前に使えない。
// 文字列を UTF-16 の1単位ずつ調べるため、U+10000 以上（サロゲートの上位 D800〜DB7F と下位）は単位ごとに許可する。
const NAME_START_RANGES =
	':A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD';
const NAME_START = new RegExp(`[${NAME_START_RANGES}\\uD800-\\uDB7F]`);
const NAME_CHAR = new RegExp(
	`[${NAME_START_RANGES}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F\\u2040\\uD800-\\uDB7F\\uDC00-\\uDFFF]`,
);
// 名前全体の検査用（コードポイント単位。対になっていないサロゲートは通さない）
const NAME_START_CP =
	'[:A-Z_a-z\\u{C0}-\\u{D6}\\u{D8}-\\u{F6}\\u{F8}-\\u{2FF}\\u{370}-\\u{37D}\\u{37F}-\\u{1FFF}\\u{200C}\\u{200D}\\u{2070}-\\u{218F}\\u{2C00}-\\u{2FEF}\\u{3001}-\\u{D7FF}\\u{F900}-\\u{FDCF}\\u{FDF0}-\\u{FFFD}\\u{10000}-\\u{EFFFF}]';
const NAME_PATTERN = new RegExp(
	`^${NAME_START_CP}(?:${NAME_START_CP}|[\\-.0-9\\u{B7}\\u{300}-\\u{36F}\\u{203F}\\u{2040}])*$`,
	'u',
);
const WHITESPACE = /[ \t\r\n]/;

/** XMLの名前（要素名・属性名）として使えるか */
export function isValidXmlName(name: string): boolean {
	return NAME_PATTERN.test(name);
}

function positionOf(text: string, index: number) {
	let line = 1;
	let lineStart = 0;
	for (let i = 0; i < index && i < text.length; i++) {
		if (text[i] === '\n') {
			line += 1;
			lineStart = i + 1;
		}
	}
	return { line, column: index - lineStart + 1 };
}

/** XML文字列を解析する。整形式でない場合は XmlParseError を投げる */
export function parseXml(input: string): XmlDocument {
	if (input.length > MAX_INPUT_LENGTH) {
		throw new XmlParseError(
			`入力が大きすぎます（${MAX_INPUT_LENGTH.toLocaleString('ja-JP')}文字まで）`,
			1,
			1,
		);
	}
	// 先頭のBOMは無視する
	const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
	let pos = 0;

	const fail = (message: string, index = pos): never => {
		const { line, column } = positionOf(text, index);
		throw new XmlParseError(message, line, column);
	};

	const readUntil = (terminator: string, what: string, start: number) => {
		const end = text.indexOf(terminator, pos);
		if (end < 0) fail(`${what}が閉じられていません`, start);
		const value = text.slice(pos, end);
		pos = end + terminator.length;
		return value;
	};

	const readName = (what: string) => {
		const start = pos;
		if (pos >= text.length || !NAME_START.test(text[pos])) {
			fail(`${what}が正しくありません`);
		}
		pos += 1;
		while (pos < text.length && NAME_CHAR.test(text[pos])) pos += 1;
		return text.slice(start, pos);
	};

	const skipWhitespace = () => {
		while (pos < text.length && WHITESPACE.test(text[pos])) pos += 1;
	};

	const readDoctype = (start: number) => {
		// <!DOCTYPE ... [ 内部サブセット ] > を、引用符と [] の入れ子を見ながら読み飛ばす
		let depth = 0;
		let quote = '';
		while (pos < text.length) {
			const char = text[pos];
			if (quote) {
				if (char === quote) quote = '';
			} else if (text.startsWith('<!--', pos)) {
				// 内部サブセットのコメントは、中の引用符や括弧を数えずに読み飛ばす
				const end = text.indexOf('-->', pos + 4);
				if (end < 0) break;
				pos = end + 3;
				continue;
			} else if (text.startsWith('<?', pos)) {
				const end = text.indexOf('?>', pos + 2);
				if (end < 0) break;
				pos = end + 2;
				continue;
			} else if (char === '"' || char === "'") {
				quote = char;
			} else if (char === '[') {
				depth += 1;
			} else if (char === ']') {
				depth -= 1;
			} else if (char === '>' && depth <= 0) {
				pos += 1;
				return text.slice(start, pos);
			}
			pos += 1;
		}
		return fail('DOCTYPE宣言が閉じられていません', start);
	};

	const documentChildren: XmlNode[] = [];
	let root: XmlElement | null = null;
	const stack: XmlElement[] = [];
	const append = (node: XmlNode) => {
		const parent = stack[stack.length - 1];
		if (parent) parent.children.push(node);
		else documentChildren.push(node);
	};

	while (pos < text.length) {
		if (text[pos] !== '<') {
			const start = pos;
			const next = text.indexOf('<', pos);
			pos = next < 0 ? text.length : next;
			const value = text.slice(start, pos);
			if (stack.length === 0) {
				if (xmlTrim(value) !== '') {
					fail(
						'ルート要素の外に文字があります',
						start + value.search(/[^ \t\r\n]/),
					);
				}
				continue;
			}
			append({ type: 'text', value });
			continue;
		}

		const start = pos;
		if (text.startsWith('<!--', pos)) {
			pos += 4;
			append({ type: 'comment', value: readUntil('-->', 'コメント', start) });
			continue;
		}
		if (text.startsWith('<![CDATA[', pos)) {
			if (stack.length === 0) fail('ルート要素の外にCDATAセクションがあります');
			pos += 9;
			append({
				type: 'cdata',
				value: readUntil(']]>', 'CDATAセクション', start),
			});
			continue;
		}
		if (text.startsWith('<?', pos)) {
			pos += 2;
			const value = readUntil('?>', '処理命令（<?...?>）', start);
			// 貼り付け時に入りやすい、先頭の空白・改行だけは許容する
			if (/^xml[ \t\r\n]/i.test(value) && text.slice(0, start).trim() !== '') {
				fail('XML宣言（<?xml ...?>）は文書の先頭に書く必要があります', start);
			}
			append({ type: 'instruction', value });
			continue;
		}
		if (text.startsWith('<!DOCTYPE', pos)) {
			if (root || stack.length > 0) {
				fail('DOCTYPE宣言はルート要素の前に書く必要があります');
			}
			append({ type: 'doctype', value: readDoctype(start) });
			continue;
		}
		if (text.startsWith('</', pos)) {
			pos += 2;
			const name = readName('終了タグの名前');
			skipWhitespace();
			if (text[pos] !== '>') fail('終了タグが「>」で閉じられていません');
			pos += 1;
			const open = stack.pop();
			if (!open) {
				return fail(
					`対応する開始タグのない終了タグ </${name}> があります`,
					start,
				);
			}
			if (open.name !== name) {
				fail(
					`開始タグ <${open.name}> と終了タグ </${name}> が一致しません`,
					start,
				);
			}
			continue;
		}

		// 開始タグ
		pos += 1;
		if (root && stack.length === 0) {
			fail('ルート要素が複数あります（ルート要素は1つだけです）', start);
		}
		const name = readName('タグの名前');
		const element: XmlElement = {
			type: 'element',
			name,
			attributes: [],
			children: [],
			selfClosing: false,
		};
		const seen = new Set<string>();
		while (true) {
			const before = pos;
			skipWhitespace();
			if (pos >= text.length)
				fail(`タグ <${name}> が閉じられていません`, start);
			if (text[pos] === '>') {
				pos += 1;
				break;
			}
			if (text.startsWith('/>', pos)) {
				pos += 2;
				element.selfClosing = true;
				break;
			}
			if (before === pos) fail('属性の前に空白が必要です');
			const attrStart = pos;
			const attrName = readName('属性の名前');
			skipWhitespace();
			if (text[pos] !== '=')
				fail(`属性 ${attrName} に値がありません`, attrStart);
			pos += 1;
			skipWhitespace();
			const quote = text[pos];
			if (quote !== '"' && quote !== "'") {
				fail(`属性 ${attrName} の値は引用符で囲む必要があります`);
			}
			pos += 1;
			const end = text.indexOf(quote, pos);
			if (end < 0) fail(`属性 ${attrName} の値が閉じられていません`, attrStart);
			const value = text.slice(pos, end);
			if (value.includes('<')) {
				fail(
					`属性 ${attrName} の値に「<」は使えません（&lt; と書きます）`,
					attrStart,
				);
			}
			pos = end + 1;
			if (seen.has(attrName)) {
				fail(`属性 ${attrName} が重複しています`, attrStart);
			}
			seen.add(attrName);
			element.attributes.push({ name: attrName, value });
		}
		append(element);
		if (stack.length === 0) root = element;
		if (!element.selfClosing) {
			if (stack.length >= MAX_DEPTH) {
				fail(`ネストが深すぎます（${MAX_DEPTH}段まで）`, start);
			}
			stack.push(element);
		}
	}

	const unclosed = stack[stack.length - 1];
	if (unclosed) {
		fail(`タグ <${unclosed.name}> が閉じられていません`, text.length);
	}
	if (!root) {
		return fail(
			text.trim() === '' ? 'XMLを入力してください' : 'ルート要素がありません',
			0,
		);
	}
	return { children: documentChildren, root };
}

// --- 整形・圧縮 ---

export const INDENT_TYPES = ['2', '4', 'tab'] as const;
export type IndentType = (typeof INDENT_TYPES)[number];

const INDENT_STRINGS: Record<IndentType, string> = {
	'2': '  ',
	'4': '    ',
	tab: '\t',
};

function attributeQuote(value: string): string {
	// 値は元の表記のまま保持しているので、値に含まれない方の引用符で囲む
	return value.includes('"') ? "'" : '"';
}

function openTag(element: XmlElement, close: string): string {
	const attributes = element.attributes
		.map(({ name, value }) => {
			const quote = attributeQuote(value);
			return ` ${name}=${quote}${value}${quote}`;
		})
		.join('');
	return `<${element.name}${attributes}${close}`;
}

function serializeLeaf(node: Exclude<XmlNode, XmlElement>): string {
	switch (node.type) {
		case 'text':
			return node.value;
		case 'cdata':
			return `<![CDATA[${node.value}]]>`;
		case 'comment':
			return `<!--${node.value}-->`;
		case 'instruction':
			return `<?${node.value}?>`;
		case 'doctype':
			return node.value;
	}
}

/**
 * XMLの空白（スペース・タブ・CR・LF）だけを前後から取り除く。
 * String.prototype.trim は全角スペースやNBSPも取り除くが、それらはXMLでは文字データなので使わない。
 */
export function xmlTrim(value: string): string {
	// 正規表現だと途中の長い空白の連続で時間がかかるため、前後から1文字ずつ調べる
	let start = 0;
	let end = value.length;
	while (start < end && isXmlSpace(value.charCodeAt(start))) start += 1;
	while (end > start && isXmlSpace(value.charCodeAt(end - 1))) end -= 1;
	return start === 0 && end === value.length ? value : value.slice(start, end);
}

function isXmlSpace(code: number): boolean {
	return code === 0x20 || code === 0x09 || code === 0x0d || code === 0x0a;
}

/** XMLの空白だけのテキストかどうか */
function isBlankText(node: XmlNode): boolean {
	return node.type === 'text' && xmlTrim(node.value) === '';
}

/** 元の表記のまま連結する（空白も含めて変更しない） */
function serializeVerbatim(node: XmlNode): string {
	if (node.type !== 'element') return serializeLeaf(node);
	if (node.children.length === 0) {
		return node.selfClosing
			? openTag(node, '/>')
			: `${openTag(node, '>')}</${node.name}>`;
	}
	return `${openTag(node, '>')}${node.children.map(serializeVerbatim).join('')}</${node.name}>`;
}

/**
 * 空白を変えてはいけない要素か。
 * - xml:space="preserve" が付いている
 * - 文字（またはCDATA）と、子要素・コメント・処理命令が混ざっている
 *   （混在内容。例: <p>これは<b>重要</b>です</p>、<p>こんにちは<!-- 注 -->世界</p>）
 */
function mustPreserve(element: XmlElement): boolean {
	if (
		element.attributes.some(
			(attribute) =>
				attribute.name === 'xml:space' && attribute.value === 'preserve',
		)
	) {
		return true;
	}
	const hasText = element.children.some(
		(child) =>
			child.type === 'cdata' || (child.type === 'text' && !isBlankText(child)),
	);
	const hasMarkup = element.children.some(
		(child) =>
			child.type === 'element' ||
			child.type === 'comment' ||
			child.type === 'instruction',
	);
	return hasText && hasMarkup;
}

/** 整形した行を lines に追加する（大量の行でも引数の上限に当たらないよう、1行ずつ push する） */
function formatNode(
	node: XmlNode,
	indent: string,
	level: number,
	lines: string[],
): void {
	const pad = indent.repeat(level);
	if (node.type !== 'element') {
		lines.push(pad + xmlTrim(serializeLeaf(node)));
		return;
	}
	if (node.children.length === 0) {
		lines.push(pad + openTag(node, '/>'));
		return;
	}
	if (mustPreserve(node)) {
		lines.push(pad + serializeVerbatim(node));
		return;
	}
	const meaningful = node.children.filter((child) => !isBlankText(child));
	if (meaningful.length === 0) {
		// 空白だけの要素は、空白を保って1行にする
		lines.push(pad + serializeVerbatim(node));
		return;
	}
	if (
		meaningful.every((child) => child.type === 'text' || child.type === 'cdata')
	) {
		// 文字だけの要素は1行にまとめる（前後のXMLの空白は取り除く）
		const content = xmlTrim(node.children.map(serializeVerbatim).join(''));
		lines.push(`${pad}${openTag(node, '>')}${content}</${node.name}>`);
		return;
	}
	lines.push(pad + openTag(node, '>'));
	for (const child of meaningful) {
		formatNode(child, indent, level + 1, lines);
	}
	lines.push(`${pad}</${node.name}>`);
}

/** 解析済みの文書をインデント付きで整形する */
export function formatXmlDocument(
	document: XmlDocument,
	indentType: IndentType = '2',
): string {
	const indent = INDENT_STRINGS[indentType];
	const lines: string[] = [];
	for (const node of document.children) {
		formatNode(node, indent, 0, lines);
	}
	return lines.join('\n');
}

function minifyNode(node: XmlNode): string {
	if (node.type !== 'element') return serializeLeaf(node);
	if (node.children.length === 0) return openTag(node, '/>');
	if (mustPreserve(node)) return serializeVerbatim(node);
	const meaningful = node.children.filter((child) => !isBlankText(child));
	if (meaningful.length === 0) return serializeVerbatim(node);
	if (
		meaningful.every((child) => child.type === 'text' || child.type === 'cdata')
	) {
		// 文字だけの要素の中身は変更しない
		return serializeVerbatim(node);
	}
	return `${openTag(node, '>')}${meaningful.map(minifyNode).join('')}</${node.name}>`;
}

/** 解析済みの文書から、要素の間の改行・インデントを取り除く */
export function minifyXmlDocument(document: XmlDocument): string {
	return document.children.map(minifyNode).join('');
}

// --- XML → JSON ---

const PREDEFINED_ENTITIES: Record<string, string> = {
	lt: '<',
	gt: '>',
	amp: '&',
	quot: '"',
	apos: "'",
};

/**
 * 実体参照を文字に戻す。対象は定義済みの5つ（&lt; &gt; &amp; &quot; &apos;）と文字参照（&#65; &#x41;）だけ。
 * DTDで定義された実体は展開せず、そのまま残す。
 */
export function decodeXmlEntities(value: string): string {
	return value.replace(
		/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g,
		(match, body: string) => {
			if (body[0] === '#') {
				const code =
					body[1] === 'x' || body[1] === 'X'
						? Number.parseInt(body.slice(2), 16)
						: Number.parseInt(body.slice(1), 10);
				if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff)
					return match;
				if (code >= 0xd800 && code <= 0xdfff) return match;
				return String.fromCodePoint(code);
			}
			return Object.hasOwn(PREDEFINED_ENTITIES, body)
				? PREDEFINED_ENTITIES[body]
				: match;
		},
	);
}

export function escapeXmlText(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

export function escapeXmlAttribute(value: string): string {
	return escapeXmlText(value)
		.replace(/"/g, '&quot;')
		.replace(/\t/g, '&#9;')
		.replace(/\n/g, '&#10;')
		.replace(/\r/g, '&#13;');
}

export type JsonLike =
	| null
	| boolean
	| number
	| string
	| JsonLike[]
	| { [key: string]: JsonLike };

function setOwn(
	target: Record<string, JsonLike>,
	key: string,
	value: JsonLike,
) {
	// __proto__ などのキーでもプロトタイプを書き換えず、自身のプロパティとして持たせる
	Object.defineProperty(target, key, {
		value,
		enumerable: true,
		writable: true,
		configurable: true,
	});
}

function elementToJson(element: XmlElement): JsonLike {
	const result: Record<string, JsonLike> = {};
	for (const attribute of element.attributes) {
		setOwn(result, `@${attribute.name}`, decodeXmlEntities(attribute.value));
	}
	let text = '';
	let hasChildElement = false;
	for (const child of element.children) {
		if (child.type === 'text') {
			text += decodeXmlEntities(child.value);
		} else if (child.type === 'cdata') {
			text += child.value;
		} else if (child.type === 'element') {
			hasChildElement = true;
			const value = elementToJson(child);
			if (Object.hasOwn(result, child.name)) {
				const existing = result[child.name];
				if (Array.isArray(existing)) existing.push(value);
				else setOwn(result, child.name, [existing, value]);
			} else {
				setOwn(result, child.name, value);
			}
		}
	}
	// 子要素がある場合、要素の間の空白だけの文字は捨てる
	const content = hasChildElement ? xmlTrim(text) : text;
	if (!hasChildElement && element.attributes.length === 0) {
		return content;
	}
	if (content !== '') setOwn(result, '#text', content);
	return result;
}

/**
 * 解析済みの文書をJSON用の値にする。
 * - 属性は "@名前"、文字は "#text"、同じ名前の子要素が複数あれば配列。
 * - 文字だけの要素は文字列、空の要素は ""。値はすべて文字列（数値への変換はしない）。
 * - コメント・処理命令・DOCTYPEは含めない。
 */
export function xmlDocumentToJson(document: XmlDocument): JsonLike {
	const result: Record<string, JsonLike> = {};
	setOwn(result, document.root.name, elementToJson(document.root));
	return result;
}

// --- JSON → XML ---

export class JsonToXmlError extends Error {}

function isRecord(value: JsonLike): value is { [key: string]: JsonLike } {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function primitiveToText(value: null | boolean | number | string): string {
	return value === null ? '' : String(value);
}

function jsonToXmlLines(
	name: string,
	value: JsonLike,
	indent: string,
	level: number,
	lines: string[],
) {
	if (level >= MAX_DEPTH) {
		throw new JsonToXmlError(`ネストが深すぎます（${MAX_DEPTH}段まで）。`);
	}
	if (!isValidXmlName(name)) {
		throw new JsonToXmlError(
			`「${name}」はXMLの要素名に使えません（先頭は文字か _、空白や記号は使えません）。`,
		);
	}
	const pad = indent.repeat(level);
	if (Array.isArray(value)) {
		// 配列は、同じ名前の要素の繰り返しにする
		if (value.length === 0) return;
		for (const item of value) {
			if (Array.isArray(item)) {
				throw new JsonToXmlError(
					`配列の中に配列があります（「${name}」）。XMLでは表せないため、オブジェクトで包んでください。`,
				);
			}
			jsonToXmlLines(name, item, indent, level, lines);
		}
		return;
	}
	if (!isRecord(value)) {
		const text = escapeXmlText(primitiveToText(value));
		lines.push(
			text === '' ? `${pad}<${name}/>` : `${pad}<${name}>${text}</${name}>`,
		);
		return;
	}
	let attributes = '';
	let text = '';
	const children: Array<[string, JsonLike]> = [];
	for (const key of Object.keys(value)) {
		const child = value[key];
		if (key.startsWith('@')) {
			const attributeName = key.slice(1);
			if (!isValidXmlName(attributeName)) {
				throw new JsonToXmlError(`「${key}」はXMLの属性名に使えません。`);
			}
			if (child !== null && typeof child === 'object') {
				throw new JsonToXmlError(
					`属性「${key}」の値は文字列・数値・真偽値・null のいずれかにしてください。`,
				);
			}
			attributes += ` ${attributeName}="${escapeXmlAttribute(primitiveToText(child))}"`;
		} else if (key === '#text') {
			if (child !== null && typeof child === 'object') {
				throw new JsonToXmlError(
					'「#text」の値は文字列・数値・真偽値・null のいずれかにしてください。',
				);
			}
			text = escapeXmlText(primitiveToText(child));
		} else {
			children.push([key, child]);
		}
	}
	const open = `${pad}<${name}${attributes}`;
	const childLines: string[] = [];
	for (const [key, child] of children) {
		jsonToXmlLines(key, child, indent, level + 1, childLines);
	}
	if (childLines.length === 0) {
		lines.push(text === '' ? `${open}/>` : `${open}>${text}</${name}>`);
		return;
	}
	lines.push(`${open}>`);
	if (text !== '') lines.push(`${indent.repeat(level + 1)}${text}`);
	for (const line of childLines) lines.push(line);
	lines.push(`${pad}</${name}>`);
}

/**
 * JSONの値をXMLにする（xmlDocumentToJson の逆）。
 * - トップレベルがキー1つのオブジェクトなら、そのキーをルート要素にする。それ以外は <root> で包む。
 * - 配列は同じ名前の要素の繰り返し（トップレベルの配列は <root><item>…</item></root>）。
 * - "@名前" は属性、"#text" は文字。null は空要素。
 */
export function jsonToXml(
	value: JsonLike,
	indentType: IndentType = '2',
): string {
	const indent = INDENT_STRINGS[indentType];
	const lines = ['<?xml version="1.0" encoding="UTF-8"?>'];
	let rootName = 'root';
	let rootValue: JsonLike = value;
	if (Array.isArray(value)) {
		rootValue = { item: value };
	} else if (isRecord(value)) {
		const keys = Object.keys(value);
		const single = keys.length === 1 ? keys[0] : undefined;
		if (
			single !== undefined &&
			!single.startsWith('@') &&
			single !== '#text' &&
			!Array.isArray(value[single])
		) {
			rootName = single;
			rootValue = value[single];
		}
	}
	jsonToXmlLines(rootName, rootValue, indent, 0, lines);
	return lines.join('\n');
}

// --- 画面から使う入口 ---

export const XML_MODES = [
	'format',
	'minify',
	'xml-to-json',
	'json-to-xml',
] as const;
export type XmlMode = (typeof XML_MODES)[number];

export const XML_MODE_LABELS: Record<XmlMode, string> = {
	format: 'XML整形',
	minify: 'XML圧縮',
	'xml-to-json': 'XML → JSON',
	'json-to-xml': 'JSON → XML',
};

export type XmlToolSettings = { mode: XmlMode; indent: IndentType };

export const DEFAULT_XML_SETTINGS: XmlToolSettings = {
	mode: 'format',
	indent: '2',
};

export type XmlToolResult =
	| { ok: true; output: string }
	| { ok: false; error: string };

function jsonIndent(indentType: IndentType): string | number {
	return indentType === 'tab' ? '\t' : Number(indentType);
}

/** 設定に従って変換する。空の入力は空の結果を返す */
export function runXmlTool(
	input: string,
	settings: XmlToolSettings,
): XmlToolResult {
	if (input.trim() === '') return { ok: true, output: '' };
	try {
		if (settings.mode === 'json-to-xml') {
			if (input.length > MAX_INPUT_LENGTH) {
				return {
					ok: false,
					error: `入力が大きすぎます（${MAX_INPUT_LENGTH.toLocaleString('ja-JP')}文字まで）。`,
				};
			}
			let value: JsonLike;
			try {
				value = JSON.parse(input) as JsonLike;
			} catch {
				return {
					ok: false,
					error: 'JSONの構文エラーです。JSONとして正しい形か確認してください。',
				};
			}
			return { ok: true, output: jsonToXml(value, settings.indent) };
		}
		const document = parseXml(input);
		if (settings.mode === 'format') {
			return { ok: true, output: formatXmlDocument(document, settings.indent) };
		}
		if (settings.mode === 'minify') {
			return { ok: true, output: minifyXmlDocument(document) };
		}
		return {
			ok: true,
			output: JSON.stringify(
				xmlDocumentToJson(document),
				null,
				jsonIndent(settings.indent),
			),
		};
	} catch (error) {
		if (error instanceof XmlParseError) {
			return { ok: false, error: `XMLの構文エラー: ${error.message}` };
		}
		if (error instanceof JsonToXmlError) {
			return { ok: false, error: error.message };
		}
		if (error instanceof RangeError) {
			return { ok: false, error: 'ネストが深すぎるため変換できませんでした。' };
		}
		return { ok: false, error: '変換できませんでした。' };
	}
}

/** useToolSettings 用の検証 */
export function sanitizeXmlSettings(
	value: unknown,
	defaults: XmlToolSettings,
): XmlToolSettings {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		return { ...defaults };
	}
	const v = value as Record<string, unknown>;
	return {
		mode: (XML_MODES as readonly unknown[]).includes(v.mode)
			? (v.mode as XmlMode)
			: defaults.mode,
		indent: (INDENT_TYPES as readonly unknown[]).includes(v.indent)
			? (v.indent as IndentType)
			: defaults.indent,
	};
}
