import { expect, test } from './fixtures/base';

// Issue #1089 の小さな不具合の回帰テスト（ページをまたぐもの）

test.describe('幅 320px で横にはみ出さない（WCAG 1.4.10。#1089）', () => {
	for (const slug of ['regex-tester', 'cipher']) {
		test(`/${slug}/`, async ({ page, createToolPage }) => {
			await page.setViewportSize({ width: 320, height: 800 });
			await createToolPage(slug).goto();
			await expect
				.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
				.toBeLessThanOrEqual(320);
		});
	}
});

test.describe('見出しの段が飛ばない（#1089）', () => {
	for (const path of [
		'/cipher/',
		'/csv-fixer/',
		'/regex-tester/',
		'/offline/',
		'/drip-coffee-guide/',
	]) {
		test(path, async ({ page }) => {
			await page.goto(path);
			await expect(page.locator('h1')).toHaveCount(1);
			await expect(page.locator('h1')).toBeVisible();
			const levels = await page.evaluate(() =>
				[...document.querySelectorAll('h1,h2,h3,h4,h5,h6')]
					.filter((h) => h.getClientRects().length > 0)
					.map((h) => ({
						level: Number(h.tagName.slice(1)),
						text: (h.textContent ?? '').trim().slice(0, 20),
					})),
			);
			// PC の幅では、h1 より前にサイドメニューの見出しがある。本文は h1 から後ろを見る
			const start = levels.findIndex((h) => h.level === 1);
			expect(start).toBeGreaterThanOrEqual(0);
			const body = levels.slice(start);
			expect(body.length).toBeGreaterThan(1);
			const skipped = body.filter(
				(h, i) => i > 0 && h.level > body[i - 1].level + 1,
			);
			expect(skipped, JSON.stringify(skipped)).toEqual([]);
		});
	}
});

test('/cron-checker/: 6フィールドの「* * * * * *」は、解説も「毎秒実行」になる（#1089）', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('cron-checker').goto();
	await page.getByLabel('cron式', { exact: true }).fill('* * * * * *');
	await expect(page.getByTestId('cron-description')).toContainText('毎秒実行');
	await expect(page.getByTestId('cron-description')).not.toContainText(
		'毎分実行',
	);
});
