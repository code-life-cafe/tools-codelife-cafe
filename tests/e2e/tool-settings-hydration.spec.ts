import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

/**
 * 保存した設定でリロードしてもハイドレーションが食い違わないこと（Issue #940）。
 * useToolSettings が useState の初期化で保存値を読むと、サーバー描画（既定値）と食い違い、
 * 本番ビルドで React #418 が出る・スイッチの表示が実際の設定と逆になる、という不具合があった。
 */

function collectPageErrors(page: Page) {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	return errors;
}

async function reloadAndHydrate(page: Page) {
	await page.reload();
	await expect(page.locator('astro-island[ssr][client="load"]')).toHaveCount(
		0,
		{ timeout: 25_000 },
	);
}

test.describe('保存した設定でのリロード（ハイドレーション）', () => {
	test('UUID: 大文字・ハイフンなしの設定がリロード後もスイッチ表示と出力に一致する', async ({
		page,
		createToolPage,
	}) => {
		const errors = collectPageErrors(page);
		await createToolPage('uuid').goto();

		const upper = page.getByRole('switch', { name: '大文字で表示' });
		const hyphens = page.getByRole('switch', { name: /ハイフン/ });
		await upper.click();
		await expect(upper).toHaveAttribute('aria-checked', 'true');
		const hyphensBefore = await hyphens.getAttribute('aria-checked');
		await hyphens.click();
		const hyphensAfter = hyphensBefore === 'true' ? 'false' : 'true';
		await expect(hyphens).toHaveAttribute('aria-checked', hyphensAfter);

		await reloadAndHydrate(page);

		await expect(upper).toHaveAttribute('aria-checked', 'true');
		await expect(hyphens).toHaveAttribute('aria-checked', hyphensAfter);
		const first = await page
			.getByTestId('id-result-list')
			.locator('li')
			.first()
			.locator('span')
			.first()
			.textContent();
		// 出力も保存した設定（大文字）どおり
		expect(first?.trim()).toMatch(/^[0-9A-F-]+$/);
		expect(errors).toEqual([]);
	});

	test('CSVエディタ: ヘッダー行をOFFにした設定がリロード後もチェック表示に一致する', async ({
		page,
		createToolPage,
	}) => {
		const errors = collectPageErrors(page);
		await createToolPage('csv-editor').goto();

		const header = page.getByRole('checkbox', {
			name: '1行目をヘッダーとする',
		});
		await expect(header).toHaveAttribute('aria-checked', 'true');
		await header.click();
		await expect(header).toHaveAttribute('aria-checked', 'false');

		await reloadAndHydrate(page);

		await expect(header).toHaveAttribute('aria-checked', 'false');
		expect(errors).toEqual([]);
	});

	test('カナ変換: 保存したモードでリロードしてもページエラーが出ず、モードが復元される', async ({
		page,
		createToolPage,
	}) => {
		const errors = collectPageErrors(page);
		await createToolPage('kana-converter').goto();

		const romaji = page.getByRole('button', {
			name: 'かな → ローマ字',
			exact: true,
		});
		await romaji.click();
		await expect(romaji).toHaveAttribute('aria-pressed', 'true');

		await reloadAndHydrate(page);

		await expect(romaji).toHaveAttribute('aria-pressed', 'true');
		await page.getByLabel('入力テキスト').fill('しんぶん');
		await expect(page.getByLabel('変換結果')).toHaveValue('shinbun');
		expect(errors).toEqual([]);
	});

	test('パスワード生成: 変更した設定でリロードしてもページエラーが出ない', async ({
		page,
		createToolPage,
	}) => {
		const errors = collectPageErrors(page);
		await createToolPage('password-generator').goto();

		const symbols = page.getByLabel('記号（!#$%など）');
		const before = await symbols.getAttribute('aria-checked');
		await symbols.click();
		const after = before === 'true' ? 'false' : 'true';
		await expect(symbols).toHaveAttribute('aria-checked', after);

		await reloadAndHydrate(page);

		await expect(symbols).toHaveAttribute('aria-checked', after);
		expect(errors).toEqual([]);
	});

	test('電話番号: 一括入力モードでリロードしてもページエラーが出ず、モードが復元される', async ({
		page,
		createToolPage,
	}) => {
		const errors = collectPageErrors(page);
		await createToolPage('phone-formatter').goto();

		const bulkTab = page.getByRole('tab', { name: '一括入力' });
		await bulkTab.click();
		await expect(bulkTab).toHaveAttribute('aria-selected', 'true');

		await reloadAndHydrate(page);

		await expect(bulkTab).toHaveAttribute('aria-selected', 'true');
		expect(errors).toEqual([]);
	});
});
