import { useEffect } from 'react';

/**
 * 共有URL（?settings=）で開かれたことを計測する。
 * クエリ以外の形（URLのフラグメントなど）も共有URLとみなすツールは openedFromShare で伝える。
 */
export function useSharedUrlOpenTracking(
	trackSharedUrlOpen: () => void,
	openedFromShare = false,
) {
	useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		if (params.has('settings') || openedFromShare) {
			trackSharedUrlOpen();
		}
	}, [trackSharedUrlOpen, openedFromShare]);
}
