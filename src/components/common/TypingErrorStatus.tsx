import { useEffect, useRef, useState } from 'react';
import { scheduleAnnouncement } from '@/lib/typing-error-status';
import { cancelReset, type ResetHandle } from '@/lib/useCopyFeedback';

const ANNOUNCE_DELAY_MS = 1000;

type TypingErrorStatusProps = {
	/** 目に見えるエラーと同じ内容。エラーがなければ null か空文字 */
	message: string | null | undefined;
	/** 入力のたびに変わる値。同じエラーが続いても、入力中は読み上げを待たせる */
	resetKey: unknown;
};

/**
 * 入力中に更新されるエラーの読み上げ専用の領域。画面には出ない。
 * あとから挿入した live region は読み上げられないことがあるため、常に描画しておく。
 */
export function TypingErrorStatus({
	message,
	resetKey,
}: TypingErrorStatusProps) {
	const [announced, setAnnounced] = useState('');
	const handleRef = useRef<ResetHandle>({ current: null });

	useEffect(() => {
		void resetKey;
		scheduleAnnouncement(
			handleRef.current,
			message ?? '',
			setAnnounced,
			ANNOUNCE_DELAY_MS,
		);
	}, [message, resetKey]);

	useEffect(() => {
		const handle = handleRef.current;
		return () => cancelReset(handle);
	}, []);

	return (
		<div
			role="status"
			aria-live="polite"
			aria-atomic="true"
			className="sr-only"
		>
			{announced}
		</div>
	);
}
