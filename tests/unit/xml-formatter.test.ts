import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	DEFAULT_XML_SETTINGS,
	decodeXmlEntities,
	escapeXmlAttribute,
	escapeXmlText,
	formatXmlDocument,
	isValidXmlName,
	jsonToXml,
	MAX_DEPTH,
	MAX_INPUT_LENGTH,
	minifyXmlDocument,
	parseXml,
	runXmlTool,
	sanitizeXmlSettings,
	XmlParseError,
	xmlDocumentToJson,
	xmlTrim,
} from '../../src/lib/tools/xml-formatter.ts';

const format = (xml: string, indent: '2' | '4' | 'tab' = '2') =>
	formatXmlDocument(parseXml(xml), indent);
const minify = (xml: string) => minifyXmlDocument(parseXml(xml));
const toJson = (xml: string) => xmlDocumentToJson(parseXml(xml));

function parseError(xml: string): XmlParseError {
	try {
		parseXml(xml);
	} catch (error) {
		assert.ok(error instanceof XmlParseError, `XmlParseError: ${xml}`);
		return error;
	}
	throw new assert.AssertionError({ message: `エラーにならなかった: ${xml}` });
}

test('parseXml: 要素・属性・文字・各種ノードを解析する', () => {
	const doc = parseXml(
		`<?xml version="1.0"?><!-- c --><a x="1" y='2'><b/>t<![CDATA[<raw>]]><?pi d?></a>`,
	);
	assert.equal(doc.root.name, 'a');
	assert.deepEqual(doc.root.attributes, [
		{ name: 'x', value: '1' },
		{ name: 'y', value: '2' },
	]);
	assert.deepEqual(
		doc.children.map((node) => node.type),
		['instruction', 'comment', 'element'],
	);
	assert.deepEqual(
		doc.root.children.map((node) => node.type),
		['element', 'text', 'cdata', 'instruction'],
	);
	const child = doc.root.children[0];
	assert.ok(child.type === 'element' && child.selfClosing);
});

test('parseXml: 名前空間・日本語の要素名・BOM・先頭の空白を受け付ける', () => {
	assert.equal(parseXml('<ns:a xmlns:ns="urn:x"/>').root.name, 'ns:a');
	assert.equal(parseXml('<商品 名前="茶"/>').root.name, '商品');
	assert.equal(parseXml('﻿<?xml version="1.0"?><a/>').root.name, 'a');
	assert.equal(parseXml('\n  <?xml version="1.0"?>\n<a/>\n').root.name, 'a');
	assert.equal(parseXml('<a  x = "1"  ></a >').root.attributes[0].value, '1');
});

test('parseXml: DOCTYPEは内部サブセットごと文字列として保持し、実体は展開しない', () => {
	const xml = `<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY xxe SYSTEM "file:///etc/passwd">]><a>&lol;&xxe;</a>`;
	const doc = parseXml(xml);
	assert.equal(doc.children[0].type, 'doctype');
	assert.deepEqual(toJson(xml), { a: '&lol;&xxe;' });
	assert.equal(format(xml).split('\n')[1], '<a>&lol;&xxe;</a>');
	// DOCTYPE内の引用符の中の > や ] で終わらない
	assert.equal(parseXml('<!DOCTYPE a [<!ENTITY e "]>">]><a/>').root.name, 'a');
});

