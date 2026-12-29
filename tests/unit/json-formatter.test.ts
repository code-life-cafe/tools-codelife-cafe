import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	formatJson,
	highlightJson,
	minifyJson,
	validateJson,
} from '../../src/lib/tools/json-formatter.ts';
import { JSON_SYNTAX_ERROR_CASES } from '../fixtures/json-syntax-errors.ts';

// ============================================================
// formatJson: 通常ケース
// ============================================================

test('formatJson: 空文字列は空出力を返す', () => {
	const result = formatJson('');
	assert.equal(result.success, true);
	assert.equal(result.output, '');
});

test('formatJson: 通常の数値は精度を保つ', async () => {
	const result = formatJson('{"a":1,"b":42,"c":-100}');
	assert.equal(result.success, true);
	const parsed = JSON.parse(result.output);
	assert.equal(parsed.a, 1);
	assert.equal(parsed.b, 42);
	assert.equal(parsed.c, -100);
});

test('formatJson: 小数点・指数表記はそのまま整形される', async () => {
	const result = formatJson('{"pi":3.14159,"sci":1.5e10}');
	assert.equal(result.success, true);
	const parsed = JSON.parse(result.output);
	assert.equal(parsed.pi, Number('3.14159'));
});

test('formatJson: 構文エラーは success=false で返す', () => {
	const result = formatJson('{bad json}');
	assert.equal(result.success, false);
	assert.ok(result.error?.includes('JSON構文エラー'));
});

test('formatJson: indent=4 で4スペース整形', () => {
	const result = formatJson('{"a":1}', '4');
	assert.equal(result.success, true);
	assert.ok(result.output.includes('    "a"'));
});

test('formatJson: indent=tab でタブ整形', () => {
	const result = formatJson('{"a":1}', 'tab');
	assert.equal(result.success, true);
	assert.ok(result.output.includes('\t"a"'));
});

// ============================================================
// formatJson: 大整数精度保持（主要テスト）
// ============================================================

test('formatJson: MAX_SAFE_INTEGER を超える大整数の精度を保持', async () => {
	const bigNum = '9007199254740993'; // 2^53 + 1 = MAX_SAFE_INTEGER + 2
	const input = `{"id":${bigNum}}`;
	const result = formatJson(input);
	assert.equal(result.success, true);
	// 出力に大整数がそのまま含まれること（丸められていないこと）
	assert.ok(
		result.output.includes(bigNum),
		`期待値: ${bigNum} を含む\n実際: ${result.output}`,
	);
});

test('formatJson: 16桁の大整数 (ツイッターID等) の精度を保持', async () => {
	const id = '1234567890123456789';
	const input = `{"tweet_id":${id},"user_id":987654321098765432}`;
	const result = formatJson(input);
	assert.equal(result.success, true);
	assert.ok(
		result.output.includes('1234567890123456789'),
		`tweet_id丸め: ${result.output}`,
	);
	assert.ok(
		result.output.includes('987654321098765432'),
		`user_id丸め: ${result.output}`,
	);
});

test('formatJson: 負の大整数の精度を保持', async () => {
	const negBig = '-9007199254740993';
	const input = `{"balance":${negBig}}`;
	const result = formatJson(input);
	assert.equal(result.success, true);
	assert.ok(
		result.output.includes(negBig),
		`期待: ${negBig}\n実際: ${result.output}`,
	);
});

test('formatJson: MAX_SAFE_INTEGER ちょうどは精度を保持（変換不要）', async () => {
	const safe = '9007199254740991';
	const input = `{"val":${safe}}`;
	const result = formatJson(input);
	assert.equal(result.success, true);
	assert.ok(
		result.output.includes(safe),
		`期待: ${safe}\n実際: ${result.output}`,
	);
});

