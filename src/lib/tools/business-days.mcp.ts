import type { McpParamDef } from '../webmcp/define-tool.ts';
import { defineMcpTool } from '../webmcp/define-tool.ts';
import { describeLocalTool } from '../webmcp/text-tool.ts';
import {
	addBusinessDays,
	type ClosedDay,
	countBusinessDays,
	type DayRule,
	DEFAULT_BUSINESS_DAY_SETTINGS,
	formatIsoDate,
	MAX_CUSTOM_HOLIDAYS_LENGTH,
	MAX_OFFSET,
	MAX_YEAR,
	MIN_YEAR,
	parseCustomHolidays,
	parseDate,
	WEEKDAY_LABELS,
	weekdayOf,
} from './business-days.ts';

const MAX_DATE_LENGTH = 20;
const MAX_WEEKDAYS_LENGTH = 20;
const DEFAULT_CLOSED_WEEKDAYS =
	DEFAULT_BUSINESS_DAY_SETTINGS.closedWeekdays.join(',');

interface RuleInput {
	closedWeekdays: string;
	excludeHolidays: boolean;
	excludeYearEnd: boolean;
	customHolidays: string;
}

interface CountInput extends RuleInput {
	start: string;
	end: string;
	includeStart: boolean;
}

interface AddInput extends RuleInput {
	start: string;
	offset: number;
}

interface ClosedDayOutput {
	date: string;
	label: string;
}

interface CountOutput {
	from: string;
	to: string;
	calendarDays: number;
	businessDays: number;
	closedWeekdayDays: number;
	otherClosedDays: ClosedDayOutput[];
}

interface AddOutput {
	date: string;
	weekday: string;
	startIsClosed: boolean;
	skipped: ClosedDayOutput[];
}

function requireDate(key: string, text: string): number {
	const dayNumber = parseDate(text);
	if (dayNumber === null) {
		throw new Error(
			`"${key}" must be an existing date such as 2026-12-17 / "${key}" は実在する日付を YYYY-MM-DD 形式で指定してください`,
		);
	}
	return dayNumber;
}

/** "0,6" のようなカンマ区切りの曜日番号を解析する。空文字は定休日なし。 */
function parseClosedWeekdays(text: string): number[] {
	const trimmed = text.trim();
	if (trimmed === '') return [];
	const weekdays = new Set<number>();
	for (const part of trimmed.split(',')) {
		const token = part.trim();
		if (!/^[0-6]$/.test(token)) {
			throw new Error(
				'"closedWeekdays" must be comma-separated weekday numbers from 0 (Sunday) to 6 (Saturday) / "closedWeekdays" は 0（日）〜6（土）の曜日番号をカンマ区切りで指定してください',
			);
		}
		weekdays.add(Number(token));
	}
	return [...weekdays].sort((a, b) => a - b);
}

function buildRule(input: RuleInput): DayRule {
	const custom = parseCustomHolidays(input.customHolidays);
	if (custom.invalidLines.length > 0) {
		throw new Error(
			`"customHolidays" contains ${custom.invalidLines.length} entry(ies) that cannot be read as a date / "customHolidays" に日付として読めない指定が${custom.invalidLines.length}件あります`,
		);
	}
	return {
		closedWeekdays: parseClosedWeekdays(input.closedWeekdays),
		excludeHolidays: input.excludeHolidays,
		excludeYearEnd: input.excludeYearEnd,
		customDays: custom.days,
	};
}

const toClosedDayOutput = (closed: ClosedDay): ClosedDayOutput => ({
	date: formatIsoDate(closed.day),
	label: closed.label,
});

const DATE_FORMAT_NOTE = `YYYY-MM-DD, between ${MIN_YEAR}-01-01 and ${MAX_YEAR}-12-31 / YYYY-MM-DD 形式（${MIN_YEAR}年1月1日〜${MAX_YEAR}年12月31日）`;

const RULE_PARAMS: Record<keyof RuleInput, McpParamDef> = {
	closedWeekdays: {
		type: 'string',
		required: false,
		default: DEFAULT_CLOSED_WEEKDAYS,
		maxLength: MAX_WEEKDAYS_LENGTH,
		description:
			'Regular closed weekdays as comma-separated numbers, 0 = Sunday … 6 = Saturday (default: "0,6"; "" for none) / 定休日の曜日番号をカンマ区切りで指定（0=日 … 6=土。省略時: "0,6"、空文字は定休日なし）',
	},
	excludeHolidays: {
		type: 'boolean',
		required: false,
		default: DEFAULT_BUSINESS_DAY_SETTINGS.excludeHolidays,
		description:
			'Treat Japanese national holidays, substitute holidays and citizens’ holidays as closed (default: true) / 日本の祝日・振替休日・国民の休日を休みにする（省略時: true）',
	},
	excludeYearEnd: {
		type: 'boolean',
		required: false,
		default: DEFAULT_BUSINESS_DAY_SETTINGS.excludeYearEnd,
		description:
			'Treat December 29 to January 3 as closed (default: false) / 年末年始（12月29日〜1月3日）を休みにする（省略時: false）',
	},
	customHolidays: {
		type: 'string',
		required: false,
		default: '',
		maxLength: MAX_CUSTOM_HOLIDAYS_LENGTH,
		description:
			'Extra closed dates, separated by newlines or commas (YYYY-MM-DD) / 独自の休業日（改行またはカンマ区切り、YYYY-MM-DD）',
	},
};

