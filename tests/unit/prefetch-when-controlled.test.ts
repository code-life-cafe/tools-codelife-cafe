import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { prefetchWhenControlled } from '../../src/lib/prefetch-when-controlled.ts';

const g = globalThis as Record<string, unknown>;
const saved = {
	window: g.window,
	navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
	document: g.document,
};

function setup(opts: { controlled: boolean; readyState: string }) {
	const idle: Array<() => void> = [];
	const loadListeners: Array<() => void> = [];
	g.window = {
		requestIdleCallback: (cb: () => void) => idle.push(cb),
		addEventListener: (type: string, cb: () => void) => {
			if (type === 'load') loadListeners.push(cb);
		},
	};
	Object.defineProperty(globalThis, 'navigator', {
		value: { serviceWorker: { controller: opts.controlled ? {} : null } },
		configurable: true,
	});
	g.document = { readyState: opts.readyState };
	return { idle, loadListeners };
}

afterEach(() => {
	g.window = saved.window;
	g.document = saved.document;
	if (saved.navigator)
		Object.defineProperty(globalThis, 'navigator', saved.navigator);
});

describe('prefetchWhenControlled', () => {
	it('SWが制御していないページ（初回訪問）では先読みしない', () => {
		const { idle, loadListeners } = setup({
			controlled: false,
			readyState: 'complete',
		});
		let calls = 0;
		prefetchWhenControlled(async () => {
			calls++;
		});
		assert.equal(idle.length, 0);
		assert.equal(loadListeners.length, 0);
		assert.equal(calls, 0);
	});

	it('SW制御下では読み込み完了後のアイドル時に1回だけ先読みする', () => {
		const { idle, loadListeners } = setup({
			controlled: true,
			readyState: 'loading',
		});
		let calls = 0;
		prefetchWhenControlled(async () => {
			calls++;
		});
		assert.equal(calls, 0);
		assert.equal(loadListeners.length, 1);
		loadListeners[0]();
		assert.equal(calls, 0);
		assert.equal(idle.length, 1);
		idle[0]();
		assert.equal(calls, 1);
	});

	it('先読みの失敗は握りつぶす（未処理のrejectionにしない）', async () => {
		const { idle } = setup({ controlled: true, readyState: 'complete' });
		prefetchWhenControlled(() => Promise.reject(new Error('offline')));
		idle[0]();
		await new Promise((r) => setTimeout(r, 0));
	});
});