test('formatJson: 文字列内の数字は変換されない', async () => {
	const input =
		'{"desc":"9007199254740993 is too large","num":9007199254740993}';
	const result = formatJson(input);
	assert.equal(result.success, true);
	// 文字列値はそのまま保持
	assert.ok(result.output.includes('"9007199254740993 is too large"'));
	// 数値キーは精度保持
	assert.ok(result.output.includes('9007199254740993'));
});

test('formatJson: 配列内の大整数も精度を保持', async () => {
	const input = '[9007199254740993,9007199254740994,1]';
	const result = formatJson(input);
	assert.equal(result.success, true);
	assert.ok(result.output.includes('9007199254740993'));
	assert.ok(result.output.includes('9007199254740994'));
});

// ============================================================
// formatJson/minifyJson: 内部マーカー衝突回帰テスト（監査B04）
// 旧実装は大整数プレースホルダーを固定文字列
// __LOSSLESS_INT__<数字>__END__ にしていたため、ユーザーの文字列値・
// キーが偶然この形になると、置換後の文字列を対象にしたグローバル置換で
// 誤って数値化・引用符除去されていた。
// ============================================================

test('formatJson: 旧プレースホルダーと同じ文字列値は数値化されず保持される', () => {
	const input = '{"s":"__LOSSLESS_INT__123__END__"}';
	const result = formatJson(input);
	assert.equal(result.success, true);
	const parsed = JSON.parse(result.output);
	assert.equal(parsed.s, '__LOSSLESS_INT__123__END__');
});

test('formatJson: 旧プレースホルダーと同じキー文字列は不正JSONにならない', () => {
	const input = '{"__LOSSLESS_INT__123__END__":"x"}';
	const result = formatJson(input);
	assert.equal(result.success, true);
	// 出力が構文上有効なJSONであること（キーの引用符が外れていないこと）
	const parsed = JSON.parse(result.output);
	assert.equal(parsed.__LOSSLESS_INT__123__END__, 'x');
});

test('formatJson: 旧プレースホルダー文字列と実際の大整数が同時に存在しても両方正しく保持される', () => {
	const bigNum = '9007199254740993';
	const input = `{"s":"__LOSSLESS_INT__123__END__","big":${bigNum}}`;
	const result = formatJson(input);
	assert.equal(result.success, true);
	const parsed = JSON.parse(result.output);
	assert.equal(parsed.s, '__LOSSLESS_INT__123__END__');
	assert.ok(result.output.includes(bigNum));
});

test('minifyJson: 旧プレースホルダーと同じ文字列値は数値化されず保持される', () => {
	const input = '{"s":"__LOSSLESS_INT__-42__END__"}';
	const result = minifyJson(input);
	assert.equal(result.success, true);
	const parsed = JSON.parse(result.output);
	assert.equal(parsed.s, '__LOSSLESS_INT__-42__END__');
});

// ============================================================
// formatJson/minifyJson: Codexレビュー指摘への回帰テスト（PR #395）
// 現実装は文字列プレースホルダーやnonceを使わず、専用の再帰下降パーサーで
// 値の構築と大整数の桁保持を同時に行うため、ambient randomness（Math.random /
// Date.now）に依存しない。\u エスケープで書かれた文字列も、ソース上のバイト列
// ではなく復号後の値として扱われるため衝突しない。
// ============================================================

test('formatJson: Math.random/Date.now を上書きしても大整数の精度と文字列値を保持する（純粋性）', () => {
	const originalRandom = Math.random;
	const originalNow = Date.now;
	Math.random = () => 0.5;
	Date.now = () => 0;
	try {
		const bigNum = '9007199254740993';
		const input = `{"s":"plain string","big":${bigNum}}`;
		const result = formatJson(input);
		assert.equal(result.success, true);
		const parsed = JSON.parse(result.output);
		assert.equal(parsed.s, 'plain string');
		assert.ok(result.output.includes(bigNum));
	} finally {
		Math.random = originalRandom;
		Date.now = originalNow;
	}
});

