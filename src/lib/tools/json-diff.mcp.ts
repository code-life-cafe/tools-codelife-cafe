import { defineMcpTool } from '../webmcp/define-tool.ts';
import {
	describeLocalTool,
	joinWithinLimit,
	limitOutput,
	MCP_MAX_TEXT_LENGTH,
} from '../webmcp/text-tool.ts';
import {
	countEntries,
	diffJson,
	formatDiffAsText,
	type JsonDiffCounts,
	parseJsonInput,
} from './json-diff.ts';

interface JsonDiffInput {
	before: string;
	after: string;
	ignoreArrayOrder: boolean;
}

interface JsonDiffOutput extends JsonDiffCounts {
	identical: boolean;
	diff: string;
	truncated: boolean;
}

export const jsonDiffMcpTool = defineMcpTool<JsonDiffInput, JsonDiffOutput>({
	toolId: 'json-diff',
	name: 'diff_json',
	description: describeLocalTool(
		'Compare two JSON documents by structure (key order and whitespace are ignored) and list added, removed and changed values with their paths.',
		'2つのJSONを構造で比較し（キーの順序と空白の違いは無視）、追加・削除・変更された値をパス付きで返す。',
	),
	params: {
		before: {
			type: 'string',
			maxLength: MCP_MAX_TEXT_LENGTH,
			description: 'JSON text before the change / 変更前のJSON',
		},
		after: {
			type: 'string',
			maxLength: MCP_MAX_TEXT_LENGTH,
			description: 'JSON text after the change / 変更後のJSON',
		},
		ignoreArrayOrder: {
			type: 'boolean',
			required: false,
			default: false,
			description:
				'Compare arrays as collections, ignoring element order (default: false) / 配列の要素の順序の違いを無視する（省略時: false）',
		},
	},
	returns: {
		identical: {
			type: 'boolean',
			description: 'True when there is no difference / 差分がなければ true',
		},
		added: {
			type: 'integer',
			description: 'Number of added values / 追加の件数',
		},
		removed: {
			type: 'integer',
			description: 'Number of removed values / 削除の件数',
		},
		changed: {
			type: 'integer',
			description: 'Number of changed values / 変更の件数',
		},
		diff: {
			type: 'string',
			description:
				'One difference per line: "+ path: value" (added), "- path: value" (removed), "~ path: before → after" (changed) / 差分を1件1行で表したテキスト（+ 追加、- 削除、~ 変更）',
		},
		truncated: {
			type: 'boolean',
			description:
				'True when the list was cut off at the maximum number of differences / 差分が上限件数で打ち切られた場合は true',
		},
	},
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	handler(input) {
		// 片方だけ不正なときも、どちらが原因かを分けて伝える
		const before = parseJsonInput(input.before);
		if (!before.ok) throw new Error(`before: ${before.error}`);
		const after = parseJsonInput(input.after);
		if (!after.ok) throw new Error(`after: ${after.error}`);
		const { entries, truncated } = diffJson(before.value, after.value, {
			ignoreArrayOrder: input.ignoreArrayOrder,
		});
		return limitOutput({
			identical: entries.length === 0,
			...countEntries(entries),
			// 深い入れ子ではパスの繰り返しで差分が入力の数百倍になるため、1件ずつ足して上限を確かめる
			diff: joinWithinLimit(
				entries.map((entry) => formatDiffAsText([entry])),
				'\n',
			),
			truncated,
		});
	},
});
