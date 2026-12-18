// useObjectUrl — 表示中の Object URL を1つ保持し、差し替え・アンマウント時に前の URL を解放するフック。
// 画像の選び直しや再実行のたびに大きな Blob がページ離脱まで残らないようにする（Issue #880 候補3）。

import { useCallback, useEffect, useRef, useState } from 'react';
import { createObjectUrlSlot, type ObjectUrlSlot } from '../object-url-slot.ts';

/**
 * @returns [現在の URL, 差し替え関数]。差し替え関数に null を渡すと解放して空にする。
 * URL は呼び出し側が URL.createObjectURL で作って渡す（所有権はこのフックへ移る）。
 */
export function useObjectUrl(): [string | null, (next: string | null) => void] {
	const slotRef = useRef<ObjectUrlSlot | null>(null);
	if (slotRef.current === null) slotRef.current = createObjectUrlSlot();
	const [url, setUrl] = useState<string | null>(null);

	const replace = useCallback((next: string | null) => {
		setUrl(slotRef.current?.replace(next) ?? null);
	}, []);

	useEffect(() => {
		const slot = slotRef.current;
		return () => slot?.dispose();
	}, []);

	return [url, replace];
}
