import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	ASSET_OFFLINE_MESSAGE,
	ASSET_STALE_MESSAGE,
	assetLoadErrorMessage,
	isAssetLoadError,
	isWorkerLoadError,
} from '../../src/lib/asset-load-error.ts';

test('isAssetLoadError: 各ブラウザの動的 import の失敗を見分ける', () => {
	for (const message of [
		'Failed to fetch dynamically imported module: https://tools.codelife.cafe/_astro/SearchModal.CP5zqqyo.js',
		'error loading dynamically imported module: https://tools.codelife.cafe/_astro/marked.esm.abc.js',
		'Importing a module script failed.',
		'Unable to preload CSS for /_astro/x.css',
	]) {
		assert.strictEqual(isAssetLoadError(new TypeError(message)), true, message);
	}
});

test('isAssetLoadError: ほかのエラーと、Error でない値は false', () => {
	assert.strictEqual(isAssetLoadError(new Error('入力が大きすぎます')), false);
	assert.strictEqual(isAssetLoadError(new TypeError('Failed to fetch')), false);
	assert.strictEqual(
		isAssetLoadError('Failed to fetch dynamically imported module'),
		false,
	);
	assert.strictEqual(isAssetLoadError(null), false);
	assert.strictEqual(isAssetLoadError(undefined), false);
});

test('isWorkerLoadError: message のない Event は読み込み失敗、message のある ErrorEvent は実行中の例外', () => {
	assert.strictEqual(isWorkerLoadError(new Event('error')), true);
	const runtime = Object.assign(new Event('error'), {
		message: 'Uncaught Error: boom',
	});
	assert.strictEqual(isWorkerLoadError(runtime), false);
	const empty = Object.assign(new Event('error'), { message: '' });
	assert.strictEqual(isWorkerLoadError(empty), true);
});

test('assetLoadErrorMessage: オフラインのときだけ通信状態の確認を案内する', () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
	try {
		Object.defineProperty(globalThis, 'navigator', {
			configurable: true,
			value: { onLine: true },
		});
		assert.strictEqual(assetLoadErrorMessage(), ASSET_STALE_MESSAGE);
		Object.defineProperty(globalThis, 'navigator', {
			configurable: true,
			value: { onLine: false },
		});
		assert.strictEqual(assetLoadErrorMessage(), ASSET_OFFLINE_MESSAGE);
		// onLine を持たない環境は、オンラインとして扱う
		Object.defineProperty(globalThis, 'navigator', {
			configurable: true,
			value: {},
		});
		assert.strictEqual(assetLoadErrorMessage(), ASSET_STALE_MESSAGE);
	} finally {
		if (original) Object.defineProperty(globalThis, 'navigator', original);
	}
	assert.match(ASSET_STALE_MESSAGE, /再読み込みしてください/);
	assert.doesNotMatch(ASSET_STALE_MESSAGE, /通信状態/);
	assert.match(ASSET_OFFLINE_MESSAGE, /通信状態を確認して/);
});
