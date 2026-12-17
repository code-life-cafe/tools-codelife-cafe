import { defineMcpTool } from '../webmcp/define-tool.ts';
import {
	describeLocalTool,
	limitOutput,
	MCP_MAX_TEXT_LENGTH,
} from '../webmcp/text-tool.ts';
import type { IndentStyle, SqlDialect } from './sql-formatter.ts';

const DIALECTS = [
	'sql',
	'mysql',
	'postgresql',
	'tsql',
	'plsql',
] as const satisfies readonly SqlDialect[];
const INDENT_STYLES = [
	'2spaces',
	'4spaces',
	'tabs',
] as const satisfies readonly IndentStyle[];

interface SqlFormatterInput {
	sql: string;
	dialect: SqlDialect;
	indent: IndentStyle;
	uppercase: boolean;
	compress: boolean;
}

/** 構文エラーの詳細の上限。ライブラリのメッセージは文法の展開を含み数万文字になる。 */
const MAX_ERROR_DETAIL_LENGTH = 200;

/** 画面用のエラー文から、位置を示す最初の行だけを取り出す。 */
function summarizeSqlError(error: string): string {
	const [title = '', detail = ''] = error.split('\n');
	const shortDetail = Array.from(detail)
		.slice(0, MAX_ERROR_DETAIL_LENGTH)
		.join('');
	return `${title} ${shortDetail}`.trim();
}

interface SqlFormatterOutput {
	output: string;
}

export const sqlFormatterMcpTool = defineMcpTool<
	SqlFormatterInput,
	SqlFormatterOutput
>({
	toolId: 'sql-formatter',
	name: 'format_sql',
	description: describeLocalTool(
		'Format SQL with line breaks and indentation, or compress it to one line. The SQL is only reformatted, never executed. Formatting reports syntax errors; compressing does not check the syntax.',
		'SQLを改行・インデント付きで整形する。1行への圧縮もできる。SQLは整形するだけで実行しない。整形では構文エラーをエラーとして返すが、圧縮では構文を検査しない。',
	),
	params: {
		sql: {
			type: 'string',
			maxLength: MCP_MAX_TEXT_LENGTH,
			description: 'SQL text / 対象のSQL',
		},
		dialect: {
			type: 'string',
			enum: DIALECTS,
			required: false,
			default: 'sql',
			description:
				'SQL dialect: sql (standard), mysql, postgresql, tsql (SQL Server) or plsql (Oracle) (default: sql) / SQLの方言（省略時: sql＝標準SQL）',
		},
		indent: {
			type: 'string',
			enum: INDENT_STYLES,
			required: false,
			default: '2spaces',
			description:
				'Indent style (default: 2spaces); not used when compress is true / インデント（省略時: 2spaces）。compress が true のときは使わない',
		},
		uppercase: {
			type: 'boolean',
			required: false,
			default: false,
			description:
				'Convert keywords to upper case (default: false). With compress, SQL that cannot be parsed is compressed without upper-casing / キーワードを大文字にする（省略時: false）。compress と併用したとき、解析できないSQLは大文字にせず圧縮だけ行う',
		},
		compress: {
			type: 'boolean',
			required: false,
			default: false,
			description:
				'Compress to one line and remove comments instead of formatting (default: false) / 整形の代わりに1行へ圧縮し、コメントを取り除く（省略時: false）',
		},
	},
	returns: {
		output: {
			type: 'string',
			description: 'Formatted or compressed SQL / 整形または圧縮後のSQL',
		},
	},
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	async handler(input) {
		// 整形ライブラリは画面と同じく、使うときにだけ読み込む（#749）
		if (input.sql.trim() === '') throw new Error('SQLを入力してください。');
		const { formatSql } = await import('./sql-format.ts');
		const result = formatSql(input.sql, {
			dialect: input.dialect,
			indent: input.indent,
			uppercase: input.uppercase,
			compress: input.compress,
		});
		if (result.error) throw new Error(summarizeSqlError(result.error));
		return limitOutput({ output: result.output });
	},
});