export const countBusinessDaysMcpTool = defineMcpTool<CountInput, CountOutput>({
	toolId: 'business-days',
	name: 'count_business_days',
	description: describeLocalTool(
		'Count business days between two dates, taking Japanese national holidays into account (holidays are computed from the law, not fetched). The two dates may be given in either order: counting runs from the earlier date to the later one. The later date is counted; the earlier date is counted only when includeStart is true (so the same date twice gives 0 unless includeStart is true). See from/to in the result for the range actually counted.',
		'2つの日付の間の営業日数を、日本の祝日を考慮して数える（祝日は法律の規則から計算し、外部から取得しない）。2つの日付は順不同で、早い方から遅い方へ数える。遅い方の日は数え、早い方の日は includeStart が true のときだけ数える（同じ日を2つ指定すると、includeStart が true でなければ 0）。実際に数えた範囲は結果の from / to で確認できる。',
	),
	params: {
		start: {
			type: 'string',
			maxLength: MAX_DATE_LENGTH,
			description: `One end of the range, ${DATE_FORMAT_NOTE}`,
		},
		end: {
			type: 'string',
			maxLength: MAX_DATE_LENGTH,
			description: `Other end of the range, ${DATE_FORMAT_NOTE}`,
		},
		includeStart: {
			type: 'boolean',
			required: false,
			default: DEFAULT_BUSINESS_DAY_SETTINGS.includeStart,
			description:
				'Count the earlier date as well (default: false) / 早い方の日も数える（省略時: false）',
		},
		...RULE_PARAMS,
	},
	returns: {
		from: {
			type: 'string',
			description: 'First counted date / 数えた範囲の最初の日',
		},
		to: {
			type: 'string',
			description: 'Last counted date / 数えた範囲の最後の日',
		},
		calendarDays: {
			type: 'integer',
			description: 'Calendar days in the range / 範囲の暦日数',
		},
		businessDays: { type: 'integer', description: 'Business days / 営業日数' },
		closedWeekdayDays: {
			type: 'integer',
			description:
				'Days closed because of the regular closed weekdays / 定休日の曜日で休みになった日数',
		},
		otherClosedDays: {
			type: 'array',
			description:
				'Other closed days as {date, label} (holidays, year-end, custom) / 定休日の曜日以外の休み（date・label）',
		},
	},
	annotations: { readOnlyHint: true },
	handler(input) {
		const result = countBusinessDays(
			requireDate('start', input.start),
			requireDate('end', input.end),
			buildRule(input),
			input.includeStart,
		);
		if (!result.ok) throw new Error(result.error);
		return {
			from: formatIsoDate(result.from),
			to: formatIsoDate(result.to),
			calendarDays: result.calendarDays,
			businessDays: result.businessDays,
			closedWeekdayDays: result.closedWeekdayDays,
			otherClosedDays: result.otherClosedDays.map(toClosedDayOutput),
		};
	},
});

export const addBusinessDaysMcpTool = defineMcpTool<AddInput, AddOutput>({
	toolId: 'business-days',
	name: 'add_business_days',
	description: describeLocalTool(
		'Find the date N business days after (or before, when N is negative) a start date, taking Japanese national holidays into account. The start date itself is not counted; with N = 0 the result is the start date if it is a business day, otherwise the next business day.',
		'起算日の N 営業日後（N が負なら前）の日付を、日本の祝日を考慮して求める。起算日は数えない。N が 0 のときは、起算日が営業日ならその日、休みなら次の営業日を返す。',
	),
	params: {
		start: {
			type: 'string',
			maxLength: MAX_DATE_LENGTH,
			description: `Start date, ${DATE_FORMAT_NOTE}`,
		},
		offset: {
			type: 'integer',
			minimum: -MAX_OFFSET,
			maximum: MAX_OFFSET,
			description: `Number of business days to move, -${MAX_OFFSET} to ${MAX_OFFSET} / 進める営業日数（-${MAX_OFFSET}〜${MAX_OFFSET}。負の値は前へ）`,
		},
		...RULE_PARAMS,
	},
	returns: {
		date: { type: 'string', description: 'Resulting date / 結果の日付' },
		weekday: {
			type: 'string',
			description: 'Weekday of the result in Japanese / 結果の曜日',
		},
		startIsClosed: {
			type: 'boolean',
			description:
				'Whether the start date itself is a closed day / 起算日そのものが休みかどうか',
		},
		skipped: {
			type: 'array',
			description:
				'Closed days skipped on the way as {date, label}, excluding regular closed weekdays / 途中で飛ばした休み（date・label。定休日の曜日は含まない）',
		},
	},
	annotations: { readOnlyHint: true },
	handler(input) {
		const result = addBusinessDays(
			requireDate('start', input.start),
			input.offset,
			buildRule(input),
		);
		if (!result.ok) throw new Error(result.error);
		return {
			date: formatIsoDate(result.date),
			weekday: WEEKDAY_LABELS[weekdayOf(result.date)],
			startIsClosed: result.startIsClosed,
			skipped: result.skipped.map(toClosedDayOutput),
		};
	},
});
