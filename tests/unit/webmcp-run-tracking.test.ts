import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolCatalog } from '../../src/lib/tools/catalog.ts';
import { createWebMcpTool } from '../../src/lib/webmcp/tool-factory.ts';
import {
	getWebMcpPageSlug,
	provideToolsFromFactory,
} from '../../src/lib/webmcp.ts';

// WebMCP実行の計測（Issue #923）で tool に入れるページのslug
test('getWebMcpPageSlug: パスの先頭セグメントをslugにし、トップは top にする', () => {
	assert.equal(getWebMcpPageSlug('/hash/'), 'hash');
	assert.equal(getWebMcpPageSlug('/cipher/caesar-hiragana/'), 'cipher');
	assert.equal(getWebMcpPageSlug('/cron-checker'), 'cron-checker');
	assert.equal(getWebMcpPageSlug('/'), 'top');
	assert.equal(getWebMcpPageSlug(''), 'top');
});

test('getWebMcpPageSlug: slugの形でないパスは送らない（undefined）', () => {
	assert.equal(getWebMcpPageSlug('/%E3%81%82/'), undefined);
	assert.equal(getWebMcpPageSlug('/Hash/'), undefined);
	assert.equal(getWebMcpPageSlug(`/${'a'.repeat(65)}/`), undefined);
});

test('getWebMcpPageSlug: 公開中のツールページはすべてカタログのidになる', () => {
	for (const tool of toolCatalog) {
		const path = new URL(tool.href, 'https://tools.codelife.cafe').pathname;
		assert.equal(getWebMcpPageSlug(path), tool.id, tool.href);
	}
});

test('provideToolsFromFactory: 計測が使えない環境でもツールの結果は変わらない', async () => {
	const registered: { execute: (input: unknown) => Promise<unknown> }[] = [];
	const g = globalThis as Record<string, unknown>;
	const saved = {
		window: g.window,
		document: g.document,
		location: g.location,
	};
	g.window = {};
	g.document = {
		modelContext: {
			registerTool: (tool: {
				execute: (input: unknown) => Promise<unknown>;
			}) => {
				registered.push(tool);
				return Promise.resolve();
			},
		},
	};
	// location.pathname の取得で例外が出ても実行を止めない
	Object.defineProperty(g, 'location', {
		configurable: true,
		get() {
			throw new Error('location unavailable');
		},
	});
	try {
		const cleanup = provideToolsFromFactory([
			createWebMcpTool<{ n: number }, { doubled: number }>({
				name: 'double_number',
				description: 'test',
				inputSchema: { type: 'object' },
				validate: (input) => ({ ok: true, value: input as { n: number } }),
				execute: ({ n }) => ({ doubled: n * 2 }),
			}),
		]);
		assert.equal(registered.length, 1);
		assert.deepEqual(await registered[0].execute({ n: 21 }), { doubled: 42 });
		cleanup();
	} finally {
		Object.defineProperty(g, 'location', {
			configurable: true,
			writable: true,
			value: saved.location,
		});
		g.window = saved.window;
		g.document = saved.document;
	}
});
