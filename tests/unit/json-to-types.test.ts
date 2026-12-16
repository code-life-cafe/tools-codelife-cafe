import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { MAX_DEPTH, MAX_INPUT_LENGTH } from '../../src/lib/tools/json-diff.ts';
import {
	convertJsonToTypes,
	DEFAULT_JSON_TO_TYPES_SETTINGS,
	generateCode,
	inferType,
	type OutputFormat,
	sanitizeJsonToTypesSettings,
	sanitizeRootName,
	toItemTypeName,
	toTypeName,
} from '../../src/lib/tools/json-to-types.ts';

function code(json: string, format: OutputFormat, rootName?: string): string {
	const result = convertJsonToTypes(json, format, rootName);
	assert.equal(result.status, 'ok', JSON.stringify(result));
	return (result as { code: string }).code;
}

/** 生成したTypeScriptを strict で型検査し、エラーメッセージの一覧を返す */
function typeCheck(source: string): string[] {
	const fileName = '/virtual/generated.ts';
	const options: ts.CompilerOptions = {
		strict: true,
		noEmit: true,
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		lib: ['lib.es2022.d.ts'],
		types: [],
	};
	const host = ts.createCompilerHost(options);
	const originalGetSourceFile = host.getSourceFile.bind(host);
	host.getSourceFile = (name, languageVersion, onError, shouldCreate) =>
		name === fileName
			? ts.createSourceFile(name, source, languageVersion)
			: originalGetSourceFile(name, languageVersion, onError, shouldCreate);
	const originalFileExists = host.fileExists.bind(host);
	host.fileExists = (name) => name === fileName || originalFileExists(name);
	const program = ts.createProgram([fileName], options, host);
	return ts
		.getPreEmitDiagnostics(program)
		.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

type FakeSchema = { kind: string; shape?: Record<string, FakeSchema> };

/** 生成したZodのコードを、z を差し替えて実行し、スキーマ定数を取り出す */
function runZod(source: string): Record<string, FakeSchema> {
	const make = (kind: string, extra: Partial<FakeSchema> = {}): FakeSchema => {
		const schema: FakeSchema & {
			optional: () => FakeSchema;
			nullable: () => FakeSchema;
		} = {
			kind,
			...extra,
			optional: () => make(`${kind}?`, extra),
			nullable: () => make(`${kind}|null`, extra),
		};
		return schema;
	};
	const z = {
		string: () => make('string'),
		number: () => make('number'),
		boolean: () => make('boolean'),
		null: () => make('null'),
		unknown: () => make('unknown'),
		array: (item: FakeSchema) => make(`array<${item.kind}>`),
		union: (items: FakeSchema[]) =>
			make(items.map((item) => item.kind).join('|')),
		record: () => make('record'),
		object: (shape: Record<string, FakeSchema>) => make('object', { shape }),
	};
	const body = source
		.replace("import { z } from 'zod';", '')
		.replace(/^export type .*$/gm, '')
		.replace(/^export const /gm, 'exports.');
	const exports: Record<string, FakeSchema> = {};
	// 生成コードの const 参照を exports 経由にするため、宣言名を with で解決する
	new Function('z', 'exports', `with (exports) {\n${body}\n}`)(z, exports);
	return exports;
}

test('toTypeName: キー名を PascalCase の型名にする', () => {
	assert.equal(toTypeName('user'), 'User');
	assert.equal(toTypeName('user_profile'), 'UserProfile');
	assert.equal(toTypeName('first-name'), 'FirstName');
	assert.equal(toTypeName('shippingAddress'), 'ShippingAddress');
	assert.equal(toTypeName('APIResponse'), 'APIResponse');
	assert.equal(toTypeName('2fa'), 'T2fa');
	assert.equal(toTypeName('住所'), '住所');
	assert.equal(toTypeName('---'), 'Type');
	assert.equal(toTypeName(''), 'Type');
});

test('toItemTypeName: 配列の要素の型名（複数形を単数にする）', () => {
	assert.equal(toItemTypeName('Users'), 'User');
	assert.equal(toItemTypeName('Items'), 'Item');
	assert.equal(toItemTypeName('Categories'), 'Category');
	assert.equal(toItemTypeName('Series'), 'SeriesItem');
	assert.equal(toItemTypeName('Status'), 'StatusItem');
	assert.equal(toItemTypeName('Address'), 'AddressItem');
	assert.equal(toItemTypeName('Data'), 'DataItem');
	assert.equal(toItemTypeName('Root'), 'RootItem');
});

test('sanitizeRootName: 空・記号だけは Root、それ以外は PascalCase', () => {
	assert.equal(sanitizeRootName(''), 'Root');
	assert.equal(sanitizeRootName('   '), 'Root');
	assert.equal(sanitizeRootName('!!!'), 'Root');
	assert.equal(sanitizeRootName('user response'), 'UserResponse');
	assert.equal(sanitizeRootName('z'), 'Z');
	assert.equal(sanitizeRootName('Record'), 'RecordType');
	assert.equal(sanitizeRootName('a'.repeat(100)).length, 64);
});

test('TypeScript: 基本の型と入れ子のオブジェクトを別の interface にする', () => {
	const out = code(
		JSON.stringify({
			id: 1,
			name: '山田',
			active: true,
			deleted: null,
			profile: { age: 30, city: '東京' },
		}),
		'typescript',
	);
	assert.equal(
		out,
		[
			'export interface Root {',
			'  id: number;',
			'  name: string;',
			'  active: boolean;',
			'  deleted: null;',
			'  profile: Profile;',
			'}',
			'',
			'export interface Profile {',
			'  age: number;',
			'  city: string;',
			'}',
			'',
		].join('\n'),
	);
});

test('配列の要素をまとめ、一部にしかないキーは省略可能、null はユニオンにする', () => {
	const json = JSON.stringify({
		users: [
			{ id: 1, email: 'a@example.com' },
			{ id: 2, email: null, admin: true },
		],
	});
	const tsOut = code(json, 'typescript');
	assert.match(tsOut, /users: User\[\];/);
	assert.match(
		tsOut,
		/export interface User \{\n {2}id: number;\n {2}email: string \| null;\n {2}admin\?: boolean;\n\}/,
	);

	const zodOut = code(json, 'zod');
	assert.match(zodOut, /email: z\.string\(\)\.nullable\(\),/);
	assert.match(zodOut, /admin: z\.boolean\(\)\.optional\(\),/);
	assert.match(zodOut, /users: z\.array\(userSchema\),/);

	const schema = JSON.parse(code(json, 'json-schema'));
	const user = schema.properties.users.items;
	assert.deepEqual(user.required, ['id', 'email']);
	assert.deepEqual(user.properties.email, { type: ['string', 'null'] });
	assert.deepEqual(user.properties.admin, { type: 'boolean' });
});

test('型が混在する値はユニオン、配列の要素のユニオンは括弧で囲む', () => {
	const json = JSON.stringify({
		v: [1, 'a', null],
		m: [[1, 'a']],
		x: [1, { a: 1 }],
	});
	const tsOut = code(json, 'typescript');
	assert.match(tsOut, /v: \(string \| number \| null\)\[\];/);
	assert.match(tsOut, /m: \(string \| number\)\[\]\[\];/);
	assert.match(tsOut, /x: \(number \| XItem\)\[\];/);

	const zodOut = code(json, 'zod');
	assert.match(
		zodOut,
		/v: z\.array\(z\.union\(\[z\.string\(\), z\.number\(\)\]\)\.nullable\(\)\),/,
	);
	assert.match(
		zodOut,
		/x: z\.array\(z\.union\(\[z\.number\(\), xItemSchema\]\)\),/,
	);

	const schema = JSON.parse(code(json, 'json-schema'));
	assert.deepEqual(schema.properties.v.items, {
		type: ['string', 'number', 'null'],
	});
	assert.deepEqual(schema.properties.x.items.anyOf[0], { type: 'number' });
	assert.equal(schema.properties.x.items.anyOf[1].type, 'object');
});

test('空配列は unknown[]、空オブジェクトは Record<string, unknown>', () => {
	const json = '{"list":[],"meta":{}}';
	const tsOut = code(json, 'typescript');
	assert.match(tsOut, /list: unknown\[\];/);
	assert.match(tsOut, /meta: Record<string, unknown>;/);
	const zodOut = code(json, 'zod');
	assert.match(zodOut, /list: z\.array\(z\.unknown\(\)\),/);
	assert.match(zodOut, /meta: z\.record\(z\.string\(\), z\.unknown\(\)\),/);
	const schema = JSON.parse(code(json, 'json-schema'));
	assert.deepEqual(schema.properties.list, { type: 'array' });
	assert.deepEqual(schema.properties.meta, { type: 'object' });
});

test('空の配列と要素のある配列はまとめて要素の型を使う', () => {
	const tsOut = code('[{"tags":[]},{"tags":["a"]}]', 'typescript');
	assert.match(tsOut, /tags: string\[\];/);
});

test('ルートが配列・値の場合は型エイリアスにする', () => {
	assert.equal(
		code('[{"a":1},{"b":"x"}]', 'typescript', 'user list'),
		[
			'export type UserList = UserListItem[];',
			'',
			'export interface UserListItem {',
			'  a?: number;',
			'  b?: string;',
			'}',
			'',
		].join('\n'),
	);
	assert.equal(code('"x"', 'typescript'), 'export type Root = string;\n');
	assert.equal(code('null', 'typescript'), 'export type Root = null;\n');
	assert.equal(code('[]', 'typescript'), 'export type Root = unknown[];\n');
	assert.equal(
		code('{}', 'typescript'),
		'export type Root = Record<string, unknown>;\n',
	);
	assert.match(code('"x"', 'zod'), /export const rootSchema = z\.string\(\);/);
	assert.match(code('null', 'zod'), /export const rootSchema = z\.null\(\);/);
	assert.deepEqual(JSON.parse(code('[]', 'json-schema')), {
		$schema: 'https://json-schema.org/draft/2020-12/schema',
		title: 'Root',
		type: 'array',
	});
});

test('型名が重複したら番号を付け、ルートの型名と組み込み名も避ける', () => {
	const json = JSON.stringify({
		root: { a: 1 },
		user: { a: 1 },
		group: { user: { b: 1 } },
		record: { c: 1 },
	});
	const tsOut = code(json, 'typescript');
	assert.match(tsOut, /root: Root2;/);
	assert.match(tsOut, /user: User;/);
	assert.match(tsOut, /export interface Group \{\n {2}user: User2;/);
	assert.match(tsOut, /record: Record2;/);
	assert.doesNotMatch(tsOut, /interface Record \{/);

	// ルートが配列でも、ルートの型名は確保する
	const arrayRoot = code('[{"root":{"a":1}}]', 'typescript');
	assert.match(arrayRoot, /export type Root = RootItem\[\];/);
	assert.match(arrayRoot, /root: Root2;/);
});

test('同名の型が大量にある辞書型JSONも短時間で生成し、名前が重複しない', () => {
	const entries = 30_000;
	const dict: Record<string, unknown> = {};
	for (let i = 0; i < entries; i += 1) dict[String(i)] = { a: { b: 1 } };
	const json = JSON.stringify(dict);
	assert.ok(json.length < 1_000_000);
	for (const format of ['typescript', 'zod'] as const) {
		const started = performance.now();
		const out = code(json, format);
		const elapsed = performance.now() - started;
		// 修正前（番号を毎回2から探す実装）は2万件で約14秒かかった
		assert.ok(elapsed < 3_000, `${format}: ${Math.round(elapsed)}ms`);
		const declared =
			format === 'typescript'
				? [...out.matchAll(/^export interface (\S+) \{/gm)].map((m) => m[1])
				: [...out.matchAll(/^export const (\S+) = /gm)].map((m) => m[1]);
		assert.equal(declared.length, entries * 2 + 1);
		assert.equal(new Set(declared).size, declared.length);
	}
	const tsOut = code(json, 'typescript');
	assert.match(tsOut, /^ {2}"0": T0;$/m);
	assert.match(tsOut, /^ {2}"1": T1;$/m);
	assert.match(tsOut, /^export interface T0 \{\n {2}a: A;\n\}$/m);
	assert.match(tsOut, /^export interface T1 \{\n {2}a: A2;\n\}$/m);
	assert.match(tsOut, /^export interface T2 \{\n {2}a: A3;\n\}$/m);
});

test('番号付きの名前が既に使われていても重複しない', () => {
	const tsOut = code(
		JSON.stringify({ user2: { a: 1 }, user: { b: 1 }, x: { user: { c: 1 } } }),
		'typescript',
	);
	assert.match(tsOut, /user2: User2;/);
	assert.match(tsOut, /user: User;/);
	assert.match(tsOut, /export interface X \{\n {2}user: User3;/);
});

test('識別子として使えないキーは引用符で囲む', () => {
	const json = JSON.stringify({
		'first-name': 'a',
		'2fa': true,
		'with space': 1,
		'say "hi"': 'x',
		名前: '山田',
		$ref: 'x',
	});
	const tsOut = code(json, 'typescript');
	assert.match(tsOut, / {2}"first-name": string;/);
	assert.match(tsOut, / {2}"2fa": boolean;/);
	assert.match(tsOut, / {2}"with space": number;/);
	assert.match(tsOut, / {2}"say \\"hi\\"": string;/);
	assert.match(tsOut, / {2}名前: string;/);
	assert.match(tsOut, / {2}\$ref: string;/);
	assert.deepEqual(typeCheck(tsOut), []);
});

test('__proto__ などのキーも通常のプロパティとして出力する', () => {
	const json =
		'{"__proto__":{"polluted":1},"constructor":"x","toString":1,"hasOwnProperty":true}';

	const tsOut = code(json, 'typescript');
	assert.match(tsOut, / {2}__proto__: Proto;/);
	assert.match(tsOut, / {2}constructor: string;/);
	assert.deepEqual(typeCheck(tsOut), []);

	const zodOut = code(json, 'zod');
	assert.match(zodOut, / {2}\["__proto__"\]: protoSchema,/);
	const schemas = runZod(zodOut);
	const shape = schemas.rootSchema.shape as Record<string, FakeSchema>;
	assert.deepEqual(Object.keys(shape), [
		'__proto__',
		'constructor',
		'toString',
		'hasOwnProperty',
	]);
	assert.equal(Object.getPrototypeOf(shape), Object.prototype);
	assert.equal(Object.hasOwn(shape, '__proto__'), true);

	const schemaText = code(json, 'json-schema');
	const schema = JSON.parse(schemaText);
	assert.equal(Object.hasOwn(schema.properties, '__proto__'), true);
	assert.deepEqual(Object.keys(schema.properties), [
		'__proto__',
		'constructor',
		'toString',
		'hasOwnProperty',
	]);
	assert.deepEqual(schema.required, Object.keys(schema.properties));
	assert.equal(({} as { polluted?: number }).polluted, undefined);
});

test('Zod: 子のスキーマを先に定義し、z.infer の型を出す', () => {
	const out = code(
		JSON.stringify({ profile: { address: { zip: '100-0001' } } }),
		'zod',
	);
	assert.ok(out.startsWith("import { z } from 'zod';\n\n"));
	const order = ['addressSchema', 'profileSchema', 'rootSchema'].map((name) =>
		out.indexOf(`export const ${name} =`),
	);
	assert.ok(order.every((index) => index >= 0));
	assert.deepEqual(
		[...order].sort((a, b) => a - b),
		order,
	);
	assert.match(out, /export type Root = z\.infer<typeof rootSchema>;/);
	assert.match(out, /export type Address = z\.infer<typeof addressSchema>;/);
	// 実行しても参照エラーにならない（定義順が正しい）
	const schemas = runZod(out);
	assert.equal(schemas.rootSchema.kind, 'object');
	assert.equal(schemas.rootSchema.shape?.profile.kind, 'object');
});

test('Zod: 省略可能かつ null を含む値', () => {
	const out = code('[{"a":null},{"b":1},{"a":"x"}]', 'zod');
	assert.match(out, /a: z\.string\(\)\.nullable\(\)\.optional\(\),/);
	assert.match(out, /b: z\.number\(\)\.optional\(\),/);
	assert.match(out, /export const rootSchema = z\.array\(rootItemSchema\);/);
	const schemas = runZod(out);
	assert.equal(schemas.rootSchema.kind, 'array<object>');
	assert.equal(schemas.rootItemSchema.shape?.a.kind, 'string|null?');
});

test('JSON Schema: draft 2020-12 の入れ子形式で出力する', () => {
	const schema = JSON.parse(
		code(
			JSON.stringify({ id: 1, tags: ['a'], owner: { name: 'x' } }),
			'json-schema',
			'Article',
		),
	);
	assert.deepEqual(schema, {
		$schema: 'https://json-schema.org/draft/2020-12/schema',
		title: 'Article',
		type: 'object',
		properties: {
			id: { type: 'number' },
			tags: { type: 'array', items: { type: 'string' } },
			owner: {
				type: 'object',
				properties: { name: { type: 'string' } },
				required: ['name'],
			},
		},
		required: ['id', 'tags', 'owner'],
	});
});

test('型検査の仕組み自体がエラーを検出できる', () => {
	assert.notDeepEqual(typeCheck('export const a: number = "x";'), []);
	assert.notDeepEqual(typeCheck('export interface A { a-b: string }'), []);
});

test('サンプル全体のTypeScriptが型検査を通る', () => {
	const json = JSON.stringify({
		id: 1,
		users: [
			{ id: 1, tags: ['a'], meta: {} },
			{ id: 2, tags: [] },
		],
		matrix: [[1, 'a', null]],
		nested: { deep: { deeper: { value: [true] } } },
		mixed: [1, 'a', { k: 1 }, [1]],
	});
	assert.deepEqual(typeCheck(code(json, 'typescript', 'api response')), []);
});

test('桁の大きい数値も number として扱う', () => {
	assert.match(
		code('{"big":9007199254740993,"huge":1e999}', 'typescript'),
		/big: number;\n {2}huge: number;/,
	);
});

test('入力が空ならempty、構文エラー・上限超えは日本語のエラー', () => {
	assert.deepEqual(convertJsonToTypes('', 'typescript'), { status: 'empty' });
	assert.deepEqual(convertJsonToTypes('  \n', 'zod'), { status: 'empty' });

	const syntax = convertJsonToTypes('{\n  "a": 1,\n}', 'typescript');
	assert.equal(syntax.status, 'error');
	assert.match(
		(syntax as { error: string }).error,
		/^JSONの構文エラーです（3行目 1文字目付近）。$/,
	);

	const tooLong = convertJsonToTypes(
		`"${'a'.repeat(MAX_INPUT_LENGTH)}"`,
		'typescript',
	);
	assert.equal(tooLong.status, 'error');
	assert.match((tooLong as { error: string }).error, /入力が大きすぎます/);

	const atLimit = `${'['.repeat(MAX_DEPTH)}${']'.repeat(MAX_DEPTH)}`;
	assert.equal(convertJsonToTypes(atLimit, 'typescript').status, 'ok');
	const tooDeep = `${'['.repeat(MAX_DEPTH + 1)}${']'.repeat(MAX_DEPTH + 1)}`;
	const deep = convertJsonToTypes(tooDeep, 'typescript');
	assert.equal(deep.status, 'error');
	assert.match((deep as { error: string }).error, /ネストが深すぎます/);
});

test('ネスト上限ちょうどのオブジェクトも3形式で生成できる', () => {
	let json = '1';
	for (let i = 0; i < MAX_DEPTH; i += 1) json = `{"a":${json}}`;
	for (const format of ['typescript', 'zod', 'json-schema'] as const) {
		assert.equal(convertJsonToTypes(json, format).status, 'ok');
	}
	assert.equal(
		code(json, 'typescript').match(/export interface /g)?.length,
		MAX_DEPTH,
	);
});

test('要素数の多い配列もまとめて1つの型にする', () => {
	const items = Array.from({ length: 20_000 }, (_, i) =>
		i % 2 === 0 ? { id: i } : { id: i, name: `n${i}` },
	);
	const out = code(JSON.stringify(items), 'typescript');
	assert.match(
		out,
		/export interface RootItem \{\n {2}id: number;\n {2}name\?: string;\n\}/,
	);
});

test('generateCode: 推論済みの型から形式ごとに出力する', () => {
	const type = inferType({ a: 1 });
	assert.match(generateCode(type, 'typescript'), /interface Root/);
	assert.match(generateCode(type, 'zod'), /rootSchema/);
	assert.match(generateCode(type, 'json-schema'), /"title": "Root"/);
	assert.match(generateCode(type, 'typescript', ''), /interface Root/);
});

test('sanitizeJsonToTypesSettings: 不正な値は既定値に戻す', () => {
	const defaults = DEFAULT_JSON_TO_TYPES_SETTINGS;
	assert.deepEqual(sanitizeJsonToTypesSettings(null, defaults), defaults);
	assert.deepEqual(sanitizeJsonToTypesSettings([], defaults), defaults);
	assert.deepEqual(
		sanitizeJsonToTypesSettings({ format: 'zod', rootName: 'User' }, defaults),
		{ format: 'zod', rootName: 'User' },
	);
	assert.deepEqual(
		sanitizeJsonToTypesSettings(
			{ format: 'go', rootName: 'x'.repeat(65) },
			defaults,
		),
		defaults,
	);
	assert.deepEqual(
		sanitizeJsonToTypesSettings(
			{ format: 'json-schema', rootName: 1 },
			defaults,
		),
		{ format: 'json-schema', rootName: 'Root' },
	);
});
