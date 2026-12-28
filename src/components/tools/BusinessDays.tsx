import { useEffect, useId, useMemo, useState } from 'react';
import CopyButton from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import {
	addBusinessDays,
	type BusinessDaySettings,
	type ClosedDay,
	countBusinessDays,
	DEFAULT_BUSINESS_DAY_SETTINGS,
	formatIsoDate,
	formatJapaneseDate,
	MAX_CUSTOM_HOLIDAYS_LENGTH,
	MAX_OFFSET,
	MAX_YEAR,
	MIN_YEAR,
	parseCustomHolidays,
	parseDate,
	sanitizeBusinessDaySettings,
	toDayNumber,
	WEEKDAY_LABELS,
} from '@/lib/tools/business-days';
import {
	addBusinessDaysMcpTool,
	countBusinessDaysMcpTool,
} from '@/lib/tools/business-days.mcp';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

// WebMCP: 単一ソースの定義（src/lib/tools/business-days.mcp.ts）からディスクリプタを生成する
const WEBMCP_TOOLS = [
	generateWebMcpDescriptor(addBusinessDaysMcpTool),
	generateWebMcpDescriptor(countBusinessDaysMcpTool),
];

const MODE_LABELS: Record<BusinessDaySettings['mode'], string> = {
	count: '期間の営業日数を数える',
	add: 'N営業日後の日付を求める',
};

/** 利用者の端末の今日の日付（YYYY-MM-DD）。ハイドレーション後にだけ呼ぶ */
function todayIso(): string {
	const now = new Date();
	return formatIsoDate(
		toDayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate()),
	);
}

function ClosedDayList({ title, days }: { title: string; days: ClosedDay[] }) {
	if (days.length === 0) return null;
	return (
		<div>
			<h3 className="mb-1 text-sm font-medium">
				{title}（{days.length}日）
			</h3>
			<ul
				className="max-h-56 space-y-1 overflow-y-auto text-sm"
				data-testid="closed-day-list"
			>
				{days.map(({ day, label }) => (
					<li key={day}>
						{formatJapaneseDate(day)} {label}
					</li>
				))}
			</ul>
		</div>
	);
}

/**
 * 営業日計算。祝日は端末内の計算だけで求め、外部からデータを取得しない。
 * useToolSettings で保存するのは計算方法・定休日・独自の休業日の設定だけで、入力した日付は保存しない。
 */
