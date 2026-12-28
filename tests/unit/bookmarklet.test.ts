// 実行方法: npm run test:unit（Node 22 の型ストリッピングで .ts を直接実行）
// 単体実行: node --test tests/unit/bookmarklet.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
	BeautifyTooLargeError,
	beautifyJs,
	buildExternalScriptSnippet,
	decodeBookmarklet,
	detectDirection,
	encodeBookmarklet,
	isValidExternalScriptUrl,
	minifyJs,
	wrapIIFE,
} from '../../src/lib/tools/bookmarklet.ts';

const NO_OPTS = { iife: false, minify: false };

function expectEncodeOk(result: ReturnType<typeof encodeBookmarklet>): {
	output: string;
} {
	assert.ok(result.ok, `ok を期待: ${JSON.stringify(result)}`);
	return result;
}

function expectEncodeError(result: ReturnType<typeof encodeBookmarklet>): {
	error: string;
} {
	assert.ok(!result.ok, `エラーを期待: ${JSON.stringify(result)}`);
	return result;
}

function expectDecodeOk(result: ReturnType<typeof decodeBookmarklet>): {
	output: string;
} {
	assert.ok(result.ok, `ok を期待: ${JSON.stringify(result)}`);
	return result;
}

function expectDecodeError(result: ReturnType<typeof decodeBookmarklet>): {
	error: string;
} {
	assert.ok(!result.ok, `エラーを期待: ${JSON.stringify(result)}`);
	return result;
}

// ---------------------------------------------------------------------------
// detectDirection
// ---------------------------------------------------------------------------

test('detectDirection: javascript: で始まる入力はdecode', () => {
	assert.equal(detectDirection('javascript:alert(1)'), 'decode');
	assert.equal(detectDirection('  javascript:alert(1)'), 'decode');
	assert.equal(detectDirection('JAVASCRIPT:alert(1)'), 'decode');
});

test('detectDirection: それ以外の入力はencode', () => {
	assert.equal(detectDirection('alert(1)'), 'encode');
	assert.equal(detectDirection(''), 'encode');
});

// ---------------------------------------------------------------------------
// isValidExternalScriptUrl
// ---------------------------------------------------------------------------

test('isValidExternalScriptUrl: http(s)スキームのみ許可し空白や引用符を拒否', () => {
	assert.ok(isValidExternalScriptUrl('https://example.com/a.js'));
	assert.ok(isValidExternalScriptUrl('http://example.com/a.js'));
	assert.ok(!isValidExternalScriptUrl('ftp://example.com/a.js'));
	assert.ok(!isValidExternalScriptUrl('example.com/a.js'));
	assert.ok(!isValidExternalScriptUrl(''));
	assert.ok(!isValidExternalScriptUrl("https://example.com/a.js';alert(1)//"));
	assert.ok(!isValidExternalScriptUrl('https://example.com/a.js\\'));
	assert.ok(!isValidExternalScriptUrl('https://example.com/a\n.js'));
});

// ---------------------------------------------------------------------------
// wrapIIFE / buildExternalScriptSnippet
// ---------------------------------------------------------------------------

test('wrapIIFE: コードをIIFEでラップする', () => {
	const wrapped = wrapIIFE('alert(1);');
	assert.ok(wrapped.startsWith('(() => {'));
	assert.ok(wrapped.endsWith('})();'));
	assert.ok(wrapped.includes('alert(1);'));
});

test('buildExternalScriptSnippet: script要素生成コードを安全にエスケープして返す', () => {
	const snippet = buildExternalScriptSnippet('https://example.com/a.js');
	assert.ok(snippet.includes("document.createElement('script')"));
	assert.ok(snippet.includes('s.src="https://example.com/a.js"'));
	assert.ok(snippet.includes('document.body.appendChild(s)'));
});

// ---------------------------------------------------------------------------
// minifyJs
// ---------------------------------------------------------------------------

