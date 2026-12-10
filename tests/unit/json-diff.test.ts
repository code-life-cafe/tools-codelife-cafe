import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	appendKey,
	compareJsonTexts,
	countEntries,
	DEFAULT_JSON_DIFF_SETTINGS,
	describeType,
	diffJson,
	formatDiffAsText,
	formatValue,
	type JsonValue,
	jsonEquals,
	MAX_DEPTH,
	MAX_ENTRIES,
	MAX_INPUT_LENGTH,
	parseJsonInput,
	RawNumber,
	sanitizeJsonDiffSettings,
} from '../../src/lib/tools/json-diff.ts';

function parse(text: string): JsonValue {
	const result = parseJsonInput(text);
	assert.equal(result.ok, true, text);
	return (result as { ok: true; value: JsonValue }).value;
}

function diff(a: string, b: string, ignoreArrayOrder = false) {
	return diffJson(parse(a), parse(b), { ignoreArrayOrder }).entries;
}

test('parseJsonInput: 正常なJSON', () => {
	assert.deepEqual(parse('{"a":[1,"x",null,true]}'), {
		a: [1, 'x', null, true],
	});
	assert.equal(parse(' 42 '), 42);
	assert.equal(parse('"文字列"'), '文字列');
});

test('parseJsonInput: 空・構文エラー・上限', () => {
	assert.deepEqual(parseJsonInput('  \n'), {
		ok: false,
		error: 'JSONを入力してください。',
	});
	const syntax = parseJsonInput('{"a":\n  1,}');
	assert.equal(syntax.ok, false);
	assert.match(
		(syntax as { error: string }).error,
		/^JSONの構文エラーです（2行目 \d+文字目付近）。$/,
	);
	assert.equal(parseJsonInput("{'a':1}").ok, false);
	assert.equal(parseJsonInput('{"a":1} extra').ok, false);

	const tooLong = parseJsonInput(`"${'a'.repeat(MAX_INPUT_LENGTH)}"`);
	assert.deepEqual(tooLong, {
		ok: false,
		error: '入力が大きすぎます（1,000,000文字まで）。',
	});
	// ちょうど上限の長さは受け付ける
	assert.equal(
		parseJsonInput(`"${'a'.repeat(MAX_INPUT_LENGTH - 2)}"`).ok,
		true,
	);
});

test('parseJsonInput: ネストの深さの上限', () => {
	const nested = (depth: number) => '['.repeat(depth) + ']'.repeat(depth);
	assert.equal(parseJsonInput(nested(MAX_DEPTH)).ok, true);
	assert.deepEqual(parseJsonInput(nested(MAX_DEPTH + 1)), {
		ok: false,
		error: 'ネストが深すぎます（200段まで）。',
	});
	const objects = (depth: number) =>
		'{"a":'.repeat(depth) + '1' + '}'.repeat(depth);
	assert.equal(parseJsonInput(objects(MAX_DEPTH)).ok, true);
	assert.equal(parseJsonInput(objects(MAX_DEPTH + 1)).ok, false);
});

test('parseJsonInput: 安全な範囲を超える整数は元の桁を保持する', () => {
	const value = parse(
		'{"id":9007199254740993,"safe":9007199254740991,"f":1.5}',
	);
	assert.ok(
		!Array.isArray(value) && value !== null && typeof value === 'object',
	);
	const record = value as Record<string, JsonValue>;
	assert.ok(record.id instanceof RawNumber);
	assert.equal((record.id as RawNumber).source, '9007199254740993');
	assert.equal(record.safe, 9007199254740991);
	assert.equal(record.f, 1.5);
	// 隣り合う大きな整数を別の値として検出する
	assert.deepEqual(
		diff('{"id":9007199254740993}', '{"id":9007199254740992}').length,
		1,
	);
	assert.deepEqual(
		diff('{"id":9007199254740993}', '{"id":9007199254740993}'),
		[],
	);
});

test('parseJsonInput: Infinity になる数値は元の表記を保持して区別する', () => {
	const huge = `1${'0'.repeat(309)}`;
	const huger = `2${'0'.repeat(309)}`;
	const value = parse(`[${huge},1e999,-1e999]`) as JsonValue[];
	assert.ok(value.every((item) => item instanceof RawNumber));
	assert.equal(formatValue(value[1]), '1e999');
	assert.equal(describeType(value[0]), '数値');
	assert.deepEqual(diff(`[${huge}]`, `[${huge}]`), []);
	assert.equal(diff(`[${huge}]`, `[${huger}]`).length, 1);
	assert.equal(diff('[1e999]', '[2e999]').length, 1);
	// 本物の null とは別の値として扱う（順序無視の照合でも混ざらない）
	assert.equal(diff('[1e999]', '[null]').length, 1);
	assert.equal(diff('[1e999,null]', '[null,null]', true).length, 2);
});

