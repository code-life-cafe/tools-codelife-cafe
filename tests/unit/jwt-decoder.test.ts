import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jwtDecoderMcpTool } from '../../src/lib/tools/jwt-decoder.mcp.ts';
import { decodeJwt } from '../../src/lib/tools/jwt-decoder.ts';
import { generateWebMcpDescriptor } from '../../src/lib/webmcp/descriptor-generator.ts';

test('decodeJwt: 正常なJWTのデコード', () => {
	// {"alg":"HS256","typ":"JWT"}.{"sub":"1234567890","name":"山田太郎","iat":1516239022}
	const token =
		'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IuWxseeUsOWkqumDjiIsImlhdCI6MTUxNjIzOTAyMn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
	const result = decodeJwt(token);

	assert.strictEqual(result.valid, true);
	assert.strictEqual(result.error, null);
	assert.ok(result.header?.json);
	assert.ok(result.payload?.json);
});

test('decodeJwt: セグメント不足のエラー検出', () => {
	const result = decodeJwt('header.payload');
	assert.strictEqual(result.valid, false);
	assert.ok(result.error?.includes('3つの部分'));
});

test('decodeJwt: 不正なBase64URL/文字化けのエラー検出', () => {
	// 不正なBase64
	const result = decodeJwt('!!!.@@@.###');
	assert.strictEqual(result.valid, false);
	assert.ok(result.error);
});

test('decodeJwt: 非JSONヘッダー/ペイロードのエラー検出', () => {
	// "hello" (Base64URL: aGVsbG8) . "world" (Base64URL: d29ybGQ) . sig
	const token = 'aGVsbG8.d29ybGQ.sig';
	const result = decodeJwt(token);

	assert.strictEqual(result.valid, false);
	assert.ok(result.error?.includes('JSON'));
});