test('minifyJs: 行コメントを削除する', () => {
	assert.equal(
		minifyJs('alert(1); // コメント\nalert(2);'),
		'alert(1);\nalert(2);',
	);
});

test('minifyJs: ブロックコメントを削除する', () => {
	assert.equal(
		minifyJs('alert(1); /* コメント\n複数行 */ alert(2);'),
		'alert(1);\nalert(2);',
	);
});

test('minifyJs: 水平空白は圧縮し、改行は保持する', () => {
	assert.equal(minifyJs('alert(1);\n\n   alert(2);'), 'alert(1);\n\nalert(2);');
	assert.equal(minifyJs('alert(1); \t  alert(2);'), 'alert(1); alert(2);');
});

test('minifyJs: 文字列内のコメント記号・空白は保持する', () => {
	assert.equal(
		minifyJs("alert('a // not a comment   b');"),
		"alert('a // not a comment   b');",
	);
	assert.equal(
		minifyJs('alert("a /* not a comment */ b");'),
		'alert("a /* not a comment */ b");',
	);
});

// #589: 改行はASIの一部なので、構文だけでなく実行結果も確認する。
// 実行するのはこのテスト内の固定コードのみ（製品側では入力を実行しない）。
for (const lineBreak of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
	test(`minifyJs: ASIの改行を保持する ${JSON.stringify(lineBreak)}`, () => {
		const declarations = [
			'const first = 1',
			'const second = 2',
			'first + second',
		].join(lineBreak);
		assert.equal(runInNewContext(minifyJs(declarations)), 3);

		const returnCode = ['function value() { return', '42', '}', 'value()'].join(
			lineBreak,
		);
		assert.equal(runInNewContext(minifyJs(returnCode)), undefined);

		const lineComment = [
			'const first = 1 // コメント',
			'const second = 2',
			'first + second',
		].join(lineBreak);
		assert.equal(runInNewContext(minifyJs(lineComment)), 3);
		assert.ok(!minifyJs(lineComment).includes('コメント'));

		const blockComment = [
			'function value() { return /* コメント',
			'*/ 42; } value()',
		].join(lineBreak);
		assert.equal(runInNewContext(minifyJs(blockComment)), undefined);
	});
}

test('minifyJs: 改行の前後のインクリメントを別の文として保持する', () => {
	assert.equal(
		runInNewContext(
			minifyJs('let first = 1\nlet second = 2\nfirst\n++second\nsecond'),
		),
		3,
	);
});

test('minifyJs: コメント削除で隣接するトークンを結合しない', () => {
	assert.equal(
		runInNewContext(minifyJs('const/* コメント */value = 3; value')),
		3,
	);
});

for (const minify of [false, true]) {
	for (const iife of [false, true]) {
		test(`encodeBookmarklet: ASIと末尾行コメントを保持する minify=${minify} iife=${iife}`, () => {
			const source =
				'const first = 1 // コメント\nconst second = 2\nglobalThis.answer = first + second // 末尾';
			const result = expectEncodeOk(
				encodeBookmarklet(source, { minify, iife }),
			);
			const decoded = decodeURIComponent(
				result.output.slice('javascript:'.length),
			);
			const context = { answer: '未実行' };
			runInNewContext(decoded, context);
			assert.equal(context.answer, 3);
			if (!minify && !iife) assert.equal(decoded, source);
			if (minify) assert.ok(!decoded.includes('コメント'));
		});

		test(`encodeBookmarklet: return直後の改行を保持する minify=${minify} iife=${iife}`, () => {
			const source =
				'function value() { return\n42\n}\nglobalThis.answer = value()';
			const result = expectEncodeOk(
				encodeBookmarklet(source, { minify, iife }),
			);
			const decoded = decodeURIComponent(
				result.output.slice('javascript:'.length),
			);
			const context = { answer: '未実行' };
			runInNewContext(decoded, context);
			assert.equal(context.answer, undefined);
		});
	}
}

// ---------------------------------------------------------------------------
// beautifyJs
// ---------------------------------------------------------------------------