test('jsonEquals: キーの順序を無視し、型の違いは区別する', () => {
	assert.equal(
		jsonEquals(parse('{"a":1,"b":[1,2]}'), parse('{"b":[1,2],"a":1}')),
		true,
	);
	assert.equal(jsonEquals(parse('1'), parse('1.0')), true);
	assert.equal(jsonEquals(parse('1'), parse('"1"')), false);
	assert.equal(jsonEquals(parse('null'), parse('0')), false);
	assert.equal(jsonEquals(parse('[]'), parse('{}')), false);
	assert.equal(jsonEquals(parse('[1,2]'), parse('[2,1]')), false);
	assert.equal(jsonEquals(parse('{"a":1}'), parse('{"a":1,"b":2}')), false);
	assert.equal(jsonEquals(parse('{"a":null}'), parse('{"b":null}')), false);
});

test('diffJson: 同じ内容なら差分なし（キー順・整形の違いは無視）', () => {
	assert.deepEqual(
		diff(
			'{"a":1,"b":{"c":[1,2],"d":"x"}}',
			'{\n  "b": {"d": "x", "c": [1, 2]},\n  "a": 1\n}',
		),
		[],
	);
	assert.deepEqual(diff('[]', '[]'), []);
	assert.deepEqual(diff('null', 'null'), []);
});

test('diffJson: キーの追加・削除・値の変更', () => {
	assert.deepEqual(
		diff(
			'{"a":1,"b":2,"c":{"d":"x","e":null}}',
			'{"a":"1","c":{"d":"y"},"new":true}',
		),
		[
			{ path: '$.a', kind: 'changed', before: 1, after: '1' },
			{ path: '$.b', kind: 'removed', before: 2 },
			{ path: '$.c.d', kind: 'changed', before: 'x', after: 'y' },
			{ path: '$.c.e', kind: 'removed', before: null },
			{ path: '$.new', kind: 'added', after: true },
		],
	);
});

test('diffJson: 型が違うときは中に入らず1件の変更にする', () => {
	assert.deepEqual(diff('{"a":{"b":1}}', '{"a":[1]}'), [
		{ path: '$.a', kind: 'changed', before: { b: 1 }, after: [1] },
	]);
	assert.deepEqual(diff('[1]', '{"0":1}'), [
		{ path: '$', kind: 'changed', before: [1], after: { '0': 1 } },
	]);
	assert.deepEqual(diff('null', '{}'), [
		{ path: '$', kind: 'changed', before: null, after: {} },
	]);
});

test('diffJson: 配列は位置で比較し、長さの差は追加・削除', () => {
	assert.deepEqual(diff('[1,2,3]', '[1,3,2,4]'), [
		{ path: '$[1]', kind: 'changed', before: 2, after: 3 },
		{ path: '$[2]', kind: 'changed', before: 3, after: 2 },
		{ path: '$[3]', kind: 'added', after: 4 },
	]);
	assert.deepEqual(diff('{"a":[{"x":1},{"x":2}]}', '{"a":[{"x":1}]}'), [
		{ path: '$.a[1]', kind: 'removed', before: { x: 2 } },
	]);
	assert.deepEqual(diff('[[1,2]]', '[[1,9]]'), [
		{ path: '$[0][1]', kind: 'changed', before: 2, after: 9 },
	]);
});

test('diffJson: 配列の順序を無視する', () => {
	assert.deepEqual(diff('[1,2,3]', '[3,1,2]', true), []);
	assert.deepEqual(
		diff('[{"a":1,"b":2},"x"]', '["x",{"b":2,"a":1}]', true),
		[],
	);
	// 重複は個数まで対応づける
	assert.deepEqual(diff('[1,2,2]', '[2,1,5]', true), [
		{ path: '$[2]', kind: 'removed', before: 2 },
		{ path: '$[2]', kind: 'added', after: 5 },
	]);
	assert.deepEqual(diff('[1,1]', '[1]', true), [
		{ path: '$[1]', kind: 'removed', before: 1 },
	]);
	assert.deepEqual(diff('[1]', '[1,1,"1"]', true), [
		{ path: '$[1]', kind: 'added', after: 1 },
		{ path: '$[2]', kind: 'added', after: '1' },
	]);
	// オブジェクトの中の配列にも効く
	assert.deepEqual(
		diff('{"t":["a","b"],"n":1}', '{"t":["b","a"],"n":2}', true),
		[{ path: '$.n', kind: 'changed', before: 1, after: 2 }],
	);
	// 配列の要素の中にある配列にも効く
	assert.deepEqual(
		diff(
			'{"users":[{"roles":["a","b"]}]}',
			'{"users":[{"roles":["b","a"]}]}',
			true,
		),
		[],
	);
	assert.deepEqual(diff('[[1,2],[3]]', '[[3],[2,1]]', true), []);
	assert.deepEqual(
		diff(
			'[{"x":[[1,2],{"y":[true,null]}]}]',
			'[{"x":[{"y":[null,true]},[2,1]]}]',
			true,
		),
		[],
	);
	// 中身が違えば、要素ごと削除・追加になる
	assert.deepEqual(diff('[[1,2]]', '[[2,3]]', true), [
		{ path: '$[0]', kind: 'removed', before: [1, 2] },
		{ path: '$[0]', kind: 'added', after: [2, 3] },
	]);
	// 順序を無視しない設定では、内側の並び順の違いも差分になる
	assert.equal(diff('[[1,2]]', '[[2,1]]').length, 2);
});

