import { WEBP_FALLBACK_NOTICE } from '@/lib/image-canvas';

type FormatFallbackNoticeProps = {
	/** WebP を書き出せず、PNG で保存したかどうか */
	show: boolean;
	'data-testid': string;
};

/**
 * WebP を書き出せないブラウザで、PNG に切り替えて保存したときの知らせ（#1134）。
 * role="status" は中身より先に画面にないと読み上げられないことがあるため、知らせがない間も描画しておく。
 */
export function FormatFallbackNotice({
	show,
	'data-testid': testId,
}: FormatFallbackNoticeProps) {
	return (
		// 空の間は親の space-y の余白を増やさない
		<div role="status" className="empty:absolute" data-testid={testId}>
			{show && (
				<p className="rounded-lg border border-amber-500/50 bg-amber-500/5 p-3 text-sm text-amber-800 dark:text-amber-400">
					{WEBP_FALLBACK_NOTICE}
				</p>
			)}
		</div>
	);
}
