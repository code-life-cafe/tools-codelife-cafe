import { mcpToolDefinitions } from './registry.ts';
import { createSiteTools } from './tools/site.webmcp.ts';
import { taxTool } from './tools/tax.webmcp.ts';
import { unixTimeTool } from './tools/unix-time.webmcp.ts';

/**
 * registry（`defineMcpTool` の単一ソース定義）を通さず、ページで
 * `createWebMcpTool` の定義を直接登録しているツール。
 * registry へ移したらここから外す。
 */
const pageOnlyWebMcpTools: readonly { toolId: string; name: string }[] = [
	{ toolId: 'tax', name: taxTool.name },
	{ toolId: 'unix-time', name: unixTimeTool.name },
];

/** トップページで登録するサイト共通のWebMCPツール（src/lib/webmcp/tools/site.webmcp.ts） */
export const siteWebMcpToolNames: readonly string[] = createSiteTools([]).map(
	(tool) => tool.name,
);

/**
 * ツールページ（catalog.ts の id）ごとに、そのページで登録する WebMCP ツール名を返す。
 * llms.txt / llms-full.txt の対応状況はここから生成し、手書きしない。
 * 実際の登録との一致は tests/e2e/webmcp-coverage.spec.ts で検証する。
 */
export function getWebMcpToolNamesByToolId(): ReadonlyMap<
	string,
	readonly string[]
> {
	const map = new Map<string, string[]>();
	const entries = [
		...mcpToolDefinitions.map((d) => ({ toolId: d.toolId, name: d.name })),
		...pageOnlyWebMcpTools,
	];
	for (const { toolId, name } of entries) {
		const names = map.get(toolId) ?? [];
		if (!names.includes(name)) names.push(name);
		map.set(toolId, names);
	}
	return map;
}
