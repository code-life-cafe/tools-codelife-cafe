import { expect, test } from './fixtures/base';

const SERVICES = [
	{ name: 'OFUSE', url: 'https://ofuse.me/codelife' },
	{ name: 'GitHub Sponsors', url: 'https://github.com/sponsors/maru0014' },
];

test.describe('応援のリンク', () => {
	test('フッターからaboutの応援の欄へ移動でき、2つのリンクが使える', async ({
		page,
	}) => {
		await page.goto('/char-count/');
		await page
			.locator('footer')
			.getByRole('link', { name: 'このサイトを応援する' })
			.click();
		await expect(page).toHaveURL(/\/about\/#support$/);

		const section = page.locator('#support');
		await expect(
			section.getByRole('heading', { name: 'このサイトを応援する' }),
		).toBeInViewport();

		for (const { name, url } of SERVICES) {
			const link = section.getByRole('link', {
				name: `${name}で応援する（外部サイト）`,
			});
			await expect(link).toBeVisible();
			await expect(link).toHaveAttribute('href', url);
			await expect(link).toHaveAttribute('target', '_blank');
			await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
		}
	});

	for (const { name, url } of SERVICES) {
		test(`${name}のリンクを押すまで通信せず、押すと入力内容を付けずに開く`, async ({
			page,
			context,
		}) => {
			const requests: { url: string; method: string; referer?: string }[] = [];
			await context.route(
				/^https?:\/\/([^/]+\.)?(ofuse\.me|github\.com)\//,
				(route) => {
					const request = route.request();
					requests.push({
						url: request.url(),
						method: request.method(),
						referer: request.headers().referer,
					});
					return route.fulfill({ contentType: 'text/html', body: 'ok' });
				},
			);

			await page.goto('/about/');
			const link = page.getByRole('link', { name: `${name}で応援する` });
			await link.scrollIntoViewIfNeeded();
			await link.hover();
			await page.waitForLoadState('networkidle');
			expect(requests).toEqual([]);

			const popupPromise = page.waitForEvent('popup');
			await link.click();
			const popup = await popupPromise;
			await popup.waitForURL(url);
			expect(requests).toEqual([{ url, method: 'GET', referer: undefined }]);
		});
	}

	test('プライバシーポリシーに移動先の説明がある', async ({ page }) => {
		await page.goto('/privacy/');
		const item = page
			.locator('li')
			.filter({ hasText: '応援のリンク:' })
			.first();
		await expect(item).toContainText('OFUSEのサイトへ');
		await expect(item).toContainText('GitHubのサイトへ移動します');
		await expect(item).toContainText(
			'ツールに入力した内容が移動先へ送られることはありません',
		);
	});

	test('スマホ幅で横にはみ出さない', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 700 });
		await page.goto('/about/#support');
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
		);
		expect(overflow).toBeLessThanOrEqual(0);
	});
});
