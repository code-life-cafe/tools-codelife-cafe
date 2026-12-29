import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// #749: 重い解析ライブラリ（sql-formatter / awesome-phonenumber）は、最初の入力・変換まで読み込まない
const isLazyChunk = (url: string, name: string) =>
	new URL(url).pathname.startsWith(`/_astro/${name}.`);

test.describe('ツールの解析ライブラリの遅延読み込み', () => {
	test('SQL整形: 読み込み直後は sql-formatter を取得せず、入力すると整形する', async ({
		page,
	}) => {
		const requested: string[] = [];
		page.on('request', (request) => requested.push(request.url()));
		await page.goto('/sql-formatter/');
		await page.waitForLoadState('networkidle');
		expect(requested.some((url) => isLazyChunk(url, 'sql-format'))).toBe(false);

		const chunk = page.waitForRequest((request) =>
			isLazyChunk(request.url(), 'sql-format'),
		);
		await page.locator('textarea').fill('select id from users');
		await chunk;
		await expect(page.locator('.shimmer code')).toContainText(
			'SELECT\n  id\nFROM\n  users',
		);
	});

	test('電話番号: 読み込み直後は解析ライブラリを取得せず、入力すると変換する', async ({
		page,
	}) => {
		const requested: string[] = [];
		page.on('request', (request) => requested.push(request.url()));
		await page.goto('/phone-formatter/');
		await page.waitForLoadState('networkidle');
		expect(requested.some((url) => isLazyChunk(url, 'process-bulk'))).toBe(
			false,
		);

		const chunk = page.waitForRequest((request) =>
			isLazyChunk(request.url(), 'process-bulk'),
		);
		await page.locator('#phone-input').fill('03-1234-5678');
		await chunk;
		await expect(
			page.locator('[aria-label="変換結果"]').getByText('+81312345678'),
		).toBeVisible();
	});

	test.describe('読み込みに失敗したとき', () => {
		// 通信を戻すまで取得を失敗させ、日本語のエラー表示と、戻した後の操作での再試行を確かめる
		// （フォーカス時の先読みも失敗するよう、1回目だけでなく戻すまで止める）
		const blockUntilRestored = async (page: Page, name: string) => {
			let blocked = true;
			await page.route(`**/_astro/${name}.*`, (route) =>
				blocked ? route.abort() : route.continue(),
			);
			return () => {
				blocked = false;
			};
		};

		test('SQL整形: エラーを表示し、入力し直すと整形する', async ({ page }) => {
			const restore = await blockUntilRestored(page, 'sql-format');
			await page.goto('/sql-formatter/');
			const textarea = page.locator('textarea');
			await textarea.fill('select id from users');
			// 文言は #1100 で、通信のせいと決めつけない共通の案内に変えた（再試行できる点は同じ）
			await expect(
				page
					.locator('main')
					.getByText('機能を読み込めませんでした', { exact: false }),
			).toBeVisible();
			const notice = page.getByRole('alert').filter({
				hasText: '必要なファイルを読み込めませんでした',
			});
			await expect(notice).toBeVisible();
			restore();
			await textarea.fill('select id from users where id = 1');
			await expect(page.locator('.shimmer code')).toContainText(
				'SELECT\n  id\nFROM\n  users\nWHERE\n  id = 1',
			);
			// 読み込めたあとは、再読み込みの案内を残さない（#1125）
			await expect(notice).toHaveCount(0);
		});

		test('電話番号（単一）: 日本語のエラーを表示し、入力し直すと変換する', async ({
			page,
		}) => {
			const restore = await blockUntilRestored(page, 'process-bulk');
			await page.goto('/phone-formatter/');
			const input = page.locator('#phone-input');
			await input.fill('03-1234-5678');
			await expect(
				page.getByText('変換機能を読み込めませんでした', { exact: false }),
			).toBeVisible();
			restore();
			await input.fill('090-1234-5678');
			await expect(
				page.locator('[aria-label="変換結果"]').getByText('+819012345678'),
			).toBeVisible();
		});

		test('電話番号（一括）: 日本語のエラーを表示し、もう一度押すと変換する', async ({
			page,
		}) => {
			const restore = await blockUntilRestored(page, 'process-bulk');
			await page.goto('/phone-formatter/');
			await page.getByRole('tab', { name: '一括入力' }).click();
			await page
				.getByLabel('電話番号一覧（1行1件）')
				.fill('03-1234-5678\n090-1234-5678');
			const convert = page.getByRole('button', { name: '変換' });
			await convert.click();
			await expect(page.getByRole('alert')).toContainText(
				'変換機能を読み込めませんでした',
			);
			restore();
			await convert.click();
			await expect(page.getByText('合計: 2件')).toBeVisible();
		});
	});
});
