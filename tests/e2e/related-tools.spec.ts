import { expect, test } from './fixtures/base';

const section = (page: import('@playwright/test').Page) =>
	page.locator('section[aria-labelledby="related-tools-heading"]');

test.describe('関連ツール 回遊カード', () => {
	test('ワークフロー所属ツールは現在地を除く他ステップへのリンクカードを表示する', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('base64');
		await toolPage.goto();

		const related = section(page);
		await expect(
			related.getByRole('heading', { name: 'この作業の続きに' }),
		).toBeVisible();
		// base64.workflow = json-formatter / hash / base64 / regex-tester
		await expect(related.locator('a[href="/json-formatter/"]')).toHaveCount(1);
		await expect(related.locator('a[href="/hash/"]')).toHaveCount(1);
		await expect(related.locator('a[href="/regex-tester/"]')).toHaveCount(1);
		// 現在地の base64 はリンクとして表示しない（自分自身を除外）
		await expect(related.locator('a[href="/base64/"]')).toHaveCount(0);
	});

	test('related 未指定ツールは同カテゴリで補完表示する', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		const related = section(page);
		await expect(
			related.getByRole('heading', { name: 'あわせて使いたいツール' }),
		).toBeVisible();
		// テキスト解析カテゴリの他ツール（text-diff）が補完される
		await expect(related.locator('a[href="/text-diff/"]')).toHaveCount(1);
		await expect(related.locator('a[href="/char-count/"]')).toHaveCount(0);
	});

	test('カードから関連ツールへ遷移できる', async ({ page, createToolPage }) => {
		const toolPage = createToolPage('base64');
		await toolPage.goto();

		await section(page).locator('a[href="/hash/"]').click();
		await expect(page).toHaveURL(/\/hash\/$/);
	});

	const workflows = [
		{
			name: 'CSV前処理',
			from: 'csv-fixer',
			to: 'csv-editor',
			toHref: '/csv-editor/',
		},
		{
			name: '画像最適化',
			from: 'image-compress',
			to: 'image-edit',
			toHref: '/image-edit/',
		},
		{
			name: '請求・帳票作成',
			from: 'tax',
			to: 'pdf-merge',
			toHref: '/pdf-merge/',
		},
		{
			name: '開発者ツール',
			from: 'json-formatter',
			to: 'hash',
			toHref: '/hash/',
		},
	];

	for (const wf of workflows) {
		test(`${wf.name} ワークフローの遷移と計測イベント発火を検証する`, async ({
			page,
			createToolPage,
		}) => {
			const toolPage = createToolPage(wf.from);
			await toolPage.goto();

			let relatedClickPayload: { from: string; to: string } | null = null;
			await page.route('**/api/event', async (route) => {
				const request = route.request();
				if (request.method() === 'POST') {
					const data = request.postDataJSON();
					if (data.event === 'related_click') {
						relatedClickPayload = data.props;
					}
				}
				await route.fulfill({
					status: 200,
					contentType: 'application/json',
					body: JSON.stringify({ success: true }),
				});
			});

			const related = section(page);
			const nextLink = related.locator(`a[href="${wf.toHref}"]`);
			await expect(nextLink).toBeVisible();
			await Promise.all([
				page.waitForRequest(
					(req) =>
						req.url().endsWith('/api/event') &&
						req.method() === 'POST' &&
						JSON.parse(req.postData() || '{}').event === 'related_click',
				),
				nextLink.click(),
			]);

			await expect(page).toHaveURL(new RegExp(`${wf.toHref}$`));
			expect(relatedClickPayload).toEqual(
				expect.objectContaining({
					from: wf.from,
					to: wf.to,
				}),
			);
		});
	}

	// Issue #755: 関連ツール欄は最下部ではなく、ツール操作エリアの直後に置く
	const orderCases = [
		{ tool: 'base64', heading: 'この作業の続きに' },
		{ tool: 'char-count', heading: 'あわせて使いたいツール' },
	];
	for (const viewport of [
		{ width: 375, height: 812 },
		{ width: 1440, height: 900 },
	]) {
		for (const c of orderCases) {
			test(`${c.tool}（${viewport.width}px）: 関連ツール欄が操作エリアの直後・活用シーンより前にある`, async ({
				page,
				createToolPage,
			}) => {
				await page.setViewportSize(viewport);
				const toolPage = createToolPage(c.tool);
				await toolPage.goto();

				const related = section(page);
				await expect(
					related.getByRole('heading', { level: 2, name: c.heading }),
				).toBeVisible();

				const order = await page.evaluate(() => {
					const toolArea = document.querySelector(
						'section[aria-label="ツール操作エリア"]',
					);
					const relatedEl = document.getElementById('related-tools-section');
					const useCases = document.querySelector(
						'section[aria-labelledby="usecases-heading"]',
					);
					if (!toolArea || !relatedEl || !useCases) return null;
					return {
						// 操作エリアの次の兄弟要素が関連ツール欄であること
						nextOfToolArea: toolArea.nextElementSibling?.id ?? null,
						relatedBeforeUseCases: Boolean(
							relatedEl.compareDocumentPosition(useCases) &
								Node.DOCUMENT_POSITION_FOLLOWING,
						),
					};
				});
				expect(order).toEqual({
					nextOfToolArea: 'related-tools-section',
					relatedBeforeUseCases: true,
				});

				// 移動によって横はみ出しが出ないこと
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= window.innerWidth,
					),
				).toBe(true);
			});
		}
	}

	test('hideRelatedTools のページでは関連ツール欄を表示しない', async ({
		page,
	}) => {
		await page.goto('/drip-coffee-guide/');
		await expect(
			page.locator('section[aria-label="ツール操作エリア"]'),
		).toBeVisible();
		await expect(page.locator('#related-tools-section')).toHaveCount(0);
	});
});
