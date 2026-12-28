import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// Cookie とサイトデータの保存を全面ブロックしたブラウザでは、localStorage / sessionStorage に
// 触れただけで SecurityError が出る（#1098）。その状態を、読むと例外を出す getter で再現する。
async function blockStorage(page: Page) {
	await page.addInitScript(() => {
		for (const name of ['localStorage', 'sessionStorage']) {
			Object.defineProperty(window, name, {
				configurable: true,
				get() {
					throw new DOMException(
						`Failed to read the '${name}' property from 'Window': Access is denied for this document.`,
						'SecurityError',
					);
				},
			});
		}
	});
}

function collectPageErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	return errors;
}

test.describe('保存領域を使えないブラウザ（#1098）', () => {
	test.beforeEach(async ({ page }) => {
		await blockStorage(page);
	});

	test('再現の前提: localStorage を読むと SecurityError になる', async ({
		page,
	}) => {
		await page.goto('/privacy/');
		const name = await page.evaluate(() => {
			try {
				window.localStorage.getItem('theme');
				return 'no error';
			} catch (error) {
				return (error as Error).name;
			}
		});
		expect(name).toBe('SecurityError');
	});

	for (const path of ['/', '/base64/', '/privacy/']) {
		test(`${path}: OS がダークならダーク表示になり、未捕捉エラーが出ない`, async ({
			page,
		}) => {
			const errors = collectPageErrors(page);
			await page.emulateMedia({ colorScheme: 'dark' });
			await page.goto(path);
			await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/);
			expect(errors).toEqual([]);
		});
	}

	test('OS のテーマを切り替えると表示が追従する', async ({ page }) => {
		const errors = collectPageErrors(page);
		await page.emulateMedia({ colorScheme: 'light' });
		await page.goto('/base64/');
		const html = page.locator('html');
		await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);

		await page.emulateMedia({ colorScheme: 'dark' });
		await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
		await page.emulateMedia({ colorScheme: 'light' });
		await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);
		expect(errors).toEqual([]);
	});

	test('テーマ切り替えボタンがエラーなしで動く', async ({ page }) => {
		const errors = collectPageErrors(page);
		await page.emulateMedia({ colorScheme: 'light' });
		await page.goto('/base64/');
		const html = page.locator('html');

		await page.getByRole('button', { name: 'ダークモードに切替' }).click();
		await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
		await page.getByRole('button', { name: 'ライトモードに切替' }).click();
		await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);
		expect(errors).toEqual([]);
	});

	test('電話番号整形のモード切り替えがエラーなしで動く', async ({ page }) => {
		const errors = collectPageErrors(page);
		await page.goto('/phone-formatter/');

		const bulk = page.getByRole('tab', { name: '一括入力' });
		const single = page.getByRole('tab', { name: '単一入力' });
		await bulk.click();
		await expect(bulk).toHaveAttribute('aria-selected', 'true');
		await single.click();
		await expect(single).toHaveAttribute('aria-selected', 'true');
		expect(errors).toEqual([]);
	});

	test('コーヒーガイド: 表示され、プリセットでガイドを始められ、保存できないと分かる', async ({
		page,
	}) => {
		const errors = collectPageErrors(page);
		await page.goto('/drip-coffee-guide/');

		const recipeList = page.getByRole('list', { name: 'レシピ一覧' });
		await expect(recipeList.locator('button[aria-pressed]')).toHaveCount(5);
		await expect(
			page.getByText('このブラウザでは、記録やレシピを保存できません'),
		).toBeVisible();
		// 壊れたデータの案内と取り違えない
		await expect(
			page.getByText('保存データを読み込めませんでした'),
		).toHaveCount(0);

		await recipeList.getByRole('button', { name: /4:6メソッド/ }).click();
		await page.getByRole('button', { name: 'ガイド開始' }).click();
		await page.getByRole('button', { name: '今すぐ開始' }).first().click();
		await expect(page.getByRole('button', { name: '一時停止' })).toBeVisible();
		expect(errors).toEqual([]);
	});
});
