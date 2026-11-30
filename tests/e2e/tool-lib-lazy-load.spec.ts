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
});
