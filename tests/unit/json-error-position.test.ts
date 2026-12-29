// 単体実行: node --test tests/unit/json-error-position.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareJsonTexts } from '../../src/lib/tools/json-diff.ts';
import { findJsonErrorPosition } from '../../src/lib/tools/json-error-position.ts';
import { convertJsonToTypes } from '../../src/lib/tools/json-to-types.ts';
import { convertFormats } from '../../src/lib/tools/yaml-json-toml.ts';
import {
	ENGINE_ERROR_MESSAGES,
	JSON_SYNTAX_ERROR_CASES,
} from '../fixtures/json-syntax-errors.ts';

const YAML_OPTIONS = { indent: 2, sortKeys: false } as const;

/** JSON.parse が、指定したエラー文の SyntaxError を投げる環境にして実行する */
function withParseError<T>(message: string, run: () => T): T {
	const original = JSON.parse;
	JSON.parse = (text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
		try {
			return original(text, reviver);
		} catch {
			throw new SyntaxError(message);
		}
	};
	try {
		return run();
	} finally {
		JSON.parse = original;
	}
}

test('findJsonErrorPosition: 正しい JSON は null', () => {
	for (const text of [
		'{}',
		'[]',
		' 42 ',
		'"文字列"',
		'null',
		'-0.5e+10',
		'{"a":[1,2,{"b":null}],"c":"x\\n\\u00e9\\"","d":true,"e":false}',
		'\t[\r\n1 ,\n2 ]\n',
		'"\u007f\u2028"',
	]) {
		assert.equal(findJsonErrorPosition(text), null, text);
	}
});

test('findJsonErrorPosition: 8通りの書き間違いの位置（#1133）', () => {
	for (const item of JSON_SYNTAX_ERROR_CASES) {
		const found = findJsonErrorPosition(item.input);
		assert.deepEqual(
			found && { line: found.line, column: found.column },
			{ line: item.line, column: item.column },
			item.name,
		);
	}
});

test('findJsonErrorPosition: 途中で終わる入力は、入力の終わりを指す', () => {
	for (const text of [
		'{',
		'[1,',
		'{"a":',
		'"abc',
		'tru',
		'-',
		'1.',
		'1e',
		'"\\u12',
	]) {
		assert.equal(findJsonErrorPosition(text)?.offset, text.length, text);
	}
	assert.deepEqual(findJsonErrorPosition('{\n  "a": [1,\n'), {
		offset: 13,
		line: 3,
		column: 1,
	});
});

test('findJsonErrorPosition: 文字列・数値・余分な文字', () => {
	const offsetOf = (text: string) => findJsonErrorPosition(text)?.offset;
	// 文字列の中の生の改行・タブ
	assert.equal(offsetOf('"a\nb"'), 2);
	assert.equal(offsetOf('"a\tb"'), 2);
	// 知らないエスケープと、足りない \u
	assert.equal(offsetOf('"\\x"'), 2);
	assert.equal(offsetOf('"\\u12G4"'), 5);
	// 数値
	assert.equal(offsetOf('01'), 1);
	assert.equal(offsetOf('1.x'), 2);
	assert.equal(offsetOf('+1'), 0);
	assert.equal(offsetOf('.5'), 0);
	assert.equal(offsetOf('-x'), 1);
	// 値のあとの余分な文字、コメント、キーの引用符なし
	assert.equal(offsetOf('{"a":1} extra'), 8);
	assert.equal(offsetOf('[1] // c'), 4);
	assert.equal(offsetOf('{a:1}'), 1);
	assert.equal(offsetOf('{"a" 1}'), 5);
	assert.equal(offsetOf('[1 2]'), 3);
	assert.equal(offsetOf('[,]'), 1);
	assert.equal(offsetOf('{"a":1]'), 6);
	// 空白として書けない文字（全角スペース、BOM）
	assert.equal(offsetOf('\u3000{}'), 0);
	assert.equal(offsetOf('\ufeff{}'), 0);
});

test('findJsonErrorPosition: CRLF・CR だけの改行でも行と列が合う', () => {
	assert.deepEqual(findJsonErrorPosition('{\r\n  "a": 1,\r\n}'), {
		offset: 14,
		line: 3,
		column: 1,
	});
	assert.deepEqual(findJsonErrorPosition('{\r  "a": 1,\r}'), {
		offset: 12,
		line: 3,
		column: 1,
	});
	// LF と CR が混ざっていても、改行の数だけ行が進む
	assert.deepEqual(findJsonErrorPosition('[\n\r\r\n\n\r x'), {
		offset: 8,
		line: 6,
		column: 2,
	});
});

