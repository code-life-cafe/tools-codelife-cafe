import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// 読み込み直後の点検（a11y-axe.spec.ts）では出てこない表示を、操作してから axe で点検する（#1025）
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoViolations(page: Page, include: string) {
	// 色の遷移の途中を測らない
	await page.addStyleTag({
		content:
			'*, *::before, *::after { transition: none !important; animation: none !important; }',
	});
	const { violations } = await new AxeBuilder({ page })
		.include(include)
		.withTags(TAGS)
		.analyze();
	expect(
		violations.map((v) => ({
			rule: v.id,
			nodes: v.nodes.map((n) => `${n.html.slice(0, 160)} ${n.failureSummary}`),
		})),
	).toEqual([]);
}

for (const theme of ['light', 'dark'] as const) {
	test.describe(`操作後の表示の axe 点検（${theme}）`, () => {
		test.beforeEach(async ({ page }) => {
			await page.addInitScript((value) => {
				localStorage.setItem('theme', value);
			}, theme);
		});

		const expectTheme = (page: Page) =>
			expect
				.poll(() =>
					page.evaluate(() =>
						document.documentElement.classList.contains('dark')
							? 'dark'
							: 'light',
					),
				)
				.toBe(theme);

		test('オフライン表示', async ({ page, context }) => {
			await page.goto('/about/');
			await expectTheme(page);
			await context.setOffline(true);
			await expect(page.getByTitle('オフラインモードで動作中')).toBeVisible();
			await expectNoViolations(page, 'header');
		});

		test('画像圧縮の結果一覧（削減ありと削減なし）', async ({ page }) => {
			await page.goto('/image-compress/');
			await expectTheme(page);
			await page
				.locator('input[type="file"]')
				.setInputFiles(
					['sample-400x300.png', 'compress-alpha.png'].map((name) =>
						path.join(process.cwd(), 'tests/e2e/fixtures', name),
					),
				);
			const list = page.getByTestId('compress-result-list');
			await expect(
				list.getByRole('button', { name: 'ダウンロード', exact: true }),
			).toHaveCount(2);
			await expect(list.getByText('削減なし').first()).toBeVisible();
			await expectNoViolations(page, '[data-testid="compress-result-list"]');

			// どの画像の比較か、名前だけで分かる
			await expect(
				list.getByRole('button', { name: /^sample-400x300\.png.*比較$/ }),
			).toBeVisible();
			await expect(
				list.getByRole('button', { name: /^compress-alpha\.png.*比較$/ }),
			).toBeVisible();
		});

		test('リンクのある Mermaid の図（#1001）', async ({ page }) => {
			await page.goto('/mermaid/');
			await expectTheme(page);
			const editorTab = page.getByRole('tab', { name: 'コード入力' });
			const isTabbed = await editorTab.isVisible();
			if (isTabbed) await editorTab.click();
			await page
				.locator('textarea')
				.fill(
					'flowchart LR\n A[公式] --> B\n click A "https://example.com/" "説明"',
				);
			if (isTabbed) await page.getByRole('tab', { name: 'プレビュー' }).click();
			const frame = '[aria-label^="Mermaidダイアグラムのプレビュー"]';
			await expect(
				page.locator(frame).getByRole('link', { name: '公式' }),
			).toBeVisible();
			await expectNoViolations(page, frame);
		});
	});
}
