import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

// 直接依存の版を overrides にも書くと、Dependabot が直接依存だけを書き換えたときに両者が
// 食い違う。npm は EOVERRIDE で止まり、そのパッケージの更新PRが届かなくなる（Issue #962）。
// overrides では "$パッケージ名" で直接依存の版を参照し、版を1か所で管理する。
type Manifest = {
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
	overrides?: Record<string, string | Record<string, unknown>>;
};

/** 直接依存を "$パッケージ名" の参照にせず、版を書いて固定している overrides の名前。 */
export function findPinnedDirectOverrides(manifest: Manifest): string[] {
	const direct = { ...manifest.dependencies, ...manifest.devDependencies };
	return Object.entries(manifest.overrides ?? {})
		.filter(([name, value]) => {
			// オブジェクト形式では "." がそのパッケージ自身の版。無ければ子の依存だけの指定。
			const spec = typeof value === 'string' ? value : value['.'];
			return name in direct && spec !== undefined && spec !== `$${name}`;
		})
		.map(([name]) => name);
}

test('findPinnedDirectOverrides: 直接依存の版を書いた overrides だけを返す', () => {
	const find = (overrides: Manifest['overrides']) =>
		findPinnedDirectOverrides({
			dependencies: { a: '^1.0.0' },
			devDependencies: { b: '^2.0.0' },
			overrides,
		});
	// いまは同じ版でも、直接依存だけが上がった時点で食い違う
	assert.deepEqual(find({ a: '^1.0.0', b: '^2.0.0' }), ['a', 'b']);
	assert.deepEqual(find({ a: { '.': '^1.0.0', child: '3.0.0' } }), ['a']);
	assert.deepEqual(find({ a: '$b' }), ['a']);

	assert.deepEqual(find({ a: '$a', b: { '.': '$b' } }), []);
	assert.deepEqual(find({ a: { child: '3.0.0' } }), []);
	assert.deepEqual(find({ transitive: '4.0.0' }), []);
	assert.deepEqual(find(undefined), []);
});

test('package.json の overrides は、直接依存の版を "$パッケージ名" で参照する', () => {
	const manifest: Manifest = JSON.parse(
		readFileSync(
			join(import.meta.dirname, '..', '..', 'package.json'),
			'utf-8',
		),
	);
	assert.deepEqual(
		findPinnedDirectOverrides(manifest),
		[],
		'overrides に直接依存の版が書かれています。値を "$パッケージ名" にしてください（例: "sharp": "$sharp"）。',
	);
});
