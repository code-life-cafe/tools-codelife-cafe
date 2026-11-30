// 実行方法: npm run test:unit（Node 22 の型ストリッピングで .ts を直接実行）
// 単体実行: node --test tests/unit/bcrypt.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import bcrypt from 'bcryptjs';
import {
	BCRYPT_COSTS,
	BCRYPT_MAX_COST,
	BCRYPT_MIN_COST,
	exceedsBcryptPasswordLimit,
	generateBcryptHash,
	isValidBcryptCost,
	parseBcryptHash,
	utf8ByteLength,
	verifyBcryptHash,
} from '../../src/lib/tools/bcrypt.ts';

// OpenBSD / jBCrypt の公開テストベクタ
const VECTORS: [password: string, hash: string][] = [
	['', '$2a$06$DCq7YPn5Rq63x1Lad4cll.TV4S6ytwfsfvkgY8jIucDrjc8deX1s.'],
	['abc', '$2a$06$If6bvum7DFjUnE9p2uDeDu0YHzrHM6tf.iqN8.yx.jNN1ILEf7h0i'],
	['U*U', '$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW'],
];

test('既知のテストベクタと一致する（ライブラリの計算結果の確認）', () => {
	for (const [password, hash] of VECTORS) {
		assert.equal(bcrypt.hashSync(password, hash.slice(0, 29)), hash);
	}
});

test('verifyBcryptHash: テストベクタは一致、別のパスワードは不一致', async () => {
	for (const [password, hash] of VECTORS) {
		assert.equal(await verifyBcryptHash(bcrypt, password, hash), true);
		assert.equal(await verifyBcryptHash(bcrypt, `${password}x`, hash), false);
	}
});

test('verifyBcryptHash: 前後の空白を無視し、$2y$ と $2b$ も照合できる', async () => {
	const [password, hash] = VECTORS[1];
	assert.equal(await verifyBcryptHash(bcrypt, password, `  ${hash}\n`), true);
	const generated = await generateBcryptHash(bcrypt, 'パスワード', 4);
	assert.equal(generated.startsWith('$2b$04$'), true);
	const asY = `$2y$${generated.slice(4)}`;
	assert.equal(await verifyBcryptHash(bcrypt, 'パスワード', asY), true);
});

test('verifyBcryptHash: 形式不正は日本語エラーで拒否する', async () => {
	await assert.rejects(
		verifyBcryptHash(bcrypt, 'a', '$1$abc'),
		/bcryptハッシュの形式ではありません/,
	);
});

test('generateBcryptHash: 指定コストで生成し、毎回違うソルトになる', async () => {
	const progress: number[] = [];
	const a = await generateBcryptHash(bcrypt, 'secret', 5, (p) =>
		progress.push(p),
	);
	const b = await generateBcryptHash(bcrypt, 'secret', 5);
	assert.equal(a.length, 60);
	assert.notEqual(a, b);
	const parsed = parseBcryptHash(a);
	assert.equal(parsed.ok, true);
	if (parsed.ok) {
		assert.equal(parsed.value.version, '2b');
		assert.equal(parsed.value.cost, 5);
	}
	assert.equal(await verifyBcryptHash(bcrypt, 'secret', a), true);
	assert.ok(progress.length > 0);
});

test('generateBcryptHash: 範囲外のコストは拒否する', async () => {
	await assert.rejects(generateBcryptHash(bcrypt, 'a', 3), RangeError);
	await assert.rejects(generateBcryptHash(bcrypt, 'a', 15), RangeError);
	await assert.rejects(generateBcryptHash(bcrypt, 'a', 4.5), RangeError);
});

test('isValidBcryptCost と BCRYPT_COSTS は 4〜14', () => {
	assert.equal(isValidBcryptCost(BCRYPT_MIN_COST), true);
	assert.equal(isValidBcryptCost(BCRYPT_MAX_COST), true);
	assert.equal(isValidBcryptCost(3), false);
	assert.equal(isValidBcryptCost(15), false);
	assert.equal(isValidBcryptCost(Number.NaN), false);
	assert.deepEqual(BCRYPT_COSTS, [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
});

test('parseBcryptHash: 正しい形式を解析する', () => {
	const result = parseBcryptHash(VECTORS[2][1]);
	assert.deepEqual(result, {
		ok: true,
		value: { version: '2a', cost: 5, salt: 'CCCCCCCCCCCCCCCCCCCCC.' },
	});
});

test('parseBcryptHash: 空・長さ違い・不正な版・不正な文字・範囲外コストを拒否する', () => {
	const valid = VECTORS[2][1];
	assert.equal(parseBcryptHash('').ok, false);
	assert.equal(parseBcryptHash('   ').ok, false);
	assert.equal(parseBcryptHash(valid.slice(0, 59)).ok, false);
	assert.equal(parseBcryptHash(`${valid}A`).ok, false);
	assert.equal(parseBcryptHash(`$2x$${valid.slice(4)}`).ok, false);
	assert.equal(parseBcryptHash(`${valid.slice(0, 59)}!`).ok, false);
	const low = parseBcryptHash(`$2b$03$${valid.slice(7)}`);
	assert.equal(low.ok, false);
	if (!low.ok) assert.match(low.error, /範囲外/);
	assert.equal(parseBcryptHash(`$2b$32$${valid.slice(7)}`).ok, false);
	assert.equal(parseBcryptHash(`$2b$31$${valid.slice(7)}`).ok, true);
});

test('72バイトの上限: UTF-8のバイト数で判定する', () => {
	assert.equal(utf8ByteLength('あ'), 3);
	assert.equal(exceedsBcryptPasswordLimit('a'.repeat(72)), false);
	assert.equal(exceedsBcryptPasswordLimit('a'.repeat(73)), true);
	assert.equal(exceedsBcryptPasswordLimit('あ'.repeat(24)), false);
	assert.equal(exceedsBcryptPasswordLimit('あ'.repeat(25)), true);
});
