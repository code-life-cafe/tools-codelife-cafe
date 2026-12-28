/**
 * 営業日計算（日本の祝日を考慮）。
 * 祝日は「国民の祝日に関する法律」の規則から計算し、外部のデータは取得しない（純粋関数）。
 * 日付はタイムゾーンの影響を受けないよう、UTCの通日（1970-01-01 からの日数）で扱う。
 */

/** 対応する年の範囲。2007年は現行の「昭和の日・みどりの日」と振替休日の規則になった年 */
export const MIN_YEAR = 2007;
export const MAX_YEAR = 2099;
/** N営業日後の N の上限（絶対値） */
export const MAX_OFFSET = 5000;

const DAY_MS = 86_400_000;

export type Ymd = { year: number; month: number; day: number };

export function toDayNumber(year: number, month: number, day: number): number {
	return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

export function fromDayNumber(dayNumber: number): Ymd {
	const date = new Date(dayNumber * DAY_MS);
	return {
		year: date.getUTCFullYear(),
		month: date.getUTCMonth() + 1,
		day: date.getUTCDate(),
	};
}

/** 0=日曜 … 6=土曜 */
export function weekdayOf(dayNumber: number): number {
	// 1970-01-01 は木曜（4）
	return (((dayNumber + 4) % 7) + 7) % 7;
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/** YYYY-MM-DD 形式にする */
export function formatIsoDate(dayNumber: number): string {
	const { year, month, day } = fromDayNumber(dayNumber);
	return `${year}-${pad2(month)}-${pad2(day)}`;
}

export const WEEKDAY_LABELS = [
	'日',
	'月',
	'火',
	'水',
	'木',
	'金',
	'土',
] as const;

/** 2026年12月10日（木）の形式にする */
export function formatJapaneseDate(dayNumber: number): string {
	const { year, month, day } = fromDayNumber(dayNumber);
	return `${year}年${month}月${day}日（${WEEKDAY_LABELS[weekdayOf(dayNumber)]}）`;
}

/**
 * 日付文字列（YYYY-MM-DD、YYYY/M/D、YYYY年M月D日。全角の数字も可）を通日にする。
 * 形式が違う・存在しない日付（2月30日など）は null。
 */
export function parseDate(text: string): number | null {
	// 日本語入力のまま打った全角の数字と区切り（０〜９、／、－、．）は半角として読む
	const halfWidth = text.replace(/[０-９／－．]/g, (ch) =>
		String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
	);
	const match =
		/^\s*(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?\s*$/.exec(
			halfWidth,
		);
	if (!match) return null;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (month < 1 || month > 12 || day < 1 || day > 31) return null;
	const dayNumber = toDayNumber(year, month, day);
	const back = fromDayNumber(dayNumber);
	if (back.year !== year || back.month !== month || back.day !== day) {
		return null;
	}
	return dayNumber;
}

// --- 祝日 ---

/** その月の第n月曜日の日 */
function nthMonday(year: number, month: number, nth: number): number {
	const first = weekdayOf(toDayNumber(year, month, 1));
	const firstMonday = 1 + ((8 - first) % 7);
	return firstMonday + (nth - 1) * 7;
}

/** 春分の日（3月）。1980〜2099年に使える近似式 */
export function vernalEquinoxDay(year: number): number {
	return Math.floor(
		20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4),
	);
}

/** 秋分の日（9月）。1980〜2099年に使える近似式 */
export function autumnalEquinoxDay(year: number): number {
	return Math.floor(
		23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4),
	);
}

function nationalHolidays(year: number): Array<[number, number, string]> {
	const list: Array<[number, number, string]> = [
		[1, 1, '元日'],
		[1, nthMonday(year, 1, 2), '成人の日'],
		[2, 11, '建国記念の日'],
		[3, vernalEquinoxDay(year), '春分の日'],
		[4, 29, '昭和の日'],
		[5, 3, '憲法記念日'],
		[5, 4, 'みどりの日'],
		[5, 5, 'こどもの日'],
		[9, nthMonday(year, 9, 3), '敬老の日'],
		[9, autumnalEquinoxDay(year), '秋分の日'],
		[11, 3, '文化の日'],
		[11, 23, '勤労感謝の日'],
	];
	// 天皇誕生日: 2018年までは12月23日、2019年はなし、2020年から2月23日
	if (year <= 2018) list.push([12, 23, '天皇誕生日']);
	else if (year >= 2020) list.push([2, 23, '天皇誕生日']);

	// 海の日・山の日・スポーツの日（2019年までは体育の日）。2020・2021年は五輪の特例で移動
	const sportsName = year >= 2020 ? 'スポーツの日' : '体育の日';
	if (year === 2020) {
		list.push([7, 23, '海の日'], [7, 24, sportsName], [8, 10, '山の日']);
	} else if (year === 2021) {
		list.push([7, 22, '海の日'], [7, 23, sportsName], [8, 8, '山の日']);
	} else {
		list.push([7, nthMonday(year, 7, 3), '海の日']);
		if (year >= 2016) list.push([8, 11, '山の日']);
		list.push([10, nthMonday(year, 10, 2), sportsName]);
	}
	// 2019年の皇位継承に伴う、その年限りの祝日
	if (year === 2019) {
		list.push([5, 1, '天皇の即位の日'], [10, 22, '即位礼正殿の儀の行われる日']);
	}
	return list;
}

const holidayCache = new Map<number, Map<number, string>>();

/**
 * その年の祝日・休日（振替休日・国民の休日を含む）を、通日 → 名称 の対応で返す。
 * 対応範囲外の年は空。
 */
export function getHolidays(year: number): Map<number, string> {
	if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
		return new Map();
	}
	const cached = holidayCache.get(year);
	if (cached) return cached;

	const holidays = new Map<number, string>();
	for (const [month, day, name] of nationalHolidays(year)) {
		holidays.set(toDayNumber(year, month, day), name);
	}
	const national = new Set(holidays.keys());

	// 振替休日: 祝日が日曜のとき、その後の最も近い「祝日でない日」
	for (const dayNumber of [...national].sort((a, b) => a - b)) {
		if (weekdayOf(dayNumber) !== 0) continue;
		let substitute = dayNumber + 1;
		while (national.has(substitute)) substitute += 1;
		holidays.set(substitute, '振替休日');
	}
	// 国民の休日: 前日と翌日がどちらも祝日である平日（日曜・祝日・振替休日を除く）
	for (const dayNumber of national) {
		const between = dayNumber + 1;
		if (
			national.has(between + 1) &&
			!holidays.has(between) &&
			weekdayOf(between) !== 0
		) {
			holidays.set(between, '国民の休日');
		}
	}
	const sorted = new Map([...holidays].sort((a, b) => a[0] - b[0]));
	holidayCache.set(year, sorted);
	return sorted;
}

