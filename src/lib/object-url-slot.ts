/**
 * 表示中の Object URL を1つだけ保持し、差し替え・破棄のたびに前の URL を解放する入れ物。
 * React 非依存（useObjectUrl が包む）。Issue #880 候補3。
 */
export type ObjectUrlSlot = {
	/** 現在保持している URL（なければ null） */
	readonly current: string | null;
	/** URL を差し替える。前の URL は解放する（同じ URL の再設定では解放しない）。 */
	replace: (next: string | null) => string | null;
	/** 保持している URL を解放して空にする。 */
	dispose: () => void;
};

export function createObjectUrlSlot(
	revoke: (url: string) => void = (url) => URL.revokeObjectURL(url),
): ObjectUrlSlot {
	let current: string | null = null;
	return {
		get current() {
			return current;
		},
		replace(next) {
			if (current !== null && current !== next) revoke(current);
			current = next;
			return next;
		},
		dispose() {
			if (current !== null) revoke(current);
			current = null;
		},
	};
}
