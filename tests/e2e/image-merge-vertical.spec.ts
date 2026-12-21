import path from 'node:path';
import { expect, test } from './fixtures/base';

const lpPath = '/image-merge/vertical/';
const canonical = `https://tools.codelife.cafe${lpPath}`;
const fixture = (name: string) =>
	path.join(process.cwd(), 'tests', 'e2e', 'fixtures', name);
const RED = fixture('merge-red-120x80.png');
const BLUE = fixture('merge-blue-80x60.png');

test.describe('画像を縦に並べるLP（/image-merge/vertical/）', () => {
	test('SEO・手順・FAQ・相互リンク', async ({ page }) => {
		await page.goto(lpPath);
		await expect(page).toHaveTitle(
			'画像を縦に並べる・つなげる｜スクショや写真を縦に1枚に連結（無料） | CODE:LIFE Tools',
		);
		const description = await page
			.locator('meta[name="description"]')
			.getAttribute('content');
		expect(description?.length).toBeGreaterThanOrEqual(80);
		expect(description?.length).toBeLessThanOrEqual(120);
		await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
			'href',
			canonical,
		);
		await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
			'content',
			'https://tools.codelife.cafe/og/image-merge.png',
		);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'画像を縦に並べて1枚につなげる',
		);
		await expect(
			page.getByRole('region', { name: '画像を縦に並べてつなげる手順' }),
		).toContainText('「縦に連結」');

		const faq = page.getByRole('region', { name: 'よくある質問 (FAQ)' });
		const data = await page
			.locator('script[type="application/ld+json"]')
			.allTextContents();
		const graphs = data.flatMap((value) => JSON.parse(value)['@graph'] ?? []);
		for (const type of ['SoftwareApplication', 'FAQPage', 'BreadcrumbList']) {
			expect(graphs.some((node) => node['@type'] === type)).toBe(true);
		}
		const breadcrumbs = graphs.find(
			(node) => node['@type'] === 'BreadcrumbList',
		);
		expect(
			breadcrumbs.itemListElement.map((i: { item: string }) => i.item),
		).toEqual([
			'https://tools.codelife.cafe/',
			'https://tools.codelife.cafe/image-merge/',
			canonical,
		]);
		const structuredFaq = graphs.find((node) => node['@type'] === 'FAQPage');
		expect(structuredFaq.mainEntity).toHaveLength(5);
		for (const question of structuredFaq.mainEntity) {
			await expect(faq).toContainText(question.name);
			await expect(faq).toContainText(question.acceptedAnswer.text);
		}
		await expect(faq).toContainText('一度に30枚まで');
		await expect(faq).toContainText('16,384pxまで');

		await page
			.getByRole('link', { name: '画像結合ツールへ', exact: true })
			.click();
		await expect(page).toHaveURL(/\/image-merge\/$/);
		await page
			.getByRole('link', { name: /画像を縦に並べてつなげる手順とコツ/ })
			.click();
		await expect(page).toHaveURL(new RegExp(`${lpPath}$`));
	});

	test('最初から縦に連結で、2枚を縦につなげる', async ({ page }) => {
		await page.goto(lpPath);
		await expect(page.getByRole('combobox', { name: '結合モード' })).toHaveText(
			'縦に連結',
		);
		await page.locator('input[type="file"]').setInputFiles([RED, BLUE]);
		// 赤120x80 + 青を幅120へ拡大(120x90) = 120x170（本体と同じ結合結果）
		await expect(page.getByText('出力サイズ: 120×170px')).toBeVisible();
	});

	for (const width of [375, 1440]) {
		test(`${width}px で横にはみ出さない`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await page.goto(lpPath);
			const overflow = await page.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth,
			);
			expect(overflow).toBeLessThanOrEqual(0);
		});
	}
});