test('formatJson: 同じ入力なら常に同じ出力を返す（乱数非依存）', () => {
	const bigNum = '9007199254740993';
	const input = `{"s":"__LOSSLESS_INT__123__END__","big":${bigNum}}`;
	const first = formatJson(input);
	const second = formatJson(input);
	assert.equal(first.success, true);
	assert.equal(second.success, true);
	assert.equal(first.output, second.output);
});

test('formatJson: \\u エスケープで書かれたプレースホルダー同形文字列も数値化されない', () => {
	// "__123__" はデコード後 "__123__" になる文字列値
	const input =
		'{"escaped":"\\u005f\\u005f123\\u005f\\u005f","big":9007199254740993}';
	const result = formatJson(input);
	assert.equal(result.success, true);
	const parsed = JSON.parse(result.output);
	assert.equal(parsed.escaped, '__123__');
	assert.ok(result.output.includes('9007199254740993'));
});

test('formatJson: __proto__ キーを own property として保持する（プロトタイプ汚染を起こさない）', () => {
	const input = '{"__proto__":1,"other":2}';
	const result = formatJson(input);
	assert.equal(result.success, true);
	const parsed = JSON.parse(result.output);
	assert.equal(Object.getOwnPropertyDescriptor(parsed, '__proto__')?.value, 1);
	assert.equal(parsed.other, 2);
	// Object.prototype 自体は書き換わっていない
	assert.equal(Object.getPrototypeOf({}), Object.prototype);
});

test('minifyJson: __proto__ キーを own property として保持する', () => {
	const input = '{"__proto__":{"polluted":true}}';
	const result = minifyJson(input);
	assert.equal(result.success, true);
	assert.equal(result.output, '{"__proto__":{"polluted":true}}');
	assert.equal(
		Object.getOwnPropertyDescriptor(Object.getPrototypeOf({}), 'polluted'),
		undefined,
	);
});

// ============================================================
// formatJson: 不正なエスケープシーケンスのエラー位置回帰テスト
// ============================================================

test('formatJson: 不正なエスケープ文字はバックスラッシュではなく種別文字の位置を報告する', () => {
	// 0:" 1:\ 2:x 3:" → "x" がエスケープ種別として不正、position 2 を期待
	const result = formatJson('"\\x"');
	assert.equal(result.success, false);
	assert.equal(result.errorPosition, 2);
});

test('formatJson: 不正なUnicodeエスケープはバックスラッシュではなく不正な16進文字の位置を報告する', () => {
	// 0:" 1:\ 2:u 3:0 4:0 5:g 6:g 7:" → 'g' (position 5) が最初の不正な16進文字
	const result = formatJson('"\\u00gg"');
	assert.equal(result.success, false);
	assert.equal(result.errorPosition, 5);
});

// ============================================================
// formatJson/minifyJson: 深いネストでのスタックオーバーフロー回帰テスト
// 再帰下降パーサー・再帰的stringifyは、ネスト段数に比例してコールスタックを
// 消費するため、十分深いネスト（数千段）で「Maximum call stack size exceeded」
// となり、有効なJSONが構文エラーとして報告されてしまっていた。
// パース・シリアライズの両方を明示的なスタックによる反復処理へ置き換え、
// コールスタックの深さに依存しないことを確認する。
// ============================================================

test('formatJson: 数百段ネストした配列でもスタックオーバーフローせず整形できる', () => {
	// 5000段の整形は約50M文字を生成するため、安全上限(2Mi文字)内の200段で検証する
	const depth = 200;
	const input = `${'['.repeat(depth)}1${']'.repeat(depth)}`;
	const result = formatJson(input);
	assert.equal(result.success, true);
	const parsed = JSON.parse(result.output);
	let cursor: unknown = parsed;
	let actualDepth = 0;
	while (Array.isArray(cursor) && cursor.length === 1) {
		cursor = cursor[0];
		actualDepth++;
	}
	assert.equal(actualDepth, depth);
	assert.equal(cursor, 1);
});