test('beautifyJs: セミコロンの後に改行を挿入する', () => {
	assert.equal(beautifyJs('alert(1);alert(2);'), 'alert(1);\nalert(2);');
});

test('beautifyJs: 波括弧の深さに応じてインデントする', () => {
	assert.equal(beautifyJs('if(a){b;c;}'), 'if(a){\n  b;\n  c;\n}');
});

test('beautifyJs: ネストした波括弧を2段インデントする', () => {
	assert.equal(
		beautifyJs('if(a){if(b){c;}}'),
		'if(a){\n  if(b){\n    c;\n  }\n}',
	);
});

// ---------------------------------------------------------------------------
// encodeBookmarklet
// ---------------------------------------------------------------------------

test('encodeBookmarklet: 空入力はエラー', () => {
	const result = expectEncodeError(encodeBookmarklet('   ', NO_OPTS));
	assert.ok(result.error.includes('入力してください'));
});

test('encodeBookmarklet: javascript:プレフィックスとURIエンコードを付与する', () => {
	const result = expectEncodeOk(encodeBookmarklet("alert('hello')", NO_OPTS));
	assert.equal(
		result.output,
		`javascript:${encodeURIComponent("alert('hello')")}`,
	);
});

test('encodeBookmarklet: iife=trueでIIFEラップされる', () => {
	const result = expectEncodeOk(
		encodeBookmarklet('alert(1)', { iife: true, minify: false }),
	);
	const decoded = decodeURIComponent(result.output.replace('javascript:', ''));
	assert.ok(decoded.startsWith('(() => {'));
});

test('encodeBookmarklet: iife=falseではラップされない', () => {
	const result = expectEncodeOk(
		encodeBookmarklet('alert(1)', { iife: false, minify: false }),
	);
	const decoded = decodeURIComponent(result.output.replace('javascript:', ''));
	assert.equal(decoded, 'alert(1)');
});

test('encodeBookmarklet: minify=trueでコメント・空白が圧縮される', () => {
	const result = expectEncodeOk(
		encodeBookmarklet('alert(1); // c\nalert(2);', {
			iife: false,
			minify: true,
		}),
	);
	const decoded = decodeURIComponent(result.output.replace('javascript:', ''));
	assert.equal(decoded, 'alert(1);\nalert(2);');
});

test('encodeBookmarklet: minify=falseでは元の書式のまま', () => {
	const result = expectEncodeOk(
		encodeBookmarklet('alert(1); // c', { iife: false, minify: false }),
	);
	const decoded = decodeURIComponent(result.output.replace('javascript:', ''));
	assert.equal(decoded, 'alert(1); // c');
});

test('encodeBookmarklet: 外部スクリプトURL指定時はユーザーコードの前に挿入される', () => {
	const result = expectEncodeOk(
		encodeBookmarklet('alert(1)', {
			iife: false,
			minify: false,
			externalScriptUrl: 'https://example.com/a.js',
		}),
	);
	const decoded = decodeURIComponent(result.output.replace('javascript:', ''));
	assert.ok(decoded.startsWith("var s=document.createElement('script')"));
	assert.ok(decoded.endsWith('alert(1)'));
});

test('encodeBookmarklet: 外部スクリプトURLが不正な場合はエラー', () => {
	const result = expectEncodeError(
		encodeBookmarklet('alert(1)', {
			iife: false,
			minify: false,
			externalScriptUrl: 'ftp://example.com/a.js',
		}),
	);
	assert.ok(result.error.includes('http'));
});

test('encodeBookmarklet: 外部スクリプトURL未指定なら挿入されない', () => {
	const result = expectEncodeOk(
		encodeBookmarklet('alert(1)', { iife: false, minify: false }),
	);
	const decoded = decodeURIComponent(result.output.replace('javascript:', ''));
	assert.equal(decoded, 'alert(1)');
});

// ---------------------------------------------------------------------------
// decodeBookmarklet
// ---------------------------------------------------------------------------

