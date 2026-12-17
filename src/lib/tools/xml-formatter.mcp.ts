import { defineMcpTool } from '../webmcp/define-tool.ts';
import {
	describeLocalTool,
	limitOutput,
	MCP_MAX_TEXT_LENGTH,
	shortenError,
} from '../webmcp/text-tool.ts';
import {
	DEFAULT_XML_SETTINGS,
	INDENT_TYPES,
	type IndentType,
	runXmlTool,
	XML_MODES,
	type XmlMode,
} from './xml-formatter.ts';

interface XmlFormatterInput {
	text: string;
	mode: XmlMode;
	indent: IndentType;
}

interface XmlFormatterOutput {
	output: string;
}

export const xmlFormatterMcpTool = defineMcpTool<
	XmlFormatterInput,
	XmlFormatterOutput
>({
	toolId: 'xml-formatter',
	name: 'format_xml',
	description: describeLocalTool(
		'Format (indent) or minify XML, or convert between XML and JSON. Empty input and syntax errors are returned as errors.',
		'XMLを整形（インデント）・圧縮する。XMLとJSONの相互変換もできる。空の入力と構文エラーはエラーとして返す。',
	),
	params: {
		text: {
			type: 'string',
			maxLength: MCP_MAX_TEXT_LENGTH,
			description:
				'XML text (JSON text when mode is json-to-xml) / XML文字列（mode が json-to-xml のときはJSON文字列）',
		},
		mode: {
			type: 'string',
			enum: XML_MODES,
			required: false,
			default: DEFAULT_XML_SETTINGS.mode,
			description:
				'format, minify, xml-to-json or json-to-xml (default: format) / 整形・圧縮・XML→JSON・JSON→XML（省略時: format）',
		},
		indent: {
			type: 'string',
			enum: INDENT_TYPES,
			required: false,
			default: DEFAULT_XML_SETTINGS.indent,
			description:
				'Indent: "2" or "4" spaces, or "tab" (default: "2"); not used by minify / インデント（"2"・"4"・"tab"、省略時: "2"）。minify では使わない',
		},
	},
	returns: {
		output: { type: 'string', description: 'Converted text / 変換後の文字列' },
	},
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	handler(input) {
		if (input.text.trim() === '') {
			throw new Error(
				input.mode === 'json-to-xml'
					? 'JSONを入力してください。'
					: 'XMLを入力してください。',
			);
		}
		const result = runXmlTool(input.text, {
			mode: input.mode,
			indent: input.indent,
		});
		// 構文エラーの文は入力した要素名・キー名を含むため、長さを抑える
		if (!result.ok) throw new Error(shortenError(result.error));
		return limitOutput({ output: result.output });
	},
});