test('minifyJson: 数千段ネストしたオブジェクトでもスタックオーバーフローせず圧縮できる', () => {
	const depth = 5000;
	const input = `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`;
	const result = minifyJson(input);
	assert.equal(result.success, true);
	assert.equal(result.output, input);
});

// ============================================================
// formatJson: 大整数プレースホルダーによる errorPosition ズレ回帰テスト
// ============================================================

test('formatJson: 大整数を含む不正JSONでもエラー行が元入力基準になる', () => {
	// 大整数の後にカンマ抜け → 元入力のposition 24でエラーになるはずが、
	// 置換後文字列でposition取得すると余分に加算されたoffsetになっていた
	const big = '9007199254740993';
	const input = `{"big":${big} "next":1}`;
	const result = formatJson(input);
	assert.equal(result.success, false);
	assert.equal(
		result.errorPosition,
		24,
		`期待: 元入力基準のposition 24\n実際: ${result.errorPosition}`,
	);
});

test('formatJson: 複数の大整数があってもエラー行が元入力基準になる', () => {
	const input = `{"a":9007199254740993,"b":9007199254740994 "c":1}`;
	const result = formatJson(input);
	assert.equal(result.success, false);
	// 元入力中で実際にエラーとなる位置（"c" の直前の空白の次）
	const expectedPosition = input.indexOf('"c"');
	assert.equal(
		result.errorPosition,
		expectedPosition,
		`期待: ${expectedPosition}\n実際: ${result.errorPosition}`,
	);
});

test('formatJson: 大整数なしの不正JSONは従来どおり正しいposition', () => {
	const input = '{"a":1 "b":2}';
	const result = formatJson(input);
	assert.equal(result.success, false);
	const expectedPosition = input.indexOf('"b"');
	assert.equal(result.errorPosition, expectedPosition);
});

// ============================================================
// minifyJson: 大整数精度保持
// ============================================================

test('minifyJson: 大整数の精度を保持', async () => {
	const id = '9007199254740993';
	const result = minifyJson(`{\n  "id": ${id}\n}`);
	assert.equal(result.success, true);
	assert.ok(result.output.includes(id), `期待: ${id}\n実際: ${result.output}`);
});

test('minifyJson: 空文字列は空出力を返す', () => {
	const result = minifyJson('');
	assert.equal(result.success, true);
	assert.equal(result.output, '');
});

// ============================================================
// validateJson: 通常動作を維持
// ============================================================

test('validateJson: 有効なJSONは success=true', () => {
	const result = validateJson('{"a":1}');
	assert.equal(result.success, true);
	assert.ok(result.output.includes('有効'));
});

test('validateJson: 無効なJSONは success=false', () => {
	const result = validateJson('{bad}');
	assert.equal(result.success, false);
});

test('validateJson: 空文字列は有効扱い', () => {
	const result = validateJson('');
	assert.equal(result.success, true);
});

// ============================================================
// highlightJson: シンタックスハイライトHTML生成
// ============================================================

test('highlightJson: 空文字列は空文字列を返す', () => {
	assert.equal(highlightJson(''), '');
});

test('highlightJson: オブジェクトのキーをハイライトする', () => {
	const html = highlightJson('{"name":"太郎"}');
	assert.ok(
		html.includes(
			'<span class="text-blue-600 dark:text-blue-400 font-semibold">"name":</span>',
		),
		html,
	);
});

test('highlightJson: 文字列値をハイライトする', () => {
	const html = highlightJson('{"name":"太郎"}');
	assert.ok(
		html.includes(
			'<span class="text-amber-600 dark:text-amber-400">"太郎"</span>',
		),
		html,
	);
});

test('highlightJson: 数値をハイライトする', () => {
	const html = highlightJson('{"age":30}');
	assert.ok(
		html.includes('<span class="text-green-600 dark:text-green-400">30</span>'),
		html,
	);
});

