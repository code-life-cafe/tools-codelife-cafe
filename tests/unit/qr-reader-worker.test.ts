// 実行方法: npm run test:unit
// 単体実行: node --test tests/unit/qr-reader-worker.test.ts
//
// 読み取りそのもの（zxing-wasm）は E2E で検証する。ここでは Worker を差し替えて、
// Worker の終了・失敗のときに、待っている呼び出しが必ず終わることを確かめる（#1045）。
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

type Listener = (e: { data?: unknown }) => void;

class FakeWorker {
	static instances: FakeWorker[] = [];
	static postError: Error | null = null;
	listeners = new Map<string, Set<Listener>>();
	posted: { id: string; type: string }[] = [];
	terminated = false;

	constructor() {
		FakeWorker.instances.push(this);
	}

	addEventListener(type: string, listener: Listener) {
		const set = this.listeners.get(type) ?? new Set();
		set.add(listener);
		this.listeners.set(type, set);
	}

	removeEventListener(type: string, listener: Listener) {
		this.listeners.get(type)?.delete(listener);
	}

	postMessage(data: { id: string; type: string }) {
		if (FakeWorker.postError) throw FakeWorker.postError;
		this.posted.push(data);
	}

	terminate() {
		this.terminated = true;
	}

	emit(type: string, data?: unknown) {
		for (const listener of [...(this.listeners.get(type) ?? [])]) {
			listener({ data });
		}
	}
}

(globalThis as unknown as { Worker: typeof FakeWorker }).Worker = FakeWorker;

const {
	countWorkerFailures,
	decodeFrame,
	decodeImageFile,
	QrWorkerFailureError,
	shouldGiveUpWorker,
	terminateWorker,
	terminateWorkerUnlessReadingImage,
} = await import('../../src/lib/tools/qr-reader.ts');
const { WORKER_FAILURE_MESSAGE } = await import(
	'../../src/lib/worker-failure.ts'
);

const frame = { width: 1, height: 1 } as ImageData;
const image = new Blob(['dummy'], { type: 'image/png' });

afterEach(() => {
	FakeWorker.postError = null;
	terminateWorker();
});

function lastWorker(): FakeWorker {
	const w = FakeWorker.instances.at(-1);
	assert.ok(w, 'Worker が作られていません');
	return w;
}

// 終わらない Promise を await すると理由の分からない失敗になるので、状態を文字で返す
async function outcome(promise: Promise<unknown>): Promise<unknown> {
	return Promise.race([
		promise.then(
			(value) => value,
			(error: unknown) => error,
		),
		new Promise((resolve) => setTimeout(() => resolve('待ったまま'), 20)),
	]);
}

test('terminateWorker: 待っているカメラと画像の呼び出しが、どちらもエラーで終わる', async () => {
	const calls = [decodeFrame(frame), decodeImageFile('a.png', image)];
	const w = lastWorker();
	assert.equal(w.posted.length, 2);

	terminateWorker();

	assert.equal(w.terminated, true);
	for (const call of calls) {
		const result = await outcome(call);
		assert.ok(result instanceof Error, String(result));
		// 止めただけなので、Worker の失敗としては数えない
		assert.ok(!(result instanceof QrWorkerFailureError));
	}
	assert.equal(w.listeners.get('message')?.size, 0);
});

test('terminateWorkerUnlessReadingImage: 画像の読み取り中は終了せず、終わったあとは終了する', async () => {
	const call = decodeImageFile('a.png', image);
	const w = lastWorker();

	terminateWorkerUnlessReadingImage();
	assert.equal(w.terminated, false);
	assert.equal(await outcome(Promise.race([call])), '待ったまま');

	w.emit('message', {
		type: 'result',
		id: w.posted[0].id,
		symbols: [{ text: 'https://example.com' }],
	});
	assert.deepEqual(await outcome(call), [{ text: 'https://example.com' }]);

	terminateWorkerUnlessReadingImage();
	assert.equal(w.terminated, true);
});

test('terminateWorkerUnlessReadingImage: カメラだけなら終了し、待っている呼び出しがエラーで終わる', async () => {
	const call = decodeFrame(frame);
	const w = lastWorker();
	terminateWorkerUnlessReadingImage();
	assert.equal(w.terminated, true);
	assert.ok((await outcome(call)) instanceof Error);
});

test('応答は id の一致する呼び出しだけを終わらせる', async () => {
	const first = decodeFrame(frame);
	const second = decodeImageFile('a.png', image);
	const w = lastWorker();
	w.emit('message', {
		type: 'error',
		id: w.posted[1].id,
		message: '読み取れません',
	});
	const result = await outcome(second);
	assert.ok(result instanceof Error);
	assert.equal(result.message, '読み取れません');
	assert.equal(await outcome(first), '待ったまま');
});

for (const type of ['error', 'messageerror']) {
	test(`Worker の ${type}: 待っている呼び出しがすべて QrWorkerFailureError で終わり、次は作り直す`, async () => {
		const calls = [decodeFrame(frame), decodeImageFile('a.png', image)];
		const w = lastWorker();
		w.emit(type);
		for (const call of calls) {
			const result = await outcome(call);
			assert.ok(result instanceof QrWorkerFailureError, String(result));
			assert.equal(result.message, WORKER_FAILURE_MESSAGE);
		}
		assert.equal(w.terminated, true);

		const next = decodeFrame(frame);
		assert.notEqual(lastWorker(), w);
		// 終了済みの Worker から遅れて届いた失敗は、新しい呼び出しに影響しない
		w.emit(type);
		assert.equal(await outcome(next), '待ったまま');
	});
}

