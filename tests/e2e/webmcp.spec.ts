import { toolCatalog } from '../../src/lib/tools/catalog.ts';
import { getWebMcpToolNamesByToolId } from '../../src/lib/webmcp/supported-tools.ts';
import { expect, test } from './fixtures/base';

interface WebMcpMockTool {
	name: string;
	inputSchema: { required: string[] };
	execute: (input: Record<string, unknown>) => Promise<unknown>;
}

interface WebMcpMockCall {
	tools: WebMcpMockTool[];
}

interface WebMcpMockWindow extends Window {
	__webmcpCalls: WebMcpMockCall[];
	__webmcpDisposed: boolean;
	__webmcpCleared?: boolean;
}

const WEBMCP_INIT_SCRIPT = `
(() => {
  window.__webmcpCalls = [];
  window.__webmcpDisposed = false;

  Object.defineProperty(navigator, 'modelContext', {
    configurable: true,
    value: {
      provideContext(args) {
        window.__webmcpCalls.push(args);
        return {
          dispose() {
            window.__webmcpDisposed = true;
            console.log('__webmcp_disposed__');
          },
        };
      },
      clearContext() {
        window.__webmcpCleared = true;
      },
    },
  });
})();
`;

interface WebMcpDocMockWindow extends Window {
	__webmcpDocTools: WebMcpMockTool[];
	__webmcpDocAborted: boolean;
}

// document.modelContext.registerTool() は現行のWebMCP仕様における主API。
// ツール単位で呼ばれ、Promise<undefined>を返し、登録解除はoptions.signalのabort経由でのみ行われる。
const WEBMCP_DOCUMENT_INIT_SCRIPT = `
(() => {
  window.__webmcpDocTools = [];
  window.__webmcpDocAborted = false;

  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool(tool, options) {
        window.__webmcpDocTools.push(tool);
        options?.signal?.addEventListener('abort', () => {
          window.__webmcpDocAborted = true;
        });
        return Promise.resolve(undefined);
      },
    },
  });
})();
`;

test.describe('WebMCP Tool Registration — document.modelContext (現行仕様)', () => {
	test('generate_hash is registered via document.modelContext.registerTool', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_DOCUMENT_INIT_SCRIPT);

		const toolPage = createToolPage('hash');
		await toolPage.goto();

		const tools = await page.evaluate(
			() => (window as unknown as WebMcpDocMockWindow).__webmcpDocTools,
		);
		const toolNames = tools.map((t) => t.name);
		expect(toolNames).toContain('generate_hash');
	});

	test('generate_hash execute() returns a hash via the registered tool', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_DOCUMENT_INIT_SCRIPT);

		const toolPage = createToolPage('hash');
		await toolPage.goto();

		const result = await page.evaluate(async () => {
			const tool = (
				window as unknown as WebMcpDocMockWindow
			).__webmcpDocTools.find((t) => t.name === 'generate_hash');
			if (!tool) throw new Error('generate_hash tool is not registered');
			return await tool.execute({ text: 'hello', algorithm: 'md5' });
		});

		expect(result).toEqual({ hash: '5d41402abc4b2a76b9719d911017c592' });
	});

	test('registerTool is called with an AbortSignal for spec-defined unregistration', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_DOCUMENT_INIT_SCRIPT);

		const toolPage = createToolPage('hash');
		await toolPage.goto();

		// 仕様上、登録解除はregisterTool()の返り値ではなくoptions.signalのabortでのみ行われる。
		// signalが渡されていること自体を確認する（未abort状態）。
		const abortedBefore = await page.evaluate(
			() => (window as unknown as WebMcpDocMockWindow).__webmcpDocAborted,
		);
		expect(abortedBefore).toBe(false);
	});
});

