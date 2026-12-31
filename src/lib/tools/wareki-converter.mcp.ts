import { defineMcpTool } from '../webmcp/define-tool.ts';
import { describeLocalTool } from '../webmcp/text-tool.ts';
import {
	type ConversionResult,
	convertWarekiToResult,
	convertWesternYearToResult,
	formatAgeColumnText,
	formatEraColumnText,
	isValidDate,
	MIN_SUPPORTED_YEAR,
	normalizeWarekiInput,
} from './wareki-converter.ts';

const MAX_WESTERN_YEAR = 9999;
const MAX_WAREKI_LENGTH = 50;
const REFERENCE_DATE_LENGTH = 10;

interface DateParts {
	month?: number;
	day?: number;
	referenceDate?: string;
}

interface WesternToWarekiInput extends DateParts {
	year: number;
}

interface WarekiToWesternInput extends DateParts {
	wareki: string;
}

interface WarekiOutput {
	westernYear: number;
	wareki: string;
	eraCandidates: { eraName: string; eraYear: number; label: string }[];
	zodiac: string;
	age: string;
	referenceDate: string;
	notices: string[];
}

/** 端末の今日の日付（YYYY-MM-DD） */
export function todayLocalIso(): string {
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 年齢計算の基準日を決める。省略時は端末の今日。形式違い・存在しない日付はエラー。 */
function resolveReferenceDate(raw: string | undefined): string {
	if (raw === undefined) return todayLocalIso();
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
	if (
		!match ||
		!isValidDate(Number(match[1]), Number(match[2]), Number(match[3]))
	) {
		throw new Error(
			'"referenceDate" must be an existing date in YYYY-MM-DD format / "referenceDate" は実在する日付を YYYY-MM-DD 形式で指定してください',
		);
	}
	return raw;
}

function toOutput(
	result: ConversionResult,
	referenceDate: string,
): WarekiOutput {
	if (result.error) throw new Error(result.error);
	return {
		westernYear: result.westernYear,
		wareki: formatEraColumnText(result),
		eraCandidates: result.eraCandidates.map((c) => ({
			eraName: c.eraName,
			eraYear: c.eraYear,
			label: c.label,
		})),
		zodiac: result.zodiac,
		age: formatAgeColumnText(result),
		referenceDate,
		notices: result.notices,
	};
}

const DATE_PARAMS = {
	month: {
		type: 'integer',
		required: false,
		minimum: 1,
		maximum: 12,
		description:
			'Month (1-12). Give both month and day to pin the era on a changeover year and to get an exact age. / 月（1〜12）。月と日の両方を指定すると、改元年の元号を1つに確定し、満年齢を確定する',
	},
	day: {
		type: 'integer',
		required: false,
		minimum: 1,
		maximum: 31,
		description: 'Day of month (1-31) / 日（1〜31）',
	},
	referenceDate: {
		type: 'string',
		required: false,
		maxLength: REFERENCE_DATE_LENGTH,
		description:
			'Reference date for the age, YYYY-MM-DD (default: today on this device) / 年齢計算の基準日（YYYY-MM-DD。省略時は端末の今日）',
	},
} as const;

const RETURNS = {
	westernYear: { type: 'integer', description: 'Western year / 西暦年' },
	wareki: {
		type: 'string',
		description:
			'Japanese era year(s), joined by " / " when the year spans two eras / 和暦（改元年など複数候補は " / " 区切り）',
	},
	eraCandidates: {
		type: 'array',
		description:
			'Era candidates as {eraName, eraYear, label} / 元号候補（eraName・eraYear・label）',
	},
	zodiac: { type: 'string', description: 'Zodiac sign / 干支' },
	age: {
		type: 'string',
		description:
			'Age on the reference date as text (a range when month/day are omitted) / 基準日時点の年齢（月日未指定は範囲）',
	},
	referenceDate: {
		type: 'string',
		description: 'Reference date used for the age / 年齢計算に使った基準日',
	},
	notices: { type: 'array', description: 'Caveats / 注意書き' },
} as const;

export const westernToWarekiMcpTool = defineMcpTool<
	WesternToWarekiInput,
	WarekiOutput
>({
	toolId: 'wareki-converter',
	name: 'western_year_to_wareki',
	description: describeLocalTool(
		`Convert a Western (Gregorian) year, optionally with month and day, to the Japanese era year (wareki) with zodiac and age. Eras are covered from ${MIN_SUPPORTED_YEAR}.`,
		`西暦年（任意で月日）を和暦に変換し、干支と年齢も返す。元号は${MIN_SUPPORTED_YEAR}年以降に対応する。`,
	),
	params: {
		year: {
			type: 'integer',
			minimum: MIN_SUPPORTED_YEAR,
			maximum: MAX_WESTERN_YEAR,
			description: `Western year, ${MIN_SUPPORTED_YEAR} or later / 西暦年（${MIN_SUPPORTED_YEAR}年以降）`,
		},
		...DATE_PARAMS,
	},
	returns: RETURNS,
	annotations: { readOnlyHint: true },
	handler(input) {
		const referenceDate = resolveReferenceDate(input.referenceDate);
		return toOutput(
			convertWesternYearToResult(
				input.year,
				referenceDate,
				input.month,
				input.day,
			),
			referenceDate,
		);
	},
});

export const warekiToWesternMcpTool = defineMcpTool<
	WarekiToWesternInput,
	WarekiOutput
>({
	toolId: 'wareki-converter',
	name: 'wareki_to_western_year',
	description: describeLocalTool(
		'Convert a Japanese era year (wareki) such as "令和6年", "平成元年" or "S60" to the Western year with zodiac and age.',
		'「令和6年」「平成元年」「S60」などの和暦を西暦年に変換し、干支と年齢も返す。',
	),
	params: {
		wareki: {
			type: 'string',
			maxLength: MAX_WAREKI_LENGTH,
			description:
				'Era name (or abbreviation) and era year, e.g. 令和6年, 昭和六十年, H31 / 元号（略記可）と年。例: 令和6年、昭和六十年、H31',
		},
		...DATE_PARAMS,
	},
	returns: RETURNS,
	annotations: { readOnlyHint: true },
	handler(input) {
		const referenceDate = resolveReferenceDate(input.referenceDate);
		const normalized = normalizeWarekiInput(input.wareki);
		if (!normalized.ok) throw new Error(normalized.error);
		return toOutput(
			convertWarekiToResult(
				normalized.eraId,
				normalized.eraYear,
				referenceDate,
				input.month,
				input.day,
			),
			referenceDate,
		);
	},
});
