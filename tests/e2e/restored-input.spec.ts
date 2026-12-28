import type { Page } from '@playwright/test';
import { expect, test, waitForClientLoadIslands } from './fixtures/base';

/**
 * 「戻る」でブラウザが入力欄へ文字を書き戻したとき、結果とボタンの状態がその文字とそろうこと（#1075）。
 * Playwright の Chromium はページを丸ごと復元する仕組み（bfcache）を使わないので、書き戻しの経路を通る。
 */
async function leaveAndGoBack(page: Page) {
	await page.goto('/about/');
	await page.goBack();
	await waitForClientLoadIslands(page);
}

for (const { path, output } of [
	{ path: '/cipher/', output: 'らめで' },
	{ path: '/kana-converter/', output: 'ヤマダ' },
	{ path: '/bookmarklet/', output: /^javascript:/ },
]) {
	test(`${path}: 戻ったとき、残った入力の結果が出る`, async ({ page }) => {
		await page.goto(path);
		const main = page.getByRole('main');
		const input = main.locator('textarea:not([readonly])').first();
		const result = main.locator('textarea[readonly]').first();
		await input.fill('やまだ');
		await expect(result).toHaveValue(output);

		await leaveAndGoBack(page);
		await expect(input).toHaveValue('やまだ');
		await expect(result).toHaveValue(output);
		await main.getByRole('button', { name: 'クリア', exact: true }).click();
		await expect(input).toHaveValue('');
	});
}

test('/char-count/: 戻ったとき、残った入力の文字数が出る', async ({ page }) => {
	await page.goto('/char-count/');
	const input = page.locator('#char-count-input');
	await input.fill('やまだ\nたろう');
	const bytes = page.getByText('19', { exact: true });
	await expect(bytes).toBeVisible();

	await leaveAndGoBack(page);
	await expect(input).toHaveValue('やまだ\nたろう');
	await expect(bytes).toBeVisible();
	await expect(
		page.getByRole('button', { name: '入力テキストをクリア' }),
	).toBeEnabled();
});

test('/mojibake/: 戻ったとき、残った入力の復元の候補が出る', async ({
	page,
}) => {
	await page.goto('/mojibake/');
	const input = page.getByLabel('文字化けしたテキスト');
	const candidate = page.getByLabel('候補1', { exact: true });
	await input.fill('縺薙ｓ縺ｫ縺｡縺ｯ');
	await expect(candidate).toHaveValue('こんにちは');

	await leaveAndGoBack(page);
	await expect(input).toHaveValue('縺薙ｓ縺ｫ縺｡縺ｯ');
	await expect(candidate).toHaveValue('こんにちは');
});

test('/json-formatter/: 戻ったとき、保存したインデントで整形される', async ({
	page,
}) => {
	await page.goto('/json-formatter/');
	const input = page.locator('main textarea:not([readonly])').first();
	await page.getByRole('combobox', { name: 'インデント' }).click();
	await page.getByRole('option', { name: '4スペース' }).click();
	await input.fill('{"a":1}');
	const output = () => page.locator('main pre').innerText();
	await expect.poll(output).toMatch(/ {4}"a": 1/);

	await leaveAndGoBack(page);
	await expect(input).toHaveValue('{"a":1}');
	await expect(
		page.getByRole('combobox', { name: 'インデント' }),
	).toContainText('4スペース');
	await expect.poll(output).toMatch(/ {4}"a": 1/);
});

test('React の準備が終わる前に打った文字も、結果に反映される', async ({
	page,
}) => {
	await page.goto('/about/');
	let release = () => {};
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(/\/_astro\/.*\.js/, async (route) => {
		await gate;
		await route.continue();
	});
	// fixture の goto は準備の終わりまで待つので、ページの中から移動する
	await page.evaluate(() => {
		window.location.href = '/char-count/';
	});
	const input = page.locator('#char-count-input');
	await input.fill('やまだ');
	release();
	await waitForClientLoadIslands(page);
	await expect(input).toHaveValue('やまだ');
	await expect(
		page.getByRole('button', { name: '入力テキストをクリア' }),
	).toBeEnabled();
});

test('通常の表示では、余分な入力イベントが起きない', async ({ page }) => {
	await page.addInitScript(() => {
		const w = window as Window & { __inputEvents?: number };
		w.__inputEvents = 0;
		window.addEventListener(
			'input',
			() => {
				w.__inputEvents = (w.__inputEvents ?? 0) + 1;
			},
			true,
		);
	});
	// 初めから文字が入っている欄（jwt-decoder・regex-tester）と、読み取り専用の欄を含む
	for (const path of ['/jwt-decoder/', '/regex-tester/', '/cipher/']) {
		await page.goto(path);
		expect(
			await page.evaluate(
				() => (window as Window & { __inputEvents?: number }).__inputEvents,
			),
			path,
		).toBe(0);
	}
});
