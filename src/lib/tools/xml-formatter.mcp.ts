import { defineMcpTool } from '../webmcp/define-tool.ts';
import { describeLocalTool, MCP_MAX_TEXT_LENGTH } from '../webmcp/text-tool.ts';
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
		'Format (indent) or minify XML, or convert between XML and JSON..',
		'XMLを整形（インデント）・圧縮する。XMLとJSONの相互変換もできる。',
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
		const result = runXmlTool(input.text, {
			mode: input.mode,
			indent: input.indent,
		});
		if (!result.ok) throw new Error(result.error);
		return { output: result.output };
	},
});