test('parseXml: 整形式でないXMLは位置付きの日本語エラーにする', () => {
	const cases: Array<[string, RegExp, number, number]> = [
		['<a><b></a>', /開始タグ <b> と終了タグ <\/a> が一致しません/, 1, 7],
		['<a>', /タグ <a> が閉じられていません/, 1, 4],
		['<a>\n<b>\n</b>', /タグ <a> が閉じられていません/, 3, 5],
		['<a></a><b/>', /ルート要素が複数あります/, 1, 8],
		['text', /ルート要素の外に文字があります/, 1, 1],
		['<a/>\n x', /ルート要素の外に文字があります/, 2, 2],
		['<a b=1/>', /属性 b の値は引用符で囲む必要があります/, 1, 6],
		['<a b/>', /属性 b に値がありません/, 1, 4],
		['<a b="1" b="2"/>', /属性 b が重複しています/, 1, 10],
		['<a b="1"c="2"/>', /属性の前に空白が必要です/, 1, 9],
		['<a b="<"/>', /属性 b の値に「<」は使えません/, 1, 4],
		['<a b="1/>', /属性 b の値が閉じられていません/, 1, 4],
		['</a>', /対応する開始タグのない終了タグ <\/a>/, 1, 1],
		['<a><!-- x </a>', /コメントが閉じられていません/, 1, 4],
		['<a><![CDATA[ x </a>', /CDATAセクションが閉じられていません/, 1, 4],
		['<a><?pi </a>', /処理命令（<\?\.\.\.\?>）が閉じられていません/, 1, 4],
		['<1a/>', /タグの名前が正しくありません/, 1, 2],
		['< a/>', /タグの名前が正しくありません/, 1, 2],
		['<a', /タグ <a> が閉じられていません/, 1, 1],
		['<a/><?xml version="1.0"?>', /XML宣言.*先頭/, 1, 5],
		['<a/><!DOCTYPE a>', /DOCTYPE宣言はルート要素の前/, 1, 5],
		['<!DOCTYPE a [', /DOCTYPE宣言が閉じられていません/, 1, 1],
		['<![CDATA[x]]><a/>', /ルート要素の外にCDATAセクション/, 1, 1],
		['<!-- only -->', /ルート要素がありません/, 1, 1],
		['   ', /XMLを入力してください/, 1, 1],
	];
	for (const [xml, pattern, line, column] of cases) {
		const error = parseError(xml);
		assert.match(error.message, pattern, xml);
		assert.equal(error.line, line, `line: ${xml}`);
		assert.equal(error.column, column, `column: ${xml}`);
		assert.ok(error.message.endsWith(`（${line}行目 ${column}文字目）`), xml);
	}
});

test('parseXml: 上限（文字数・ネスト）', () => {
	const nested = (depth: number) =>
		`${'<a>'.repeat(depth)}${'</a>'.repeat(depth)}`;
	assert.equal(parseXml(nested(MAX_DEPTH)).root.name, 'a');
	assert.match(
		parseError(nested(MAX_DEPTH + 1)).message,
		/ネストが深すぎます（200段まで）/,
	);
	assert.match(
		parseError(`<a>${'x'.repeat(MAX_INPUT_LENGTH)}</a>`).message,
		/入力が大きすぎます（2,000,000文字まで）/,
	);
	assert.equal(
		parseXml(`<a>${'x'.repeat(MAX_INPUT_LENGTH - 7)}</a>`).root.name,
		'a',
	);
});

test('formatXmlDocument: インデントを付け、文字だけの要素は1行にする', () => {
	const xml =
		'<?xml version="1.0"?><root><item id="1"><name>  茶  </name><empty></empty><self/></item><!-- c --></root>';
	assert.equal(
		format(xml),
		[
			'<?xml version="1.0"?>',
			'<root>',
			'  <item id="1">',
			'    <name>茶</name>',
			'    <empty/>',
			'    <self/>',
			'  </item>',
			'  <!-- c -->',
			'</root>',
		].join('\n'),
	);
	assert.equal(format('<a><b>1</b></a>', '4'), '<a>\n    <b>1</b>\n</a>');
	assert.equal(format('<a><b>1</b></a>', 'tab'), '<a>\n\t<b>1</b>\n</a>');
});

test('formatXmlDocument: 整形済みの入力を整形しても変わらない', () => {
	const xml = '<a><b x="1"><c>t</c><d/></b><e>u</e></a>';
	const once = format(xml);
	assert.equal(format(once), once);
	assert.equal(minify(once), xml);
});

test('formatXmlDocument: 混在内容・xml:space・CDATA・実体参照・引用符は変えない', () => {
	assert.equal(
		format('<r><p>これは <b>重要</b> です</p></r>'),
		'<r>\n  <p>これは <b>重要</b> です</p>\n</r>',
	);
	assert.equal(
		format('<r><c xml:space="preserve">  a\n  b </c></r>'),
		'<r>\n  <c xml:space="preserve">  a\n  b </c>\n</r>',
	);
	assert.equal(
		format('<r><d><![CDATA[<x> & ]]></d><e>&lt;&amp;&#65;</e></r>'),
		'<r>\n  <d><![CDATA[<x> & ]]></d>\n  <e>&lt;&amp;&#65;</e>\n</r>',
	);
	// 値に " を含む属性は ' で囲んだまま
	assert.equal(
		format(`<a t='say "hi"' u="it's"/>`),
		`<a t='say "hi"' u="it's"/>`,
	);
	// 空白だけの要素は空白を保つ
	assert.equal(format('<a><b> </b></a>'), '<a>\n  <b> </b>\n</a>');
});