function b64url(obj: unknown): string {
	return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

function makeToken(payload: Record<string, unknown>): string {
	return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.sig`;
}

test('decodeJwt: header/payloadが配列のJWTを拒否する（#623）', () => {
	for (const token of [
		'W10.W10.',
		'W10.e30.',
		'e30.W10.',
		`${b64url([1])}.e30.`,
		`e30.${b64url([{}])}.`,
	]) {
		const result = decodeJwt(token);
		assert.strictEqual(result.valid, false, token);
		assert.strictEqual(
			result.error,
			'デコードエラー: JSONオブジェクトではありません。',
		);
		assert.strictEqual(result.header, null);
		assert.strictEqual(result.payload, null);
	}
});

test('decodeJwt: nullとプリミティブを拒否し、空objectと配列を含むobjectを受理する（#623）', () => {
	for (const value of [null, true, 123, '文字列']) {
		assert.strictEqual(decodeJwt(`${b64url(value)}.e30.`).valid, false);
		assert.strictEqual(decodeJwt(`e30.${b64url(value)}.`).valid, false);
	}
	assert.strictEqual(decodeJwt('e30.e30.').valid, true);
	const payload = { roles: ['user', 'admin'], nested: { values: [] } };
	const result = decodeJwt(makeToken(payload));
	assert.strictEqual(result.valid, true);
	assert.deepStrictEqual(result.payload?.json, payload);
});

test('JWT WebMCP: 配列JSONは成功出力にせず、objectだけを返す（#623）', async () => {
	const tool = generateWebMcpDescriptor(jwtDecoderMcpTool);
	for (const jwt of ['W10.W10.', 'W10.e30.', 'e30.W10.']) {
		const result = await tool.run({ jwt });
		assert.strictEqual(result.ok, false, jwt);
	}
	const result = await tool.run({ jwt: 'e30.e30.' });
	assert.ok(result.ok);
	assert.deepStrictEqual(result.value, {
		header: {},
		payload: {},
		warnings: [],
		// #1087: 読み替えがなければ空の配列を返す（出力の型で必須の項目のため）
		notices: [],
	});
});

const NOW_MS = Date.UTC(2026, 8, 30, 0, 0, 0);
const NOW_SEC = NOW_MS / 1000;

test('decodeJwt: 正常なexp過去・nbf未来の警告は従来どおり', () => {
	const expired = decodeJwt(makeToken({ exp: 1700000000 }), NOW_MS);
	assert.strictEqual(expired.valid, true);
	assert.strictEqual(expired.warnings.length, 1);
	assert.ok(expired.warnings[0].includes('有効期限（exp）を過ぎています'));

	const future = decodeJwt(makeToken({ nbf: NOW_SEC + 3600 }), NOW_MS);
	assert.strictEqual(future.valid, true);
	assert.strictEqual(future.warnings.length, 1);
	assert.ok(future.warnings[0].includes('有効開始時刻（nbf）が未来です'));

	const ok = decodeJwt(
		makeToken({ exp: NOW_SEC + 3600, nbf: NOW_SEC - 3600 }),
		NOW_MS,
	);
	assert.deepStrictEqual(ok.warnings, []);
});

test('decodeJwt: nbf/expがDate範囲外でもデコード結果を返し日本語警告を出す', () => {
	for (const [key, value] of [
		['nbf', 1e13],
		['nbf', 1e20],
		['exp', -1e13],
		['exp', 1e20],
	] as const) {
		const result = decodeJwt(makeToken({ sub: 'u', [key]: value }), NOW_MS);
		assert.strictEqual(result.valid, true, `${key}=${value}`);
		assert.strictEqual(result.error, null);
		assert.deepStrictEqual(result.payload?.json, { sub: 'u', [key]: value });
		assert.ok(result.warnings.length >= 1, `${key}=${value}`);
		const joined = result.warnings.join('\n');
		assert.ok(joined.includes('日時に変換できません'), joined);
		assert.ok(joined.includes(String(value)), joined);
		assert.ok(!/Invalid time value|RangeError/.test(joined), joined);
	}
});

test('decodeJwt: 範囲外の値は桁違い（ミリ秒・マイクロ秒）の可能性を示唆する', () => {
	const result = decodeJwt(makeToken({ nbf: 1e13 }), NOW_MS);
	assert.ok(result.warnings.join('\n').includes('ミリ秒'));
});

test('decodeJwt: ミリ秒で入った有効範囲内のexpも桁違いを示唆する', () => {
	// 秒として解釈すると未来すぎるが Date としては有効な値
	const result = decodeJwt(makeToken({ exp: NOW_MS }), NOW_MS);
	assert.strictEqual(result.valid, true);
	assert.ok(result.warnings.join('\n').includes('ミリ秒'));
});

test('decodeJwt: exp が現在時刻と等しい場合は失効扱い（RFC 7519）', () => {
	const at = decodeJwt(makeToken({ exp: NOW_SEC }), NOW_MS);
	assert.ok(
		at.warnings.some((w) => w.includes('有効期限（exp）を過ぎています')),
	);
	const before = decodeJwt(makeToken({ exp: NOW_SEC + 1 }), NOW_MS);
	assert.deepStrictEqual(before.warnings, []);
});

test('decodeJwt: nbf が現在時刻と等しい場合は有効（警告なし）', () => {
	const at = decodeJwt(makeToken({ nbf: NOW_SEC }), NOW_MS);
	assert.deepStrictEqual(at.warnings, []);
	const after = decodeJwt(makeToken({ nbf: NOW_SEC + 1 }), NOW_MS);
	assert.strictEqual(after.warnings.length, 1);
});

test('decodeJwt: 日時変換できない値でも失効・未来の判定は生の値で行う', () => {
	const expired = decodeJwt(makeToken({ exp: -1e13 }), NOW_MS);
	assert.strictEqual(expired.valid, true);
	assert.ok(
		expired.warnings.some((w) => w.includes('有効期限（exp）を過ぎています')),
		expired.warnings.join('\n'),
	);
	assert.ok(expired.warnings.some((w) => w.includes('日時に変換できません')));

	const notYet = decodeJwt(makeToken({ nbf: 1e13 }), NOW_MS);
	assert.ok(
		notYet.warnings.some((w) => w.includes('有効開始時刻（nbf）が未来です')),
		notYet.warnings.join('\n'),
	);
	assert.ok(notYet.warnings.some((w) => w.includes('日時に変換できません')));

	const farFutureExp = decodeJwt(makeToken({ exp: 1e20 }), NOW_MS);
	assert.ok(
		!farFutureExp.warnings.some((w) => w.includes('過ぎています')),
		'遠い未来のexpは失効扱いにしない',
	);
	const farPastNbf = decodeJwt(makeToken({ nbf: -1e20 }), NOW_MS);
	assert.ok(
		!farPastNbf.warnings.some((w) => w.includes('未来です')),
		'遠い過去のnbfは未来扱いにしない',
	);
});

// ---------------------------------------------------------------------------
// リクエストヘッダーやログからコピーした JWT（#1087）
// ---------------------------------------------------------------------------

const PASTED_JWT =
	'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl';

for (const [label, input, notice] of [
	['Bearer つき', `Bearer ${PASTED_JWT}`, /Bearer/],
	['小文字の bearer', `bearer ${PASTED_JWT}`, /Bearer/],
	[
		'Authorization ヘッダーの行',
		`Authorization: Bearer ${PASTED_JWT}`,
		/Authorization/,
	],
	['二重引用符つき', `"${PASTED_JWT}"`, /引用符/],
	['一重引用符つき', `'${PASTED_JWT}'`, /引用符/],
	[
		'途中で改行された値',
		`${PASTED_JWT.slice(0, 20)}\n${PASTED_JWT.slice(20, 50)}\r\n  ${PASTED_JWT.slice(50)}`,
		/改行|空白/,
	],
	['引用符と Bearer の両方', `"Bearer ${PASTED_JWT}"`, /Bearer/],
] as const) {
	test(`decodeJwt: ${label}でもデコードでき、読み替えた内容を知らせる（#1087）`, () => {
		const result = decodeJwt(input);
		assert.equal(result.valid, true, result.error ?? '');
		assert.deepEqual(result.payload?.json, { sub: '1234567890' });
		assert.equal(result.signature, 'c2lnbmF0dXJl');
		assert.ok(result.notices.length > 0);
		assert.match(result.notices.join(' '), notice);
	});
}

