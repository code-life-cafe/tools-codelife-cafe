import type { ToolCatalogItem } from './catalog';

// トップページの「よく使われるツール」に出すツール（この順）。
// 根拠: Analytics Engine の tool_run（人の操作。source=api を除く）を、使ったセッション数で並べた上位8件。
// 集計: 2026-11-28〜2026-12-28 の30日（Issue #1082）。
// 更新するとき: docs/analytics.md の「ツール別の既存計測件数 (tool_run)」のクエリを blob6 = 'human' で絞り、
// COUNT(DISTINCT blob5) の多い順に並べ替えて、この一覧と上の日付を書き換える。
export const POPULAR_TOOL_SLUGS = [
	'cipher',
	'mojibake',
	'qr-restore',
	'image-merge',
	'hash',
	'bookmarklet',
	'dummy-data',
	'zipcode',
] as const;

/**
 * カタログから、「よく使われるツール」に出すツールを POPULAR_TOOL_SLUGS の順で返す。
 */
export function getPopularTools(
	catalog: readonly ToolCatalogItem[],
): ToolCatalogItem[] {
	const popularMap = new Map<string, number>(
		POPULAR_TOOL_SLUGS.map((slug, index) => [slug, index]),
	);

	return catalog
		.filter((tool) => popularMap.has(tool.id))
		.sort((a, b) => {
			const indexA = popularMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
			const indexB = popularMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
			return indexA - indexB;
		});
}
