import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	BYTE_LIMIT_MIN,
	BYTE_TABLE_SIZES,
	countChars,
	getByteCapacity,
	getByteCharKindRows,
	getByteLimitResult,
} from '../../src/lib/tools/char-count.ts';

test('getByteCapacity: 40バイトは Shift_JIS 全角20・半角40、UTF-8 日本語13・ASCII 40', () => {
	assert.deepStrictEqual(getByteCapacity(40), {
		bytes: 40,
		sjisFullwidth: 20,
		sjisHalfwidth: 40,
		utf8Japanese: 13,
		utf8Ascii: 40,
	});
});

test('getByteCapacity: 割り切れない値は切り捨て（1バイトは全角0文字、255バイトは全角127・UTF-8日本語85）', () => {
	assert.strictEqual(getByteCapacity(1).sjisFullwidth, 0);
	assert.strictEqual(getByteCapacity(1).utf8Japanese, 0);
	assert.strictEqual(getByteCapacity(255).sjisFullwidth, 127);
	assert.strictEqual(getByteCapacity(255).utf8Japanese, 85);
});

test('getByteCapacity: 0・負数・NaN・Infinity・小数は安全に扱う', () => {
	assert.strictEqual(getByteCapacity(0).bytes, 0);
	assert.strictEqual(getByteCapacity(-5).sjisHalfwidth, 0);
	assert.strictEqual(getByteCapacity(Number.NaN).bytes, 0);
	assert.strictEqual(getByteCapacity(Number.POSITIVE_INFINITY).bytes, 0);
	assert.strictEqual(getByteCapacity(40.9).sjisFullwidth, 20);
});

test('getByteCapacity: 早見表の値は実際の文字列のバイト数と一致する', () => {
	for (const n of BYTE_TABLE_SIZES) {
		const c = getByteCapacity(n);
		const sjisFull = countChars('あ'.repeat(c.sjisFullwidth)).bytesShiftJis;
		assert.ok(sjisFull <= n && sjisFull + 2 > n, `SJIS全角 ${n}`);
		const utf8Ja = countChars('漢'.repeat(c.utf8Japanese)).bytesUtf8;
		assert.ok(utf8Ja <= n && utf8Ja + 3 > n, `UTF-8日本語 ${n}`);
		assert.strictEqual(
			countChars('a'.repeat(c.sjisHalfwidth)).bytesShiftJis,
			n,
		);
		assert.strictEqual(countChars('a'.repeat(c.utf8Ascii)).bytesUtf8, n);
	}
});

test('getByteLimitResult: 以内・ちょうど・1超え・90%以上の境界', () => {
	assert.deepStrictEqual(getByteLimitResult(10, 40), {
		used: 10,
		limit: 40,
		remaining: 30,
		overBy: 0,
		status: 'normal',
	});
	assert.strictEqual(getByteLimitResult(35, 40).status, 'normal');
	assert.strictEqual(getByteLimitResult(36, 40).status, 'warning');
	const exact = getByteLimitResult(40, 40);
	assert.strictEqual(exact.status, 'warning');
	assert.strictEqual(exact.remaining, 0);
	assert.strictEqual(exact.overBy, 0);
	const over = getByteLimitResult(41, 40);
	assert.strictEqual(over.status, 'over');
	assert.strictEqual(over.overBy, 1);
	assert.strictEqual(over.remaining, 0);
});

test('getByteLimitResult: 上限は最小値に丸め、使用量0は normal', () => {
	assert.strictEqual(getByteLimitResult(0, 0).limit, BYTE_LIMIT_MIN);
	assert.strictEqual(getByteLimitResult(5, Number.NaN).limit, BYTE_LIMIT_MIN);
	assert.strictEqual(getByteLimitResult(Number.NaN, 40).used, 0);
	assert.strictEqual(getByteLimitResult(0, 40).status, 'normal');
});

test('getByteCharKindRows: 文字の種類ごとのバイト数（ページの表の根拠）', () => {
	const rows = Object.fromEntries(
		getByteCharKindRows().map((r) => [r.sample, [r.sjis, r.utf8]]),
	);
	assert.deepStrictEqual(rows, {
		A: [1, 1],
		ｱ: [1, 3],
		あ: [2, 3],
		漢: [2, 3],
		Ａ: [2, 3],
		ー: [2, 3],
		'①': [2, 3],
		'😀': [null, 4],
		𠮷: [null, 4],
	});
});
