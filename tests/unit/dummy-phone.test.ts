import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	FIXED_AREA_CODES,
	formatPhonesAsCsv,
	formatPhonesAsText,
	generateDummyPhones,
	PHONE_COUNT_MAX,
	validatePhoneOptions,
} from '../../src/lib/tools/dummy-phone.ts';

const MOBILE = /^0[789]0-[1-9]\d{3}-\d{4}$/;
const IP = /^050-[1-9]\d{3}-\d{4}$/;

// 決まった値を返す乱数（境界の確認用）
const constant = (v: number) => () => v;

describe('generateDummyPhones', () => {
	it('携帯電話は070/080/090で始まる11桁で、4桁目は0にならない', () => {
		const phones = generateDummyPhones({ count: 500, types: ['mobile'] });
		assert.equal(phones.length, 500);
		for (const p of phones) {
			assert.equal(p.type, 'mobile');
			assert.match(p.formatted, MOBILE);
			assert.equal(p.digits, p.formatted.replaceAll('-', ''));
			assert.equal(p.digits.length, 11);
		}
	});

	it('IP電話は050で始まる11桁で、4桁目は0にならない', () => {
		for (const p of generateDummyPhones({ count: 300, types: ['ip'] })) {
			assert.match(p.formatted, IP);
			assert.equal(p.digits.length, 11);
		}
	});

	it('固定電話は10桁で、市外局番と市内局番が合計5桁・市内局番は2〜9で始まる', () => {
		const codes = new Set(FIXED_AREA_CODES.map((a) => a.code));
		for (const p of generateDummyPhones({ count: 500, types: ['fixed'] })) {
			const [area, local, subscriber] = p.formatted.split('-');
			assert.ok(codes.has(area as never), p.formatted);
			assert.equal(area.length - 1 + local.length, 5, p.formatted);
			assert.match(local, /^[2-9]\d*$/);
			assert.match(subscriber, /^\d{4}$/);
			assert.equal(p.digits.length, 10);
		}
	});

	it('乱数が0や1に近い値でも形式が崩れない', () => {
		const FIXED = /^0\d{1,4}-[2-9]\d*-\d{4}$/;
		for (const v of [0, 0.999999]) {
			const gen = (type: 'mobile' | 'ip' | 'fixed') =>
				generateDummyPhones({ count: 1, types: [type] }, constant(v))[0]
					.formatted;
			assert.match(gen('mobile'), MOBILE);
			assert.match(gen('ip'), IP);
			assert.match(gen('fixed'), FIXED);
		}
	});

	it('複数の種類を選ぶとそれぞれが混ざる', () => {
		const phones = generateDummyPhones({
			count: 600,
			types: ['mobile', 'fixed', 'ip'],
		});
		const kinds = new Set(phones.map((p) => p.type));
		assert.deepEqual([...kinds].sort(), ['fixed', 'ip', 'mobile']);
	});

	it('件数の上限ちょうどは作れて、範囲外や種類なしはエラーになる', () => {
		assert.equal(
			generateDummyPhones({ count: PHONE_COUNT_MAX, types: ['mobile'] }).length,
			PHONE_COUNT_MAX,
		);
		for (const count of [0, PHONE_COUNT_MAX + 1, 1.5, Number.NaN]) {
			assert.throws(() => generateDummyPhones({ count, types: ['mobile'] }));
		}
		assert.throws(() => generateDummyPhones({ count: 1, types: [] }));
		assert.equal(validatePhoneOptions(1, ['ip']), null);
		assert.match(validatePhoneOptions(1, []) ?? '', /種類/);
	});
});

describe('formatPhones', () => {
	const phones = generateDummyPhones(
		{ count: 2, types: ['mobile'] },
		constant(0),
	);

	it('テキストは1行1件で、ハイフンの有無を切り替えられる', () => {
		assert.equal(
			formatPhonesAsText(phones, true),
			'070-1000-0000\n070-1000-0000',
		);
		assert.equal(formatPhonesAsText(phones, false), '07010000000\n07010000000');
	});

	it('CSVは見出し「電話番号,種類」と種類の日本語名を出す', () => {
		assert.equal(
			formatPhonesAsCsv(phones, true),
			'電話番号,種類\n070-1000-0000,携帯電話\n070-1000-0000,携帯電話',
		);
	});
});
