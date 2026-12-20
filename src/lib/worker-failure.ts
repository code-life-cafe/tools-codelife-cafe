// worker-failure.ts — Web Worker の致命的な失敗を待ち受ける小さな共通処理（#880 候補1）
//
// Worker のスクリプト読み込み失敗・未捕捉の例外は Worker オブジェクトの `error`、
// 受け取ったメッセージを復元できない場合は `messageerror` として通知される。
// どちらも `message` しか待っていない呼び出しには届かず、Promise が解決しないまま
// 「処理中」表示が終わらなくなるため、呼び出しごとにこの関数で待ち受けて reject する。

/** Worker が使えなくなったときに利用者へ見せる文言 */
export const WORKER_FAILURE_MESSAGE =
	'処理の準備に失敗しました。ページを再読み込みして、もう一度お試しください。';

type FailureEventSource = Pick<
	EventTarget,
	'addEventListener' | 'removeEventListener'
>;

/**
 * `error` / `messageerror` のどちらかが起きたら `onFailure` を1回だけ呼ぶ。
 * 戻り値の関数で待ち受けを解除する（正常に完了したときに必ず呼ぶ）。
 */
export function onWorkerFailure(
	target: FailureEventSource,
	onFailure: () => void,
): () => void {
	let active = true;
	const stop = () => {
		if (!active) return;
		active = false;
		target.removeEventListener('error', listener);
		target.removeEventListener('messageerror', listener);
	};
	const listener = () => {
		if (!active) return;
		stop();
		onFailure();
	};
	target.addEventListener('error', listener);
	target.addEventListener('messageerror', listener);
	return stop;
}