test('decodeJwt: そのままの JWT では、読み替えの知らせを出さない（#1087）', () => {
	const result = decodeJwt(`  ${PASTED_JWT}\n`);
	assert.equal(result.valid, true);
	assert.deepEqual(result.notices, []);
});

test('decodeJwt: 読み替えても JWT でない値は、これまでどおりエラーにする（#1087）', () => {
	assert.equal(decodeJwt('Bearer').valid, false);
	assert.equal(decodeJwt('Bearer abc').valid, false);
	assert.equal(decodeJwt('Basic dXNlcjpwYXNz').valid, false);
	assert.equal(decodeJwt('""').valid, false);
	// 前に記号が付いた JWT は、#1089 から JWT の部分を取り出して読む（下のテスト）。
	// JWT の形がどこにもない値は、記号が付いていてもエラーのまま
	assert.equal(decodeJwt('Bearer !abc').valid, false);
	assert.equal(decodeJwt(`Bearer !${PASTED_JWT.slice(0, 40)}`).valid, false);
});

// ---------------------------------------------------------------------------
// 前後に別の文字が付いた JWT（#1089）
// 以前は、後ろに続くヘッダーの行が署名の欄に入るか、3つの部分でないというエラーになった
// ---------------------------------------------------------------------------

const EXTRACTED_NOTICE =
	'前後の文字を外し、JWT の部分だけを取り出して読みました。';

for (const [label, input] of [
	[
		'後ろにヘッダーの行が続く',
		`Authorization: Bearer ${PASTED_JWT}\nAccept: application/json\nHost: example.com`,
	],
	['後ろに Cookie の行が続く', `${PASTED_JWT}\r\nCookie: a=b`],
	[
		'リクエストの途中の行にある',
		`GET /api HTTP/1.1\nHost: www.example.com\nauthorization: Bearer ${PASTED_JWT}\nAccept: */*`,
	],
	[
		'curl のコマンドの中にある',
		`curl -H "Authorization: Bearer ${PASTED_JWT}" https://example.com/api`,
	],
	[
		'JSON の値になっている',
		`{"access_token":"${PASTED_JWT}","token_type":"Bearer"}`,
	],
	[
		'URL の一部になっている',
		`https://example.com/cb#id_token=${PASTED_JWT}&state=abc`,
	],
	['文の途中にあり、すぐ後ろに点が付く', `トークンは ${PASTED_JWT}. です`],
	['前に記号が付く', `Bearer !${PASTED_JWT}`],
] as const) {
	test(`decodeJwt: JWT が${label}ときは、JWT の部分だけを取り出して読む（#1089）`, () => {
		const result = decodeJwt(input);
		assert.equal(result.valid, true, result.error ?? '');
		assert.deepEqual(result.header?.json, { alg: 'HS256', typ: 'JWT' });
		assert.deepEqual(result.payload?.json, { sub: '1234567890' });
		assert.equal(result.signature, 'c2lnbmF0dXJl');
		assert.deepEqual(result.notices, [EXTRACTED_NOTICE]);
	});
}

test('decodeJwt: 折り返された JWT の後ろにヘッダーの行が続くときは、折り返しをつないで読む（#1089）', () => {
	const result = decodeJwt(
		`Authorization: Bearer ${PASTED_JWT.slice(0, 20)}\r\n  ${PASTED_JWT.slice(20, 60)}\n${PASTED_JWT.slice(60)}\r\nAccept: */*`,
	);
	assert.equal(result.valid, true, result.error ?? '');
	assert.deepEqual(result.payload?.json, { sub: '1234567890' });
	assert.equal(result.signature, 'c2lnbmF0dXJl');
	assert.deepEqual(result.notices, [
		EXTRACTED_NOTICE,
		'途中の改行・空白を外して読みました。',
	]);
});

