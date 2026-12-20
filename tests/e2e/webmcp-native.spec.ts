import type { CDPSession, Page } from '@playwright/test';
import { toolCatalog } from '../../src/lib/tools/catalog.ts';
import {
	getWebMcpToolNamesByToolId,
	siteWebMcpToolNames,
} from '../../src/lib/webmcp/supported-tools.ts';
import { expect, test } from './fixtures/base';

// ChromiumのネイティブWebMCP実装（document.modelContext）で、登録と実行を確かめる（Issue #918）。
// 他のWebMCPのE2Eは document.modelContext / navigator.modelContext を mock に差し替えて
// 登録内容を見ている。ここでは mock を使わず、ネイティブの document.modelContext.getTools() で
// 登録を確かめ、ブラウザ内エージェントと同じ経路（Chrome DevTools Protocol の WebMCP ドメイン:
// invokeTool / toolResponded）でツールを実行する。登録・解除の回数は toolsAdded / toolsRemoved で数える。
// ネイティブ実装はスキーマを検査するので、mock では見つからない登録拒否もここで落ちる。
//
// WebMCP は Chrome では Origin Trial かテスト用フラグでしか有効にならないため、
// このファイルだけ --enable-features=WebMCP（chrome://flags/#enable-webmcp-testing 相当）で起動する。
// 登録処理は画面幅に依存しないので、デスクトップの chromium プロジェクトだけで実行する。
test.use({ launchOptions: { args: ['--enable-features=WebMCP'] } });

test.beforeEach(({ browserName }, testInfo) => {
	test.skip(
		browserName !== 'chromium' || testInfo.project.name !== 'chromium',
		'ネイティブWebMCPはデスクトップChromiumプロジェクトだけで確認する',
	);
});

interface ToolResponse {
	invocationId: string;
	status: 'Completed' | 'Canceled' | 'Error';
	output?: unknown;
	errorText?: string;
}

class NativeWebMcpClient {
	private readonly responses = new Map<string, ToolResponse>();
	/** CDP の toolsAdded / toolsRemoved で数えた、ツール名ごとの追加・削除回数 */
	readonly added = new Map<string, number>();
	readonly removed = new Map<string, number>();

	private constructor(
		private readonly page: Page,
		private readonly session: CDPSession,
	) {
		session.on('WebMCP.toolResponded', (event) => {
			const response = event as unknown as ToolResponse;
			this.responses.set(response.invocationId, response);
		});
		const count = (target: Map<string, number>) => (event: unknown) => {
			for (const tool of (event as { tools: { name: string }[] }).tools) {
				target.set(tool.name, (target.get(tool.name) ?? 0) + 1);
			}
		};
		session.on('WebMCP.toolsAdded', count(this.added));
		session.on('WebMCP.toolsRemoved', count(this.removed));
	}

	static async connect(page: Page): Promise<NativeWebMcpClient> {
		const session = await page.context().newCDPSession(page);
		const client = new NativeWebMcpClient(page, session);
		// enable 時点で登録済みのツールも toolsAdded で届く
		await session.send('WebMCP.enable' as never);
		return client;
	}

	/** ページの document.modelContext.getTools() が返すツール名（登録順） */
	async toolNames(): Promise<string[]> {
		return this.page.evaluate(async () => {
			const ctx = (
				document as unknown as {
					modelContext?: { getTools?: () => Promise<{ name: string }[]> };
				}
			).modelContext;
			if (!ctx?.getTools) return [];
			return (await ctx.getTools()).map((tool) => tool.name);
		});
	}

	async waitForTools(expected: readonly string[]): Promise<void> {
		await expect
			.poll(async () => [...(await this.toolNames())].sort(), {
				message: 'ネイティブ document.modelContext に登録されたツール',
			})
			.toEqual([...expected].sort());
	}

