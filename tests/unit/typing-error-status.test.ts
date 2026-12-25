import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { scheduleAnnouncement } from '../../src/lib/typing-error-status.ts';
import {
	cancelReset,
	type ResetHandle,
} from '../../src/lib/useCopyFeedback.ts';

function setup(t: TestContext) {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const handle: ResetHandle = { current: null };
	const history: string[] = [];
	let announced = '';
	return {
		handle,
		history,
		get announced() {
			return announced;
		},
		type(message: string) {
			scheduleAnnouncement(
				handle,
				message,
				(next) => {
					const value = next(announced);
					if (value !== announced) history.push(value);
					announced = value;
				},
				1000,
			);
		},
	};
}

test('入力が止まって1000ms経つまで読み上げない。打鍵のたびに待ち直す', (t) => {
	const s = setup(t);
	s.type('エラー');
	t.mock.timers.tick(999);
	assert.strictEqual(s.announced, '');
	s.type('エラー');
	t.mock.timers.tick(999);
	assert.strictEqual(s.announced, '');
	t.mock.timers.tick(1);
	assert.strictEqual(s.announced, 'エラー');
});

test('読み上げ済みと同じエラーが続く間は、中身を変えない', (t) => {
	const s = setup(t);
	s.type('エラー');
	t.mock.timers.tick(1000);
	s.type('エラー');
	s.type('エラー');
	t.mock.timers.tick(1000);
	assert.deepEqual(s.history, ['エラー']);
});

test('違うエラーになったら古い文はすぐ消し、止まってから新しい文を入れる', (t) => {
	const s = setup(t);
	s.type('1文字目が不正');
	t.mock.timers.tick(1000);
	s.type('2文字目が不正');
	assert.strictEqual(s.announced, '');
	t.mock.timers.tick(1000);
	assert.strictEqual(s.announced, '2文字目が不正');
});

test('エラーが消えたらすぐ空にし、待っていた読み上げも取り消す', (t) => {
	const s = setup(t);
	s.type('エラー');
	t.mock.timers.tick(1000);
	s.type('');
	assert.strictEqual(s.announced, '');
	s.type('エラー');
	s.type('');
	t.mock.timers.tick(5000);
	assert.strictEqual(s.announced, '');
	assert.strictEqual(s.handle.current, null);
});

test('アンマウント（タイマー解除）後は何も入れない', (t) => {
	const s = setup(t);
	s.type('エラー');
	cancelReset(s.handle);
	t.mock.timers.tick(5000);
	assert.strictEqual(s.announced, '');
});
