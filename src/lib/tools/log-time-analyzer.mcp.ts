import { defineMcpTool } from '../webmcp/define-tool.ts';
import {
	describeLocalTool,
	limitOutput,
	MCP_MAX_TEXT_LENGTH,
} from '../webmcp/text-tool.ts';
import {
	analyzeLog,
	type DiffRow,
	MAX_LINES,
	type TimeFormat,
	TOP_COUNT,
} from './log-time-analyzer.ts';

const TIME_FORMATS = [
	'iso',
	'unix-s',
	'unix-ms',
] as const satisfies readonly TimeFormat[];

/** 解析できなかった行・順序逆転として返す件数の上限（総数は別に返す）。 */
export const MAX_LISTED_ROWS = 100;

interface LogTimeInput {
	text: string;
	format: TimeFormat;
}

interface IntervalOutput {
	fromLine: number;
	toLine: number;
	fromTime: string;
	toTime: string;
	diffMs: string;
	skippedBetween: boolean;
}

interface LogTimeOutput {
	totalLines: number;
	blankLines: number;
	validCount: number;
	invalidCount: number;
	invalidLines: { line: number; reason: string }[];
	intervalCount: number;
	zeroCount: number;
	reversedCount: number;
	reversed: IntervalOutput[];
	longest: IntervalOutput[];
}

// 時刻差は bigint で持っているため、JSONにできる形へ写す
const toInterval = (row: DiffRow): IntervalOutput => ({
	fromLine: row.fromLine,
	toLine: row.toLine,
	fromTime: row.fromToken,
	toTime: row.toToken,
	diffMs: row.diffMs,
	skippedBetween: row.skippedBetween,
});

export const logTimeAnalyzerMcpTool = defineMcpTool<
	LogTimeInput,
	LogTimeOutput
>({
	toolId: 'log-time-analyzer',
	name: 'analyze_log_time_gaps',
	description: describeLocalTool(
		`Read the timestamp at the start of each log line and report the longest gaps between consecutive lines (top ${TOP_COUNT}), out-of-order lines and lines that could not be parsed. Up to ${MAX_LINES} lines.`,
		`ログ各行の先頭にある時刻を読み取り、前の行との間隔が長い箇所（上位${TOP_COUNT}件）、時刻が逆転している行、解析できなかった行を返す。${MAX_LINES}行まで。`,
	),
	params: {
		text: {
			type: 'string',
			maxLength: MCP_MAX_TEXT_LENGTH,
			description:
				'Log text, one entry per line, each starting with a timestamp / ログ本文（1行1件、各行の先頭が時刻）',
		},
		format: {
			type: 'string',
			enum: TIME_FORMATS,
			required: false,
			default: 'iso',
			description:
				'Timestamp format: iso (ISO 8601 with time zone, e.g. 2026-12-17T09:00:00.123+09:00), unix-s (Unix seconds) or unix-ms (Unix milliseconds) (default: iso) / 時刻の形式（省略時: iso＝タイムゾーン付きISO 8601、unix-s＝UNIX秒、unix-ms＝UNIXミリ秒）',
		},
	},
	returns: {
		totalLines: { type: 'integer', description: 'Total lines / 総行数' },
		blankLines: { type: 'integer', description: 'Blank lines / 空行の数' },
		validCount: {
			type: 'integer',
			description: 'Lines with a parsed timestamp / 時刻を解析できた行数',
		},
		invalidCount: {
			type: 'integer',
			description: 'Lines that could not be parsed / 解析できなかった行数',
		},
		invalidLines: {
			type: 'array',
			description: `First ${MAX_LISTED_ROWS} unparsed lines as {line, reason} / 解析できなかった行（line・reason、先頭${MAX_LISTED_ROWS}件）`,
		},
		intervalCount: {
			type: 'integer',
			description: 'Number of compared intervals / 比較した間隔の数',
		},
		zeroCount: {
			type: 'integer',
			description: 'Intervals of zero / 同時刻だった間隔の数',
		},
		reversedCount: {
			type: 'integer',
			description:
				'Intervals where time goes backwards / 時刻が逆転している間隔の数',
		},
		reversed: {
			type: 'array',
			description: `First ${MAX_LISTED_ROWS} reversed intervals / 逆転している間隔（先頭${MAX_LISTED_ROWS}件）`,
		},
		longest: {
			type: 'array',
			description: `Longest positive intervals (top ${TOP_COUNT}) as {fromLine, toLine, fromTime, toTime, diffMs, skippedBetween}; diffMs is a decimal string in milliseconds / 間隔の長い順（上位${TOP_COUNT}件）。diffMs はミリ秒の10進文字列`,
		},
	},
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	handler(input) {
		const result = analyzeLog(input.text, input.format);
		if (!result.ok) throw new Error(result.error);
		const { value } = result;
		return limitOutput({
			totalLines: value.totalLines,
			blankLines: value.blankLines,
			validCount: value.validCount,
			invalidCount: value.invalidLines.length,
			invalidLines: value.invalidLines.slice(0, MAX_LISTED_ROWS),
			intervalCount: value.diffs.length,
			zeroCount: value.zeroCount,
			reversedCount: value.reversed.length,
			reversed: value.reversed.slice(0, MAX_LISTED_ROWS).map(toInterval),
			longest: value.top.map(toInterval),
		});
	},
});
