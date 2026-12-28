import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	autoRetryAllowed,
	type BadgeFlags,
	decideOnStatus,
	fillOutcome,
	nextRetryRecord,
	type PrecacheStatus,
	parseRetryRecord,
} from '../../src/lib/offline-badge.ts';

const HOUR = 60 * 60 * 1000;

const incomplete: PrecacheStatus = {
	isComplete: false,
	wanted: true,
	filling: false,
};
const idle: BadgeFlags = {
	downloading: false,
	autoTried: false,
	online: true,
	reducedData: false,
	retryAllowed: true,
	watchdogReply: false,
	resumeTried: false,
};

test('#1118: 保存がそろっていれば、ほかの条件によらず「対応済み」', () => {
	for (const flags of [idle, { ...idle, downloading: true, online: false }])
		assert.equal(
			decideOnStatus({ ...incomplete, isComplete: true }, flags),
			'ready',
		);
});

test('#1118: 一括ダウンロードを頼んでいない人には、有効化の案内を出す', () => {
	assert.equal(
		decideOnStatus({ ...incomplete, wanted: false }, idle),
		'available',
	);
});

test('#1118: 頼んだ人の保存が不完全なら、自動で1回だけ取り直す', () => {
	assert.equal(decideOnStatus(incomplete, idle), 'auto-update');
	assert.equal(
		decideOnStatus(incomplete, { ...idle, autoTried: true }),
		'stale',
	);
});

test('#1118: データセーバー・オフライン・失敗のあとの待ち時間のあいだは、自動で取り直さない', () => {
	for (const flags of [
		{ ...idle, reducedData: true },
		{ ...idle, online: false },
		{ ...idle, retryAllowed: false },
	])
		assert.equal(decideOnStatus(incomplete, flags), 'stale');
});

test('#1118: 別のタブが始めたダウンロードには加わる（自動の取り直しの回数には数えない）', () => {
	for (const flags of [
		idle,
		{ ...idle, autoTried: true, reducedData: true, retryAllowed: false },
	])
		assert.equal(
			decideOnStatus({ ...incomplete, filling: true }, flags),
			'join',
		);
	// 頼んだ印がまだ見えていなくても、進行中なら加わる
	assert.equal(
		decideOnStatus({ isComplete: false, wanted: false, filling: true }, idle),
		'join',
	);
});

test('#1118: ダウンロード中は、途中の状態確認で表示を戻さない', () => {
	const downloading = { ...idle, downloading: true };
	assert.equal(decideOnStatus(incomplete, downloading), 'wait');
	assert.equal(
		decideOnStatus({ ...incomplete, filling: true }, downloading),
		'wait',
	);
	// 進み具合が止まって聞き直した答えでも、Service Worker が続けているなら待つ
	assert.equal(
		decideOnStatus(
			{ ...incomplete, filling: true },
			{ ...downloading, watchdogReply: true },
		),
		'wait',
	);
});

test('#1118: ダウンロード中に Service Worker が止められていたら、1回だけ続きを頼み、次は「更新が必要」にする', () => {
	const stalled = { ...idle, downloading: true, watchdogReply: true };
	assert.equal(decideOnStatus(incomplete, stalled), 'resume');
	assert.equal(
		decideOnStatus(incomplete, { ...stalled, resumeTried: true }),
		'stale',
	);
	// 失敗のあとの待ち時間や自動の取り直しの回数は、続きを頼むのを止めない
	assert.equal(
		decideOnStatus(incomplete, {
			...stalled,
			autoTried: true,
			retryAllowed: false,
		}),
		'resume',
	);
});

test('#1118: 失敗のあとの自動の取り直しは、1時間から倍に空け、最長24時間', () => {
	const at = 1_000_000_000_000;
	assert.equal(autoRetryAllowed(null, at), true);
	const waits = [1, 2, 4, 8, 16, 24, 24];
	let record = null as ReturnType<typeof parseRetryRecord>;
	for (const [index, hours] of waits.entries()) {
		record = nextRetryRecord(record, at + index * 100 * HOUR);
		assert.equal(record.failures, index + 1);
		assert.equal(autoRetryAllowed(record, record.at + hours * HOUR - 1), false);
		assert.equal(autoRetryAllowed(record, record.at + hours * HOUR), true);
	}
});

test('#1118: オフラインのあいだの失敗は、失敗の記録に数えない', () => {
	assert.equal(fillOutcome(0, true), 'success');
	assert.equal(fillOutcome(0, false), 'success');
	assert.equal(fillOutcome(3, true), 'failure');
	assert.equal(fillOutcome(-1, true), 'failure');
	assert.equal(fillOutcome(3, false), 'ignore');
});

test('#1118: 同じ失敗を複数のタブが記録しても、1回と数える', () => {
	const first = nextRetryRecord(null, 5_000_000);
	assert.deepEqual(nextRetryRecord(first, 5_000_000 + 59_999), first);
	assert.deepEqual(nextRetryRecord(first, 5_000_000 + 60_000), {
		failures: 2,
		at: 5_060_000,
	});
});

test('#1118: 時計が巻き戻っていたら、待たせ続けない', () => {
	const record = nextRetryRecord(null, 10 * HOUR);
	assert.equal(autoRetryAllowed(record, 10 * HOUR - 1), true);
});

test('#1118: 壊れた記録は、記録なしとして扱う', () => {
	for (const raw of [
		null,
		'',
		'x',
		'null',
		'[]',
		'{"failures":"3","at":1}',
		'{"failures":0,"at":1}',
		'{"failures":1.5,"at":1}',
		'{"failures":1,"at":-1}',
		'{"failures":1}',
		'{"failures":1,"at":null}',
	])
		assert.equal(parseRetryRecord(raw), null, String(raw));
	assert.deepEqual(parseRetryRecord('{"failures":3,"at":42,"x":1}'), {
		failures: 3,
		at: 42,
	});
	// 回数が大きすぎても、待ち時間は24時間で頭打ち
	const huge = parseRetryRecord('{"failures":5000,"at":0}');
	assert.equal(autoRetryAllowed(huge, 24 * HOUR), true);
	assert.equal(autoRetryAllowed(huge, 24 * HOUR - 1), false);
});
