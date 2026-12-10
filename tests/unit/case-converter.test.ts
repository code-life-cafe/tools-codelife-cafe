import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	CASE_FORMATS,
	convertAllCases,
	convertCase,
	DEFAULT_SLUG_SETTINGS,
	joinWords,
	sanitizeSlugSettings,
	slugify,
	slugifyLine,
	splitWords,
} from '../../src/lib/tools/case-converter.ts';

test('splitWords: 区切り文字で分ける', () => {
	assert.deepEqual(splitWords('user name'), ['user', 'name']);
	assert.deepEqual(splitWords('user_id-list.txt/path'), [
		'user',
		'id',
		'list',
		'txt',
		'path',
	]);
	assert.deepEqual(splitWords('  Hello,   World!  '), ['Hello', 'World']);
	assert.deepEqual(splitWords(''), []);
	assert.deepEqual(splitWords(' _-./ '), []);
});

test('splitWords: 大文字の境目で分ける', () => {
	assert.deepEqual(splitWords('userName'), ['user', 'Name']);
	assert.deepEqual(splitWords('UserName'), ['User', 'Name']);
	assert.deepEqual(splitWords('XMLHttpRequest'), ['XML', 'Http', 'Request']);
	assert.deepEqual(splitWords('getHTTPResponseCode'), [
		'get',
		'HTTP',
		'Response',
		'Code',
	]);
	assert.deepEqual(splitWords('USER_NAME'), ['USER', 'NAME']);
	assert.deepEqual(splitWords('ID'), ['ID']);
});

test('splitWords: 数字の前後では分けないが、数字の後の大文字では分ける', () => {
	assert.deepEqual(splitWords('user2name'), ['user2name']);
	assert.deepEqual(splitWords('version2Beta'), ['version2', 'Beta']);
	assert.deepEqual(splitWords('2026年 12月'), ['2026年', '12月']);
});

test('splitWords: 日本語・アクセント付きの文字は単語として残す', () => {
	assert.deepEqual(splitWords('ユーザー名 list'), ['ユーザー名', 'list']);
	assert.deepEqual(splitWords('ÉcoleNormale'), ['École', 'Normale']);
	// 結合文字（濁点の分解形）で単語が切れない
	assert.deepEqual(splitWords('がき'), ['がき']);
});

test('joinWords / convertCase: 各形式', () => {
	const words = ['get', 'HTTP', 'response', 'Code2'];
	const expected = {
		camel: 'getHttpResponseCode2',
		pascal: 'GetHttpResponseCode2',
		snake: 'get_http_response_code2',
		constant: 'GET_HTTP_RESPONSE_CODE2',
		kebab: 'get-http-response-code2',
		train: 'Get-Http-Response-Code2',
		dot: 'get.http.response.code2',
		title: 'Get Http Response Code2',
		lower: 'get http response code2',
		upper: 'GET HTTP RESPONSE CODE2',
	};
	for (const format of CASE_FORMATS) {
		assert.equal(joinWords(words, format), expected[format], format);
		assert.equal(
			convertCase('getHTTPResponse_code2', format),
			expected[format],
			format,
		);
	}
	assert.equal(joinWords([], 'camel'), '');
	assert.equal(joinWords(['a'], 'pascal'), 'A');
});

test('convertCase: 形式をまたいで相互に変換できる', () => {
	assert.equal(convertCase('user_name_list', 'camel'), 'userNameList');
	assert.equal(convertCase('userNameList', 'snake'), 'user_name_list');
	assert.equal(convertCase('user-name-list', 'pascal'), 'UserNameList');
	assert.equal(convertCase('UserNameList', 'kebab'), 'user-name-list');
	assert.equal(convertCase('USER_NAME_LIST', 'title'), 'User Name List');
	assert.equal(convertCase('Content type', 'train'), 'Content-Type');
});

