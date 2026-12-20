import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	createSiteTools,
	type SiteToolSummary,
} from '../../src/lib/webmcp/tools/site.webmcp.ts';

const FIXTURE_CATALOG: SiteToolSummary[] = [
	{
		id: 'zenkaku-hankaku',
		title: '全角↔半角変換',
		description: 'カタカナ・英数字・記号の全角半角を一括変換。',
		url: 'https://tools.codelife.cafe/zenkaku-hankaku/',
		category: 'テキスト変換',
		keywords: ['全角', '半角', 'カタカナ'],
		// WebMCP非対応ツールとして扱うフィクスチャ（実際の対応状況とは無関係）
		webMcpToolNames: [],
	},
	{
		id: 'hash',
		title: 'ハッシュ生成',
		description: 'MD5 / SHA-256 / SHA-512 のハッシュ値を計算。',
		url: 'https://tools.codelife.cafe/hash/',
		category: '開発ツール',
		keywords: ['hash', 'sha256', 'checksum'],
		webMcpToolNames: ['generate_hash'],
	},
];

function getTool(name: string) {
	const tool = createSiteTools(FIXTURE_CATALOG).find((t) => t.name === name);
	assert.ok(tool, `tool "${name}" should exist`);
	return tool;
}

// --- list_tools ---

test('list_tools: 全ツールをkeywordsなしのサマリーで返す', async () => {
	const result = await getTool('list_tools').run({});
	assert.ok(result.ok);
	const { tools } = result.value as { tools: Record<string, unknown>[] };
	assert.equal(tools.length, 2);
	assert.deepEqual(tools[0], {
		id: 'zenkaku-hankaku',
		title: '全角↔半角変換',
		description: 'カタカナ・英数字・記号の全角半角を一括変換。',
		url: 'https://tools.codelife.cafe/zenkaku-hankaku/',
		category: 'テキスト変換',
		webMcpSupported: false,
		webMcpToolNames: [],
	});
});

test('list_tools: WebMCP対応ツールは対応有無と関数名を返す', async () => {
	const result = await getTool('list_tools').run({});
	assert.ok(result.ok);
	const { tools } = result.value as { tools: Record<string, unknown>[] };
	assert.deepEqual(tools[1], {
		id: 'hash',
		title: 'ハッシュ生成',
		description: 'MD5 / SHA-256 / SHA-512 のハッシュ値を計算。',
		url: 'https://tools.codelife.cafe/hash/',
		category: '開発ツール',
		webMcpSupported: true,
		webMcpToolNames: ['generate_hash'],
	});
});

test('list_tools: 出力の関数名配列は入力カタログと別の配列にする', async () => {
	const result = await getTool('list_tools').run({});
	assert.ok(result.ok);
	const { tools } = result.value as { tools: { webMcpToolNames: string[] }[] };
	assert.notEqual(tools[1].webMcpToolNames, FIXTURE_CATALOG[1].webMcpToolNames);
});

test('list_tools: undefined / null 入力も許容する', async () => {
	assert.ok((await getTool('list_tools').run(undefined)).ok);
	assert.ok((await getTool('list_tools').run(null)).ok);
});

test('list_tools: オブジェクト以外の入力は拒否する', async () => {
	assert.equal((await getTool('list_tools').run('x')).ok, false);
	assert.equal((await getTool('list_tools').run(42)).ok, false);
	assert.equal((await getTool('list_tools').run([])).ok, false);
	assert.equal((await getTool('list_tools').run(['x'])).ok, false);
});

// --- search_tools ---

test('search_tools: タイトルの部分一致で検索できる', async () => {
	const result = await getTool('search_tools').run({ query: '半角' });
	assert.ok(result.ok);
	const { tools } = result.value as { tools: { id: string }[] };
	assert.deepEqual(
		tools.map((t) => t.id),
		['zenkaku-hankaku'],
	);
});

test('search_tools: キーワードに大文字小文字を区別せず一致する', async () => {
	const result = await getTool('search_tools').run({ query: 'SHA256' });
	assert.ok(result.ok);
	const { tools } = result.value as { tools: { id: string }[] };
	assert.deepEqual(
		tools.map((t) => t.id),
		['hash'],
	);
});

test('search_tools: カテゴリでも一致する', async () => {
	const result = await getTool('search_tools').run({ query: '開発' });
	assert.ok(result.ok);
	const { tools } = result.value as { tools: { id: string }[] };
	assert.deepEqual(
		tools.map((t) => t.id),
		['hash'],
	);
});

test('search_tools: WebMCPツール名でも一致し、対応有無と関数名を返す', async () => {
	const result = await getTool('search_tools').run({ query: 'generate_HASH' });
	assert.ok(result.ok);
	const { tools } = result.value as {
		tools: {
			id: string;
			webMcpSupported: boolean;
			webMcpToolNames: string[];
		}[];
	};
	assert.deepEqual(tools, [
		{
			id: 'hash',
			title: 'ハッシュ生成',
			description: 'MD5 / SHA-256 / SHA-512 のハッシュ値を計算。',
			url: 'https://tools.codelife.cafe/hash/',
			category: '開発ツール',
			webMcpSupported: true,
			webMcpToolNames: ['generate_hash'],
		},
	]);
});

test('search_tools: 一致なしは空配列を返す', async () => {
	const result = await getTool('search_tools').run({
		query: '存在しないツール名',
	});
	assert.ok(result.ok);
	assert.deepEqual(result.value, { tools: [] });
});

test('search_tools: queryが空・空白のみ・非文字列・欠落なら失敗する', async () => {
	const tool = getTool('search_tools');
	assert.equal((await tool.run({ query: '' })).ok, false);
	assert.equal((await tool.run({ query: '   ' })).ok, false);
	assert.equal((await tool.run({ query: 42 })).ok, false);
	assert.equal((await tool.run({})).ok, false);
	assert.equal((await tool.run('半角')).ok, false);
});

test('search_tools: 200文字を超えるqueryは拒否する', async () => {
	const result = await getTool('search_tools').run({ query: 'あ'.repeat(201) });
	assert.equal(result.ok, false);
	assert.ok(
		(await getTool('search_tools').run({ query: 'あ'.repeat(200) })).ok,
	);
});

test('search_tools: 前後の空白を含めて200文字を超えるqueryも拒否する', async () => {
	const tool = getTool('search_tools');
	const padded = `${' '.repeat(10_000)}半角${' '.repeat(10_000)}`;
	assert.equal((await tool.run({ query: padded })).ok, false);
});

test('search_tools: 配列の入力は拒否する', async () => {
	assert.equal((await getTool('search_tools').run([])).ok, false);
});

test('search_tools: inputSchema の query は runtime と同じ長さ制約を宣言する', () => {
	const schema = getTool('search_tools').inputSchema as {
		properties: { query: { minLength?: number; maxLength?: number } };
	};
	assert.equal(schema.properties.query.minLength, 1);
	assert.equal(schema.properties.query.maxLength, 200);
});