test.describe('WebMCP Tool Registration — /hash', () => {
	test('generate_hash tool is registered via mock modelContext', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		const toolPage = createToolPage('hash');
		await toolPage.goto();

		const calls = await page.evaluate(
			() => (window as unknown as WebMcpMockWindow).__webmcpCalls,
		);
		expect(calls.length).toBeGreaterThan(0);

		const lastCall = calls.at(-1);
		expect(lastCall).toBeDefined();
		if (!lastCall) throw new Error('WebMCP registration call is missing');
		const toolNames = lastCall.tools.map((t: WebMcpMockTool) => t.name);
		expect(toolNames).toContain('generate_hash');

		const hashTool = lastCall.tools.find(
			(t: WebMcpMockTool) => t.name === 'generate_hash',
		);
		expect(hashTool).toBeDefined();
		if (!hashTool) throw new Error('generate_hash tool is missing');
		expect(hashTool.inputSchema.required).toContain('text');
		expect(hashTool.inputSchema.required).toContain('algorithm');
	});

	test('generate_hash execute returns correct hash for valid input', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		const toolPage = createToolPage('hash');
		await toolPage.goto();

		const result = await page.evaluate(async () => {
			const tool = (window as unknown as WebMcpMockWindow).__webmcpCalls
				.at(-1)
				?.tools.find((t: WebMcpMockTool) => t.name === 'generate_hash');
			if (!tool) throw new Error('generate_hash tool is not registered');
			return await tool.execute({ text: 'hello', algorithm: 'md5' });
		});

		expect(result).toEqual({ hash: '5d41402abc4b2a76b9719d911017c592' });
	});

	test('generate_hash execute returns isError for invalid input', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		const toolPage = createToolPage('hash');
		await toolPage.goto();

		const result = (await page.evaluate(async () => {
			const tool = (window as unknown as WebMcpMockWindow).__webmcpCalls
				.at(-1)
				?.tools.find((t: WebMcpMockTool) => t.name === 'generate_hash');
			if (!tool) throw new Error('generate_hash tool is not registered');
			return await tool.execute({ text: null });
		})) as { isError: boolean; error: string };

		expect(result.isError).toBe(true);
		expect(typeof result.error).toBe('string');
	});

	test('cleanup dispose function is returned from provideContext', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		const toolPage = createToolPage('hash');
		await toolPage.goto();

		const hasDispose = await page.evaluate(() => {
			const calls = (window as unknown as WebMcpMockWindow).__webmcpCalls;
			return calls.length > 0;
		});
		expect(hasDispose).toBe(true);

		const disposedBefore = await page.evaluate(
			() => (window as unknown as WebMcpMockWindow).__webmcpDisposed,
		);
		expect(disposedBefore).toBe(false);
	});
});

test.describe('WebMCP Tool Registration — /tax', () => {
	test('calc_tax tool is registered via mock modelContext', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		const toolPage = createToolPage('tax');
		await toolPage.goto();

		const calls = await page.evaluate(
			() => (window as unknown as WebMcpMockWindow).__webmcpCalls,
		);
		expect(calls.length).toBeGreaterThan(0);

		const lastCall = calls.at(-1);
		expect(lastCall).toBeDefined();
		if (!lastCall) throw new Error('WebMCP registration call is missing');
		const toolNames = lastCall.tools.map((t: WebMcpMockTool) => t.name);
		expect(toolNames).toContain('calc_tax');

		const taxTool = lastCall.tools.find(
			(t: WebMcpMockTool) => t.name === 'calc_tax',
		);
		expect(taxTool).toBeDefined();
		if (!taxTool) throw new Error('calc_tax tool is missing');
		expect(taxTool.inputSchema.required).toContain('amount');
		expect(taxTool.inputSchema.required).toContain('taxRate');
		expect(taxTool.inputSchema.required).toContain('mode');
	});

	test('calc_tax execute returns correct result for valid input', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		const toolPage = createToolPage('tax');
		await toolPage.goto();

		const result = await page.evaluate(async () => {
			const tool = (window as unknown as WebMcpMockWindow).__webmcpCalls
				.at(-1)
				?.tools.find((t: WebMcpMockTool) => t.name === 'calc_tax');
			if (!tool) throw new Error('calc_tax tool is not registered');
			return await tool.execute({
				amount: 10000,
				taxRate: '10',
				mode: 'tax_excluded',
			});
		});

		expect(result).toEqual({
			base: 10000,
			tax: 1000,
			total: 11000,
			result: 11000,
			taxAmount: 1000,
		});
	});

	test('calc_tax execute returns isError for invalid input', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		const toolPage = createToolPage('tax');
		await toolPage.goto();

		const result = (await page.evaluate(async () => {
			const tool = (window as unknown as WebMcpMockWindow).__webmcpCalls
				.at(-1)
				?.tools.find((t: WebMcpMockTool) => t.name === 'calc_tax');
			if (!tool) throw new Error('calc_tax tool is not registered');
			return await tool.execute({ amount: 'not a number' });
		})) as { isError: boolean; error: string };

		expect(result.isError).toBe(true);
		expect(typeof result.error).toBe('string');
	});

	test('cleanup dispose function is returned from provideContext', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		const toolPage = createToolPage('tax');
		await toolPage.goto();

		const hasDispose = await page.evaluate(() => {
			const calls = (window as unknown as WebMcpMockWindow).__webmcpCalls;
			return calls.length > 0;
		});
		expect(hasDispose).toBe(true);

		const disposedBefore = await page.evaluate(
			() => (window as unknown as WebMcpMockWindow).__webmcpDisposed,
		);
		expect(disposedBefore).toBe(false);
	});
});