test('decodeBookmarklet: 空入力はエラー', () => {
	const result = expectDecodeError(
		decodeBookmarklet('   ', { beautify: false }),
	);
	assert.ok(result.error.includes('入力してください'));
});

test('decodeBookmarklet: javascript:プレフィックスを除去してデコードする', () => {
	const encoded = encodeURIComponent("alert('hello')");
	const result = expectDecodeOk(
		decodeBookmarklet(`javascript:${encoded}`, { beautify: false }),
	);
	assert.equal(result.output, "alert('hello')");
});

test('decodeBookmarklet: プレフィックスなしのURIエンコード済み文字列もデコードできる', () => {
	const encoded = encodeURIComponent('alert(1)');
	const result = expectDecodeOk(
		decodeBookmarklet(encoded, { beautify: false }),
	);
	assert.equal(result.output, 'alert(1)');
});

test('decodeBookmarklet: 不正なURIエンコードはエラー', () => {
	const result = expectDecodeError(
		decodeBookmarklet('javascript:%E0%A4%A', { beautify: false }),
	);
	assert.ok(result.error.includes('不正'));
});

test('decodeBookmarklet: beautify=trueで整形される', () => {
	const encoded = encodeURIComponent('if(a){alert(1);}');
	const result = expectDecodeOk(
		decodeBookmarklet(`javascript:${encoded}`, { beautify: true }),
	);
	assert.equal(result.output, 'if(a){\n  alert(1);\n}');
});

test('decodeBookmarklet: beautify=falseでは整形されない', () => {
	const encoded = encodeURIComponent('if(a){alert(1);}');
	const result = expectDecodeOk(
		decodeBookmarklet(`javascript:${encoded}`, { beautify: false }),
	);
	assert.equal(result.output, 'if(a){alert(1);}');
});

// ---------------------------------------------------------------------------
// ラウンドトリップ
// ---------------------------------------------------------------------------

test('ラウンドトリップ: encode → decode で元のコードが復元される（iife/minifyなし）', () => {
	const original = "document.title = 'テスト';\nalert(document.title);";
	const encoded = expectEncodeOk(
		encodeBookmarklet(original, { iife: false, minify: false }),
	);
	const decoded = expectDecodeOk(
		decodeBookmarklet(encoded.output, { beautify: false }),
	);
	assert.equal(decoded.output, original);
});

test('ラウンドトリップ: IIFEラップしても元コードの内容がそのまま含まれる', () => {
	const original = 'alert(1);';
	const encoded = expectEncodeOk(
		encodeBookmarklet(original, { iife: true, minify: false }),
	);
	const decoded = expectDecodeOk(
		decodeBookmarklet(encoded.output, { beautify: false }),
	);
	assert.ok(decoded.output.includes(original));
	assert.ok(decoded.output.startsWith('(() => {'));
});

test('ラウンドトリップ: 外部スクリプト挿入時もユーザーコードが末尾に残る', () => {
	const original = 'alert(1)';
	const encoded = expectEncodeOk(
		encodeBookmarklet(original, {
			iife: false,
			minify: false,
			externalScriptUrl: 'https://example.com/a.js',
		}),
	);
	const decoded = expectDecodeOk(
		decodeBookmarklet(encoded.output, { beautify: false }),
	);
	assert.ok(decoded.output.endsWith(original));
});

// 整形・圧縮の書き換え（#900）で挙動を固定する。期待値は書き換え前の実装の出力。
test('beautifyJs: 引用符の中の ; { } と改行・エスケープはそのまま残す', () => {
	assert.equal(
		beautifyJs('a(\'x;{y}\');b("p\\"q;");c(`l1;\n  {l2}`);'),
		'a(\'x;{y}\');\nb("p\\"q;");\nc(`l1;\n  {l2}`);',
	);
});

test('beautifyJs: 閉じていない引用符の後ろは整形しない', () => {
	assert.equal(beautifyJs("a;b('x;{y};z"), "a;\nb('x;{y};z");
});

