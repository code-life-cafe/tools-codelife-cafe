import { AlertTriangle, Info, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import CopyButton from '@/components/common/CopyButton';
import { TypingErrorStatus } from '@/components/common/TypingErrorStatus';
import CronImportPanel from '@/components/tools/CronImportPanel';
import CronWizardPanel from '@/components/tools/CronWizardPanel';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from '@/components/ui/table';
import { copyText } from '@/lib/clipboard';
import { useHydrated } from '@/lib/hooks/useHydrated';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import { getSupportedTimeZones } from '@/lib/time-zones';
import {
	CronParseError,
	type CronSchedule,
	describeCronJapanese,
	encodeCronShareFragment,
	generateCronFromJapanese,
	getNextRunTimes,
	lintCronSchedule,
	parseCronExpression,
	readCronSharedExpression,
	toAwsEventBridgeCron,
	toCrontabLine,
	toGithubActionsSchedule,
	toSystemdOnCalendar,
} from '@/lib/tools/cron-checker';
import { isValidTimeZone } from '@/lib/tools/unix-time';
import { COPY_FAILED_BUTTON_CLASS } from '@/lib/useCopyFeedback';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { cronCheckerTool } from '@/lib/webmcp/tools/cron-checker.webmcp';

/** cron-checker.astro のスクリプトが、共有URLの式を取り出したときに出す知らせ */
const CRON_SHARED_EXPRESSION_EVENT = 'cron-shared-expression';

declare global {
	interface Window {
		/** 共有URLの # より後ろから取り出した式（cron-checker.astro が入れ、CronChecker が受け取って消す） */
		__cronSharedExpression?: string;
	}
}

const PRESETS: { label: string; expr: string }[] = [
	{ label: '毎分', expr: '* * * * *' },
	{ label: '毎時0分', expr: '0 * * * *' },
	{ label: '毎日0時', expr: '0 0 * * *' },
	{ label: '平日9時', expr: '0 9 * * 1-5' },
	{ label: '毎月1日0時', expr: '0 0 1 * *' },
	{ label: '5秒おき', expr: '*/5 * * * * *' },
];

const NEXT_RUN_COUNT = 10;
/** 次回実行日時を計算するまで（ページのHTMLと、それに合わせる最初の描画）の行。列の幅が変わらないよう、日時と同じ形にする */
const PENDING_RUNS: null[] = Array(NEXT_RUN_COUNT).fill(null);
const PENDING_RUN_TEXT = '----/--/--(－) --:--:--';

const TIMEZONES: string[] = getSupportedTimeZones();

interface Settings {
	extraTimeZone: string;
}

function formatInZone(date: Date | null, timeZone: string): string {
	if (!date) return PENDING_RUN_TEXT;
	try {
		const formatter = new Intl.DateTimeFormat('ja-JP', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			weekday: 'short',
			hourCycle: 'h23',
		});
		return formatter.format(date);
	} catch {
		const fallbackFormatter = new Intl.DateTimeFormat('ja-JP', {
			timeZone: 'Asia/Tokyo',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			weekday: 'short',
			hourCycle: 'h23',
		});
		return fallbackFormatter.format(date);
	}
}

function severityBadgeVariant(
	severity: 'error' | 'warn' | 'info',
): 'destructive' | 'secondary' | 'outline' {
	if (severity === 'error') return 'destructive';
	if (severity === 'warn') return 'secondary';
	return 'outline';
}