test('minifyXmlDocument: 要素の間の空白だけを取り除く', () => {
	assert.equal(
		minify(
			'<?xml version="1.0"?>\n<a>\n  <b> x y </b>\n  <c/>\n  <!-- k -->\n</a>\n',
		),
		'<?xml version="1.0"?><a><b> x y </b><c/><!-- k --></a>',
	);
	assert.equal(
		minify('<r>\n <p>これは <b>重要</b> です</p>\n</r>'),
		'<r><p>これは <b>重要</b> です</p></r>',
	);
});

test('xmlDocumentToJson: 属性・文字・配列・空要素', () => {
	assert.deepEqual(
		toJson(
			'<orders><order id="1" note="a &amp; b"><name>茶 &lt;緑&gt;</name><item>a</item><item>b</item><empty/><d><![CDATA[<raw>&amp;]]></d></order></orders>',
		),
		{
			orders: {
				order: {
					'@id': '1',
					'@note': 'a & b',
					name: '茶 <緑>',
					item: ['a', 'b'],
					empty: '',
					d: '<raw>&amp;',
				},
			},
		},
	);
	// 属性と文字の両方を持つ要素は #text、混在内容の文字は連結して前後の空白を除く
	assert.deepEqual(toJson('<a x="1">t</a>'), {
		a: { '@x': '1', '#text': 't' },
	});
	assert.deepEqual(toJson('<p> これは<b>重要</b>です </p>'), {
		p: { b: '重要', '#text': 'これはです' },
	});
	assert.deepEqual(toJson('<a>\n  <b>1</b>\n</a>'), { a: { b: '1' } });
	assert.deepEqual(toJson('<a/>'), { a: '' });
	// コメント・処理命令は含めない
	assert.deepEqual(toJson('<?xml version="1.0"?><a><!-- c --><?pi x?>t</a>'), {
		a: 't',
	});
});

test('xmlDocumentToJson: __proto__ などの名前でもプロトタイプを書き換えない', () => {
	const json = toJson(
		'<a><__proto__><polluted>1</polluted></__proto__><constructor>c</constructor></a>',
	) as {
		a: Record<string, unknown>;
	};
	assert.ok(Object.hasOwn(json.a, '__proto__'));
	assert.deepEqual(Object.keys(json.a), ['__proto__', 'constructor']);
	assert.equal(({} as Record<string, unknown>).polluted, undefined);
	assert.equal(Object.getPrototypeOf(json.a), Object.prototype);
});

test('decodeXmlEntities / escape', () => {
	assert.equal(decodeXmlEntities('&lt;&gt;&amp;&quot;&apos;'), '<>&"\'');
	assert.equal(decodeXmlEntities('&#65;&#x3042;&#x1F600;'), 'Aあ😀');
	// 未定義の実体・不正な文字参照はそのまま
	assert.equal(
		decodeXmlEntities('&nbsp;&foo;&#0;&#xD800;&#x110000;&'),
		'&nbsp;&foo;&#0;&#xD800;&#x110000;&',
	);
	assert.equal(decodeXmlEntities('&amp;lt;'), '&lt;');
	assert.equal(escapeXmlText('a<b>&"c"'), 'a&lt;b&gt;&amp;"c"');
	assert.equal(escapeXmlAttribute('a"<\n\t&'), 'a&quot;&lt;&#10;&#9;&amp;');
});

test('isValidXmlName', () => {
	for (const name of ['a', '_a', 'a-b.c1', 'ns:tag', '商品']) {
		assert.equal(isValidXmlName(name), true, name);
	}
	for (const name of ['', '1a', '-a', 'a b', 'a>', '@a', '#text']) {
		assert.equal(isValidXmlName(name), false, name);
	}
});