test('beautifyJs: 連続する空白とタブを1つの空白にまとめ、元の改行（\\r\\n・U+2028 を含む）は残し、行末の空白は取り除く', () => {
	assert.equal(
		beautifyJs('  a\t\t=\r\n1 ;\u2028b  =  2 ; '),
		'a =\n1 ;\nb = 2 ;',
	);
	assert.equal(beautifyJs(''), '');
	assert.equal(beautifyJs('   '), '');
});

test('beautifyJs: 閉じ括弧の前後で改行し、余分な閉じ括弧でも字下げは0未満にならない', () => {
	assert.equal(beautifyJs('f(){a}}b'), 'f(){\n  a\n}\n}\nb');
});

test('beautifyJs: 上限ちょうどは返し、1文字超えると BeautifyTooLargeError にする', () => {
	const code = 'if(a){b;c;}';
	const expected = 'if(a){\n  b;\n  c;\n}';
	assert.equal(beautifyJs(code, expected.length), expected);
	assert.throws(
		() => beautifyJs(code, expected.length - 1),
		BeautifyTooLargeError,
	);
	// 取り除く空行（文字列の外）は長さに数えない
	assert.equal(beautifyJs(`a;${'\n'.repeat(1000)}b;`, 5), 'a;\nb;');
	// 文字列の中の空行は取り除かないので、長さに数える
	const blank = `a(\`x${'\n'.repeat(1000)}y\`);`;
	assert.equal(beautifyJs(blank, blank.length), blank);
	assert.throws(
		() => beautifyJs(blank, blank.length - 1),
		BeautifyTooLargeError,
	);
	// 字下げが積み重なる入力は、結果を作りきる前に打ち切る
	assert.throws(
		() => beautifyJs('{'.repeat(100_000), 1_000_000),
		BeautifyTooLargeError,
	);
});

// #1073: 整形で改行を空白に置き換えると、行コメントが後ろの行を飲み込む。
// 実行するのはこのテスト内の固定コードのみ（製品側では入力を実行しない）。
for (const lineBreak of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
	test(`decodeBookmarklet: 整形しても実行結果が変わらない ${JSON.stringify(lineBreak)}`, () => {
		const source = [
			"const first = 1 // don't; {",
			'const second = 2',
			'let third = 3 /* コメント " } */',
			'++third',
			'function value() { return',
			'42 }',
			'globalThis.answer = [first + second, third, value()].join()',
		].join(lineBreak);
		for (const iife of [false, true]) {
			for (const minify of [false, true]) {
				const encoded = expectEncodeOk(
					encodeBookmarklet(source, { iife, minify }),
				);
				const decoded = expectDecodeOk(
					decodeBookmarklet(encoded.output, { beautify: true }),
				);
				const context = { answer: '未実行' };
				runInNewContext(decoded.output, context);
				assert.equal(context.answer, '3,4,');
			}
		}
	});
}

test('beautifyJs: コメントの中の記号で整形が崩れず、中身も変えない', () => {
	assert.equal(
		beautifyJs("// don't; {\na(1);b(2);/* it's;\n\n  } */c(3);"),
		"// don't; {\na(1);\nb(2);\n/* it's;\n\n  } */c(3);",
	);
	assert.equal(beautifyJs('a();/* 閉じていない ;'), 'a();\n/* 閉じていない ;');
});

test('beautifyJs: 文字列の中の空行と行末の空白を変えない', () => {
	assert.equal(beautifyJs('a(`x  \n\n  y`);b;'), 'a(`x  \n\n  y`);\nb;');
	// 閉じていない引用符の後ろも、末尾の空白まで残す
	assert.equal(beautifyJs('a("x  '), 'a("x  ');
});

test('beautifyJs: 深い入れ子のあとに空行が大量に続いても、結果も時間も変わらない', () => {
	const depth = 2000;
	const code = `${'{'.repeat(depth)}${'\n'.repeat(200_000)}a`;
	const start = performance.now();
	const result = beautifyJs(code);
	// 空行ごとに字下げを作ると4億文字分の処理になり、数秒以上かかる
	assert.ok(performance.now() - start < 1000);
	assert.equal(result, beautifyJs(`${'{'.repeat(depth)}a`));
});

