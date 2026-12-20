import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	onWorkerFailure,
	WORKER_FAILURE_MESSAGE,
} from '../../src/lib/worker-failure.ts';

describe('onWorkerFailure', () => {
	it('error で1回だけ呼ばれる', () => {
		const target = new EventTarget();
		let count = 0;
		onWorkerFailure(target, () => {
			count++;
		});
		target.dispatchEvent(new Event('error'));
		target.dispatchEvent(new Event('error'));
		assert.equal(count, 1);
	});

	it('messageerror でも呼ばれ、その後の error では呼ばれない', () => {
		const target = new EventTarget();
		let count = 0;
		onWorkerFailure(target, () => {
			count++;
		});
		target.dispatchEvent(new Event('messageerror'));
		target.dispatchEvent(new Event('error'));
		assert.equal(count, 1);
	});

	it('解除後は error / messageerror で呼ばれない', () => {
		const target = new EventTarget();
		let count = 0;
		const stop = onWorkerFailure(target, () => {
			count++;
		});
		stop();
		stop(); // 2回呼んでも問題ない
		target.dispatchEvent(new Event('error'));
		target.dispatchEvent(new Event('messageerror'));
		assert.equal(count, 0);
	});

	it('message では呼ばれない', () => {
		const target = new EventTarget();
		let count = 0;
		onWorkerFailure(target, () => {
			count++;
		});
		target.dispatchEvent(new Event('message'));
		assert.equal(count, 0);
	});

	it('利用者向けの文言は日本語で、再読み込みを案内する', () => {
		assert.match(WORKER_FAILURE_MESSAGE, /再読み込み/);
	});
});
