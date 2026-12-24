import { expect, test } from './fixtures/base';

// #749: 検索モーダル本体とオフライン表示の説明パネルは、最初に開く操作まで読み込まない
const isLazyChunk = (url: string, name: string) =>
	new URL(url).pathname.startsWith(`/_astro/${name}.`);

test.describe('ヘッダー部品の遅延読み込み', () => {
	test('検索モーダル本体は読み込み直後に取得せず、検索ボタンで開ける', async ({
		page,
		isMobile,
	}) => {
		const requested: string[] = [];
		page.on('request', (request) => requested.push(request.url()));
		await page.goto('/about/');
		expect(requested.some((url) => isLazyChunk(url, 'SearchModal'))).toBe(
			false,
		);

		const trigger = page.locator('#search-trigger');
		await expect(trigger).toBeVisible();
		if (isMobile) await trigger.tap();
		else await trigger.click();

		const searchInput = page.getByPlaceholder(/ツールを検索/);
		await expect(searchInput).toBeVisible();
		await expect(searchInput).toBeFocused();
		expect(requested.some((url) => isLazyChunk(url, 'SearchModal'))).toBe(true);
		await searchInput.fill('文字数');
		await expect(page.getByTestId('search-result').first()).toContainText(
			'文字数',
		);
	});

	test('Ctrl+K を押すと1回で開き、もう一度押すと閉じる', async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, 'キーボードショートカットはPCのみ');
		await page.goto('/about/');
		await page.keyboard.press('Control+k');
		const searchInput = page.getByPlaceholder(/ツールを検索/);
		await expect(searchInput).toBeVisible();
		await page.keyboard.press('Control+k');
		await expect(searchInput).toBeHidden();
		await page.keyboard.press('Control+k');
		await expect(searchInput).toBeVisible();
	});

	test('検索モーダルが表示された瞬間の Ctrl+K でも閉じる（#966）', async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, 'キーボードショートカットはPCのみ');
		await page.goto('/about/');
		// 検索欄がDOMに入った直後（次の描画より前）に、2回目の Ctrl+K を送る。
		// 表示からキーの待ち受けまでに間があると、この入力が無視されて開いたままになる
		await page.evaluate(() => {
			new MutationObserver((_records, observer) => {
				if (!document.querySelector('[role="dialog"] input')) return;
				observer.disconnect();
				document.body.dataset.secondPress = 'sent';
				window.dispatchEvent(
					new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }),
				);
			}).observe(document.body, { childList: true, subtree: true });
		});

		await page.keyboard.press('Control+k');
		const body = page.locator('body');
		await expect(body).toHaveAttribute('data-second-press', 'sent');
		await expect(page.getByPlaceholder(/ツールを検索/)).toBeHidden();
		// 開いた直後に閉じても、背景スクロールのロックは残らない
		await expect(body).not.toHaveCSS('overflow', 'hidden');
	});

	test('検索ボタンにポインターが乗った時点で先読みする', async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, 'ホバーはPCのみ');
		await page.goto('/about/');
		const chunk = page.waitForRequest((request) =>
			isLazyChunk(request.url(), 'SearchModal'),
		);
		await page.locator('#search-trigger').hover();
		await chunk;
		await expect(page.getByPlaceholder(/ツールを検索/)).toHaveCount(0);
	});

	test('オフライン表示の説明パネルは1回のクリックで開く', async ({ page }) => {
		const requested: string[] = [];
		page.on('request', (request) => requested.push(request.url()));
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.goto('/about/');
		// E2EはService Workerをblockしており、状態確定はフォールバック（5秒）まで遅れる
		const badge = page
			.locator('header')
			.getByRole('button', { name: 'オフラインモードを有効化' });
		await expect(badge).toBeVisible({ timeout: 10_000 });
		expect(requested.some((url) => isLazyChunk(url, 'OfflineBadgePanel'))).toBe(
			false,
		);
		await expect(badge).toHaveAttribute('aria-expanded', 'false');

		await badge.click();
		await expect(
			page.getByRole('dialog').getByText('オフラインでツールを使う'),
		).toBeVisible();
		await expect(badge).toHaveAttribute('aria-expanded', 'true');

		await page.keyboard.press('Escape');
		await expect(page.getByText('オフラインでツールを使う')).toBeHidden();
		await expect(badge).toBeFocused();
	});
});
