import { Dialog as DialogPrimitive } from 'radix-ui';
import type { RefObject } from 'react';
import { Button } from '@/components/ui/button';

interface MorseFlashScreenProps {
	open: boolean;
	/** 点滅させる要素。再生側が data-lit を直接書き換える（1回ごとに描画し直さないため） */
	screenRef: RefObject<HTMLDivElement | null>;
	/** 送っている内容とは別に伝えること（ライトの代わりに画面を使う理由など） */
	notice: string;
	onStop: () => void;
	/** 閉じたあとにフォーカスを戻す */
	onClosed: () => void;
}

/** モールス符号を送るために点滅させる全画面。画面のどこを押しても止まる。 */
export function MorseFlashScreen({
	open,
	screenRef,
	notice,
	onStop,
	onClosed,
}: MorseFlashScreenProps) {
	return (
		<DialogPrimitive.Root
			open={open}
			onOpenChange={(next) => {
				if (!next) onStop();
			}}
		>
			<DialogPrimitive.Portal>
				<DialogPrimitive.Content
					data-testid="morse-flash-screen"
					className="fixed inset-0 z-[100] flex flex-col bg-black outline-none"
					onClick={onStop}
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						onClosed();
					}}
				>
					{/* 光る色は白と黒だけにする（赤い点滅は発作を起こしやすい） */}
					<div
						ref={screenRef}
						data-testid="morse-flash-area"
						data-lit="false"
						className="min-h-0 flex-1 bg-black data-[lit=true]:bg-white"
					/>
					<div className="flex flex-col items-center gap-2 bg-neutral-900 p-4 text-center text-white">
						<DialogPrimitive.Title className="text-base font-semibold">
							画面の点滅で送信中
						</DialogPrimitive.Title>
						<DialogPrimitive.Description className="text-sm">
							{notice} 画面のどこかを押すと止まります。
						</DialogPrimitive.Description>
						<Button type="button" variant="secondary" onClick={onStop}>
							点滅を止める
						</Button>
					</div>
				</DialogPrimitive.Content>
			</DialogPrimitive.Portal>
		</DialogPrimitive.Root>
	);
}