test('highlightJson: 負の数・小数・指数表記もハイライトする', () => {
	const html = highlightJson('{"a":-1,"b":3.14,"c":1.5e10}');
	assert.ok(html.includes('>-1<'), html);
	assert.ok(html.includes('>3.14<'), html);
	assert.ok(html.includes('>1.5e10<'), html);
});

test('highlightJson: true/false をハイライトする', () => {
	const html = highlightJson('{"active":true,"deleted":false}');
	assert.ok(
		html.includes(
			'<span class="text-purple-600 dark:text-purple-400">true</span>',
		),
		html,
	);
	assert.ok(
		html.includes(
			'<span class="text-purple-600 dark:text-purple-400">false</span>',
		),
		html,
	);
});

test('highlightJson: null をハイライトする', () => {
	const html = highlightJson('{"value":null}');
	assert.ok(
		html.includes('<span class="text-gray-500 dark:text-gray-400">null</span>'),
		html,
	);
});

test('highlightJson: & < > をHTMLエスケープする', () => {
	const html = highlightJson('{"expr":"a < b && b > c"}');
	assert.ok(!html.includes('< b'), html);
	assert.ok(!html.includes('b >'), html);
	assert.ok(html.includes('&lt;'), html);
	assert.ok(html.includes('&gt;'), html);
	assert.ok(html.includes('&amp;&amp;'), html);
});

test('highlightJson: エスケープはハイライト用span挿入より前に行われる（タグ注入防止）', () => {
	const html = highlightJson('{"a":"<script>"}');
	assert.ok(!/<script>/.test(html));
	assert.ok(html.includes('&lt;script&gt;'));
});

test('format/minify: 配列を値に持つキーと混合ネストを保持する', () => {
	for (const input of [
		'{"items":[1]}',
		'{"items":[]}',
		'{"a":[{"b":[1,2]}],"c":{"d":[]}}',
	]) {
		const expected = JSON.parse(input);
		for (const result of [formatJson(input, '2'), minifyJson(input)]) {
			assert.equal(result.success, true);
			assert.deepEqual(JSON.parse(result.output), expected);
		}
	}
	assert.equal(
		minifyJson('{"items":[9007199254740993]}').output,
		'{"items":[9007199254740993]}',
	);
});

test('format/minify: true/false/nullの不正文字またはEOFを指す', () => {
	for (const [input, position] of [
		['{"a":truX}', 8],
		['{"a":falsX}', 9],
		['{"a":nulX}', 8],
		['{"a":tru', 8],
		['{"a":fal', 8],
		['{"a":nu', 7],
	] as const) {
		for (const result of [formatJson(input, '2'), minifyJson(input)]) {
			assert.equal(result.success, false);
			// 位置は errorPosition で確かめる（文の「at position N」は日本語の行・列に変えた。#1135）
			assert.equal(result.errorPosition, position, input);
			assert.ok(
				result.error?.endsWith(`（1行目 ${position + 1}文字目付近）`),
				input,
			);
		}
	}
});

// ============================================================
// 安全上限: 7500段の配列は15001byteから112M文字に展開されるため、
// ネスト段数と推定出力サイズを出力生成前に上限化する
// ============================================================

const nestedArray = (d: number) => `${'['.repeat(d)}1${']'.repeat(d)}`;

test('formatJson/minifyJson: 5001段以上は構文エラーと区別した日本語エラーで失敗する', () => {
	for (const result of [
		formatJson(nestedArray(5001)),
		minifyJson(nestedArray(5001)),
	]) {
		assert.equal(result.success, false);
		assert.match(result.error ?? '', /ネストが深すぎます/);
		assert.ok(!(result.error ?? '').includes('構文エラー'));
		assert.equal(result.errorPosition, undefined);
	}
});

