import { defineMcpTool } from '../webmcp/define-tool.ts';
import { describeLocalTool } from '../webmcp/text-tool.ts';
import {
	type ExportFormat,
	FIELD_LABELS,
	type FieldType,
	generateDummyData,
} from './dummy-data.ts';

const FIELD_TYPES = Object.keys(FIELD_LABELS) as FieldType[];
const FORMATS = [
	'json',
	'csv',
	'tsv',
] as const satisfies readonly ExportFormat[];
const MAX_COUNT = 1000;
const MAX_FIELDS_LENGTH = 200;
const DEFAULT_FIELDS = FIELD_TYPES.join(',');

interface DummyDataInput {
	fields: string;
	count: number;
	format: ExportFormat;
}

interface DummyDataOutput {
	output: string;
}

/** "name,email" のようなカンマ区切りの項目名を解析する。指定順を保ち、重複は1つにまとめる。 */
function parseFields(text: string): FieldType[] {
	const fields: FieldType[] = [];
	for (const part of text.split(',')) {
		const token = part.trim();
		if (!(FIELD_TYPES as string[]).includes(token)) {
			throw new Error(
				`"fields" must be comma-separated names from: ${FIELD_TYPES.join(', ')} / "fields" は次の項目名をカンマ区切りで指定してください: ${FIELD_TYPES.join(', ')}`,
			);
		}
		if (!fields.includes(token as FieldType)) fields.push(token as FieldType);
	}
	return fields;
}

export const dummyDataMcpTool = defineMcpTool<DummyDataInput, DummyDataOutput>({
	toolId: 'dummy-data',
	name: 'generate_dummy_data',
	description: describeLocalTool(
		'Generate fictitious Japanese test data (name, kana, email, phone, zip code, address, company, department, date, number) as JSON, CSV or TSV. Values are random and do not refer to real people; the result differs on every call.',
		'日本語の架空のテストデータ（氏名・フリガナ・メール・電話番号・郵便番号・住所・会社名・部署名・日付・数値）を JSON・CSV・TSV で生成する。値はランダムで実在の人物を指さない。結果は呼び出すたびに変わる。',
	),
	params: {
		fields: {
			type: 'string',
			required: false,
			default: DEFAULT_FIELDS,
			maxLength: MAX_FIELDS_LENGTH,
			description: `Comma-separated field names in output order: ${FIELD_TYPES.join(', ')} (default: all) / 出力する項目名をカンマ区切りで、出力したい順に指定（省略時: すべて）`,
		},
		count: {
			type: 'integer',
			required: false,
			default: 10,
			minimum: 1,
			maximum: MAX_COUNT,
			description: `Number of records, 1 to ${MAX_COUNT} (default: 10) / 生成件数（1〜${MAX_COUNT}、省略時: 10）`,
		},
		format: {
			type: 'string',
			enum: FORMATS,
			required: false,
			default: 'json',
			description:
				'Output format (default: json). JSON keys are the field names; CSV/TSV headers are Japanese labels / 出力形式（省略時: json）。JSONのキーは項目名、CSV・TSVの見出しは日本語',
		},
	},
	returns: {
		output: {
			type: 'string',
			description: 'Generated data as text / 生成したデータ（テキスト）',
		},
	},
	annotations: { readOnlyHint: true },
	handler(input) {
		return {
			output: generateDummyData(
				parseFields(input.fields),
				input.count,
				input.format,
			),
		};
	},
});
