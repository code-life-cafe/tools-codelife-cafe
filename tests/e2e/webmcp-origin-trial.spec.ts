import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// Chrome では WebMCP（document.modelContext）は Origin Trial かテスト用フラグでしか公開されない（Issue #918）。
// 全ページに置いた Origin Trial トークン（src/lib/webmcp/origin-trial.ts）で、フラグなしの Chromium でも
// API が有効になりツールが登録されることを確かめる。トークンは本番オリジン専用なので、
// https://tools.codelife.cafe へのリクエストをローカルのビルド成果物で応答する。
// 対照として、同じ応答からトークンの meta を除くと API が出ないことも確かめる。

const PRODUCTION_ORIGIN = 'https://tools.codelife.cafe';
const ORIGIN_TRIAL_META = /<meta http-equiv="origin-trial"[^>]*>/;

test.beforeEach(({ browserName }, testInfo) => {
	test.skip(
		browserName !== 'chromium' || testInfo.project.name !== 'chromium',
		'Origin TrialはデスクトップChromiumプロジェクトだけで確認する',
	);
});

async function serveProductionOriginLocally(
	page: Page,
	baseURL: string,
	{ stripToken }: { stripToken: boolean },
) {
	await page.context().route(`${PRODUCTION_ORIGIN}/**`, async (route) => {
		const url = new URL(route.request().url());
		const response = await route.fetch({
			url: new URL(url.pathname + url.search, baseURL).toString(),
		});
		const isHtml = (response.headers()['content-type'] ?? '').includes(
			'text/html',
		);
		if (!isHtml) {
			await route.fulfill({ response });
			return;
		}
		const html = await response.text();
		if (!stripToken) {
			expect(html).toMatch(ORIGIN_TRIAL_META);
		}
		await route.fulfill({
			response,
			body: stripToken ? html.replace(ORIGIN_TRIAL_META, '') : html,
		});
	});
}

async function modelContextState(page: Page) {
	return page.evaluate(async () => {
		const ctx = (
			document as unknown as {
				modelContext?: { getTools?: () => Promise<{ name: string }[]> };
			}
		).modelContext;
		return {
			available: Boolean(ctx),
			tools: ctx?.getTools ? (await ctx.getTools()).map((t) => t.name) : [],
		};
	});
}

test('トークンがあればフラグなしのChromiumでもWebMCPのツールが登録される', async ({
	page,
	baseURL,
}) => {
	await serveProductionOriginLocally(page, baseURL as string, {
		stripToken: false,
	});
	await page.goto(`${PRODUCTION_ORIGIN}/hash/`);
	await expect
		.poll(() => modelContextState(page))
		.toEqual({ available: true, tools: ['generate_hash'] });
});

test('トークンを除くとフラグなしのChromiumではWebMCPが公開されない（対照）', async ({
	page,
	baseURL,
}) => {
	await serveProductionOriginLocally(page, baseURL as string, {
		stripToken: true,
	});
	await page.goto(`${PRODUCTION_ORIGIN}/hash/`);
	// 通常のUIは動く（ハイドレーション完了は fixture の goto が待つ）
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	expect(await modelContextState(page)).toEqual({
		available: false,
		tools: [],
	});
});