test('formatJson: 5000/7500段はtab/2/4いずれも巨大出力を作らず短時間で失敗する', () => {
	for (const depth of [5000, 7500]) {
		for (const indent of ['tab', '2', '4'] as const) {
			const result = formatJson(nestedArray(depth), indent);
			assert.equal(result.success, false, `${depth}/${indent}`);
			assert.match(result.error ?? '', /ネストが深すぎます|出力が大きすぎます/);
			assert.equal(result.output, nestedArray(depth));
		}
	}
});

test('minifyJson: 5000段は引き続き成功する', () => {
	assert.equal(minifyJson(nestedArray(5000)).success, true);
});

test('formatJson: 巨大スカラー・多数キーでも推定出力上限を迂回できない', () => {
	const bigString = JSON.stringify(['x'.repeat(3 * 1024 * 1024)]);
	const r1 = formatJson(bigString);
	assert.equal(r1.success, false);
	assert.match(r1.error ?? '', /出力が大きすぎます/);
	assert.match(minifyJson(bigString).error ?? '', /出力が大きすぎます/);

	const wide = JSON.stringify(
		Object.fromEntries(Array.from({ length: 200_000 }, (_, i) => [`k${i}`, i])),
	);
	assert.match(formatJson(wide, '4').error ?? '', /出力が大きすぎます/);

	// 浅く小さい入力は従来どおり成功する
	assert.equal(formatJson('{"a":[1,2,{"b":null}]}').success, true);
});

const LIMIT = 2 * 1024 * 1024;

test('format/minify: ルート文字列は出力長ちょうど2Miで成功し、+1で拒否される', () => {
	const exact = JSON.stringify('x'.repeat(LIMIT - 2));
	assert.equal(exact.length, LIMIT);
	for (const fn of [formatJson, minifyJson]) {
		const ok = fn(exact);
		assert.equal(ok.success, true);
		assert.equal(ok.output.length, LIMIT);
		const over = fn(JSON.stringify('x'.repeat(LIMIT - 1)));
		assert.equal(over.success, false);
		assert.match(over.error ?? '', /出力が大きすぎます/);
	}
});

test('format/minify: 制御文字のエスケープ展開(6倍)をルート値・オブジェクト値・キーで数える', () => {
	// 400000個の \u0000 は入力2.4M文字、出力も2.4M文字
	const root = JSON.stringify('\u0000'.repeat(400_000));
	const value = JSON.stringify({ a: '\u0000'.repeat(400_000) });
	const key = JSON.stringify({ ['\u0000'.repeat(400_000)]: 1 });
	for (const input of [root, value, key]) {
		for (const fn of [formatJson, minifyJson]) {
			const r = fn(input);
			assert.equal(r.success, false);
			assert.match(r.error ?? '', /出力が大きすぎます/);
		}
	}
	// 2.2M文字の通常文字列も迂回できない
	assert.equal(
		formatJson(JSON.stringify('x'.repeat(2_200_000))).success,
		false,
	);
});

test('format/minify: 出力長の見積もりはJSON.stringifyと一致する(サロゲート・各種エスケープ)', () => {
	// 見積もりが正確なら、見積もり上限ちょうどの入力が成功し+1が拒否される。
	// \n(2)・\u0001(6)・"(2)・正しいペア😀(2)・孤立サロゲート(6)を混在させて検証する。
	const unit = '\n\u0001"😀𐀀x';
	const perUnit = JSON.stringify(unit).length - 2;
	const count = Math.floor((LIMIT - 2) / perUnit);
	const body = unit.repeat(count);
	const rest = LIMIT - 2 - count * perUnit;
	const pad = 'y'.repeat(rest);
	const exact = JSON.stringify(body + pad);
	assert.equal(exact.length, LIMIT);
	assert.equal(minifyJson(exact).success, true);
	assert.equal(minifyJson(JSON.stringify(`${body}${pad}y`)).success, false);
	// 孤立サロゲートはJSON.stringifyと同様に6文字として数える
	const lone = JSON.stringify(['\ud800'.repeat(LIMIT / 6)]);
	assert.equal(minifyJson(lone).success, false);
});

