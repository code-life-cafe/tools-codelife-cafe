import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeTown } from '../../scripts/lib/zipcode-town.ts';

test('町域名そのものが「一円」なら残す（#967、522-0317 滋賀県多賀町一円）', () => {
	assert.equal(normalizeTown('一円'), '一円');
});

test('市区町村全域を指す「○○一円」は空にする', () => {
	assert.equal(normalizeTown('利島村一円'), '');
	assert.equal(normalizeTown('直島町一円'), '');
});

test('番地などの特殊表記は空にする', () => {
	assert.equal(normalizeTown('以下に掲載がない場合'), '');
	assert.equal(normalizeTown('大島町の次に番地がくる場合'), '');
	assert.equal(
		normalizeTown('琴平町の次に１〜４２６番地がくる場合（川東）'),
		'',
	);
});

test('丸括弧の補足だけを除き、町域名は残す', () => {
	assert.equal(normalizeTown('大通西（１〜１９丁目）'), '大通西');
	assert.equal(normalizeTown('千代田'), '千代田');
});
