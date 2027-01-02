import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { SolveResult } from '@/lib/tools/cipher-solve';

interface SolvePanelProps {
	result: SolveResult;
	selectedKey: string | null;
	onSelect: (key: string) => void;
}

/** 最初に見せる候補の数。残りはボタンで開く */
const INITIAL_COUNT = 10;

function describeResult(result: SolveResult): string {
	if (result.candidates.length === 0) {
		return '戻せる候補がありません。漢字だけの文や、対応していない方式の可能性があります。';
	}
	if (result.inputLooksPlain) {
		return '入力した文は、そのままでも読めるようです。暗号だとしたら、下の候補を見比べてください。';
	}
	if (result.confident) {
		return `「${result.candidates[0].label}」が有力です（推測）。違うときは、ほかの候補も見比べてください。`;
	}
	return 'はっきり読めそうな候補はありません。下の候補を見比べてください。短い文ほど順番は外れやすくなります。';
}

export function SolvePanel({ result, selectedKey, onSelect }: SolvePanelProps) {
	// 「残りを表示」は、開いたときの結果にだけ効かせる（入力が変わったら閉じる）
	const [expandedResult, setExpandedResult] = useState<SolveResult | null>(
		null,
	);
	const { candidates, skipped, confident } = result;
	const expanded = expandedResult === result;
	const shown = expanded ? candidates : candidates.slice(0, INITIAL_COUNT);
	const restCount = candidates.length - INITIAL_COUNT;

	return (
		<section
			aria-labelledby="cipher-solve-heading"
			data-testid="cipher-solve"
			className="w-full rounded-md border bg-card p-4 shadow-sm"
		>
			<h2 id="cipher-solve-heading" className="font-medium">
				読めそうな順の候補（推測）
			</h2>
			<p
				role="status"
				data-testid="cipher-solve-status"
				className="mt-2 text-sm"
			>
				{describeResult(result)}
			</p>
			{candidates.length > 0 && (
				<ol
					aria-label="復号の候補"
					className="mt-3 max-h-[440px] space-y-1 overflow-y-auto p-1"
				>
					{shown.map((candidate, index) => {
						const selected = candidate.key === selectedKey;
						return (
							<li key={candidate.key}>
								<button
									type="button"
									aria-pressed={selected}
									onClick={() => onSelect(candidate.key)}
									className={`flex w-full flex-wrap items-baseline gap-x-4 gap-y-1 rounded-sm border px-3 py-2 text-left text-sm transition-colors ${
										selected
											? 'border-primary/20 bg-primary/10 font-medium'
											: 'border-transparent hover:bg-muted'
									}`}
								>
									<span className="w-full shrink-0 text-muted-foreground sm:w-56">
										{candidate.label}
									</span>
									<span className="min-w-0 flex-1 truncate font-mono">
										{candidate.preview}
									</span>
									{confident && index === 0 && (
										<span className="rounded bg-primary/10 px-2 text-primary">
											推測: 有力
										</span>
									)}
								</button>
							</li>
						);
					})}
				</ol>
			)}
			{!expanded && restCount > 0 && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="mt-3"
					onClick={() => setExpandedResult(result)}
				>
					残りの{restCount}件も表示
				</Button>
			)}
			{skipped.length > 0 && (
				<p
					className="mt-3 text-sm text-muted-foreground"
					data-testid="cipher-solve-skipped"
				>
					試さなかった方式:{' '}
					{skipped.map((s) => `${s.label}（${s.reason}）`).join('、')}
				</p>
			)}
		</section>
	);
}