	async invoke(
		toolName: string,
		input: Record<string, unknown>,
	): Promise<ToolResponse> {
		const { frameTree } = (await this.session.send('Page.getFrameTree')) as {
			frameTree: { frame: { id: string } };
		};
		const { invocationId } = (await this.session.send(
			'WebMCP.invokeTool' as never,
			{ frameId: frameTree.frame.id, toolName, input } as never,
		)) as { invocationId: string };
		await expect
			.poll(() => this.responses.has(invocationId), {
				message: `${toolName} の応答`,
			})
			.toBe(true);
		return this.responses.get(invocationId) as ToolResponse;
	}

	/** 成功した呼び出しの出力を返す。サイトのエラー（isError）も失敗として扱う */
	async call(
		toolName: string,
		input: Record<string, unknown>,
	): Promise<Record<string, unknown>> {
		const response = await this.invoke(toolName, input);
		expect(response.status, JSON.stringify(response)).toBe('Completed');
		const output = response.output as Record<string, unknown>;
		expect(output.isError, JSON.stringify(output)).toBeUndefined();
		return output;
	}

	/** サイトが返す、AIが入力を直せるエラー文を返す */
	async callExpectingError(
		toolName: string,
		input: Record<string, unknown>,
	): Promise<string> {
		const response = await this.invoke(toolName, input);
		expect(response.status, JSON.stringify(response)).toBe('Completed');
		const output = response.output as { error?: unknown; isError?: unknown };
		expect(output.isError, JSON.stringify(output)).toBe(true);
		expect(typeof output.error).toBe('string');
		return output.error as string;
	}
}