test('終了した Worker の失敗が遅れて届いても、作り直した Worker の呼び出しは続く', async () => {
	void decodeFrame(frame).catch(() => {});
	const old = lastWorker();
	terminateWorker();
	const next = decodeFrame(frame);
	assert.notEqual(lastWorker(), old);
	old.emit('error');
	assert.equal(await outcome(next), '待ったまま');
});

test('送信に失敗した画像は、読み取り中として残らない', async () => {
	FakeWorker.postError = new Error('送信できません');
	const result = await outcome(decodeImageFile('a.png', image));
	assert.ok(result instanceof Error);
	assert.equal(result.message, '送信できません');
	const w = lastWorker();
	terminateWorkerUnlessReadingImage();
	assert.equal(w.terminated, true);
});

test('Worker の失敗が3回続いたら止め、間に応答があれば数え直す', () => {
	const failure = new QrWorkerFailureError();
	let count = 0;
	count = countWorkerFailures(count, failure);
	count = countWorkerFailures(count, failure);
	assert.equal(shouldGiveUpWorker(count), false);

	// 画像側のエラーや読み取りの成功は、Worker が動いている証拠
	assert.equal(countWorkerFailures(count, new Error('壊れたフレーム')), 0);
	assert.equal(countWorkerFailures(count), 0);

	count = countWorkerFailures(count, failure);
	assert.equal(shouldGiveUpWorker(count), true);
});

test('読み取り部品の準備に失敗した Worker は終了し、待っている呼び出しは Worker の失敗として終わる（#1048）', async () => {
	const frameCall = decodeFrame(frame);
	const imageCall = decodeImageFile('a.png', image);
	const w = lastWorker();

	w.emit('message', {
		type: 'error',
		id: w.posted[0].id,
		message: '読み取り部品の準備に失敗しました',
		moduleFailed: true,
	});

	assert.equal(w.terminated, true);
	for (const call of [frameCall, imageCall]) {
		const result = await outcome(call);
		assert.ok(result instanceof QrWorkerFailureError, String(result));
		assert.equal(result.message, WORKER_FAILURE_MESSAGE);
	}
	assert.equal(w.listeners.get('message')?.size, 0);

	// 次の呼び出しは、新しい Worker で読み取る
	const next = decodeFrame(frame);
	const created = lastWorker();
	assert.notEqual(created, w);
	created.emit('message', {
		type: 'result',
		id: created.posted[0].id,
		symbols: [{ text: 'ok' }],
	});
	assert.deepEqual(await outcome(next), [{ text: 'ok' }]);
});

test('読み取り部品の準備の失敗は続いた回数に数え、読めないフレームのエラーでは数えない（#1048）', async () => {
	let count = 0;
	for (let i = 0; i < 2; i++) {
		const call = decodeFrame(frame);
		const w = lastWorker();
		w.emit('message', {
			type: 'error',
			id: w.posted[0].id,
			message: '読み取り部品の準備に失敗しました',
			moduleFailed: true,
		});
		count = countWorkerFailures(count, await outcome(call));
	}
	assert.equal(count, 2);
	assert.equal(shouldGiveUpWorker(count), false);

	// フレームの中身によるエラーは、Worker が動いている証拠なので、Worker を止めず、回数を 0 に戻す
	const unreadable = decodeFrame(frame);
	const w = lastWorker();
	w.emit('message', {
		type: 'error',
		id: w.posted[0].id,
		message: '読み取れません',
	});
	const error = await outcome(unreadable);
	assert.ok(error instanceof Error);
	assert.ok(!(error instanceof QrWorkerFailureError));
	assert.equal(w.terminated, false);
	count = countWorkerFailures(count, error);
	assert.equal(count, 0);

	// 3回続けば止める
	for (let i = 0; i < 3; i++) {
		const call = decodeFrame(frame);
		const failing = lastWorker();
		failing.emit('message', {
			type: 'error',
			id: failing.posted.at(-1)?.id,
			message: '読み取り部品の準備に失敗しました',
			moduleFailed: true,
		});
		count = countWorkerFailures(count, await outcome(call));
	}
	assert.equal(shouldGiveUpWorker(count), true);
});

test('準備に失敗した Worker から2件目の準備失敗が遅れて届いても、作り直した Worker の呼び出しを巻き込まない（#1048・#1061）', async () => {
	const calls = [decodeFrame(frame), decodeImageFile('a.png', image)];
	const old = lastWorker();
	const [firstId, secondId] = old.posted.map(({ id }) => id);
	const moduleFailure = (id: string) => ({
		type: 'error',
		id,
		message: '読み取り部品の準備に失敗しました',
		moduleFailed: true,
	});

	// 1件目の準備失敗で、同じ Worker を待つ呼び出しはどちらも終わり、Worker は使い回さない
	old.emit('message', moduleFailure(firstId));
	for (const call of calls) {
		assert.ok((await outcome(call)) instanceof QrWorkerFailureError);
	}

	const next = decodeFrame(frame);
	const current = lastWorker();
	assert.notEqual(current, old);
	old.emit('message', moduleFailure(secondId));
	assert.equal(current.terminated, false);
	assert.equal(await outcome(Promise.race([next])), '待ったまま');

	// 新しい Worker の呼び出しは、そのまま読み取れる
	current.emit('message', {
		type: 'result',
		id: current.posted[0].id,
		symbols: [{ text: 'ok' }],
	});
	assert.deepEqual(await outcome(next), [{ text: 'ok' }]);
});