test('beautifyJs: 正規表現の中のエスケープをコメントや文字列の始まりと取り違えない', () => {
	assert.equal(
		beautifyJs(String.raw`a.replace(/https?:\/\//,'');b(/\'/);c;`),
		String.raw`a.replace(/https?:\/\//,'');
b(/\'/);
c;`,
	);
});

test('minifyJs: コメントの前後・先頭・改行の直前の空白の扱い', () => {
	assert.equal(minifyJs('/* c */a'), 'a');
	assert.equal(minifyJs('a /* c */ \n b'), 'a\nb');
	assert.equal(minifyJs('a  \r\n\t b'), 'a\r\nb');
	assert.equal(minifyJs("a = ' b  // c ' ; // d"), "a = ' b  // c ' ;");
	assert.equal(minifyJs("a('x\\'  y')  ;"), "a('x\\'  y') ;");
});

// --- #1078: 正規表現リテラルの中の記号 ---

// テンプレート文字列の差し込みの始まり（文字列の中に直接書くと lint が警告する）
const INTERPOLATION = ['$', '{'].join('');

function runBody(body: string): unknown {
	return runInNewContext(`(function(){${body}\n})()`);
}

// それぞれ、正規表現の中に ' " ` ; { } // のどれかがあり、後ろに記号入りの文字列が続く
const REGEX_LITERAL_CASES: [name: string, body: string][] = [
	[
		'二重引用符',
		`var s='a"b';var r=s.replace(/"/g,'&quot;');var x="a;b";return r+x`,
	],
	['一重引用符', `var r="a'b".replace(/'/g,"&#39;");var x='a;b{c}';return r+x`],
	['バッククォート', 'var r="a`b".split(/`/);var x="a;b";return r.join("+")+x'],
	['セミコロン', `var r="a;b;c".split(/;/);var x="p;q";return r.join("+")+x`],
	['波括弧', `var r="a{b}c".replace(/{|}/g,"-");var x="{;}";return r+x`],
	[
		'文字クラスの中のスラッシュ2つ',
		`var r="a/b/c".split(/[//]/);var x="p//q;r";return r.join("+")+x`,
	],
	[
		'文字クラスの中の引用符と閉じ角括弧',
		`var r="a\\"b]c'd".replace(/[\\]"']/g,"-");var x="p;q";return r+x`,
	],
	['returnの直後の正規表現', `var x="p;q";return /"/.test('a"b')+x`],
	[
		'フラグ付きの正規表現の直後の割り算',
		`var n=8;var m=/"/g.lastIndex/2+n/2/2;return m+"x;y"`,
	],
];

for (const [name, body] of REGEX_LITERAL_CASES) {
	test(`#1078 正規表現の中の${name}で、整形・圧縮しても実行結果が変わらない`, () => {
		const expected = runBody(body);
		assert.deepEqual(runBody(beautifyJs(body)), expected, 'beautifyJs');
		assert.deepEqual(runBody(minifyJs(body)), expected, 'minifyJs');
		// 空白を足した形でも同じ（圧縮で空白を詰める経路を通す）
		const spaced = body.replaceAll(';', ' ;  ');
		assert.deepEqual(runBody(minifyJs(spaced)), runBody(spaced), 'minifyJs 2');
	});
}

test('#1078 beautifyJs: 正規表現の中では改行せず、後ろの文字列も壊さない', () => {
	assert.equal(
		beautifyJs(`s.replace(/"/g,'&quot;');x="a;b"`),
		`s.replace(/"/g,'&quot;');\nx="a;b"`,
	);
	assert.equal(beautifyJs('a.split(/;{}/);b()'), 'a.split(/;{}/);\nb()');
});

