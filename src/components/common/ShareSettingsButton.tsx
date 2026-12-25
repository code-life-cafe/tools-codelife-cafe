import { Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCopyFeedback } from '@/lib/useCopyFeedback';
import { cn } from '@/lib/utils';

interface ShareSettingsButtonProps {
	/** 押した時点の共有URLを返す */
	getShareUrl: () => string;
	size?: 'default' | 'sm';
	className?: string;
	disabled?: boolean;
	iconClassName?: string;
	/** 指定すると文言を span で包まず、ボタン直下に置く */
	bareLabel?: boolean;
	labelClassName?: string;
}

export default function ShareSettingsButton({
	getShareUrl,
	size,
	className,
	disabled,
	iconClassName = 'h-4 w-4',
	bareLabel = false,
	labelClassName,
}: ShareSettingsButtonProps) {
	const { state, copy } = useCopyFeedback();
	const label =
		state === 'failed'
			? 'コピーに失敗しました'
			: state === 'copied'
				? 'コピー完了！'
				: '設定を共有';

	return (
		<Button
			variant="outline"
			size={size}
			onClick={() => void copy(getShareUrl())}
			disabled={disabled}
			className={cn(
				className,
				state === 'failed' && 'text-destructive border-destructive/50',
			)}
		>
			<Share2 className={iconClassName} />
			{bareLabel ? label : <span className={labelClassName}>{label}</span>}
		</Button>
	);
}