test('findJsonErrorPosition: この環境の JSON.parse（V8）と、正誤と位置が一致する', () => {
	// 決まった種から作る入力で比べる。V8 のエラー文に位置があるときは、同じ位置になること。
	let seed = 20261229;
	const next = (n: number) => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed % n;
	};
	const tokens = [
		'{',
		'}',
		'[',
		']',
		',',
		':',
		'"a"',
		'"b\\n"',
		'"\\u00e9"',
		'"\\x"',
		'"\\u12"',
		'"',
		'1',
		'0',
		'01',
		'-',
		'-1',
		'1.5',
		'1.',
		'1e5',
		'1e',
		'.5',
		'true',
		'false',
		'null',
		'tru',
		'nul',
		'NaN',
		"'a'",
		' ',
		'\n',
		'\r',
		'\r\n',
		'“a”',
		'あ',
		'"a\tb"',
		'\\',
		'//c',
		'+1',
		'1 2',
	];
	let compared = 0;
	for (let round = 0; round < 20_000; round++) {
		let text = '';
		for (let j = 1 + next(8); j > 0; j--) text += tokens[next(tokens.length)];
		let message: string | null = null;
		try {
			JSON.parse(text);
		} catch (error) {
			message = (error as Error).message;
		}
		const found = findJsonErrorPosition(text);
		assert.equal(found === null, message === null, JSON.stringify(text));
		const position = message && /position (\d+)/.exec(message);
		if (found && position) {
			assert.equal(found.offset, Number(position[1]), JSON.stringify(text));
			const lineColumn = /line (\d+) column (\d+)/.exec(message ?? '');
			if (lineColumn) {
				assert.deepEqual(
					[found.line, found.column],
					[Number(lineColumn[1]), Number(lineColumn[2])],
					JSON.stringify(text),
				);
			}
			compared++;
		}
	}
	assert.ok(compared > 3000, `位置を比べた数: ${compared}`);
});

test('findJsonErrorPosition: 深い入れ子と大きな入力でも終わる', () => {
	const deep = `${'['.repeat(200_000)}x`;
	assert.equal(findJsonErrorPosition(deep)?.offset, 200_000);
	const big = `[${'{"name":"山田","n":[1,2,3]},'.repeat(40_000)}]`;
	const start = performance.now();
	assert.equal(findJsonErrorPosition(big)?.offset, big.length - 1);
	assert.ok(performance.now() - start < 3000);
});

for (const { engine, message } of ENGINE_ERROR_MESSAGES) {
	test(`エラー文が ${engine} の形でも、3つのツールとも位置を出す（#1133）`, () => {
		withParseError(message, () => {
			for (const item of JSON_SYNTAX_ERROR_CASES) {
				const expected = `JSONの構文エラーです（${item.line}行目 ${item.column}文字目付近）。`;

				const diff = compareJsonTexts(item.input, '{}');
				assert.equal(diff.status, 'error', item.name);
				assert.equal(
					(diff as { beforeError?: string }).beforeError,
					expected,
					item.name,
				);

				const types = convertJsonToTypes(item.input, 'typescript');
				assert.equal(types.status, 'error', item.name);
				assert.equal((types as { error: string }).error, expected, item.name);

				const converted = convertFormats(
					'json',
					'yaml',
					item.input,
					YAML_OPTIONS,
				);
				assert.equal(converted.ok, false, item.name);
				if (!converted.ok) {
					assert.equal(converted.error, 'JSONの構文エラーです。', item.name);
					assert.equal(converted.row, item.line, item.name);
					assert.equal(converted.col, item.column, item.name);
				}
			}
		});
	});
}

test('正しい JSON の結果は変わらない', () => {
	assert.equal(compareJsonTexts('{"a":1}', '{"a":1}').status, 'ok');
	assert.equal(convertJsonToTypes('{"a":1}', 'typescript').status, 'ok');
	const converted = convertFormats('json', 'yaml', '{"a":1}', YAML_OPTIONS);
	assert.equal(converted.ok, true);
	if (converted.ok) assert.equal(converted.output, 'a: 1\n');
});
