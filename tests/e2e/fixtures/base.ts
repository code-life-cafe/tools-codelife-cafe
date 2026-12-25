import { test as baseTest, expect, type Page } from '@playwright/test';
import { ToolPage } from '../helpers/tool-page';

type MyFixtures = {
	createToolPage: (path: string) => ToolPage;
	excludedAnalyticsRequests: string[];
};

// React Island のハイドレーション完了前に fill/click すると controlled component が
// 空文字でリセットされ flaky になるため、client:load の astro-island の準備の終わりを待つ。
// client:visible 等の遅延 island は対象外。
// Astro は、終わりを待たずに ssr 属性を消す（#1044。ふつうの速さで数十ミリ秒、負荷が高いと数秒早い）ので、
// 属性が消えたあと、React の内部の印も見る。
// page の goto と reload は、この待ちを含む。自分で開いたページ（context.newPage）では、直接呼ぶ
export async function waitForClientLoadIslands(page: Page) {
	await page.waitForFunction(
		() =>
			[...document.querySelectorAll('astro-island[client="load"]')].every(
				(island) => {
					if (island.hasAttribute('ssr')) return false;
					const key = Object.keys(island).find((name) =>
						name.startsWith('__reactContainer$'),
					);
					const root = key && Reflect.get(island, key)?.stateNode?.current;
					const isDehydrated = root?.memoizedState?.isDehydrated;
					if (typeof isDehydrated !== 'boolean') {
						throw new Error(
							'React の準備の終わりを見分けられません。React の更新で内部の印が変わっていないか確かめてください（#1044）',
						);
					}
					return !isDehydrated;
				},
			),
		undefined,
		// 並列実行の負荷ピーク時はハイドレーションが15秒を超えて停滞することがある（実測）
		{ timeout: 25_000 },
	);
}

export const test = baseTest.extend<MyFixtures>({
	// biome-ignore lint/correctness/noEmptyPattern: Playwright requires destructured fixture dependencies.
	excludedAnalyticsRequests: async ({}, use) => {
		await use([]);
	},
	page: async ({ page, excludedAnalyticsRequests }, use) => {
		// Block production analytics at the test boundary. Individual analytics tests
		// may override the API route to capture payloads without persisting events.
		await page.context().route('**/api/event', (route) => {
			excludedAnalyticsRequests.push(route.request().url());
			return route.fulfill({ status: 204 });
		});
		await page.context().route('**/*cloudflareinsights.com/**', (route) => {
			excludedAnalyticsRequests.push(route.request().url());
			return route.abort();
		});
		await page.context().route('**/cdn-cgi/rum*', (route) => {
			excludedAnalyticsRequests.push(route.request().url());
			return route.abort();
		});
		await page.route('**/*googletagmanager*', (route) => route.abort());
		const originalGoto = page.goto.bind(page);
		page.goto = async (...args: Parameters<Page['goto']>) => {
			const response = await originalGoto(...args);
			await waitForClientLoadIslands(page);
			return response;
		};
		const originalReload = page.reload.bind(page);
		page.reload = async (...args: Parameters<Page['reload']>) => {
			const response = await originalReload(...args);
			await waitForClientLoadIslands(page);
			return response;
		};
		await use(page);
	},
	createToolPage: async ({ page }, use) => {
		await use((path: string) => new ToolPage(page, path));
	},
});

export { expect };