/** その日が祝日・休日なら名称、そうでなければ null */
export function holidayName(dayNumber: number): string | null {
	const { year } = fromDayNumber(dayNumber);
	return getHolidays(year).get(dayNumber) ?? null;
}

// --- 営業日 ---

export type BusinessDaySettings = {
	mode: 'count' | 'add';
	/** 定休日の曜日（0=日 … 6=土） */
	closedWeekdays: number[];
	/** 祝日・振替休日・国民の休日を休みにする */
	excludeHolidays: boolean;
	/** 年末年始（12月29日〜1月3日）を休みにする */
	excludeYearEnd: boolean;
	/** 営業日数を数えるとき、開始日を含める */
	includeStart: boolean;
	/** 独自の休業日（1行に1つ。YYYY-MM-DD など） */
	customHolidays: string;
};

export const DEFAULT_BUSINESS_DAY_SETTINGS: BusinessDaySettings = {
	mode: 'count',
	closedWeekdays: [0, 6],
	excludeHolidays: true,
	excludeYearEnd: false,
	includeStart: false,
	customHolidays: '',
};

export const MAX_CUSTOM_HOLIDAYS_LENGTH = 5000;

export type CustomHolidayParse = {
	days: Set<number>;
	/** 日付として読めなかった行 */
	invalidLines: string[];
};

