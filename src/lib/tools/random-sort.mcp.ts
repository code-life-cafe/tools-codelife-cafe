import { defineMcpTool } from '../webmcp/define-tool.ts';
import {
	describeLocalTool,
	limitOutput,
	MCP_MAX_TEXT_LENGTH,
} from '../webmcp/text-tool.ts';
import {
	formatGroups,
	formatShuffled,
	MAX_ITEMS,
	parseItems,
	shuffle,
	splitIntoGroups,
} from './random-sort.ts';

interface ShuffleInput {
	text: string;
}

interface ShuffleOutput {
	itemCount: number;
	skippedEmptyLines: number;
	result: string;
}

interface GroupInput {
	text: string;
	groupCount: number;
}

interface GroupOutput {
	itemCount: number;
	skippedEmptyLines: number;
	groups: string[][];
	result: string;
}

function readItems(text: string) {
	const parsed = parseItems(text);
	if (!parsed.ok) throw new Error(parsed.error);
	if (parsed.items.length === 0) {
		throw new Error('項目がありません。1行に1項目で指定してください。');
	}
	return parsed;
}

const TEXT_PARAM = {
	type: 'string',
	maxLength: MCP_MAX_TEXT_LENGTH,
	description: `Items, one per line (blank lines are skipped, duplicates are kept; up to ${MAX_ITEMS} items) / 項目（1行に1つ。空行は除外し、重複はそのまま扱う。${MAX_ITEMS}項目まで）`,
} as const;

export const shuffleLinesMcpTool = defineMcpTool<ShuffleInput, ShuffleOutput>({
	toolId: 'random-sort',
	name: 'shuffle_lines',
	description: describeLocalTool(
		'Shuffle lines into a random order using the browser’s cryptographic random numbers (unbiased Fisher-Yates). The result differs on every call.',
		'行をランダムな順序に並べ替える。ブラウザの暗号用乱数を使い、偏りのない方法（Fisher-Yates）で並べ替える。結果は呼び出すたびに変わる。',
	),
	params: { text: TEXT_PARAM },
	returns: {
		itemCount: { type: 'integer', description: 'Number of items / 項目数' },
		skippedEmptyLines: {
			type: 'integer',
			description: 'Blank lines skipped / 除外した空行の数',
		},
		result: {
			type: 'string',
			description:
				'Shuffled items, one per line / 並べ替えた結果（1行に1項目）',
		},
	},
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	handler(input) {
		const parsed = readItems(input.text);
		return limitOutput({
			itemCount: parsed.items.length,
			skippedEmptyLines: parsed.skippedEmptyLines,
			result: formatShuffled(shuffle(parsed.items)),
		});
	},
});

export const splitIntoGroupsMcpTool = defineMcpTool<GroupInput, GroupOutput>({
	toolId: 'random-sort',
	name: 'split_into_random_groups',
	description: describeLocalTool(
		'Shuffle lines and split them into the given number of groups as evenly as possible (sizes differ by at most one). The result differs on every call.',
		'行をランダムに並べ替えてから、指定した数のグループへ均等に分ける（人数の差は最大1）。結果は呼び出すたびに変わる。',
	),
	params: {
		text: TEXT_PARAM,
		groupCount: {
			type: 'integer',
			minimum: 1,
			maximum: MAX_ITEMS,
			description:
				'Number of groups (1 or more, not more than the number of items) / グループ数（1以上、項目数以下）',
		},
	},
	returns: {
		itemCount: { type: 'integer', description: 'Number of items / 項目数' },
		skippedEmptyLines: {
			type: 'integer',
			description: 'Blank lines skipped / 除外した空行の数',
		},
		groups: {
			type: 'array',
			description: 'Groups, each an array of items / グループごとの項目の配列',
		},
		result: {
			type: 'string',
			description:
				'Groups as text with headings / 見出し付きのテキストにした結果',
		},
	},
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	handler(input) {
		const parsed = readItems(input.text);
		const split = splitIntoGroups(shuffle(parsed.items), input.groupCount);
		if (!split.ok) throw new Error(split.error);
		return limitOutput({
			itemCount: parsed.items.length,
			skippedEmptyLines: parsed.skippedEmptyLines,
			groups: split.groups,
			result: formatGroups(split.groups),
		});
	},
});