export default function CronChecker() {
	const { trackRunDebounced, markRunInteraction } = useToolAnalytics(
		'cron-checker',
		{
			requireInteractionForAutoRun: true,
		},
	);
	const [settings, updateSettings] = useToolSettings<Settings>(
		'cron-checker',
		{
			extraTimeZone: 'UTC',
		},
		(val: unknown, defaults: Settings) => {
			if (!val || typeof val !== 'object') return { ...defaults };
			const rawTz = (val as Record<string, unknown>).extraTimeZone;
			return {
				extraTimeZone:
					typeof rawTz === 'string' && isValidTimeZone(rawTz)
						? rawTz
						: defaults.extraTimeZone,
			};
		},
	);

	const [input, setInput] = useState('0 9 * * 1');
	const [jaInput, setJaInput] = useState('');
	const [shareCopied, setShareCopied] = useState(false);
	const [shareCopyFailed, setShareCopyFailed] = useState(false);

	// --- WebMCP Tool Registration ---
	useEffect(() => {
		return provideToolsFromFactory([cronCheckerTool]);
	}, []);

	useEffect(() => {
		// 共有URLの式（# より後ろ）は、cron-checker.astro のスクリプトが読み込みの途中で取り出して
		// アドレスバーから消し、ここへ渡す。
		const takeShared = () => {
			const shared = window.__cronSharedExpression;
			window.__cronSharedExpression = undefined;
			if (shared) setInput(shared);
			return Boolean(shared);
		};
		// 開いたときだけ、以前の形（?expr=）の共有URLも同じ式で開く。
		// あとから # が変わったとき（「本文へスキップ」など）に、クエリの式で入力を上書きしない
		if (!takeShared()) {
			const legacy = readCronSharedExpression(
				window.location.hash,
				window.location.search,
			);
			if (legacy) setInput(legacy);
		}
		window.addEventListener(CRON_SHARED_EXPRESSION_EVENT, takeShared);
		return () =>
			window.removeEventListener(CRON_SHARED_EXPRESSION_EVENT, takeShared);
	}, []);

	const parseResult = useMemo(():
		| { schedule: CronSchedule }
		| { error: string } => {
		try {
			return { schedule: parseCronExpression(input) };
		} catch (e) {
			return {
				error:
					e instanceof CronParseError
						? e.message
						: 'cron式を解釈できませんでした',
			};
		}
	}, [input]);

	const schedule = 'schedule' in parseResult ? parseResult.schedule : null;

	const description = useMemo(
		() => (schedule ? describeCronJapanese(schedule) : null),
		[schedule],
	);

	const lintIssues = useMemo(
		() => (schedule ? lintCronSchedule(schedule) : []),
		[schedule],
	);

	const hydrated = useHydrated();
	const nextRuns = useMemo(() => {
		if (!schedule) return [];
		if (!hydrated) return PENDING_RUNS;
		try {
			return getNextRunTimes(schedule, {
				count: NEXT_RUN_COUNT,
				timeZone: 'Asia/Tokyo',
			});
		} catch {
			return [];
		}
	}, [schedule, hydrated]);

	const scheduleRaw = schedule?.raw;
	useEffect(() => {
		if (!scheduleRaw) return;
		// キーストロークごとの計上を避けるため、入力が落ち着いてから計測する（フック側で500msデバウンス）
		trackRunDebounced();
	}, [scheduleRaw, trackRunDebounced]);

	const crontabCopy = schedule ? toCrontabLine(schedule) : null;
	const githubCopy = schedule ? toGithubActionsSchedule(schedule) : null;
	const awsCopy = schedule ? toAwsEventBridgeCron(schedule) : null;
	const systemdCopy = schedule ? toSystemdOnCalendar(schedule) : null;
	const unavailableFormats = [githubCopy, awsCopy]
		.flatMap((copy) => (copy?.warning && !copy.value ? [copy.warning] : []))
		.join(' ');

	const reverseResult = useMemo(() => {
		if (jaInput.trim() === '') return null;
		return generateCronFromJapanese(jaInput);
	}, [jaInput]);

	const handleCopyShare = async () => {
		if (!schedule) return;
		const url = new URL(window.location.href);
		// 以前の形（?expr=）で開いたページから作っても、式をクエリに残さない
		url.searchParams.delete('expr');
		url.hash = encodeCronShareFragment(schedule.raw);
		const ok = await copyText(url.toString());
		if (ok) {
			setShareCopyFailed(false);
			setShareCopied(true);
			setTimeout(() => setShareCopied(false), 2000);
		} else {
			setShareCopied(false);
			setShareCopyFailed(true);
			setTimeout(() => setShareCopyFailed(false), 2000);
		}
	};

	return (
		<div
			className="space-y-6"
			onPointerDownCapture={markRunInteraction}
			onKeyDownCapture={markRunInteraction}
			onInputCapture={markRunInteraction}
		>
			<TypingErrorStatus message={unavailableFormats} resetKey={input} />
			<div>
				<Label
					htmlFor="cron-checker-input"
					className="text-sm font-medium mb-2 block"
				>
					cron式
				</Label>
				<Input
					id="cron-checker-input"
					aria-describedby="cron-input-timezone"
					value={input}
					onChange={(e) => setInput(e.target.value)}
					placeholder="例: 0 9 * * 1（標準5フィールド）または */5 * * * * *（秒付き6フィールド）"
					className="rounded-xl font-mono focus:ring-2 focus:ring-primary"
					autoComplete="off"
					spellCheck={false}
				/>
				<p
					id="cron-input-timezone"
					className="mt-2 text-xs text-muted-foreground"
				>
					入力タイムゾーン: Asia/Tokyo（JST）
				</p>
				<fieldset className="mt-2 flex flex-wrap gap-2" aria-label="プリセット">
					{PRESETS.map((p) => (
						<button
							key={p.label}
							type="button"
							onClick={() => setInput(p.expr)}
							className="rounded-full border px-3 py-1 text-xs text-muted-foreground hover:bg-muted transition-colors"
						>
							{p.label}
						</button>
					))}
				</fieldset>
			</div>

			{'error' in parseResult && (
				<Alert variant="destructive" role="alert">
					<AlertTriangle className="h-4 w-4" aria-hidden="true" />
					<AlertDescription>{parseResult.error}</AlertDescription>
				</Alert>
			)}

			{/* あとから差し込むと読み上げられないことがあるため、常に描画する */}
			<p
				className={
					schedule?.macro ? 'text-sm text-muted-foreground' : 'sr-only'
				}
				data-testid="cron-macro-note"
				role="status"
			>
				{schedule?.macro
					? `「${schedule.macro.name}」は「${schedule.macro.expanded}」と同じ意味として読みました。`
					: ''}
			</p>

			{schedule && description && (
				<div className="space-y-6" data-testid="cron-checker-result">
					<div className="rounded-xl border bg-card p-4 sm:p-6">
						<div className="text-xs text-muted-foreground mb-1">日本語解説</div>
						<div
							className="text-lg font-semibold"
							data-testid="cron-description"
						>
							{description}
						</div>
					</div>

					{lintIssues.length > 0 && (
						<div className="space-y-2" data-testid="cron-lint-issues">
							{lintIssues.map((issue) => (
								<Alert
									key={issue.message}
									variant={
										issue.severity === 'error' ? 'destructive' : 'default'
									}
								>
									{issue.severity === 'info' ? (
										<Info className="h-4 w-4" aria-hidden="true" />
									) : (
										<AlertTriangle className="h-4 w-4" aria-hidden="true" />
									)}
									<AlertDescription className="flex items-center gap-2">
										<Badge variant={severityBadgeVariant(issue.severity)}>
											{issue.severity === 'error'
												? 'エラー'
												: issue.severity === 'warn'
													? '注意'
													: '情報'}
										</Badge>
										<span>{issue.message}</span>
									</AlertDescription>
								</Alert>
							))}
						</div>
					)}

					<div>
						<div className="flex flex-wrap items-center justify-between gap-2 mb-2">
							<Label
								htmlFor="cron-checker-extra-tz"
								className="text-sm font-medium"
							>
								次回実行日時（10件）
							</Label>
							<div className="flex items-center gap-2">
								<span className="text-xs text-muted-foreground">
									追加タイムゾーン
								</span>
								<Select
									value={settings.extraTimeZone}
									onValueChange={(v) => updateSettings({ extraTimeZone: v })}
								>
									<SelectTrigger
										id="cron-checker-extra-tz"
										size="sm"
										className="rounded-xl"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent className="max-h-80">
										<SelectItem value="UTC">UTC</SelectItem>
										<SelectItem value="Asia/Tokyo">
											Asia/Tokyo（JST）
										</SelectItem>
										{TIMEZONES.filter(
											(tz) => tz !== 'UTC' && tz !== 'Asia/Tokyo',
										).map((tz) => (
											<SelectItem key={tz} value={tz}>
												{tz}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
						</div>
						<div className="overflow-x-auto rounded-xl border">
							<Table
								data-testid="cron-next-runs"
								scrollRegionLabel="次回実行日時の一覧"
							>
								<TableHeader>
									<TableRow>
										<TableHead>#</TableHead>
										<TableHead>JST</TableHead>
										<TableHead>UTC</TableHead>
										{settings.extraTimeZone !== 'UTC' &&
											settings.extraTimeZone !== 'Asia/Tokyo' && (
												<TableHead>{settings.extraTimeZone}</TableHead>
											)}
									</TableRow>
								</TableHeader>
								<TableBody>
									{nextRuns.map((d, i) => (
										// biome-ignore lint/suspicious/noArrayIndexKey: 次回実行順を維持したいだけの表示専用リスト
										<TableRow key={i}>
											<TableCell className="text-muted-foreground">
												{i + 1}
											</TableCell>
											<TableCell className="font-mono">
												{formatInZone(d, 'Asia/Tokyo')}
											</TableCell>
											<TableCell className="font-mono">
												{formatInZone(d, 'UTC')}
											</TableCell>
											{settings.extraTimeZone !== 'UTC' &&
												settings.extraTimeZone !== 'Asia/Tokyo' && (
													<TableCell className="font-mono">
														{formatInZone(d, settings.extraTimeZone)}
													</TableCell>
												)}
										</TableRow>
									))}
								</TableBody>
							</Table>
						</div>
					</div>

					<div className="space-y-2">
						<div className="text-sm font-medium">フォーマット別コピー</div>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							{crontabCopy && (
								<div className="rounded-lg border p-3">
									<div className="text-xs text-muted-foreground mb-1">
										crontab
									</div>
									<div className="flex items-center justify-between gap-2">
										<code className="font-mono text-sm break-all">
											{crontabCopy.value}
										</code>
										<CopyButton text={crontabCopy.value} size="sm" />
									</div>
								</div>
							)}
							{githubCopy && (
								<div
									className="rounded-lg border p-3"
									data-testid="cron-github-actions"
								>
									<div className="text-xs text-muted-foreground mb-1">
										GitHub Actions
									</div>
									<p className="text-xs text-muted-foreground mb-1">
										出力タイムゾーン: Asia/Tokyo（JST）
									</p>
									{githubCopy.warning ? (
										<p className="text-xs text-destructive">
											{githubCopy.warning}
										</p>
									) : (
										<div className="flex items-center justify-between gap-2">
											<pre className="font-mono text-xs whitespace-pre-wrap break-all">
												{githubCopy.value}
											</pre>
											<CopyButton text={githubCopy.value} size="sm" />
										</div>
									)}
								</div>
							)}
							{awsCopy && (
								<div className="rounded-lg border p-3">
									<div className="text-xs text-muted-foreground mb-1">
										AWS EventBridge
									</div>
									{awsCopy.warning && (
										<p className="text-xs text-muted-foreground mb-1">
											{awsCopy.warning}
										</p>
									)}
									{awsCopy.value ? (
										<div className="flex items-center justify-between gap-2">
											<code className="font-mono text-sm break-all">
												{awsCopy.value}
											</code>
											<CopyButton text={awsCopy.value} size="sm" />
										</div>
									) : (
										<p className="text-xs text-destructive">
											{awsCopy.warning}
										</p>
									)}
								</div>
							)}
							{systemdCopy && (
								<div
									className="rounded-lg border p-3"
									data-testid="cron-systemd-timer"
								>
									<div className="text-xs text-muted-foreground mb-1">
										systemd timer（OnCalendar=）
									</div>
									<p className="text-xs text-muted-foreground mb-1">
										出力タイムゾーン: Asia/Tokyo（JST）
									</p>
									{systemdCopy.note && (
										<p className="text-xs text-muted-foreground mb-1">
											{systemdCopy.note}
										</p>
									)}
									<div className="flex items-center justify-between gap-2">
										<pre className="font-mono text-xs whitespace-pre-wrap break-all">
											{systemdCopy.value}
										</pre>
										<CopyButton text={systemdCopy.value} size="sm" />
									</div>
								</div>
							)}
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<Button
							variant="outline"
							size="sm"
							onClick={handleCopyShare}
							className={shareCopyFailed ? COPY_FAILED_BUTTON_CLASS : ''}
						>
							{shareCopyFailed
								? 'コピーに失敗しました'
								: shareCopied
									? 'コピーしました'
									: '共有URLをコピー'}
						</Button>
					</div>
				</div>
			)}

			<CronWizardPanel onApply={setInput} />

			<CronImportPanel onApply={setInput} />

			<div className="rounded-xl border bg-muted/30 p-4 sm:p-6 space-y-3">
				<div className="flex items-center gap-2 text-sm font-medium">
					<Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
					逆引き生成（日本語→cron式）
				</div>
				<div>
					<Label htmlFor="cron-checker-ja-input" className="sr-only">
						日本語での実行タイミング指定
					</Label>
					<Input
						id="cron-checker-ja-input"
						value={jaInput}
						onChange={(e) => setJaInput(e.target.value)}
						placeholder="例: 平日の9時と18時 / 毎週月曜9時 / 15分おき"
						className="rounded-xl"
						autoComplete="off"
					/>
				</div>
				{reverseResult?.success && (
					<div
						className="flex items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2"
						data-testid="cron-reverse-result"
					>
						<code className="font-mono text-sm">{reverseResult.expr}</code>
						<div className="flex items-center gap-2">
							<Button
								size="sm"
								variant="outline"
								onClick={() => setInput(reverseResult.expr)}
							>
								解析欄へ反映
							</Button>
							<CopyButton text={reverseResult.expr} size="sm" />
						</div>
					</div>
				)}
				{reverseResult && !reverseResult.success && (
					<div className="space-y-2" data-testid="cron-reverse-fallback">
						<p className="text-sm text-muted-foreground" aria-live="polite">
							解釈できませんでした。以下の候補もお試しください。
						</p>
						<div className="flex flex-wrap gap-2">
							{reverseResult.suggestions.map((s) => (
								<button
									key={s}
									type="button"
									onClick={() => setJaInput(s)}
									className="rounded-full border px-3 py-1 text-xs text-muted-foreground hover:bg-muted transition-colors"
								>
									{s}
								</button>
							))}
						</div>
					</div>
				)}
			</div>
		</div>
	);
}