test('decodeJwt: 署名なし（alg none）の JWT も、後ろの行を外して読む（#1089）', () => {
	const unsigned = `${PASTED_JWT.split('.').slice(0, 2).join('.')}.`;
	const result = decodeJwt(`Authorization: Bearer ${unsigned}\nAccept: */*`);
	assert.equal(result.valid, true, result.error ?? '');
	assert.deepEqual(result.payload?.json, { sub: '1234567890' });
	assert.equal(result.signature, '');
	assert.deepEqual(result.notices, [EXTRACTED_NOTICE]);
});

test('decodeJwt: そのまま読める値は、取り出しをせずにこれまでどおり読む（#1089）', () => {
	// 標準の Base64（+ / =）で書かれた署名は、途中で切らない
	const standardBase64 = `${PASTED_JWT.split('.').slice(0, 2).join('.')}.ab+/cd==`;
	const kept = decodeJwt(standardBase64);
	assert.equal(kept.valid, true);
	assert.equal(kept.signature, 'ab+/cd==');
	assert.deepEqual(kept.notices, []);
	// 折り返しだけの値の知らせは変えない
	const wrapped = decodeJwt(
		`${PASTED_JWT.slice(0, 20)}\n${PASTED_JWT.slice(20)}`,
	);
	assert.equal(wrapped.signature, 'c2lnbmF0dXJl');
	assert.deepEqual(wrapped.notices, ['途中の改行・空白を外して読みました。']);
});

test('decodeJwt: JWT の形がどこにもない文章は、これまでと同じエラーにする（#1089）', () => {
	for (const input of [
		'これは JWT ではありません eyJ',
		'Accept: application/json\nHost: example.com',
		// 2つの部分しかない
		'token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0',
		// 形は JWT でも、中身が JSON でない
		'"x": "eyJ.eyJ.sig"',
	]) {
		const result = decodeJwt(input);
		assert.equal(result.valid, false, input);
		assert.deepEqual(result.notices, [], input);
		assert.ok(result.error, input);
	}
});

test('decodeJwt: 「eyJ」が大量に並ぶ長い入力でも、すぐに結果を返す（#1089）', () => {
	const noise = `${'eyJ '.repeat(100_000)}${'"eyJ" '.repeat(100_000)}`;
	const started = performance.now();
	const result = decodeJwt(`${noise}\n${PASTED_JWT}\nAccept: */*`);
	const elapsed = performance.now() - started;
	assert.equal(result.valid, true, result.error ?? '');
	assert.deepEqual(result.payload?.json, { sub: '1234567890' });
	// 手元では約50ミリ秒。入力の長さの2乗の時間がかかる書き方だと、数十秒になる
	assert.ok(elapsed < 2_000, `${Math.round(elapsed)}ms`);
});

test('jwtDecoderMcpTool: 前後に別の文字が付いた値も画面と同じに読み、取り出したことを notices で返す（#1089）', async () => {
	const output = await jwtDecoderMcpTool.handler({
		jwt: `Authorization: Bearer ${PASTED_JWT}\nAccept: application/json`,
	});
	assert.deepEqual(output.payload, { sub: '1234567890' });
	assert.deepEqual(output.notices, [EXTRACTED_NOTICE]);
});

test('jwtDecoderMcpTool: Bearer つきの値も画面と同じに読み、読み替えを notices で返す（#1087）', async () => {
	const output = await jwtDecoderMcpTool.handler({
		jwt: `Bearer ${PASTED_JWT}`,
	});
	assert.deepEqual(output.payload, { sub: '1234567890' });
	assert.match(output.notices.join(' '), /Bearer/);
	// 読み替えがないときは空の配列
	const plain = await jwtDecoderMcpTool.handler({ jwt: PASTED_JWT });
	assert.deepEqual(plain.notices, []);
});

test('decode_jwt: 読み替えがなくても、出力は outputSchema の必須の項目をすべて持つ（#1087）', async () => {
	const tool = generateWebMcpDescriptor(jwtDecoderMcpTool);
	const required = (tool.outputSchema as { required: string[] }).required;
	assert.ok(required.includes('notices'));
	for (const jwt of [PASTED_JWT, `Bearer ${PASTED_JWT}`]) {
		const result = await tool.run({ jwt });
		assert.ok(result.ok);
		for (const key of required) {
			assert.ok(key in (result.value as object), `${jwt}: ${key}`);
		}
	}
});