test('convertCase: 複数行は1行ずつ変換し、空行と改行の数を保つ', () => {
	assert.equal(
		convertCase('user name\n\norder id\r\nitem_count', 'camel'),
		'userName\n\norderId\nitemCount',
	);
	assert.equal(convertCase('a b\n', 'snake'), 'a_b\n');
});

test('convertCase: 日本語はそのまま残す', () => {
	assert.equal(convertCase('ユーザー name', 'snake'), 'ユーザー_name');
	assert.equal(convertCase('ユーザー name', 'constant'), 'ユーザー_NAME');
});

test('convertAllCases: すべての形式を返し、convertCase と一致する', () => {
	const text = 'XMLHttpRequest\nuser id';
	const all = convertAllCases(text);
	assert.deepEqual(Object.keys(all), [...CASE_FORMATS]);
	for (const format of CASE_FORMATS) {
		assert.equal(all[format], convertCase(text, format));
	}
	assert.equal(all.camel, 'xmlHttpRequest\nuserId');
	const empty = convertAllCases('');
	for (const format of CASE_FORMATS) assert.equal(empty[format], '');
});

test('slugifyLine: 基本', () => {
	assert.equal(slugifyLine('Hello, World! 2026'), 'hello-world-2026');
	assert.equal(slugifyLine('  --Hello__World--  '), 'hello-world');
	assert.equal(slugifyLine('userName'), 'username');
	assert.equal(slugifyLine(''), '');
	assert.equal(slugifyLine('!!!'), '');
});

test('slugifyLine: アクセント・全角英数字・特殊なラテン文字', () => {
	assert.equal(slugifyLine('Café déjà vu'), 'cafe-deja-vu');
	assert.equal(slugifyLine('Straße Ærø Łódź'), 'strasse-aero-lodz');
	assert.equal(slugifyLine('ＡＢＣ　１２３'), 'abc-123');
	assert.equal(slugifyLine('İstanbul'), 'istanbul');
	// 結合文字で書かれたアクセントも取り除く
	assert.equal(slugifyLine('café'), 'cafe');
});

test('slugifyLine: 日本語は残し、濁点・半濁点を消さない', () => {
	assert.equal(slugifyLine('日本語のタイトル Blog'), '日本語のタイトル-blog');
	assert.equal(
		slugifyLine('ガッコウ・がっこう パン'),
		'ガッコウ-がっこう-パン',
	);
	// 半角カタカナは全角にそろう（NFKC）
	assert.equal(slugifyLine('ｶﾞｯｺｳ'), 'ガッコウ');
});

test('slugifyLine: 区切り文字とASCIIのみ', () => {
	const underscore = { separator: '_', asciiOnly: false } as const;
	assert.equal(slugifyLine('Hello, World!', underscore), 'hello_world');
	assert.equal(slugifyLine('__a--b__', underscore), 'a_b');
	const ascii = { separator: '-', asciiOnly: true } as const;
	assert.equal(slugifyLine('日本語のタイトル Blog 2026', ascii), 'blog-2026');
	assert.equal(slugifyLine('日本語だけ', ascii), '');
	assert.equal(slugifyLine('Café', ascii), 'cafe');
});

test('slugify: 複数行は1行ずつ変換する', () => {
	assert.equal(
		slugify('First Post\n\nSecond Post!'),
		'first-post\n\nsecond-post',
	);
});

test('sanitizeSlugSettings: 不正な値は既定値に戻す', () => {
	const d = DEFAULT_SLUG_SETTINGS;
	assert.deepEqual(sanitizeSlugSettings(null, d), d);
	assert.deepEqual(sanitizeSlugSettings([], d), d);
	assert.deepEqual(
		sanitizeSlugSettings({ separator: '.*', asciiOnly: 'yes' }, d),
		d,
	);
	assert.deepEqual(
		sanitizeSlugSettings({ separator: '_', asciiOnly: true }, d),
		{
			separator: '_',
			asciiOnly: true,
		},
	);
});
