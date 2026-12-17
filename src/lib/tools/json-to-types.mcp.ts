import { defineMcpTool } from '../webmcp/define-tool.ts';
import {
	describeLocalTool,
	limitOutput,
	MCP_MAX_TEXT_LENGTH,
} from '../webmcp/text-tool.ts';
import {
	convertJsonToTypes,
	DEFAULT_ROOT_NAME,
	MAX_ROOT_NAME_LENGTH,
	OUTPUT_FORMATS,
	type OutputFormat,
} from './json-to-types.ts';

interface JsonToTypesInput {
	json: string;
	format: OutputFormat;
	rootName: string;
}

interface JsonToTypesOutput {
	code: string;
}

export const jsonToTypesMcpTool = defineMcpTool<
	JsonToTypesInput,
	JsonToTypesOutput
>({
	toolId: 'json-to-types',
	name: 'json_to_types',
	description: describeLocalTool(
		'Infer types from a JSON sample and generate TypeScript type definitions, a Zod schema or a JSON Schema (draft 2020-12).',
		'JSONのサンプルから型を推論し、TypeScriptの型定義・Zodスキーマ・JSON Schema（draft 2020-12）のいずれかを生成する。',
	),
	params: {
		json: {
			type: 'string',
			maxLength: MCP_MAX_TEXT_LENGTH,
			description: 'JSON sample / 元になるJSON',
		},
		format: {
			type: 'string',
			enum: OUTPUT_FORMATS,
			required: false,
			default: 'typescript',
			description:
				'Output format: typescript, zod or json-schema (default: typescript) / 出力形式（省略時: typescript）',
		},
		rootName: {
			type: 'string',
			required: false,
			default: DEFAULT_ROOT_NAME,
			maxLength: MAX_ROOT_NAME_LENGTH,
			description: `Name of the root type; normalized to PascalCase (default: ${DEFAULT_ROOT_NAME}) / ルートの型名。PascalCaseに整える（省略時: ${DEFAULT_ROOT_NAME}）`,
		},
	},
	returns: {
		code: { type: 'string', description: 'Generated code / 生成したコード' },
	},
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	handler(input) {
		const result = convertJsonToTypes(input.json, input.format, input.rootName);
		if (result.status === 'empty') throw new Error('JSONを入力してください。');
		if (result.status === 'error') throw new Error(result.error);
		return limitOutput({ code: result.code });
	},
});
