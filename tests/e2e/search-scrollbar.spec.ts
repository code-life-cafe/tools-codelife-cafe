import { expect, test } from './fixtures/base';

// 既定の起動ではスクロールバーが隠れて幅を取らないため、この spec だけ表示して確かめる
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test('検索を開閉しても、本文とヘッダーが横に動かない（#1017）', async ({
	page,
	isMobile,
}) => {
	test.skip(isMobile, 'スマホのスクロールバーは幅を取らない');
	await page.goto('/hash/');
	const lefts = () =>
		page.evaluate(() =>
			['h1', '#search-trigger'].map(
				(selector) =>
					document.querySelector(selector)?.getBoundingClientRect().left,
			),
		);
	const barWidth = await page.evaluate(
		() => window.innerWidth - document.documentElement.clientWidth,
	);
	expect(barWidth).toBeGreaterThan(0);

	const before = await lefts();
	await page.locator('#search-trigger').click();
	await expect(page.getByPlaceholder(/ツールを検索/)).toBeFocused();
	await expect(page.locator('body')).toHaveCSS('overflow', 'hidden');
	expect(await lefts()).toEqual(before);
	await page.keyboard.press('Escape');
	await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden');
	expect(await lefts()).toEqual(before);
	await expect(page.locator('body')).toHaveCSS('padding-right', '0px');
});
