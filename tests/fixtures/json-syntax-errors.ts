/**
 * JSON の書き間違いの例と、最初の間違いの位置（#1133 の8通り）。
 * unit と E2E の両方から使う。
 */
export interface JsonSyntaxErrorCase {
	name: string;
	input: string;
	line: number;
	column: number;
}

export const JSON_SYNTAX_ERROR_CASES: JsonSyntaxErrorCase[] = [
	{
		name: 'カンマ抜け',
		input: '{\n  "name": "太郎"\n  "age": 30\n}',
		line: 3,
		column: 3,
	},
	{
		name: '配列の最後の余分なカンマ',
		input: '{\n  "tags": ["a", "b",]\n}',
		line: 2,
		column: 21,
	},
	{
		name: 'オブジェクトの最後の余分なカンマ',
		input: '{\n  "a": 1,\n  "b": 2,\n}',
		line: 4,
		column: 1,
	},
	{
		name: 'true の打ち間違い',
		input: '{\n  "a": 1,\n  "ok": tru\n}',
		line: 3,
		column: 12,
	},
	{
		name: '全角の引用符',
		input: '{\n  "a": 1,\n  “name”: "太郎"\n}',
		line: 3,
		column: 3,
	},
	{
		name: 'NaN',
		input: '{\n  "a": 1,\n  "v": NaN\n}',
		line: 3,
		column: 8,
	},
	{
		name: 'シングルクォート',
		input: '{\n  "a": 1,\n  \'name\': "太郎"\n}',
		line: 3,
		column: 3,
	},
	{
		name: '閉じかっこ抜け',
		input: '{\n  "a": 1,\n  "b": [1, 2\n}',
		line: 4,
		column: 1,
	},
];

/**
 * ブラウザごとの JSON.parse のエラー文の形（カンマ抜けと、配列の最後のカンマで実際に出たもの）。
 * 位置が入らない形と、入っていても読み取り方が違う形がある。
 */
export const ENGINE_ERROR_MESSAGES: { engine: string; message: string }[] = [
	{
		engine: 'V8（位置なし）',
		message: 'Unexpected token \']\', ..."["a", "b",]\n}" is not valid JSON',
	},
	{
		engine: 'JavaScriptCore',
		message: "JSON Parse error: Expected '}'",
	},
	{
		engine: 'JavaScriptCore（配列）',
		message:
			'JSON Parse error: Unexpected comma at the end of array expression',
	},
	{
		engine: 'Firefox',
		message:
			'JSON.parse: unexpected character at line 2 column 21 of the JSON data',
	},
];
