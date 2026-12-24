import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base.ts';
import { textContrast } from './helpers/contrast.ts';

// 共通ボタンの outline / ghost は、ダークモードでは乗せたときの背景だけを暗い色へ
// 差し替えている。文字色が明るい背景用のままだと読めなくなる（#972）。

async function openIn(page: Page, theme: 'light' | 'dark', path: string) {
	await page.addInitScript(
		(value) => localStorage.setItem('theme', value),
		theme,
	);
	await page.goto(path);
	await expect(page.locator('html')).toHaveClass(
		theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
	);
}

test.describe('ボタンに乗せたときの文字の濃さ（#972）', () => {
	test.skip(({ isMobile }) => isMobile, 'マウスを乗せる操作はPCだけ');

	test('ダーク: 枠線ボタンの文字が4.5:1以上', async ({ page }) => {
		await openIn(page, 'dark', '/mermaid/');
		const button = page.getByRole('button', { name: 'SVG保存' });
		await expect(button).toHaveAttribute('data-variant', 'outline');
		await expect(button).toBeEnabled();
		await button.hover();
		expect(await textContrast(button)).toBeGreaterThanOrEqual(4.5);
	});

	test('ダーク: 赤い文字の枠線ボタンと、カードの上の枠なしボタンの文字が4.5:1以上', async ({
		page,
	}) => {
		await openIn(page, 'dark', '/csv-editor/');
		await page
			.getByRole('textbox')
			.first()
			.fill('カテゴリ,値\n売上,3\nその他,5');

		const clear = page.getByRole('button', { name: /^全消去/ });
		await expect(clear).toHaveAttribute('data-variant', 'outline');
		await expect(clear).toBeEnabled();
		await clear.hover();
		expect(await textContrast(clear)).toBeGreaterThanOrEqual(4.5);

		await page.getByRole('button', { name: 'パースして編集へ' }).click();
		await page.getByRole('tab', { name: /絞込・ソート/ }).click();
		await page.getByRole('button', { name: /条件を追加/ }).click();
		const ghosts = page
			.getByRole('tabpanel')
			.locator('[data-variant="ghost"]:enabled');
		await expect(ghosts.first()).toBeVisible();
		for (const ghost of await ghosts.all()) {
			await ghost.hover();
			expect(
				await textContrast(ghost),
				(await ghost.getAttribute('aria-label')) ?? (await ghost.innerText()),
			).toBeGreaterThanOrEqual(4.5);
		}
	});

	test('ライト: 枠線ボタンに乗せたときの色は変わらない', async ({ page }) => {
		await openIn(page, 'light', '/mermaid/');
		const button = page.getByRole('button', { name: 'SVG保存' });
		await expect(button).toBeEnabled();
		await button.hover();
		await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)');
		await expect(button).toHaveCSS('background-color', 'rgb(13, 148, 136)');
	});
});
