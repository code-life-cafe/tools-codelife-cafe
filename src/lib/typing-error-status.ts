// 入力中に出るエラーを、入力が止まってから1回だけ読み上げるためのタイマー処理（#880 候補9）。
// React に依存させず、DOM なしで単体テストできるようにする。

import {
	cancelReset,
	type ResetHandle,
	scheduleReset,
} from './useCopyFeedback.ts';

/**
 * message を delayMs 後に読み上げ用の文へ反映する。入力のたびに呼び直すと待ち時間が延びる。
 * 読み上げ済みの文と同じ間は中身を変えない（同じ文を読み直させないため）。
 * 違う文になったとき・エラーが消えたときは、古い文をすぐ消す。
 */
export function scheduleAnnouncement(
	handle: ResetHandle,
	message: string,
	update: (next: (announced: string) => string) => void,
	delayMs: number,
): void {
	update((announced) => (announced === message ? announced : ''));
	if (!message) {
		cancelReset(handle);
		return;
	}
	scheduleReset(handle, () => update(() => message), delayMs);
}