/** 独自の休業日の入力（1行に1つ。カンマ・読点区切りも可）を解析する */
export function parseCustomHolidays(text: string): CustomHolidayParse {
	const days = new Set<number>();
	const invalidLines: string[] = [];
	for (const raw of text.split(/[\n,、，]/)) {
		const line = raw.trim();
		if (line === '') continue;
		const dayNumber = parseDate(line);
		if (dayNumber === null) invalidLines.push(line);
		else days.add(dayNumber);
	}
	return { days, invalidLines };
}

export type ClosedReason = 'weekday' | 'holiday' | 'yearEnd' | 'custom';

export type DayRule = Pick<
	BusinessDaySettings,
	'closedWeekdays' | 'excludeHolidays' | 'excludeYearEnd'
> & { customDays: ReadonlySet<number> };

function isYearEnd(dayNumber: number): boolean {
	const { month, day } = fromDayNumber(dayNumber);
	return (month === 12 && day >= 29) || (month === 1 && day <= 3);
}

/** 休みの理由（営業日なら null）。複数当てはまる場合は 定休日 → 祝日 → 年末年始 → 独自の休業日 の順 */
export function closedReason(
	dayNumber: number,
	rule: DayRule,
): ClosedReason | null {
	if (rule.closedWeekdays.includes(weekdayOf(dayNumber))) return 'weekday';
	if (rule.excludeHolidays && holidayName(dayNumber) !== null) return 'holiday';
	if (rule.excludeYearEnd && isYearEnd(dayNumber)) return 'yearEnd';
	if (rule.customDays.has(dayNumber)) return 'custom';
	return null;
}

export function isBusinessDay(dayNumber: number, rule: DayRule): boolean {
	return closedReason(dayNumber, rule) === null;
}

export type ClosedDay = { day: number; label: string };

export type CountResult = {
	/** 数えた範囲の最初と最後の日 */
	from: number;
	to: number;
	/** 範囲の日数（暦日） */
	calendarDays: number;
	businessDays: number;
	closedWeekdayDays: number;
	/** 定休日の曜日以外で休みになった日（祝日・年末年始・独自の休業日） */
	otherClosedDays: ClosedDay[];
};

export type CalcError = { ok: false; error: string };

const RANGE_ERROR = `${MIN_YEAR}年1月1日から${MAX_YEAR}年12月31日までの日付を指定してください。`;

function inRange(dayNumber: number): boolean {
	return (
		dayNumber >= toDayNumber(MIN_YEAR, 1, 1) &&
		dayNumber <= toDayNumber(MAX_YEAR, 12, 31)
	);
}

function closedLabel(dayNumber: number, reason: ClosedReason): string {
	if (reason === 'holiday') return holidayName(dayNumber) ?? '祝日';
	if (reason === 'yearEnd') return '年末年始';
	return '独自の休業日';
}

function validateRule(rule: DayRule): string | null {
	if (new Set(rule.closedWeekdays).size >= 7) {
		return '定休日がすべての曜日になっています。営業する曜日を1つ以上残してください。';
	}
	return null;
}

/**
 * 開始日から終了日までの営業日数を数える。終了日は含める。
 * includeStart が false のときは開始日を含めない（開始日の翌日から数える）。
 * 開始日と終了日が逆でも、早い方から数える。
 */
export function countBusinessDays(
	start: number,
	end: number,
	rule: DayRule,
	includeStart: boolean,
): ({ ok: true } & CountResult) | CalcError {
	const ruleError = validateRule(rule);
	if (ruleError) return { ok: false, error: ruleError };
	if (!inRange(start) || !inRange(end))
		return { ok: false, error: RANGE_ERROR };
	const first = Math.min(start, end);
	const last = Math.max(start, end);
	const from = includeStart ? first : first + 1;
	let businessDays = 0;
	let closedWeekdayDays = 0;
	const otherClosedDays: ClosedDay[] = [];
	for (let day = from; day <= last; day++) {
		const reason = closedReason(day, rule);
		if (reason === null) businessDays += 1;
		else if (reason === 'weekday') closedWeekdayDays += 1;
		else otherClosedDays.push({ day, label: closedLabel(day, reason) });
	}
	return {
		ok: true,
		from,
		to: last,
		calendarDays: Math.max(0, last - from + 1),
		businessDays,
		closedWeekdayDays,
		otherClosedDays,
	};
}

