import { defineMcpTool } from '../webmcp/define-tool.ts';
import {
	describeLocalTool,
	limitOutput,
	MCP_MAX_TEXT_LENGTH,
} from '../webmcp/text-tool.ts';
import {
	CASE_FORMATS,
	type CaseFormat,
	convertCase,
	DEFAULT_SLUG_SETTINGS,
	SLUG_SEPARATORS,
	type SlugSeparator,
	slugify,
} from './case-converter.ts';

interface CaseConverterInput {
	text: string;
	format: CaseFormat;
}

interface SlugInput {
	text: string;
	separator: SlugSeparator;
	asciiOnly: boolean;
}

interface TextOutput {
	result: string;
}

export const caseConverterMcpTool = defineMcpTool<
	CaseConverterInput,
	TextOutput
>({
	toolId: 'case-converter',
	name: 'convert_case',
	description: describeLocalTool(
		'Convert identifiers or phrases between camelCase, PascalCase, snake_case, CONSTANT_CASE, kebab-case, Train-Case, dot.case, Title Case, lower case and UPPER CASE. Each line is converted separately.',
		'識別子や語句を camelCase・PascalCase・snake_case・CONSTANT_CASE・kebab-case・Train-Case・dot.case・Title Case・小文字・大文字に変換する。複数行は1行ずつ変換する。',
	),
	params: {
		text: {
			type: 'string',
			maxLength: MCP_MAX_TEXT_LENGTH,
			description: 'Text to convert, one item per line / 変換対象（1行に1つ）',
		},
		format: {
			type: 'string',
			enum: CASE_FORMATS,
			description: 'Target case format / 変換先の形式',
		},
	},
	returns: {
		result: { type: 'string', description: 'Converted text / 変換後の文字列' },
	},
	annotations: { readOnlyHint: true },
	handler(input) {
		return limitOutput({ result: convertCase(input.text, input.format) });
	},
});

export const slugMcpTool = defineMcpTool<SlugInput, TextOutput>({
	toolId: 'case-converter',
	name: 'generate_slug',
	description: describeLocalTool(
		'Generate URL slugs: lower-cases, strips accents (café → cafe) and joins words with a separator. Each line is converted separately. Japanese is kept as is (not romanized) unless asciiOnly is true.',
		'URL用のslugを作る。小文字にし、アクセント記号を外し（café → cafe）、単語を区切り文字でつなぐ。複数行は1行ずつ変換する。日本語はローマ字にせずそのまま残す（asciiOnly が true のときは取り除く）。',
	),
	params: {
		text: {
			type: 'string',
			maxLength: MCP_MAX_TEXT_LENGTH,
			description: 'Text to slugify, one item per line / 変換対象（1行に1つ）',
		},
		separator: {
			type: 'string',
			enum: SLUG_SEPARATORS,
			required: false,
			default: DEFAULT_SLUG_SETTINGS.separator,
			description: 'Word separator (default: -) / 区切り文字（省略時: -）',
		},
		asciiOnly: {
			type: 'boolean',
			required: false,
			default: DEFAULT_SLUG_SETTINGS.asciiOnly,
			description:
				'Remove non-ASCII characters such as Japanese (default: false) / 日本語などASCII以外の文字を取り除く（省略時: false）',
		},
	},
	returns: {
		result: { type: 'string', description: 'Slug text / slug' },
	},
	annotations: { readOnlyHint: true },
	handler(input) {
		// NFKC正規化で1文字が十数文字に展開される入力がある（U+FDFA など）
		return limitOutput({
			result: slugify(input.text, {
				separator: input.separator,
				asciiOnly: input.asciiOnly,
			}),
		});
	},
});