test('diffJson: 特殊なキー（__proto__・記号・空文字）', () => {
	assert.deepEqual(
		diff(
			'{"__proto__":{"x":1},"k y":1,"":0}',
			'{"__proto__":{"x":2},"":0,"constructor":1}',
		),
		[
			{ path: '$.__proto__.x', kind: 'changed', before: 1, after: 2 },
			{ path: '$["k y"]', kind: 'removed', before: 1 },
			{ path: '$.constructor', kind: 'added', after: 1 },
		],
	);
	assert.equal(appendKey('$', 'name'), '$.name');
	assert.equal(appendKey('$', '日本語'), '$["日本語"]');
	assert.equal(appendKey('$', 'a"b'), '$["a\\"b"]');
	assert.equal(appendKey('$', '0'), '$["0"]');
	assert.equal(appendKey('$', ''), '$[""]');
});

test('diffJson: 件数の上限で打ち切る', () => {
	const size = MAX_ENTRIES + 10;
	const a = JSON.stringify(Array.from({ length: size }, (_, i) => i));
	const b = JSON.stringify(Array.from({ length: size }, (_, i) => i + 1));
	const result = diffJson(parse(a), parse(b));
	assert.equal(result.entries.length, MAX_ENTRIES);
	assert.equal(result.truncated, true);
	const exact = diffJson(
		parse(JSON.stringify(Array.from({ length: MAX_ENTRIES }, (_, i) => i))),
		parse(JSON.stringify(Array.from({ length: MAX_ENTRIES }, (_, i) => i + 1))),
	);
	assert.equal(exact.entries.length, MAX_ENTRIES);
	assert.equal(exact.truncated, false);
});

test('countEntries / formatValue / describeType / formatDiffAsText', () => {
	const entries = diff(
		'{"a":1,"b":[1],"c":"x"}',
		'{"a":2,"b":[1,{"k":"v"}],"d":null}',
	);
	assert.deepEqual(countEntries(entries), { added: 2, removed: 1, changed: 1 });
	assert.equal(
		formatDiffAsText(entries),
		['~ $.a: 1 → 2', '+ $.b[1]: {"k":"v"}', '- $.c: "x"', '+ $.d: null'].join(
			'\n',
		),
	);
	assert.equal(formatDiffAsText([]), '');
	assert.equal(formatValue(undefined), '');
	assert.equal(formatValue({ a: [1, 'x'] }), '{"a":[1,"x"]}');
	assert.equal(formatValue('abcdef', 3), '"ab…');
	assert.equal(
		formatValue(new RawNumber('12345678901234567890')),
		'12345678901234567890',
	);
	assert.equal(describeType(null), 'null');
	assert.equal(describeType(1), '数値');
	assert.equal(describeType(new RawNumber('1')), '数値');
	assert.equal(describeType('x'), '文字列');
	assert.equal(describeType(true), '真偽値');
	assert.equal(describeType([]), '配列');
	assert.equal(describeType({}), 'オブジェクト');
});

test('compareJsonTexts: 状態（empty / error / ok）', () => {
	assert.deepEqual(compareJsonTexts('', '  '), { status: 'empty' });
	assert.deepEqual(compareJsonTexts('{"a":1}', ''), {
		status: 'error',
		beforeError: undefined,
		afterError: 'JSONを入力してください。',
	});
	const both = compareJsonTexts('{', '[1,');
	assert.equal(both.status, 'error');
	assert.match((both as { beforeError: string }).beforeError, /構文エラー/);
	assert.match((both as { afterError: string }).afterError, /構文エラー/);
	assert.deepEqual(compareJsonTexts('{"a":1}', '{"a":1}'), {
		status: 'ok',
		entries: [],
		counts: { added: 0, removed: 0, changed: 0 },
		truncated: false,
	});
	const ordered = compareJsonTexts('[1,2]', '[2,1]');
	assert.equal(ordered.status === 'ok' && ordered.entries.length, 2);
	const unordered = compareJsonTexts('[1,2]', '[2,1]', {
		ignoreArrayOrder: true,
	});
	assert.equal(unordered.status === 'ok' && unordered.entries.length, 0);
});

test('sanitizeJsonDiffSettings: 不正な値は既定値に戻す', () => {
	const d = DEFAULT_JSON_DIFF_SETTINGS;
	assert.deepEqual(sanitizeJsonDiffSettings(null, d), d);
	assert.deepEqual(sanitizeJsonDiffSettings([], d), d);
	assert.deepEqual(sanitizeJsonDiffSettings({ ignoreArrayOrder: 'yes' }, d), d);
	assert.deepEqual(
		sanitizeJsonDiffSettings({ ignoreArrayOrder: true, x: 1 }, d),
		{
			ignoreArrayOrder: true,
		},
	);
});