test('jsonToXml: オブジェクト・配列・属性・文字', () => {
	assert.equal(
		jsonToXml({
			order: {
				'@id': 1,
				'@ok': true,
				name: '茶 <緑> & "白"',
				item: ['a', { '@sku': 'B"1', '#text': 'b' }],
				none: null,
				empty: '',
				skip: [],
				nested: { deep: { v: 1.5 } },
			},
		}),
		[
			'<?xml version="1.0" encoding="UTF-8"?>',
			'<order id="1" ok="true">',
			'  <name>茶 &lt;緑&gt; &amp; "白"</name>',
			'  <item>a</item>',
			'  <item sku="B&quot;1">b</item>',
			'  <none/>',
			'  <empty/>',
			'  <nested>',
			'    <deep>',
			'      <v>1.5</v>',
			'    </deep>',
			'  </nested>',
			'</order>',
		].join('\n'),
	);
});

test('jsonToXml: ルート要素の決め方', () => {
	const head = '<?xml version="1.0" encoding="UTF-8"?>\n';
	assert.equal(
		jsonToXml({ a: 1, b: 2 }),
		`${head}<root>\n  <a>1</a>\n  <b>2</b>\n</root>`,
	);
	assert.equal(
		jsonToXml([1, 2]),
		`${head}<root>\n  <item>1</item>\n  <item>2</item>\n</root>`,
	);
	assert.equal(
		jsonToXml({ list: [1, 2] }),
		`${head}<root>\n  <list>1</list>\n  <list>2</list>\n</root>`,
	);
	assert.equal(jsonToXml('x'), `${head}<root>x</root>`);
	assert.equal(jsonToXml(null), `${head}<root/>`);
	assert.equal(jsonToXml({}), `${head}<root/>`);
	assert.equal(jsonToXml([]), `${head}<root/>`);
	assert.equal(jsonToXml({ '@id': 1 }), `${head}<root id="1"/>`);
	assert.equal(jsonToXml({ a: 'x' }, 'tab'), `${head}<a>x</a>`);
});