test('#1078 minifyJs: 正規表現の中の空白・引用符・コメント記号を変えない', () => {
	assert.equal(
		minifyJs(`a.split(/"  [//]  '/);   b = "x  y"  // c`),
		`a.split(/"  [//]  '/); b = "x  y"`,
	);
});

const DIVISION_CASES: [name: string, body: string, lines: number][] = [
	['変数', `var a=8,b=2,c=2;var x="p;q'r";return a / b / c+x`, 3],
	['閉じ丸括弧', `var a=8;var x='p;q"r';return (a+8)/2/"4"+x`, 3],
	['閉じ角括弧', `var a=[8];var x="p;q'r";return a[0]/2/'2'+x`, 3],
	['後置の++', `var i=8;var x="p;q'r";var n=i++ /2/ 2;return n+x+i`, 4],
	['数値', `var x="p;q'r";return 8/2/2+1./2/"1"+x`, 2],
	[
		'this などの語',
		`var o={f:function(){return this.v/2/'2'}};o.v=8;return o.f()+"p;q"`,
		8,
	],
];

for (const [name, body, lines] of DIVISION_CASES) {
	test(`#1078 ${name}の後ろの割り算を正規表現と取り違えない`, () => {
		const expected = runBody(body);
		const beautified = beautifyJs(body);
		assert.deepEqual(runBody(beautified), expected, 'beautifyJs');
		assert.deepEqual(runBody(minifyJs(body)), expected, 'minifyJs');
		// 割り算の後ろの文も、文ごとに改行される（正規表現として飲み込まれていない）
		assert.equal(beautified.split('\n').length, lines, beautified);
	});
}

test('#1078 入れ子のテンプレート文字列の中身を変えず、実行結果も変わらない', () => {
	const body =
		'var n=2;var s=`a«`b«n+1}` + "}" + `;{` }c;  d`;var x="p;q";return s+x'.replaceAll(
			'«',
			INTERPOLATION,
		);
	const expected = runBody(body);
	assert.equal(expected, 'ab3};{c;  dp;q');
	assert.deepEqual(runBody(beautifyJs(body)), expected);
	assert.deepEqual(runBody(minifyJs(body)), expected);
	assert.equal(beautifyJs(body).split('\n').length, 4);
});

test('#1078 閉じていない正規表現・行をまたぐスラッシュは正規表現として扱わない', () => {
	// 行の中に閉じる / がなければ割り算として読む（後ろの行を飲み込まない）
	assert.equal(beautifyJs('a=(/b;c()\nd="e;f"'), 'a=(/b;\nc()\nd="e;f"');
	assert.equal(minifyJs('a = ( / b  ; c\nd  =  1'), 'a = ( / b ; c\nd = 1');
	// 閉じない文字クラスのあとは、その行では正規表現を探さない
	assert.equal(beautifyJs('a=(/[b;c=(/d;/e\nf'), 'a=(/[b;\nc=(/d;\n/e\nf');
});

test('#1078 正規表現らしい並びが大量にあっても、時間が入力の長さの2乗にならない', () => {
	const time = (fn: (code: string) => string, unit: string, n: number) => {
		const code = unit.repeat(n);
		const start = performance.now();
		fn(code);
		return performance.now() - start;
	};
	// 閉じない文字クラス、正規表現の連続、入れ子のテンプレート
	for (const unit of ['(/[', 'x=/"/;', '`«', '`«`a`}`+'].map((unit) =>
		unit.replaceAll('«', INTERPOLATION),
	)) {
		// 字下げが積み重なって結果が膨らむ場合は、上限で打ち切られて失敗する
		const beautify = (code: string) => beautifyJs(code, code.length * 4);
		for (const fn of [beautify, minifyJs]) {
			time(fn, unit, 2000);
			const small = Math.max(time(fn, unit, 20000), 1);
			const large = time(fn, unit, 320000);
			// 16倍の入力。線形なら約16倍、2乗なら約256倍
			assert.ok(
				large < small * 80 && large < 5000,
				`${fn.name} ${JSON.stringify(unit)}: ${small}ms → ${large}ms`,
			);
		}
	}
});
