import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createObjectUrlSlot } from '../../src/lib/object-url-slot.ts';

function setup() {
	const revoked: string[] = [];
	const slot = createObjectUrlSlot((url) => revoked.push(url));
	return { slot, revoked };
}

test('最初の設定では何も解放しない', () => {
	const { slot, revoked } = setup();
	assert.equal(slot.replace('blob:a'), 'blob:a');
	assert.equal(slot.current, 'blob:a');
	assert.deepEqual(revoked, []);
});

test('差し替えると前の URL を解放する', () => {
	const { slot, revoked } = setup();
	slot.replace('blob:a');
	slot.replace('blob:b');
	slot.replace('blob:c');
	assert.equal(slot.current, 'blob:c');
	assert.deepEqual(revoked, ['blob:a', 'blob:b']);
});

test('同じ URL を再設定しても解放しない', () => {
	const { slot, revoked } = setup();
	slot.replace('blob:a');
	slot.replace('blob:a');
	assert.equal(slot.current, 'blob:a');
	assert.deepEqual(revoked, []);
});

test('null で差し替えると解放して空にする', () => {
	const { slot, revoked } = setup();
	slot.replace('blob:a');
	assert.equal(slot.replace(null), null);
	assert.equal(slot.current, null);
	assert.deepEqual(revoked, ['blob:a']);
	// 空のまま null を重ねても何も起きない
	slot.replace(null);
	assert.deepEqual(revoked, ['blob:a']);
});

test('dispose は保持中の URL を1回だけ解放する', () => {
	const { slot, revoked } = setup();
	slot.replace('blob:a');
	slot.dispose();
	slot.dispose();
	assert.equal(slot.current, null);
	assert.deepEqual(revoked, ['blob:a']);
});

test('空の dispose は何も解放しない', () => {
	const { slot, revoked } = setup();
	slot.dispose();
	assert.deepEqual(revoked, []);
});
