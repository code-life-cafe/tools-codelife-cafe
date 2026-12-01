import { toolCatalog } from '../../src/lib/tools/catalog.ts';
import { getWebMcpToolNamesByToolId } from '../../src/lib/webmcp/supported-tools.ts';
import { expect, test } from './fixtures/base';

// llms.txt / llms-full.txt に載せる WebMCP 対応表（supported-tools.ts）が、
// 各ページで実際に document.modelContext.registerTool へ登録されるツールと一致することを確かめる。
const DOCUMENT_MODEL_CONTEXT_MOCK = `
(() => {
  window.__webmcpRegisteredNames = [];
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool(tool) {
        window.__webmcpRegisteredNames.push(tool.name);
        return Promise.resolve(undefined);
      },
    },
  });
})();
`;

interface RegisteredNamesWindow extends Window {
	__webmcpRegisteredNames: string[];
}

const hrefById = new Map(toolCatalog.map((t) => [t.id, t.href]));

test.describe('WebMCP 対応表と実際の登録の一致', () => {
	for (const [toolId, names] of getWebMcpToolNamesByToolId()) {
		test(`${toolId}: ${names.join(', ')} だけが登録される`, async ({
			page,
			createToolPage,
		}) => {
			const href = hrefById.get(toolId);
			expect(href, `${toolId} の href`).toBeDefined();
			await page.addInitScript(DOCUMENT_MODEL_CONTEXT_MOCK);
			await createToolPage((href as string).replace(/^\/+/, '')).goto();

			await expect
				.poll(async () =>
					[
						...new Set(
							await page.evaluate(
								() =>
									(window as unknown as RegisteredNamesWindow)
										.__webmcpRegisteredNames,
							),
						),
					].sort(),
				)
				.toEqual([...names].sort());
		});
	}
});