test.describe('ネイティブWebMCPでの発見と実行', () => {
	test('トップで list_tools・search_tools を発見し、検索とエラーを返せる', async ({
		page,
	}) => {
		const client = await NativeWebMcpClient.connect(page);
		await page.goto('/');
		await client.waitForTools(siteWebMcpToolNames);

		const list = await client.call('list_tools', {});
		const listed = list.tools as { id: string; url: string }[];
		// トップの list_tools は公開中のツールだけを返す（src/pages/index.astro）
		expect(listed.length).toBe(
			toolCatalog.filter((t) => t.published !== false).length,
		);

		const search = await client.call('search_tools', { query: 'ハッシュ' });
		const hits = search.tools as { id: string; url: string }[];
		expect(hits[0]).toMatchObject({
			id: 'hash',
			url: 'https://tools.codelife.cafe/hash/',
			webMcpSupported: true,
			webMcpToolNames: ['generate_hash'],
		});
		// WebMCP の関数名でも検索できる（#918 P1-A）
		const byName = await client.call('search_tools', { query: 'format_json' });
		expect((byName.tools as { id: string }[]).map((t) => t.id)).toEqual([
			'json-formatter',
		]);

		expect(await client.callExpectingError('search_tools', {})).toContain(
			'"query"',
		);
		expect(
			await client.callExpectingError('search_tools', { query: '   ' }),
		).toContain('空にできません');
	});

	test('/hash/ の generate_hash が正しい値と修正可能なエラーを返す', async ({
		page,
	}) => {
		const client = await NativeWebMcpClient.connect(page);
		await page.goto('/hash/');
		await client.waitForTools(['generate_hash']);

		expect(
			await client.call('generate_hash', {
				text: 'hello',
				algorithm: 'sha-256',
			}),
		).toEqual({
			hash: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
		});

		expect(
			await client.callExpectingError('generate_hash', { text: 'hello' }),
		).toContain('"algorithm" は必須です');
		expect(
			await client.callExpectingError('generate_hash', {
				text: 'hello',
				algorithm: 'sha256',
			}),
		).toContain('md5, sha-256, sha-512');
	});

	test('/json-formatter/ の format_json が整形・最小化・構文エラーを返す', async ({
		page,
	}) => {
		const client = await NativeWebMcpClient.connect(page);
		await page.goto('/json-formatter/');
		await client.waitForTools(['format_json']);

		expect(
			await client.call('format_json', {
				json: '{"a":1,"big":12345678901234567890}',
			}),
		).toEqual({ output: '{\n  "a": 1,\n  "big": 12345678901234567890\n}' });
		expect(
			await client.call('format_json', {
				json: '{ "a" : [1, 2] }',
				minify: true,
			}),
		).toEqual({ output: '{"a":[1,2]}' });
		expect(
			await client.callExpectingError('format_json', { json: '{"a":' }),
		).toContain('JSON構文エラー');
		expect(
			await client.callExpectingError('format_json', { json: '{}', indent: 3 }),
		).toContain('"indent"');
	});

	test('WebMCPの実行を tool_run（source=api）で計測し、入力・出力・関数名は送らない（#923）', async ({
		page,
	}) => {
		const events: { event: string; props: Record<string, unknown> }[] = [];
		const bodies: string[] = [];
		await page.route('**/api/event', async (route) => {
			const body = route.request().postData() ?? '';
			bodies.push(body);
			try {
				events.push(JSON.parse(body));
			} catch {
				/* 計測以外の本文は無視 */
			}
			await route.fulfill({ status: 204 });
		});
		const client = await NativeWebMcpClient.connect(page);
		await page.goto('/hash/');
		await client.waitForTools(['generate_hash']);

		const marker = 'WEBMCP_PRIVACY_MARKER_923';
		const output = await client.call('generate_hash', {
			text: marker,
			algorithm: 'sha-256',
		});
		// 入力の検証で失敗する呼び出しも、実行の試行として1回数える
		await client.callExpectingError('generate_hash', { text: marker });

		const apiRuns = () =>
			events.filter((e) => e.event === 'tool_run' && e.props.source === 'api');
		await expect.poll(() => apiRuns().length).toBe(2);
		for (const run of apiRuns()) {
			expect(Object.keys(run.props).sort()).toEqual([
				'dedupeKey',
				'source',
				'tool',
			]);
			expect(run.props.tool).toBe('hash');
		}
		const sent = bodies.join('\n');
		expect(sent).not.toContain(marker);
		expect(sent).not.toContain(String(output.hash));
		expect(sent).not.toContain('generate_hash');
		// エージェントの実行では、人の操作の指標（tool_engage）を発火させない
		expect(events.some((e) => e.event === 'tool_engage')).toBe(false);

		// トップのサイト共通ツールは tool=top で数える
		await page.goto('/');
		await client.waitForTools(siteWebMcpToolNames);
		await client.call('search_tools', { query: marker });
		await expect
			.poll(() => apiRuns().filter((e) => e.props.tool === 'top').length)
			.toBe(1);
		expect(bodies.join('\n')).not.toContain(marker);
	});

	test('ページを移ると前のページのツールが残らず、重複登録もない', async ({
		page,
	}) => {
		const client = await NativeWebMcpClient.connect(page);
		await page.goto('/hash/');
		await client.waitForTools(['generate_hash']);
		await page.goto('/');
		await client.waitForTools(siteWebMcpToolNames);
		const names = await client.toolNames();
		expect(names).not.toContain('generate_hash');
		expect(new Set(names).size).toBe(names.length);
		// 各ページで1回ずつだけ登録される。CDPの追加・削除イベントの回数で、登録→解除→再登録の
		// 繰り返しがないことを確かめる（同名の重複登録の試行はネイティブ側が拒否し、追加イベントも
		// 出ないため、ここでは検出できない）。前のページのツールの削除イベントは、遷移で出る場合も1回までに限る
		expect(client.added.get('generate_hash')).toBe(1);
		expect(client.removed.get('generate_hash') ?? 0).toBeLessThanOrEqual(1);
		for (const name of siteWebMcpToolNames) {
			expect(client.added.get(name), name).toBe(1);
			expect(client.removed.get(name) ?? 0, name).toBe(0);
		}
	});
});

const hrefById = new Map(toolCatalog.map((t) => [t.id, t.href]));

test.describe('ネイティブWebMCPが対応表の全ツールを受け付ける', () => {
	for (const [toolId, names] of getWebMcpToolNamesByToolId()) {
		test(`${toolId}: ${names.join(', ')}`, async ({ page }) => {
			const href = hrefById.get(toolId);
			expect(href, `${toolId} の href`).toBeDefined();
			const client = await NativeWebMcpClient.connect(page);
			await page.goto(href as string);
			await client.waitForTools(names);
		});
	}
});
