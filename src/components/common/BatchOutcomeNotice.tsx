import { AlertTriangle, CheckCircle2, CircleSlash } from 'lucide-react';
import type { ReactNode } from 'react';
import type {
	BatchCompletion,
	BatchOutcome,
} from '@/lib/hooks/useBatchProcessing';
import { cn } from '@/lib/utils';

type BatchOutcomeNoticeProps = {
	outcome: BatchOutcome | null;
	/** 失敗があったときの文の頭（例: 変換完了） */
	failureLabel?: string;
	/** 全件成功したときの文 */
	successText: (completion: BatchCompletion) => string;
	/** 一部が失敗したときに、成功分の扱いを続ける文 */
	partialText?: (completion: BatchCompletion) => string;
	/** 成功が1件以上あるときの補足 */
	detail?: string;
	/** キャンセル後に行ごとに保存できる件数。行ごとの保存がないツールは null */
	savableCount: number | null;
	'data-testid': string;
};

function cancelledText(savableCount: number | null): string {
	if (savableCount === null) {
		return 'キャンセルしました。この回の画像は保存されていません。';
	}
	return savableCount > 0
		? `キャンセルしました。処理が終わった${savableCount}件は保存できます。`
		: 'キャンセルしました。処理が終わった画像はありません。';
}

/**
 * 一括処理の完了・キャンセルの知らせ。
 * role="status" は中身より先に画面にないと読み上げられないことがあるため、知らせがない間も描画しておく。
 */
export function BatchOutcomeNotice({
	outcome,
	failureLabel = '処理完了',
	successText,
	partialText,
	detail,
	savableCount,
	'data-testid': testId,
}: BatchOutcomeNoticeProps) {
	let notice: ReactNode = null;
	if (outcome?.kind === 'cancelled') {
		notice = (
			<div
				className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm"
				data-testid="batch-cancelled"
			>
				<CircleSlash className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
				<p className="font-medium text-foreground">
					{cancelledText(savableCount)}
				</p>
			</div>
		);
	} else if (outcome) {
		const { done, failed, total } = outcome;
		const Icon = done > 0 ? CheckCircle2 : AlertTriangle;
		notice = (
			<div
				className={cn(
					'flex items-start gap-2 rounded-lg border p-3 text-sm',
					done > 0
						? 'border-safety/30 bg-safety/10 text-[#047857] dark:text-safety'
						: 'border-destructive/50 bg-destructive/5 text-destructive',
				)}
				data-testid={testId}
			>
				<Icon className="mt-0.5 h-4 w-4 shrink-0" />
				<div>
					<p className="font-medium text-foreground">
						{failed > 0
							? `${failureLabel}: ${total}件中${done}件が完了、${failed}件はエラーでした。${done > 0 ? (partialText?.(outcome) ?? '') : ''}`
							: successText(outcome)}
					</p>
					{detail && done > 0 && (
						<p className="mt-1 text-xs text-muted-foreground">{detail}</p>
					)}
				</div>
			</div>
		);
	}

	return (
		// 空の間は親の space-y の余白を増やさない
		<div role="status" className="empty:absolute">
			{notice}
		</div>
	);
}
