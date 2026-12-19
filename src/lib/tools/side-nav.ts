import {
	getRelatedTools,
	type ToolCatalogItem,
	toolCatalog,
	toolCategories,
} from './catalog.ts';

/** 今のカテゴリで、最初から見せる件数 */
export const SIDE_NAV_VISIBLE_LIMIT = 7;
/** 「最近使ったツール」に出す最大件数 */
export const SIDE_NAV_RECENT_LIMIT = 3;

export type SideNavTool = {
	id: string;
	href: string;
	/** メニューに出す短い名前 */
	label: string;
};

export type SideNavGroup = {
	/** カテゴリの安定ID（catalog.ts の categoryIds） */
	id: string;
	name: string;
	tools: SideNavTool[];
};

export type SideNavModel = {
	/** 今のツールが属するカテゴリ。カタログにないツールでは null */
	current: {
		name: string;
		/** 最初から見せる分（現在のツール → 関連ツール → 残りの順） */
		visible: SideNavTool[];
		/** 「すべて表示」で開く分 */
		hidden: SideNavTool[];
		total: number;
	} | null;
	others: SideNavGroup[];
};

/**
 * メニュー用の表示名。`navTitle` があればそれを使い、なければ題名末尾の括弧書き
 * （補足）だけを省く。ページの題名・title・JSON-LD には使わない。
 */
export function getNavLabel(
	tool: Pick<ToolCatalogItem, 'title' | 'navTitle'>,
): string {
	if (tool.navTitle) return tool.navTitle;
	const stripped = tool.title.replace(/\s*[（(][^（()）]*[）)]\s*$/, '').trim();
	return stripped || tool.title;
}

const toNavTool = (tool: ToolCatalogItem): SideNavTool => ({
	id: tool.id,
	href: tool.href,
	label: getNavLabel(tool),
});

const isListed = (tool: ToolCatalogItem) => tool.published !== false;

/**
 * サイドメニューの中身を組み立てる。
 * 1ツールは先頭カテゴリ（categories[0]）にだけ載せ、同じリンクの重複を避ける。
 */
export function buildSideNav(toolId: string): SideNavModel {
	const listed = toolCatalog.filter(isListed);
	const self = listed.find((tool) => tool.id === toolId);
	const currentName = self?.categories[0];

	const groups = toolCategories
		.map((category) => ({
			id: category.id,
			name: category.name,
			tools: listed.filter((tool) => tool.categories[0] === category.name),
		}))
		.filter((group) => group.tools.length > 0);

	const currentGroup = groups.find((group) => group.name === currentName);
	let current: SideNavModel['current'] = null;

	if (self && currentGroup) {
		const relatedIds = getRelatedTools(toolId, 3).map((tool) => tool.id);
		const rank = (id: string) => {
			if (id === toolId) return 0;
			const relatedIndex = relatedIds.indexOf(id);
			return relatedIndex >= 0 ? 1 + relatedIndex : 100;
		};
		// sort は安定なので、同順位はカタログの並びを保つ
		const ordered = [...currentGroup.tools]
			.sort((a, b) => rank(a.id) - rank(b.id))
			.map(toNavTool);
		// 1件だけ隠すくらいなら全部見せる
		const visibleCount =
			ordered.length <= SIDE_NAV_VISIBLE_LIMIT + 1
				? ordered.length
				: SIDE_NAV_VISIBLE_LIMIT;
		current = {
			name: currentGroup.name,
			visible: ordered.slice(0, visibleCount),
			hidden: ordered.slice(visibleCount),
			total: ordered.length,
		};
	}

	return {
		current,
		others: groups
			.filter((group) => group.name !== currentName)
			.map((group) => ({ ...group, tools: group.tools.map(toNavTool) })),
	};
}

/** 「最近使ったツール」をクライアント側で組み立てるための対応表（id → 名前とリンク） */
export function getSideNavIndex(): Record<
	string,
	{ label: string; href: string }
> {
	return Object.fromEntries(
		toolCatalog
			.filter(isListed)
			.map((tool) => [tool.id, { label: getNavLabel(tool), href: tool.href }]),
	);
}
