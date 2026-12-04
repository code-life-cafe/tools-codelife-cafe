import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	parseDraftInteger,
	settleDraftInteger,
} from '../../src/lib/number-draft.ts';

describe('parseDraftInteger（#801）', () => {
	it('範囲内の整数だけを確定する', () => {
		assert.equal(parseDraftInteger('12', 1, 25), 12);
		assert.equal(parseDraftInteger(' 1 ', 1, 25), 1);
		assert.equal(parseDraftInteger('25', 1, 25), 25);
	});
	it('空・範囲外・小数・数値以外は確定しない', () => {
		for (const draft of [
			'',
			' ',
			'0',
			'26',
			'312',
			'-1',
			'2.5',
			'abc',
			'1e2',
		]) {
			assert.equal(parseDraftInteger(draft, 1, 25), null, draft);
		}
	});
});

describe('settleDraftInteger（#801）', () => {
	it('範囲外の整数は範囲内に丸める', () => {
		assert.equal(settleDraftInteger('99', 3, 1, 25), 25);
		assert.equal(settleDraftInteger('0', 3, 1, 25), 1);
		assert.equal(settleDraftInteger('-5', 3, 1, 20), 1);
	});
	it('小数は切り捨てて範囲内にする', () => {
		assert.equal(settleDraftInteger('2.7', 3, 1, 25), 2);
	});
	it('空や数値でない下書きは直前の値（範囲内）に戻す', () => {
		assert.equal(settleDraftInteger('', 7, 1, 25), 7);
		assert.equal(settleDraftInteger('abc', 40, 1, 25), 25);
	});
});