export default function BusinessDays() {
	// --- WebMCP Tool Registration ---
	useEffect(() => {
		return provideToolsFromFactory(WEBMCP_TOOLS);
	}, []);

	const id = useId();
	// 起算日に今日を入れるだけ・設定の復元だけでは結果が出ても実行として数えず、操作エリアを操作した後の再計算だけを計測する
	const { trackRunDebounced, markRunInteraction } = useToolAnalytics(
		'business-days',
		{ requireInteractionForAutoRun: true },
	);
	const [settings, updateSettings] = useToolSettings<BusinessDaySettings>(
		'business-days',
		DEFAULT_BUSINESS_DAY_SETTINGS,
		sanitizeBusinessDaySettings,
	);
	const [start, setStart] = useState('');
	const [end, setEnd] = useState('');
	const [offset, setOffset] = useState('5');

	// 今日の日付は端末のタイムゾーンに依存するため、サーバー側の描画では入れず、表示後に入れる
	useEffect(() => {
		setStart((current) => current || todayIso());
	}, []);

	const custom = useMemo(
		() => parseCustomHolidays(settings.customHolidays),
		[settings.customHolidays],
	);
	const rule = useMemo(
		() => ({
			closedWeekdays: settings.closedWeekdays,
			excludeHolidays: settings.excludeHolidays,
			excludeYearEnd: settings.excludeYearEnd,
			customDays: custom.days,
		}),
		[
			settings.closedWeekdays,
			settings.excludeHolidays,
			settings.excludeYearEnd,
			custom.days,
		],
	);

	const startDay = parseDate(start);
	const endDay = parseDate(end);
	const offsetValue = /^-?\d+$/.test(offset.trim()) ? Number(offset) : null;

	const countResult =
		settings.mode === 'count' && startDay !== null && endDay !== null
			? countBusinessDays(startDay, endDay, rule, settings.includeStart)
			: null;
	const addResult =
		settings.mode === 'add' && startDay !== null && offsetValue !== null
			? addBusinessDays(startDay, offsetValue, rule)
			: null;
	const activeResult = settings.mode === 'count' ? countResult : addResult;
	const error =
		activeResult && !activeResult.ok
			? activeResult.error
			: settings.mode === 'add' && offset.trim() !== '' && offsetValue === null
				? `営業日数は -${MAX_OFFSET}〜${MAX_OFFSET} の整数で指定してください。`
				: undefined;

	// 営業日数の欄そのものが原因のエラーかどうか（日付の範囲外などでは付けない）
	const offsetInvalid =
		settings.mode === 'add' &&
		offset.trim() !== '' &&
		(offsetValue === null || Math.abs(offsetValue) > MAX_OFFSET);

	// biome-ignore lint/correctness/useExhaustiveDependencies: 入力・設定の変更で結果が変わるため、再計測のトリガーとして依存に含める
	useEffect(() => {
		if (activeResult?.ok) {
			trackRunDebounced();
		}
	}, [start, end, offset, settings, trackRunDebounced]);

	const toggleWeekday = (weekday: number) => {
		const next = settings.closedWeekdays.includes(weekday)
			? settings.closedWeekdays.filter((item) => item !== weekday)
			: [...settings.closedWeekdays, weekday].sort((a, b) => a - b);
		updateSettings({ closedWeekdays: next });
	};

	const minDate = `${MIN_YEAR}-01-01`;
	const maxDate = `${MAX_YEAR}-12-31`;

	const copyText =
		countResult?.ok && startDay !== null && endDay !== null
			? countResult.calendarDays > 0
				? `${formatJapaneseDate(countResult.from)}〜${formatJapaneseDate(countResult.to)}: ${countResult.businessDays}営業日`
				: // 開始日と終了日が同じで開始日を数えない場合は、範囲が逆転しないよう1日だけを書く
					`${formatJapaneseDate(countResult.to)}: 0営業日`
			: addResult?.ok && startDay !== null && offsetValue !== null
				? `${formatJapaneseDate(startDay)}の${Math.abs(offsetValue)}営業日${offsetValue < 0 ? '前' : '後'}: ${formatJapaneseDate(addResult.date)}`
				: '';

	return (
		<div
			className="space-y-6"
			onPointerDownCapture={markRunInteraction}
			onKeyDownCapture={markRunInteraction}
			onInputCapture={markRunInteraction}
		>
			<fieldset className="min-w-0">
				<legend className="mb-2 text-sm font-medium">計算の種類</legend>
				<div className="flex flex-wrap gap-2">
					{(['count', 'add'] as const).map((mode) => (
						<Button
							key={mode}
							type="button"
							size="sm"
							variant={mode === settings.mode ? 'default' : 'outline'}
							aria-pressed={mode === settings.mode}
							onClick={() => updateSettings({ mode })}
						>
							{MODE_LABELS[mode]}
						</Button>
					))}
				</div>
			</fieldset>

			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
				<div className="min-w-0">
					<Label
						htmlFor={`${id}-start`}
						className="mb-2 block text-sm font-medium"
					>
						{settings.mode === 'count' ? '開始日' : '起算日'}
					</Label>
					<Input
						id={`${id}-start`}
						type="date"
						min={minDate}
						max={maxDate}
						value={start}
						onChange={(e) => setStart(e.target.value)}
					/>
				</div>
				{settings.mode === 'count' ? (
					<div className="min-w-0">
						<Label
							htmlFor={`${id}-end`}
							className="mb-2 block text-sm font-medium"
						>
							終了日
						</Label>
						<Input
							id={`${id}-end`}
							type="date"
							min={minDate}
							max={maxDate}
							value={end}
							onChange={(e) => setEnd(e.target.value)}
						/>
					</div>
				) : (
					<div className="min-w-0">
						<Label
							htmlFor={`${id}-offset`}
							className="mb-2 block text-sm font-medium"
						>
							営業日数（マイナスで「前」）
						</Label>
						<Input
							id={`${id}-offset`}
							type="text"
							inputMode="numeric"
							value={offset}
							onChange={(e) => setOffset(e.target.value)}
							aria-invalid={offsetInvalid ? true : undefined}
						/>
					</div>
				)}
			</div>

			{settings.mode === 'count' && (
				<div className="flex items-center gap-2">
					<Checkbox
						id={`${id}-include-start`}
						checked={settings.includeStart}
						onCheckedChange={(checked) =>
							updateSettings({ includeStart: checked === true })
						}
					/>
					<Label
						htmlFor={`${id}-include-start`}
						className="cursor-pointer text-sm"
					>
						開始日も1日目として数える
					</Label>
				</div>
			)}

			<section
				aria-labelledby={`${id}-result-heading`}
				className="rounded-xl border border-border p-4"
			>
				<div className="mb-2 flex items-center justify-between gap-2">
					<h2 id={`${id}-result-heading`} className="text-base font-semibold">
						計算結果
					</h2>
					<CopyButton
						text={copyText}
						label="結果をコピー"
						disabled={!copyText}
					/>
				</div>
				<div aria-live="polite" data-testid="business-days-result">
					{error && (
						<p role="alert" className="text-sm text-destructive">
							{error}
						</p>
					)}
					{!error && !activeResult && (
						<p className="text-sm text-muted-foreground">
							{settings.mode === 'count'
								? '開始日と終了日を入力すると、営業日数が表示されます。'
								: '起算日と営業日数を入力すると、日付が表示されます。'}
						</p>
					)}
					{countResult?.ok && (
						<div className="space-y-3">
							<p className="text-2xl font-bold">
								{countResult.businessDays}
								<span className="ml-1 text-base font-medium">営業日</span>
							</p>
							<p className="text-sm text-muted-foreground">
								{countResult.calendarDays > 0
									? `${formatJapaneseDate(countResult.from)}〜${formatJapaneseDate(countResult.to)} の${countResult.calendarDays}日間のうち、定休日 ${countResult.closedWeekdayDays}日、祝日・休業日 ${countResult.otherClosedDays.length}日を除いた日数です。`
									: '開始日と終了日が同じです。開始日を数えない設定のため、0営業日です。'}
							</p>
							<ClosedDayList
								title="期間内の祝日・休業日"
								days={countResult.otherClosedDays}
							/>
						</div>
					)}
					{addResult?.ok && (
						<div className="space-y-3">
							<p className="text-2xl font-bold">
								{formatJapaneseDate(addResult.date)}
							</p>
							{addResult.startIsClosed && (
								<p className="text-sm text-muted-foreground">
									起算日は休みの日です。
									{offsetValue === 0
										? '次の営業日を表示しています。'
										: 'その次（前）の営業日を1営業日目として数えています。'}
								</p>
							)}
							<ClosedDayList
								title="途中で飛ばした祝日・休業日"
								days={addResult.skipped}
							/>
						</div>
					)}
				</div>
			</section>

			<section
				aria-labelledby={`${id}-rule-heading`}
				className="space-y-4 rounded-xl border border-border p-4"
			>
				<h2 id={`${id}-rule-heading`} className="text-base font-semibold">
					休みの日の設定
				</h2>
				<fieldset className="min-w-0">
					<legend className="mb-2 text-sm font-medium">定休日の曜日</legend>
					<div className="flex flex-wrap gap-x-4 gap-y-2">
						{WEEKDAY_LABELS.map((label, weekday) => (
							<div key={label} className="flex items-center gap-1.5">
								<Checkbox
									id={`${id}-weekday-${weekday}`}
									checked={settings.closedWeekdays.includes(weekday)}
									onCheckedChange={() => toggleWeekday(weekday)}
								/>
								<Label
									htmlFor={`${id}-weekday-${weekday}`}
									className="cursor-pointer text-sm"
								>
									{label}曜
								</Label>
							</div>
						))}
					</div>
				</fieldset>
				<div className="flex flex-col gap-2">
					<div className="flex items-center gap-2">
						<Checkbox
							id={`${id}-holidays`}
							checked={settings.excludeHolidays}
							onCheckedChange={(checked) =>
								updateSettings({ excludeHolidays: checked === true })
							}
						/>
						<Label
							htmlFor={`${id}-holidays`}
							className="cursor-pointer text-sm"
						>
							日本の祝日・振替休日を休みにする
						</Label>
					</div>
					<div className="flex items-center gap-2">
						<Checkbox
							id={`${id}-year-end`}
							checked={settings.excludeYearEnd}
							onCheckedChange={(checked) =>
								updateSettings({ excludeYearEnd: checked === true })
							}
						/>
						<Label
							htmlFor={`${id}-year-end`}
							className="cursor-pointer text-sm"
						>
							年末年始（12月29日〜1月3日）を休みにする
						</Label>
					</div>
				</div>
				<div>
					<Label
						htmlFor={`${id}-custom`}
						className="mb-2 block text-sm font-medium"
					>
						独自の休業日（1行に1つ）
					</Label>
					<Textarea
						id={`${id}-custom`}
						value={settings.customHolidays}
						maxLength={MAX_CUSTOM_HOLIDAYS_LENGTH}
						onChange={(e) => updateSettings({ customHolidays: e.target.value })}
						placeholder={'2026-08-13\n2026-08-14\n2026/12/28'}
						aria-describedby={`${id}-custom-help`}
						className="min-h-[96px] font-mono-tool rounded-xl"
					/>
					<p
						id={`${id}-custom-help`}
						className="mt-2 text-sm text-muted-foreground"
					>
						夏季休業や創立記念日など、会社ごとの休みを入力します（例:
						2026-08-13）。この設定はブラウザ内にだけ保存されます。
					</p>
					{custom.days.size > 0 && (
						<p
							className="mt-1 text-sm text-muted-foreground"
							data-testid="custom-holidays-read"
						>
							{`読み取った休業日: ${custom.days.size}件（${[...custom.days]
								.sort((a, b) => a - b)
								.slice(0, 3)
								.map(formatJapaneseDate)
								.join('、')}${custom.days.size > 3 ? ' ほか' : ''}）`}
						</p>
					)}
					{custom.invalidLines.length > 0 && (
						<p role="alert" className="mt-1 text-sm text-destructive">
							日付として読めない行があります:{' '}
							{custom.invalidLines.slice(0, 3).join('、')}
							{custom.invalidLines.length > 3
								? ` ほか${custom.invalidLines.length - 3}件`
								: ''}
						</p>
					)}
				</div>
			</section>
		</div>
	);
}
