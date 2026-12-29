// オフライン保存のバッジ（OfflineBadge）の判断。React から切り離して、単体で確かめられるようにする。

/** Service Worker が答える保存の状態（PRECACHE_STATUS_RESULT）のうち、判断に使うもの */
export type PrecacheStatus = {
	/** 保存対象がすべてキャッシュにある */
	isComplete: boolean;
	/** 利用者が一括ダウンロードを頼んだことがある */
	wanted: boolean;
	/** 一括ダウンロードが進行中（別のタブが始めたものを含む） */
	filling: boolean;
};

export type BadgeFlags = {
	/** このページがダウンロードを頼んでいて、完了の知らせを待っている */
	downloading: boolean;
	/** このページの読み込みで、自動の取り直しを既に試した */
	autoTried: boolean;
	online: boolean;
	/** データセーバーが有効 */
	reducedData: boolean;
	/** 前の失敗からの待ち時間が過ぎている */
	retryAllowed: boolean;
	/** 進み具合が止まったために聞き直した問い合わせへの答え */
	watchdogReply: boolean;
	/** このページの読み込みで、止まったダウンロードの続きを既に頼んだ */
	resumeTried: boolean;
};

export type BadgeAction =
	/** 「オフライン対応済み」 */
	| 'ready'
	/** 進行中のダウンロードの完了を待つ */
	| 'wait'
	/** 別のタブが始めたダウンロードに加わる */
	| 'join'
	/** 「オフラインモードを有効化」 */
	| 'available'
	/** 足りない分を自動で取り直す */
	| 'auto-update'
	/** 止まったダウンロードの続きを頼む */
	| 'resume'
	/** 「オフライン保存の更新が必要」 */
	| 'stale';

export function decideOnStatus(
	status: PrecacheStatus,
	flags: BadgeFlags,
): BadgeAction {
	if (status.isComplete) return 'ready';
	if (flags.downloading) {
		// 進み具合が届かないので聞き直したら、Service Worker はもう取得していなかった
		// （ブラウザに止められて、起こし直された）。完了の知らせは来ない。
		if (flags.watchdogReply && !status.filling)
			return flags.resumeTried ? 'stale' : 'resume';
		return 'wait';
	}
	if (status.filling) return 'join';
	if (!status.wanted) return 'available';
	if (
		!flags.autoTried &&
		flags.online &&
		!flags.reducedData &&
		flags.retryAllowed
	)
		return 'auto-update';
	return 'stale';
}

// 取り直しが失敗し続ける端末（容量不足、特定のファイルの配信エラー）で、ページを開くたびに
// 取り直さないよう、失敗の回数と時刻を覚えて間隔を空ける。覚えるのはこの2つの数だけ。
export const AUTO_RETRY_KEY = 'offline_auto_retry';

export type RetryRecord = { failures: number; at: number };

const HOUR = 60 * 60 * 1000;
const MAX_WAIT = 24 * HOUR;
/** 同じ失敗を複数のタブが記録しても、1回と数えるための幅 */
const SAME_FAILURE_WINDOW = 60 * 1000;

/**
 * 一括ダウンロードの完了の知らせを、失敗の記録にどう反映するか。
 * オフラインのあいだの失敗は、端末や配信の問題ではないので数えない（通信が戻ったら取り直す）。
 */
export function fillOutcome(
	failed: number,
	online: boolean,
): 'success' | 'failure' | 'ignore' {
	if (failed === 0) return 'success';
	return online ? 'failure' : 'ignore';
}

export function parseRetryRecord(raw: string | null): RetryRecord | null {
	if (!raw) return null;
	try {
		const value: unknown = JSON.parse(raw);
		if (typeof value !== 'object' || value === null) return null;
		const { failures, at } = value as Record<string, unknown>;
		if (
			typeof failures !== 'number' ||
			!Number.isInteger(failures) ||
			failures < 1 ||
			typeof at !== 'number' ||
			!Number.isFinite(at) ||
			at < 0
		)
			return null;
		return { failures, at };
	} catch {
		return null;
	}
}

export function nextRetryRecord(
	previous: RetryRecord | null,
	now: number,
): RetryRecord {
	if (!previous) return { failures: 1, at: now };
	const since = now - previous.at;
	if (since >= 0 && since < SAME_FAILURE_WINDOW) return previous;
	return { failures: previous.failures + 1, at: now };
}

export function autoRetryAllowed(
	record: RetryRecord | null,
	now: number,
): boolean {
	if (!record) return true;
	// 時計が巻き戻っていたら、待たせ続けない
	if (now < record.at) return true;
	// 2 のべき乗が大きくなりすぎないよう、回数を先に頭打ちにする（2^5 時間 > 24時間）
	const wait = Math.min(HOUR * 2 ** Math.min(record.failures - 1, 5), MAX_WAIT);
	return now - record.at >= wait;
}