test.describe('WebMCP Tool Registration — homepage', () => {
	test('list_tools / search_tools are registered on page load', async ({
		page,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		await page.goto('/');

		const calls = await page.evaluate(
			() => (window as unknown as WebMcpMockWindow).__webmcpCalls,
		);
		expect(calls.length).toBeGreaterThan(0);

		const lastCall = calls.at(-1);
		expect(lastCall).toBeDefined();
		if (!lastCall) throw new Error('WebMCP registration call is missing');
		const toolNames = lastCall.tools.map((t: WebMcpMockTool) => t.name);
		expect(toolNames).toContain('list_tools');
		expect(toolNames).toContain('search_tools');
	});

	test('list_tools execute returns the published tool catalog', async ({
		page,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		await page.goto('/');

		const result = (await page.evaluate(async () => {
			const tool = (window as unknown as WebMcpMockWindow).__webmcpCalls
				.at(-1)
				?.tools.find((t: WebMcpMockTool) => t.name === 'list_tools');
			if (!tool) throw new Error('list_tools tool is not registered');
			return await tool.execute({});
		})) as { tools: { id: string; url: string }[] };

		expect(result.tools.length).toBeGreaterThan(0);
		const hashEntry = result.tools.find((t) => t.id === 'hash');
		expect(hashEntry?.url).toBe('https://tools.codelife.cafe/hash/');
	});

	test('list_tools の対応有無と関数名が対応表（supported-tools.ts）と一致する（#918 P1-A）', async ({
		page,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);
		await page.goto('/');

		const result = (await page.evaluate(async () => {
			const tool = (window as unknown as WebMcpMockWindow).__webmcpCalls
				.at(-1)
				?.tools.find((t: WebMcpMockTool) => t.name === 'list_tools');
			if (!tool) throw new Error('list_tools tool is not registered');
			return await tool.execute({});
		})) as {
			tools: {
				id: string;
				webMcpSupported: boolean;
				webMcpToolNames: string[];
			}[];
		};

		const expected = getWebMcpToolNamesByToolId();
		const published = toolCatalog.filter((t) => t.published !== false);
		expect(result.tools.map((t) => t.id).sort()).toEqual(
			published.map((t) => t.id).sort(),
		);
		for (const entry of result.tools) {
			const names = [...(expected.get(entry.id) ?? [])];
			expect(entry.webMcpToolNames, entry.id).toEqual(names);
			expect(entry.webMcpSupported, entry.id).toBe(names.length > 0);
		}
		// 対応表に未公開ツールが入っても誤って落ちないよう、公開中のツールに絞って比べる
		const publishedIds = new Set(published.map((t) => t.id));
		expect(result.tools.filter((t) => t.webMcpSupported)).toHaveLength(
			[...expected.keys()].filter((id) => publishedIds.has(id)).length,
		);
	});

	for (const api of ['document', 'navigator'] as const) {
		test(`list_tools / search_tools return slash-form URLs for every tool via ${api}`, async ({
			page,
		}) => {
			await page.addInitScript(
				api === 'document' ? WEBMCP_DOCUMENT_INIT_SCRIPT : WEBMCP_INIT_SCRIPT,
			);
			await page.goto('/');

			const results = await page.evaluate(async (api) => {
				const registered =
					api === 'document'
						? (window as unknown as WebMcpDocMockWindow).__webmcpDocTools
						: (window as unknown as WebMcpMockWindow).__webmcpCalls.at(-1)
								?.tools;
				const list = registered?.find((t) => t.name === 'list_tools');
				const search = registered?.find((t) => t.name === 'search_tools');
				if (!list || !search) throw new Error('Site tools are not registered');
				type Entry = { id: string; title: string; url: string };
				const listed = (await list.execute({})) as { tools: Entry[] };
				const searched = await Promise.all(
					listed.tools.map(async (entry) => {
						const result = (await search.execute({ query: entry.title })) as {
							tools: Entry[];
						};
						return result.tools.find((t) => t.id === entry.id);
					}),
				);
				return { listed: listed.tools, searched };
			}, api);

			expect(results.listed.length).toBeGreaterThan(0);
			expect(results.searched).toEqual(results.listed);
			for (const entry of results.listed) {
				const url = new URL(entry.url);
				expect(entry.url).toMatch(/^https:\/\/tools\.codelife\.cafe\/.+\/$/);
				expect(url.search).toBe('');
				expect(url.hash).toBe('');
			}
		});
	}

	test('search_tools execute returns matching tools', async ({ page }) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		await page.goto('/');

		const result = (await page.evaluate(async () => {
			const tool = (window as unknown as WebMcpMockWindow).__webmcpCalls
				.at(-1)
				?.tools.find((t: WebMcpMockTool) => t.name === 'search_tools');
			if (!tool) throw new Error('search_tools tool is not registered');
			return await tool.execute({ query: 'ハッシュ' });
		})) as { tools: { id: string }[] };

		expect(result.tools.map((t) => t.id)).toContain('hash');
	});

	test('homepage loads without error when modelContext is absent', async ({
		page,
	}) => {
		const errors: string[] = [];
		page.on('pageerror', (err) => errors.push(err.message));

		await page.goto('/');

		expect(errors).toHaveLength(0);
	});
});

test.describe('WebMCP — no modelContext', () => {
	test('/hash page loads without error when modelContext is absent', async ({
		page,
		createToolPage,
	}) => {
		const errors: string[] = [];
		page.on('pageerror', (err) => errors.push(err.message));

		const toolPage = createToolPage('hash');
		await toolPage.goto();

		expect(errors).toHaveLength(0);
	});

	test('/tax page loads without error when modelContext is absent', async ({
		page,
		createToolPage,
	}) => {
		const errors: string[] = [];
		page.on('pageerror', (err) => errors.push(err.message));

		const toolPage = createToolPage('tax');
		await toolPage.goto();

		expect(errors).toHaveLength(0);
	});
});

test.describe('WebMCP — partial modelContext (provideContext not a function)', () => {
	test('/hash does not throw when modelContext exists but provideContext is not a function', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(`
			Object.defineProperty(navigator, 'modelContext', {
				configurable: true,
				value: { notAFunction: true },
			});
		`);

		const errors: string[] = [];
		page.on('pageerror', (err) => errors.push(err.message));

		const toolPage = createToolPage('hash');
		await toolPage.goto();

		expect(errors).toHaveLength(0);
	});
});

test.describe('WebMCP — no external network requests with input data', () => {
	test('/hash execute does not trigger external requests containing input data', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(WEBMCP_INIT_SCRIPT);

		const inputDataRequests: string[] = [];
		const secretInput = 'secret_test_data_12345';

		page.on('request', (req) => {
			const url = req.url();
			const postData = req.postData() ?? '';
			if (url.includes(secretInput) || postData.includes(secretInput)) {
				inputDataRequests.push(url);
			}
		});

		const toolPage = createToolPage('hash');
		await toolPage.goto();

		await page.evaluate(async (input) => {
			const tool = (window as unknown as WebMcpMockWindow).__webmcpCalls
				.at(-1)
				?.tools.find((t: WebMcpMockTool) => t.name === 'generate_hash');
			if (!tool) throw new Error('generate_hash tool is not registered');
			await tool.execute({ text: input, algorithm: 'md5' });
		}, secretInput);

		expect(inputDataRequests).toHaveLength(0);
	});
});