test('minifyJson: 構造の区切り(カンマ・コロン)を正確に数える', () => {
	// m要素の配列 [1,1,...,10] は 括弧2 + カンマ(m-1) + 数字(m+1) = 2m+2 文字
	const m = LIMIT / 2 - 1;
	const ones = new Array(m - 1).fill('1').join(',');
	const exact = `[${ones},10]`;
	assert.equal(exact.length, LIMIT);
	assert.equal(minifyJson(exact).success, true);
	assert.equal(minifyJson(`[${ones},100]`).success, false);
});

// 監査B05: 先頭ゼロ付きの不正な数値は、整形・圧縮・構文検証のすべてで拒否する
for (const input of [
	'{"n":00000000000000001}',
	'{"n":01}',
	'[1,00]',
	'{"n":-01}',
]) {
	test(`先頭ゼロ付き数値 ${input} は整形・圧縮・構文検証のすべてで拒否される`, () => {
		const formatted = formatJson(input);
		assert.equal(formatted.success, false);
		assert.equal(formatted.output, input);
		const minified = minifyJson(input);
		assert.equal(minified.success, false);
		assert.equal(minified.output, input);
		assert.equal(validateJson(input).success, false);
	});
}

test('formatJson: 先頭ゼロ付き数値のエラー位置は元入力の位置を指す', () => {
	const input = '{"n":00000000000000001}';
	const result = formatJson(input);
	assert.equal(result.success, false);
	// "0" の直後（2文字目のゼロ）で構文エラーとなる
	assert.equal(result.errorPosition, input.indexOf('0') + 1);
	assert.equal(
		formatJson('[1,\n  00]').errorPosition,
		'[1,\n  00]'.indexOf('00') + 1,
	);
});

test('formatJson/minifyJson: 有効な 0・-0・大整数・負数・小数は誤って拒否しない', () => {
	for (const input of [
		'{"n":0}',
		'{"n":-0}',
		'{"n":0.5}',
		'{"n":-1}',
		'{"n":9007199254740993}',
		'{"n":-9007199254740993}',
	]) {
		assert.equal(formatJson(input).success, true, input);
		assert.equal(minifyJson(input).success, true, input);
		assert.equal(validateJson(input).success, true, input);
	}
	assert.equal(
		minifyJson('{"n":-9007199254740993}').output,
		'{"n":-9007199254740993}',
	);
});

test('数値トークンを丸めたりnullに変えたりせず保持する（#568）', () => {
	const tokens = [
		'9007199254740993e0',
		'1e400',
		'-1E-400',
		'0.1000000000000000055511151231257827',
		'1.50',
		'-0',
		'-12.5e+3',
		'5e-324',
		'9007199254740993',
		'-9007199254740993',
		'12',
		'-7',
		'0',
	];
	const input = `{"values":[${tokens.join(', ')}],"nested":{"x":1e400}}`;
	const minified = minifyJson(input);
	assert.equal(minified.success, true);
	assert.equal(
		minified.output,
		`{"values":[${tokens.join(',')}],"nested":{"x":1e400}}`,
	);
	for (const indent of ['2', '4', 'tab'] as const) {
		const formatted = formatJson(input, indent);
		assert.equal(formatted.success, true);
		for (const token of tokens) {
			assert.match(
				formatted.output,
				new RegExp(
					`(^|[\\s\\[,:])${token.replace(/[.+]/g, '\\$&')}(,|\\s|$)`,
					'm',
				),
				`${indent}: ${token}`,
			);
		}
		assert.ok(!formatted.output.includes('null'), indent);
		// 整形結果を圧縮すると元の圧縮結果と一致する（往復で値が変わらない）
		assert.equal(minifyJson(formatted.output).output, minified.output);
	}
});