test('jsonToXml: XMLで表せないJSONはエラーにする', () => {
	assert.throws(
		() => jsonToXml({ 'a b': 1 }),
		/「a b」はXMLの要素名に使えません/,
	);
	assert.throws(
		() => jsonToXml({ r: { '1st': 1 } }),
		/「1st」はXMLの要素名に使えません/,
	);
	assert.throws(
		() => jsonToXml({ r: { '@a b': 1 } }),
		/「@a b」はXMLの属性名に使えません/,
	);
	assert.throws(() => jsonToXml({ r: { '@a': {} } }), /属性「@a」の値は/);
	assert.throws(() => jsonToXml({ r: { '#text': [] } }), /「#text」の値は/);
	assert.throws(
		() => jsonToXml({ r: { a: [[1]] } }),
		/配列の中に配列があります/,
	);
	let deep: Record<string, unknown> = { v: 1 };
	for (let i = 0; i < MAX_DEPTH + 5; i++) deep = { a: deep };
	assert.throws(() => jsonToXml(deep as never), /ネストが深すぎます/);
});

test('XML→JSON→XML→JSON で同じJSONになる', () => {
	const xml =
		'<catalog><book id="1"><title>T &amp; t</title><tag>a</tag><tag>b</tag><e/></book><book id="2"><title>U</title></book></catalog>';
	const json = toJson(xml);
	const back = jsonToXml(json);
	assert.deepEqual(toJson(back), json);
});

test('runXmlTool: モードごとの結果とエラー', () => {
	const base = DEFAULT_XML_SETTINGS;
	assert.deepEqual(runXmlTool('  \n', base), { ok: true, output: '' });
	assert.deepEqual(runXmlTool('<a><b>1</b></a>', base), {
		ok: true,
		output: '<a>\n  <b>1</b>\n</a>',
	});
	assert.deepEqual(
		runXmlTool('<a>\n <b>1</b>\n</a>', { ...base, mode: 'minify' }),
		{
			ok: true,
			output: '<a><b>1</b></a>',
		},
	);
	assert.deepEqual(
		runXmlTool('<a><b>1</b></a>', { mode: 'xml-to-json', indent: '4' }),
		{ ok: true, output: '{\n    "a": {\n        "b": "1"\n    }\n}' },
	);
	assert.deepEqual(
		runXmlTool('<a><b>1</b></a>', { mode: 'xml-to-json', indent: 'tab' }),
		{ ok: true, output: '{\n\t"a": {\n\t\t"b": "1"\n\t}\n}' },
	);
	assert.deepEqual(
		runXmlTool('{"a":{"b":1}}', { mode: 'json-to-xml', indent: '2' }),
		{
			ok: true,
			output: '<?xml version="1.0" encoding="UTF-8"?>\n<a>\n  <b>1</b>\n</a>',
		},
	);
	assert.deepEqual(runXmlTool('<a>', base), {
		ok: false,
		error: 'XMLの構文エラー: タグ <a> が閉じられていません（1行目 4文字目）',
	});
	assert.deepEqual(runXmlTool('{bad', { ...base, mode: 'json-to-xml' }), {
		ok: false,
		error: 'JSONの構文エラーです。JSONとして正しい形か確認してください。',
	});
	assert.deepEqual(runXmlTool('{"a b":1}', { ...base, mode: 'json-to-xml' }), {
		ok: false,
		error:
			'「a b」はXMLの要素名に使えません（先頭は文字か _、空白や記号は使えません）。',
	});
	const tooLong = runXmlTool(`"${'x'.repeat(MAX_INPUT_LENGTH)}"`, {
		...base,
		mode: 'json-to-xml',
	});
	assert.deepEqual(tooLong, {
		ok: false,
		error: '入力が大きすぎます（2,000,000文字まで）。',
	});
});

test('sanitizeXmlSettings: 不正な値は既定値に戻す', () => {
	const d = DEFAULT_XML_SETTINGS;
	assert.deepEqual(sanitizeXmlSettings(null, d), d);
	assert.deepEqual(sanitizeXmlSettings([], d), d);
	assert.deepEqual(sanitizeXmlSettings({ mode: 'evil', indent: 8 }, d), d);
	assert.deepEqual(
		sanitizeXmlSettings({ mode: 'json-to-xml', indent: 'tab', x: 1 }, d),
		{
			mode: 'json-to-xml',
			indent: 'tab',
		},
	);
});

test('整形・圧縮: 文字とコメント・処理命令が混ざる要素の中身は変えない', () => {
	// 文字の途中に改行やインデントを入れない
	assert.equal(
		format('<r><p>こんにちは<!-- 注 -->世界</p></r>'),
		'<r>\n  <p>こんにちは<!-- 注 -->世界</p>\n</r>',
	);
	assert.equal(
		format('<r><p>前<?pi d?>後</p></r>'),
		'<r>\n  <p>前<?pi d?>後</p>\n</r>',
	);
	assert.equal(minify('<a> x <!--c--> </a>'), '<a> x <!--c--> </a>');
	// 整形の前後で XML→JSON の結果が変わらない
	const xml = '<r><p>こんにちは<!-- 注 -->世界</p></r>';
	assert.deepEqual(toJson(format(xml)), toJson(xml));
	assert.deepEqual(toJson(xml), { r: { p: 'こんにちは世界' } });
	// コメントと子要素だけ（文字なし）の要素は、これまでどおり1ノード1行にする
	assert.equal(
		format('<a><!-- c --><b>1</b></a>'),
		'<a>\n  <!-- c -->\n  <b>1</b>\n</a>',
	);
});

test('整形・圧縮・XML→JSON: 全角スペースやNBSPはXMLの空白として扱わない', () => {
	const mixed = '<p><b>太郎</b>　<b>花子</b></p>';
	assert.equal(minify(mixed), mixed);
	assert.equal(format(mixed), mixed);
	assert.equal(minify('<p><b>a</b> <b>b</b></p>'), '<p><b>a</b> <b>b</b></p>');
	// 文字だけの要素の前後の全角スペースは残し、XMLの空白だけを取り除く
	assert.equal(
		format('<r><a>\n  　字下げした文　\n</a></r>'),
		'<r>\n  <a>　字下げした文　</a>\n</r>',
	);
	assert.deepEqual(toJson('<p>　前<b>x</b>後 </p>'), {
		p: { b: 'x', '#text': '　前後 ' },
	});
	assert.equal(xmlTrim(' \t\r\n　a  \n'), '　a ');
	// ルート要素の外では、XMLの空白以外は文字として扱いエラーにする
	const error = parseError('<a/>\n　');
	assert.equal(
		error.message,
		'ルート要素の外に文字があります（2行目 1文字目）',
	);
	assert.equal(error.line, 2);
	assert.equal(error.column, 1);
});

test('整形・JSON→XML: 行数が多くても変換できる（20万行）', () => {
	const config = { ...DEFAULT_XML_SETTINGS };
	const count = 200_000;
	const xml = `<r><list>${'<i>1</i>'.repeat(count)}</list></r>`;
	const formatted = runXmlTool(xml, { ...config, mode: 'format' });
	assert.ok(formatted.ok);
	assert.equal(formatted.output.split('\n').length, count + 4);
	const json = `[${Array(count).fill('1').join(',')}]`;
	const converted = runXmlTool(json, { ...config, mode: 'json-to-xml' });
	assert.ok(converted.ok);
	assert.equal(converted.output.split('\n').length, count + 3);
});

test('parseXml: DOCTYPEの内部サブセットにあるコメント・処理命令の引用符や括弧を数えない', () => {
	const doc = parseXml(
		`<!DOCTYPE a [ <!-- it's ok ] > --> <?pi it's ]?> ]><a/>`,
	);
	assert.equal(doc.root.name, 'a');
	assert.equal(
		format(`<!DOCTYPE a [ <!-- it's ok --> ]><a/>`),
		`<!DOCTYPE a [ <!-- it's ok --> ]>\n<a/>`,
	);
	assert.equal(
		parseError('<!DOCTYPE a [ <!-- 閉じない ]><a/>').message,
		'DOCTYPE宣言が閉じられていません（1行目 1文字目）',
	);
});

test('isValidXmlName / jsonToXml: 全角スペースなど、XMLの名前に使えない文字を含むキーはエラーにする', () => {
	for (const name of [
		'氏\u3000名',
		'a\u2003b',
		'a\u00a0b',
		'a\u2028b',
		'a\u2019b',
		'a×',
		'÷a',
		'a\ud800',
		'\u0301a',
	]) {
		assert.equal(isValidXmlName(name), false, JSON.stringify(name));
	}
	// 日本語・アクセント付き・中黒（2文字目以降）・U+10000 以上の漢字は使える
	for (const name of ['氏名', 'é', 'a·b', '\u{20BB7}野', 'a\u0301']) {
		assert.equal(isValidXmlName(name), true, JSON.stringify(name));
	}
	const config = { ...DEFAULT_XML_SETTINGS, mode: 'json-to-xml' as const };
	assert.deepEqual(runXmlTool('{"氏\u3000名":"山田"}', config), {
		ok: false,
		error:
			'「氏\u3000名」はXMLの要素名に使えません（先頭は文字か _、空白や記号は使えません）。',
	});
	assert.equal(runXmlTool('{"r":{"@a\u3000b":"1"}}', config).ok, false);
	assert.equal(runXmlTool('{"\u{20BB7}野":"1"}', config).ok, true);
	// XMLの解析でも、名前の途中の全角スペースは名前に含めない
	assert.equal(
		parseError('<氏\u3000名/>').message,
		'属性の前に空白が必要です（1行目 3文字目）',
	);
	assert.equal(parseXml('<\u{20BB7}野 x="1"/>').root.name, '\u{20BB7}野');
});

test('xmlTrim: 途中に長い空白の連続があっても時間がかからない', () => {
	const value = `x${' '.repeat(500_000)}y`;
	const started = performance.now();
	assert.equal(xmlTrim(`\n ${value}\t\r\n`), value);
	assert.ok(performance.now() - started < 1000);
	assert.equal(xmlTrim(''), '');
	assert.equal(xmlTrim(' \t\r\n'), '');
});

test('jsonToXml: ネストはXMLの解析と同じ200段まで（出力をそのまま整形できる）', () => {
	const nestedJson = (depth: number) => {
		let value: unknown = '1';
		for (let i = 0; i < depth; i++) value = { a: value };
		return JSON.stringify(value);
	};
	const config = { ...DEFAULT_XML_SETTINGS, mode: 'json-to-xml' as const };
	const ok = runXmlTool(nestedJson(MAX_DEPTH), config);
	assert.ok(ok.ok);
	assert.equal(
		runXmlTool(ok.output, { ...DEFAULT_XML_SETTINGS, mode: 'format' }).ok,
		true,
	);
	assert.deepEqual(runXmlTool(nestedJson(MAX_DEPTH + 1), config), {
		ok: false,
		error: `ネストが深すぎます（${MAX_DEPTH}段まで）。`,
	});
});
