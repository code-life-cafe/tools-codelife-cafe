import { Loader2 } from 'lucide-react';
import { type RefObject, useLayoutEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import type { BatchProgress } from '@/lib/hooks/useBatchProcessing';

type BatchProgressBarProps = {
	/** 件数の前に付ける文言（例: 圧縮中…） */
	label: string;
	progress: BatchProgress;
	onCancel: () => void;
	/** キャンセルボタンが消えるときにフォーカスを移す先（処理を開始するボタン） */
	returnFocusRef: RefObject<HTMLElement | null>;
};

/** 一括処理の進み具合とキャンセルボタン。処理中だけ描画する */
export function BatchProgressBar({
	label,
	progress,
	onCancel,
	returnFocusRef,
}: BatchProgressBarProps) {
	const { done, total } = progress;
	const cancelRef = useRef<HTMLButtonElement>(null);

	// 押したときも、フォーカス中に処理が終わったときも、ボタンごと消えてフォーカスが body へ落ちるのを防ぐ（#884）
	useLayoutEffect(() => {
		const cancelButton = cancelRef.current;
		return () => {
			if (cancelButton && document.activeElement === cancelButton) {
				returnFocusRef.current?.focus();
			}
		};
	}, [returnFocusRef]);

	return (
		<div className="space-y-2">
			<div className="flex items-center gap-2 text-sm text-muted-foreground">
				<Loader2 className="h-4 w-4 animate-spin text-primary" />
				<span aria-live="polite">
					{label} {done} / {total}
				</span>
				<Button
					ref={cancelRef}
					type="button"
					variant="ghost"
					size="sm"
					className="ml-auto"
					onClick={onCancel}
				>
					キャンセル
				</Button>
			</div>
			<div
				className="h-2 w-full overflow-hidden rounded-full bg-muted"
				role="progressbar"
				aria-label="処理の進み具合"
				aria-valuenow={done}
				aria-valuemin={0}
				aria-valuemax={total}
			>
				<div
					className="h-full rounded-full bg-primary transition-all duration-200"
					style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }}
				/>
			</div>
		</div>
	);
}