// ============================================================
// 構文エラーの文は、説明も位置も日本語で出す（#1135）
// ============================================================

test('formatJson/minifyJson: 構文エラーの説明は日本語で、行と列を付ける（#1135）', () => {
	for (const [input, expected] of [
		[
			'{"a":',
			'JSON構文エラー: 入力が途中で終わっています（1行目 6文字目付近）',
		],
		[
			'{"a":x}',
			'JSON構文エラー: 値として読めない文字があります（1行目 6文字目付近）',
		],
		[
			'"\\u00gg"',
			'JSON構文エラー: 文字列の中の \\u のあとには、16進数4桁が必要です（1行目 6文字目付近）',
		],
		[
			'"\\x"',
			'JSON構文エラー: 文字列の中に、使えないエスケープ（\\ のあとの文字）があります（1行目 3文字目付近）',
		],
		[
			'"a\nb"',
			'JSON構文エラー: 文字列の中に、改行やタブなどの制御文字をそのまま書くことはできません（1行目 3文字目付近）',
		],
		[
			'"abc',
			'JSON構文エラー: 文字列が閉じられていません（" が足りません）（1行目 5文字目付近）',
		],
		[
			'[1.]',
			'JSON構文エラー: 数値の書き方が正しくありません（1行目 4文字目付近）',
		],
		[
			'{\n  a: 1\n}',
			'JSON構文エラー: キーは " で囲んだ文字列で書く必要があります（2行目 3文字目付近）',
		],
		[
			'{"a" 1}',
			'JSON構文エラー: キーのあとに : が必要です（1行目 6文字目付近）',
		],
		[
			'{\n  "name": "太郎"\n  "age": 30\n}',
			'JSON構文エラー: , か } が必要です（3行目 3文字目付近）',
		],
		['[1 2]', 'JSON構文エラー: , か ] が必要です（1行目 4文字目付近）'],
		[
			'{"a":1} extra',
			'JSON構文エラー: JSONの値のあとに余分な文字があります（1行目 9文字目付近）',
		],
		// キー・コロン・区切りを待つ位置で入力が終わったときは、途中で終わったことを伝える
		['{', 'JSON構文エラー: 入力が途中で終わっています（1行目 2文字目付近）'],
		[
			'{"a":1,',
			'JSON構文エラー: 入力が途中で終わっています（1行目 8文字目付近）',
		],
		['{"a"', 'JSON構文エラー: 入力が途中で終わっています（1行目 5文字目付近）'],
		[
			'{"a":1',
			'JSON構文エラー: 入力が途中で終わっています（1行目 7文字目付近）',
		],
		[
			'[1,\n2',
			'JSON構文エラー: 入力が途中で終わっています（2行目 2文字目付近）',
		],
	] as const) {
		for (const result of [formatJson(input, '2'), minifyJson(input)]) {
			assert.equal(result.success, false, input);
			assert.equal(result.error, expected, input);
		}
	}
});

test('formatJson: #1133 の8通りで、英語の説明が出ず、位置がほかの JSON のツールと同じ（#1135）', () => {
	for (const item of JSON_SYNTAX_ERROR_CASES) {
		const result = formatJson(item.input);
		assert.equal(result.success, false, item.name);
		assert.doesNotMatch(
			result.error ?? '',
			/Unexpected|Expected|Invalid|Unterminated|position|token/i,
			item.name,
		);
		assert.ok(
			result.error?.endsWith(`（${item.line}行目 ${item.column}文字目付近）`),
			`${item.name}: ${result.error}`,
		);
	}
});

test('validateJson: 無効な JSON は、ブラウザの英語の文ではなく日本語と位置で知らせる（#1135）', () => {
	const result = validateJson('{\n  "a": 1,\n}');
	assert.equal(result.success, false);
	assert.equal(result.error, 'JSON構文エラー（3行目 1文字目付近）');
});
