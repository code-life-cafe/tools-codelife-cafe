import { Trash2, Wand2 } from 'lucide-react';
import { useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import CopyButton from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import {
	analyzeMojibake,
	MAX_MOJIBAKE_INPUT_LENGTH,
	MOJIBAKE_REASON_MESSAGES,
} from '@/lib/tools/mojibake';
import { mojibakeMcpTool } from '@/lib/tools/mojibake.mcp';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

const WEBMCP_TOOLS = [generateWebMcpDescriptor(mojibakeMcpTool)];

/** 「こんにちは、世界」を UTF-8 で保存し、Shift_JIS として読んだときの表示。 */
const SAMPLE_TEXT = '縺薙ｓ縺ｫ縺｡縺ｯ縲∽ｸ也阜';

/**
 * 文字化け解読。入力したテキストは保存も送信もしない（設定の保存対象もない）。
 */
export default function Mojibake() {
	const id = useId();
	const { trackRunDebounced } = useToolAnalytics('mojibake');
	const [input, setInput] = useState('');
	const deferredInput = useDeferredValue(input);
	const result = useMemo(() => analyzeMojibake(deferredInput), [deferredInput]);

	useEffect(() => {
		return provideToolsFromFactory(WEBMCP_TOOLS);
	}, []);

	useEffect(() => {
		if (deferredInput.trim()) {
			trackRunDebounced();
		}
	}, [deferredInput, trackRunDebounced]);

	const inputId = `${id}-input`;
	const helpId = `${id}-help`;
	const errorId = `${id}-error`;
	const tooLong = result.reasons.includes('too-long');
	const hasInput = deferredInput.trim() !== '';
	const { candidates } = result;
	const notes = result.reasons.filter(
		(reason) => reason !== 'empty' && reason !== 'too-long',
	);

	let summary = '';
	if (hasInput && !tooLong) {
		summary =
			candidates.length > 0
				? `復元の候補が${candidates.length}件見つかりました。日本語として自然な順に並べています。`
				: '復元の候補は見つかりませんでした。';
	}

	return (
		<div className="space-y-6">
			<div>
				<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
					<Label htmlFor={inputId} className="text-sm font-medium">
						文字化けしたテキスト
					</Label>
					<div className="flex gap-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => setInput(SAMPLE_TEXT)}
						>
							<Wand2 className="mr-1 h-4 w-4" />
							サンプルを入力
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => setInput('')}
							disabled={!input}
						>
							<Trash2 className="mr-1 h-4 w-4" />
							クリア
						</Button>
					</div>
				</div>
				<Textarea
					id={inputId}
					value={input}
					onChange={(e) => setInput(e.target.value)}
					placeholder={`例: ${SAMPLE_TEXT}`}
					aria-describedby={tooLong ? `${helpId} ${errorId}` : helpId}
					aria-invalid={tooLong || undefined}
					className="min-h-[160px] rounded-xl font-mono-tool focus:ring-2 focus:ring-primary"
				/>
				<p id={helpId} className="mt-2 text-sm text-muted-foreground">
					文字化けした文字をそのまま貼り付けてください（
					{input.length.toLocaleString('ja-JP')} /{' '}
					{MAX_MOJIBAKE_INPUT_LENGTH.toLocaleString('ja-JP')}
					文字）。入力したテキストは保存も送信もしません。
				</p>
				{tooLong && (
					<p
						id={errorId}
						role="alert"
						className="mt-2 text-sm font-medium text-destructive"
					>
						{MOJIBAKE_REASON_MESSAGES['too-long']}
					</p>
				)}
			</div>

			<section aria-labelledby={`${id}-result`} className="space-y-4">
				<h2 id={`${id}-result`} className="text-base font-semibold">
					復元の候補
				</h2>
				<p aria-live="polite" className="text-sm text-muted-foreground">
					{summary ||
						(tooLong
							? ''
							: 'テキストを貼り付けると、ここに候補が表示されます。')}
				</p>

				{candidates.length > 0 && (
					<ol className="space-y-4">
						{candidates.map((candidate, index) => {
							const number = index + 1;
							const outputId = `${id}-candidate-${number}`;
							return (
								<li
									key={candidate.id}
									className="space-y-2 rounded-xl border border-border p-4"
								>
									<div className="flex flex-wrap items-start justify-between gap-2">
										<div className="min-w-0 space-y-1">
											<h3 className="text-sm font-semibold">
												<label htmlFor={outputId}>候補{number}</label>
												<span
													className={`ml-2 inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${
														candidate.lostCount === 0
															? 'border-safety/50 text-foreground'
															: 'border-border text-muted-foreground'
													}`}
												>
													{candidate.lostCount === 0
														? '欠けなし'
														: `${candidate.lostCount}か所は復元できません`}
												</span>
											</h3>
											<p className="break-words text-sm text-muted-foreground">
												{candidate.description}
											</p>
										</div>
										<CopyButton
											text={candidate.text}
											label={`候補${number}をコピー`}
										/>
									</div>
									<Textarea
										id={outputId}
										value={candidate.text}
										readOnly
										className="min-h-[96px] rounded-xl bg-muted/50 font-mono-tool"
									/>
								</li>
							);
						})}
					</ol>
				)}

				{notes.length > 0 && (
					<ul className="space-y-2 rounded-xl border border-border bg-muted/30 p-4 text-sm">
						{notes.map((reason) => (
							<li key={reason} data-reason={reason}>
								{MOJIBAKE_REASON_MESSAGES[reason]}
							</li>
						))}
					</ul>
				)}
			</section>
		</div>
	);
}
