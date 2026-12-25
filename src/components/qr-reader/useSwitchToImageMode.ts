import { useCallback, useRef } from 'react';
import { flushSync } from 'react-dom';
import type { ScanMode } from '@/components/qr-reader/ModeTabs';

/**
 * カメラの画面から画像の読み取りへ切り替える。
 * 切り替えで消えるボタンにフォーカスがあったときは、画像を選ぶ欄へ移す。
 * 移さないとフォーカスがページの先頭へ戻り、キーボードで続きを操作できない。
 */
export function useSwitchToImageMode(setMode: (mode: ScanMode) => void) {
	const dropzoneRef = useRef<HTMLButtonElement>(null);

	const switchToImageMode = useCallback(() => {
		const focused = document.activeElement;
		flushSync(() => setMode('image'));
		if (focused && !focused.isConnected) dropzoneRef.current?.focus();
	}, [setMode]);

	return { dropzoneRef, switchToImageMode };
}
