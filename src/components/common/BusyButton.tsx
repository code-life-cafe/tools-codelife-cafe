import type * as React from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type BusyButtonProps = React.ComponentProps<typeof Button> & {
	/** 処理中。押したボタンからフォーカスを奪わないよう、disabled ではなく aria-disabled で無効を伝える */
	busy: boolean;
};

/**
 * 処理中に自分自身を無効にするボタン。
 * disabled 属性を付けるとフォーカスが body へ落ちるため、処理中は aria-disabled で無効を伝え、
 * クリック・Enter・Space を無視する（#884）。処理中以外の無効理由は従来どおり disabled で渡す。
 */
export function BusyButton({
	busy,
	onClick,
	className,
	...props
}: BusyButtonProps) {
	return (
		<Button
			{...props}
			aria-disabled={busy || undefined}
			aria-busy={busy || undefined}
			className={cn(
				'aria-disabled:pointer-events-none aria-disabled:opacity-50',
				className,
			)}
			onClick={(e) => {
				if (busy) {
					e.preventDefault();
					return;
				}
				onClick?.(e);
			}}
		/>
	);
}
