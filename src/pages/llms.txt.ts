import type { APIRoute } from 'astro';
import { toolCatalog } from '../lib/tools/catalog.ts';
import {
	getWebMcpToolNamesByToolId,
	siteWebMcpToolNames,
} from '../lib/webmcp/supported-tools.ts';

export const GET: APIRoute = async () => {
	try {
		const base = 'https://tools.codelife.cafe';
		const publishedTools = toolCatalog.filter((t) => t.published !== false);
		const webMcpNames = getWebMcpToolNamesByToolId();
		const webMcpToolCount = publishedTools.filter((t) =>
			webMcpNames.has(t.id),
		).length;

		const lines: string[] = [
			'# tools.codelife.cafe',
			'',
			'仕事で安心して使える、日本語業務特化のWebツール集。全ツールが完全クライアントサイド処理で、入力データを外部送信しない。',
			'',
			'## WebMCP',
			'',
			`WebMCP（document.modelContext.registerTool）対応: 公開ツール${publishedTools.length}件のうち${webMcpToolCount}件。対応ツールのページを開くと、下の一覧の [WebMCP: …] に書いたツールが登録される。処理はブラウザ内で完結する。`,
			`トップページ（${base}/）では、ツール一覧・検索用の ${siteWebMcpToolNames.join(' / ')} が登録される。`,
			'',
			'## Tools',
			...publishedTools.map((t) => {
				const names = webMcpNames.get(t.id);
				const webMcp = names ? ` [WebMCP: ${names.join(', ')}]` : '';
				return `- [${t.title}](${base}${t.href}): ${t.description}${webMcp}`;
			}),
		];

		return new Response(lines.join('\n'), {
			headers: { 'content-type': 'text/plain; charset=utf-8' },
		});
	} catch (e) {
		return new Response(
			`# Error\n\nFailed to generate llms.txt: ${
				e instanceof Error ? e.message : 'Unknown error'
			}`,
			{ status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } },
		);
	}
};
