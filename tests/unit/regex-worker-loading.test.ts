import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { ASSET_STALE_MESSAGE } from '../../src/lib/asset-load-error.ts';
import { testRegex } from '../../src/lib/tools/regex-tester.ts';

// #1170: 部品（Worker のスクリプト）の読み込みの遅れや失敗を、式の問題として知らせない。
// 偽の Worker と時計で、準備完了・結果・失敗が届く順番を決めて確かめる。

class FakeWorker {
	static created: FakeWorker[] = [];
	onmessage: ((event: { data: unknown }) => void) | null = null;
	onerror: ((event: { message?: string }) => void) | null = null;
	posted: unknown[] = [];
	terminated = false;
	constructor() {
		FakeWorker.created.push(this);
	}
	postMessage(data: unknown) {
		this.posted.push(data);
	}
	terminate() {
		this.terminated = true;
	}
}

const RESULT = { matches: [{ value: 'a', index: 0, groups: [] }] };
const TIMEOUT_ERROR = /タイムアウト/;
const originalWorker = Reflect.get(globalThis, 'Worker');

beforeEach(() => {
	FakeWorker.created = [];
	Reflect.set(globalThis, 'Worker', FakeWorker);
	mock.timers.enable({ apis: ['setTimeout'] });
});

afterEach(() => {
	mock.timers.reset();
	Reflect.set(globalThis, 'Worker', originalWorker);
});

test('読み込みに 500ms より長くかかっても、準備ができてから判定して結果を返す', async () => {
	const promise = testRegex('a', 'g', 'a');
	const [worker] = FakeWorker.created;
	mock.timers.tick(10_000);
	assert.equal(worker.terminated, false);

	worker.onmessage?.({ data: 'ready' });
	assert.deepEqual(worker.posted, [
		{ pattern: 'a', flags: 'g', text: 'a', replacement: undefined },
	]);
	mock.timers.tick(499);
	worker.onmessage?.({ data: RESULT });
	assert.deepEqual(await promise, RESULT);
	assert.equal(worker.terminated, true);
});

test('準備ができてから 500ms たっても終わらない式は、止めてタイムアウトを返す', async () => {
	const promise = testRegex('(a+)+$', 'g', 'aaaa!');
	const [worker] = FakeWorker.created;
	worker.onmessage?.({ data: 'ready' });
	mock.timers.tick(499);
	assert.equal(worker.terminated, false);
	mock.timers.tick(1);
	const result = await promise;
	assert.match(result.error ?? '', TIMEOUT_ERROR);
	assert.deepEqual(result.matches, []);
	assert.equal(worker.terminated, true);
});

test('準備ができる前の失敗は読み込みの問題として、あとの失敗は評価の失敗として知らせる', async () => {
	const loading = testRegex('a', 'g', 'a');
	FakeWorker.created[0].onerror?.({});
	assert.equal((await loading).error, ASSET_STALE_MESSAGE);
	assert.equal(FakeWorker.created[0].terminated, true);

	const running = testRegex('a', 'g', 'a');
	FakeWorker.created[1].onmessage?.({ data: 'ready' });
	FakeWorker.created[1].onerror?.({ message: 'boom' });
	assert.match((await running).error ?? '', /正規表現を評価できませんでした/);
});

test('要らなくなった判定は、読み込み待ちでも実行中でも Worker をすぐ止める', async () => {
	for (const ready of [false, true]) {
		const controller = new AbortController();
		const promise = testRegex('a', 'g', 'a', undefined, controller.signal);
		const worker = FakeWorker.created.at(-1);
		if (ready) worker?.onmessage?.({ data: 'ready' });
		controller.abort();
		assert.equal(worker?.terminated, true);
		assert.deepEqual(await promise, { matches: [] });
	}
});