export type AddResult = {
	date: number;
	/** 起算日から結果の日までに飛ばした、定休日の曜日以外の休み */
	skipped: ClosedDay[];
	/** 起算日そのものが休みかどうか */
	startIsClosed: boolean;
};

/**
 * 起算日の N 営業日後（N が負なら前）の日付を求める。起算日は数えない（翌営業日が1営業日後）。
 * N が 0 のときは、起算日が営業日ならその日、休みなら次の営業日。
 */
export function addBusinessDays(
	start: number,
	offset: number,
	rule: DayRule,
): ({ ok: true } & AddResult) | CalcError {
	const ruleError = validateRule(rule);
	if (ruleError) return { ok: false, error: ruleError };
	if (!Number.isInteger(offset) || Math.abs(offset) > MAX_OFFSET) {
		return {
			ok: false,
			error: `営業日数は -${MAX_OFFSET}〜${MAX_OFFSET} の整数で指定してください。`,
		};
	}
	if (!inRange(start)) return { ok: false, error: RANGE_ERROR };
	const startIsClosed = !isBusinessDay(start, rule);
	const step = offset < 0 ? -1 : 1;
	let remaining = Math.abs(offset);
	let day = start;
	const skipped: ClosedDay[] = [];
	if (offset === 0 && !startIsClosed) {
		return { ok: true, date: start, skipped, startIsClosed };
	}
	// offset が 0 で起算日が休みのときは、次の営業日まで進む
	if (offset === 0) remaining = 1;
	while (remaining > 0) {
		day += step;
		if (!inRange(day))
			return {
				ok: false,
				error: `結果が対応範囲（${MIN_YEAR}〜${MAX_YEAR}年）を超えました。`,
			};
		const reason = closedReason(day, rule);
		if (reason === null) remaining -= 1;
		else if (reason !== 'weekday') {
			skipped.push({ day, label: closedLabel(day, reason) });
		}
	}
	if (step < 0) skipped.reverse();
	return { ok: true, date: day, skipped, startIsClosed };
}

/** useToolSettings 用の検証 */
export function sanitizeBusinessDaySettings(
	value: unknown,
	defaults: BusinessDaySettings,
): BusinessDaySettings {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		return { ...defaults, closedWeekdays: [...defaults.closedWeekdays] };
	}
	const v = value as Record<string, unknown>;
	const bool = (raw: unknown, fallback: boolean) =>
		typeof raw === 'boolean' ? raw : fallback;
	const weekdays = Array.isArray(v.closedWeekdays)
		? [
				...new Set(
					v.closedWeekdays.filter(
						(item): item is number =>
							typeof item === 'number' &&
							Number.isInteger(item) &&
							item >= 0 &&
							item <= 6,
					),
				),
			].sort((a, b) => a - b)
		: [...defaults.closedWeekdays];
	return {
		mode: v.mode === 'count' || v.mode === 'add' ? v.mode : defaults.mode,
		closedWeekdays:
			weekdays.length >= 7 ? [...defaults.closedWeekdays] : weekdays,
		excludeHolidays: bool(v.excludeHolidays, defaults.excludeHolidays),
		excludeYearEnd: bool(v.excludeYearEnd, defaults.excludeYearEnd),
		includeStart: bool(v.includeStart, defaults.includeStart),
		customHolidays:
			typeof v.customHolidays === 'string' &&
			v.customHolidays.length <= MAX_CUSTOM_HOLIDAYS_LENGTH
				? v.customHolidays
				: defaults.customHolidays,
	};
}
