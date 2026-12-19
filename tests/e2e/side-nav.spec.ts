import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// Issue #913: PC幅（1280px以上）のツールページに出す常設サイドメニュー
const sideNav = (page: Page) => page.locator('#tool-side-nav');
const openButton = (page: Page) => page.locator('#side-nav-open');

/** 要素の「中身」の左右端（padding を除く）を返す */
const contentEdges = (page: Page, selector: string) =>
	page.evaluate((sel) => {
		const el = document.querySelector(sel);
		if (!el) throw new Error(`not found: ${sel}`);
		const rect = el.getBoundingClientRect();
		const style = getComputedStyle(el);
		return {
			left: Math.round(rect.left + Number.parseFloat(style.paddingLeft)),
			right: Math.round(rect.right - Number.parseFloat(style.paddingRight)),
		};
	}, selector);

const hasHorizontalScroll = (page: Page) =>
	page.evaluate(
		() =>
			document.documentElement.scrollWidth >
			document.documentElement.clientWidth,
	);

test.describe('サイドメニュー（PC幅）', () => {
	test.beforeEach(({ isMobile }) => {
		test.skip(
			isMobile,
			'PC幅専用の機能。モバイルでの非表示は別の describe で検証する',
		);
	});

	for (const width of [1280, 1440, 1920]) {
		test(`${width}px: メニューが出て、現在地・枠の左右端・本文幅が期待どおり`, async ({
			page,
		}) => {
			await page.setViewportSize({ width, height: 900 });
			await page.goto('/json-formatter/');

			const nav = sideNav(page);
			await expect(nav).toBeVisible();
			await expect(openButton(page)).toBeHidden();

			// 現在地は1つだけで、先頭に出る
			const current = nav.locator('a[aria-current="page"]');
			await expect(current).toHaveCount(1);
			await expect(current).toHaveAttribute('href', '/json-formatter/');
			await expect(nav.locator('a').first()).toHaveAttribute(
				'href',
				'/json-formatter/',
			);

			// ヘッダーの左右端が、メニューの左端・本文の右端と揃う
			const header = await contentEdges(page, 'header [data-site-frame]');
			const main = await contentEdges(page, '#tool-layout-container');
			const firstLink = await contentEdges(page, '#tool-side-nav a');
			expect(firstLink.left).toBe(header.left);
			expect(main.right).toBe(header.right);

			// 本文の枠は従来どおり 1024px（中身 976px）で、横スクロールが出ない
			const box = await page.locator('#tool-layout-container').boundingBox();
			expect(Math.round(box?.width ?? 0)).toBe(1024);
			expect(await hasHorizontalScroll(page)).toBe(false);
		});
	}

	test('ツール名を省略記号で切らず、リンクは静的な a 要素で全ツールに届く', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto('/password-generator/');
		const nav = sideNav(page);

		const overflow = await nav
			.locator('a')
			.evaluateAll((links) =>
				links
					.map((a) => getComputedStyle(a).textOverflow)
					.filter((value) => value === 'ellipsis'),
			);
		expect(overflow).toEqual([]);

		// 閉じたカテゴリの中も含め、DOM上に全ツールへのリンクがある（JSなしでも辿れる）
		const hrefs = await nav
			.locator('a')
			.evaluateAll((links) => links.map((a) => a.getAttribute('href')));
		expect(new Set(hrefs).size).toBe(hrefs.length);
		expect(hrefs.length).toBeGreaterThanOrEqual(60);
		expect(hrefs).toContain('/pdf-merge/');
	});

	test('件数の多いカテゴリは7件まで見せ、「すべて表示」で残りを開ける', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto('/json-formatter/');
		const nav = sideNav(page);
		const currentSection = nav.locator('nav').first();

		await expect(currentSection.locator('a:visible')).toHaveCount(7);
		const more = currentSection.locator('summary');
		await expect(more).toContainText('すべて表示');
		// キーボードで開ける
		await more.focus();
		await page.keyboard.press('Enter');
		await expect(more).toContainText('折りたたむ');
		expect(await currentSection.locator('a:visible').count()).toBeGreaterThan(
			7,
		);
	});

	test('ほかのカテゴリを開いて別ツールへ移動でき、クリックを related_click（setId 付き）で計測する', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto('/json-formatter/');

		const payloads: Array<Record<string, unknown>> = [];
		await page.route('**/api/event', async (route) => {
			const data = route.request().postDataJSON();
			if (data?.event === 'related_click') payloads.push(data.props);
			await route.fulfill({ status: 204, body: '' });
		});

		const nav = sideNav(page);
		await nav.locator('summary', { hasText: 'PDF' }).click();
		const link = nav.locator('a[href="/pdf-merge/"]');
		await expect(link).toBeVisible();
		await Promise.all([
			page.waitForRequest(
				(req) =>
					req.url().endsWith('/api/event') &&
					JSON.parse(req.postData() || '{}').event === 'related_click',
			),
			link.click(),
		]);

		await expect(page).toHaveURL(/\/pdf-merge\/$/);
		expect(payloads).toHaveLength(1);
		expect(payloads[0]).toEqual({
			from: 'json-formatter',
			to: 'pdf-merge',
			setId: 'side-nav-category',
			position: expect.any(Number),
		});
		// 移動先では、移動先のカテゴリが開いた状態になる
		await expect(
			sideNav(page).locator('a[aria-current="page"]'),
		).toHaveAttribute('href', '/pdf-merge/');
	});

	test('今のカテゴリのリンクは setId=side-nav で計測し、現在地のクリックは送らない', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto('/json-formatter/');

		const payloads: Array<Record<string, unknown>> = [];
		await page.route('**/api/event', async (route) => {
			const data = route.request().postDataJSON();
			if (data?.event === 'related_click') payloads.push(data.props);
			await route.fulfill({ status: 204, body: '' });
		});

		const nav = sideNav(page);
		// 現在地を押しても計測しない（同じページの再読み込み）
		await nav.locator('a[aria-current="page"]').click();
		await expect(page).toHaveURL(/\/json-formatter\/$/);
		await expect(sideNav(page)).toBeVisible();
		expect(payloads).toEqual([]);

		const second = sideNav(page).locator('a').nth(1);
		const href = await second.getAttribute('href');
		await Promise.all([
			page.waitForRequest(
				(req) =>
					req.url().endsWith('/api/event') &&
					JSON.parse(req.postData() || '{}').event === 'related_click',
			),
			second.click(),
		]);
		expect(payloads).toEqual([
			{
				from: 'json-formatter',
				to: href?.replaceAll('/', ''),
				setId: 'side-nav',
				position: 1,
			},
		]);
	});

	test('最近使ったツールを最大3件出し、現在地と表示済みのツールは除く', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.addInitScript(() => {
			if (localStorage.getItem('recent_tools')) return;
			localStorage.setItem(
				'recent_tools',
				JSON.stringify([
					'password-generator',
					'base64',
					'no-such-tool',
					'__proto__',
					'pdf-merge',
					'char-count',
					'image-compress',
				]),
			);
		});
		await page.goto('/password-generator/');

		const recent = page.locator('#side-nav-recent');
		await expect(recent).toBeVisible();
		await expect(recent.locator('a')).toHaveCount(3);
		await expect(recent.locator('a').nth(0)).toHaveAttribute(
			'href',
			'/base64/',
		);
		await expect(recent.locator('a').nth(0)).toHaveText('Base64変換');
		await expect(recent.locator('a').nth(1)).toHaveAttribute(
			'href',
			'/pdf-merge/',
		);
		await expect(recent.locator('a').nth(2)).toHaveAttribute(
			'href',
			'/char-count/',
		);
	});

	test('ページを下までスクロールしても、メニューが画面内に追従する', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 720 });
		await page.goto('/json-formatter/');
		const inner = sideNav(page).locator('> div');
		const topOf = async () =>
			Math.round((await inner.boundingBox())?.y ?? Number.NaN);

		expect(
			await page.evaluate(() => document.documentElement.scrollHeight),
		).toBeGreaterThan(2000);
		await page.evaluate(() => window.scrollTo(0, 1200));
		// sticky top-24（96px）の位置に留まる
		await expect.poll(topOf).toBe(96);
		await expect(
			sideNav(page).locator('a[aria-current="page"]'),
		).toBeInViewport();
	});

	test('最近使ったツールのクリックは setId=side-nav-recent で計測する', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.addInitScript(() => {
			if (localStorage.getItem('recent_tools')) return;
			localStorage.setItem('recent_tools', JSON.stringify(['pdf-merge']));
		});
		await page.goto('/password-generator/');

		const payloads: Array<Record<string, unknown>> = [];
		await page.route('**/api/event', async (route) => {
			const data = route.request().postDataJSON();
			if (data?.event === 'related_click') payloads.push(data.props);
			await route.fulfill({ status: 204, body: '' });
		});

		await Promise.all([
			page.waitForRequest(
				(req) =>
					req.url().endsWith('/api/event') &&
					JSON.parse(req.postData() || '{}').event === 'related_click',
			),
			page.locator('#side-nav-recent a[href="/pdf-merge/"]').click(),
		]);
		await expect(page).toHaveURL(/\/pdf-merge\/$/);
		expect(payloads).toEqual([
			{
				from: 'password-generator',
				to: 'pdf-merge',
				setId: 'side-nav-recent',
				position: 0,
			},
		]);
	});

	for (const theme of ['light', 'dark'] as const) {
		test(`${theme}: メニュー内のスクロールバーは細く、テーマになじむ色で、乗せると濃くなる`, async ({
			page,
		}) => {
			await page.setViewportSize({ width: 1280, height: 600 });
			await page.addInitScript((value) => {
				localStorage.setItem('theme', value);
			}, theme);
			await page.goto('/json-formatter/');
			const nav = sideNav(page);
			const inner = nav.locator('> div');
			// 中身が高さを超える状態にする
			await nav.locator('summary', { hasText: 'すべて表示' }).click();
			const read = () =>
				inner.evaluate((el: HTMLElement) => {
					const style = getComputedStyle(el);
					return {
						overflows: el.scrollHeight > el.clientHeight,
						width: style.scrollbarWidth,
						color: style.scrollbarColor,
						gutter: style.scrollbarGutter,
						// スクロールバーが取る幅（古典的スクロールバーの環境で 15px 前後にならないこと）
						taken: el.offsetWidth - el.clientWidth,
					};
				});

			// クリックでメニュー内にフォーカスが残ると「濃い」状態になるので、外してから平常時を見る
			await page.evaluate(() =>
				(document.activeElement as HTMLElement)?.blur(),
			);
			await page.mouse.move(900, 300);
			const idle = await read();
			expect(idle.overflows).toBe(true);
			expect(idle.width).toBe('thin');
			expect(idle.gutter).toBe('stable');
			expect(idle.taken).toBeLessThanOrEqual(12);
			// OS標準（auto）ではなく、つまみが半透明・レールが透明
			const alphaOf = (color: string) => {
				const thumb = color.match(
					/^(?:color\(srgb [^)]*?\/ ([\d.]+)\)|rgba\([^)]*?, ([\d.]+)\))/,
				);
				return Number(thumb?.[1] ?? thumb?.[2] ?? Number.NaN);
			};
			expect(idle.color).not.toBe('auto');
			expect(idle.color).toMatch(/(rgba\(0, 0, 0, 0\)|transparent)$/);
			const idleAlpha = alphaOf(idle.color);
			expect(idleAlpha).toBeGreaterThan(0);
			expect(idleAlpha).toBeLessThan(0.25);

			await inner.hover();
			await expect
				.poll(async () => alphaOf((await read()).color))
				.toBeGreaterThan(idleAlpha);

			// カテゴリを開閉しても、リンクの幅は変わらない（スクロールバー分を先に確保している）
			const linkWidth = () =>
				nav
					.locator('a')
					.first()
					.evaluate((a) => a.getBoundingClientRect().width);
			const before = await linkWidth();
			await nav.locator('summary', { hasText: '折りたたむ' }).click();
			expect(await linkWidth()).toBe(before);
		});
	}

	test('履歴がなければ「最近使ったツール」を出さない', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto('/password-generator/');
		await expect(page.locator('#side-nav-recent')).toBeHidden();
	});

	test('閉じる・開くができ、再読み込み後も状態が残り、ヘッダーが本文幅に揃う', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/json-formatter/');

		const close = page.getByRole('button', { name: 'ツール一覧を閉じる' });
		await expect(close).toHaveAttribute('aria-controls', 'tool-side-nav');
		await expect(close).toHaveAttribute('aria-expanded', 'true');
		await close.focus();
		await page.keyboard.press('Enter');

		await expect(sideNav(page)).toBeHidden();
		const open = openButton(page);
		await expect(open).toBeVisible();
		await expect(open).toBeFocused();
		await expect(open).toHaveAttribute('aria-expanded', 'false');
		await expect(open).toHaveAttribute('aria-controls', 'tool-side-nav');

		// 閉じたときは、ヘッダーの左右端が本文の左右端に揃う
		const header = await contentEdges(page, 'header [data-site-frame]');
		const main = await contentEdges(page, '#tool-layout-container');
		expect(header).toEqual(main);
		expect(await hasHorizontalScroll(page)).toBe(false);

		await page.reload();
		await expect(sideNav(page)).toBeHidden();
		await expect(openButton(page)).toBeVisible();

		await openButton(page).click();
		await expect(sideNav(page)).toBeVisible();
		await expect(openButton(page)).toBeHidden();
		await expect(
			page.getByRole('button', { name: 'ツール一覧を閉じる' }),
		).toBeFocused();

		await page.reload();
		await expect(sideNav(page)).toBeVisible();
	});

	test('全幅モードではメニューを隠し、画面幅いっぱいを使う', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1600, height: 900 });
		await page.goto('/sql-formatter/');
		await expect(sideNav(page)).toBeVisible();

		const container = page.locator('#tool-layout-container');
		await page
			.getByRole('button', { name: /フルサイズ/ })
			.first()
			.click();
		await expect(container).toHaveClass(/max-w-full/);
		await expect(sideNav(page)).toBeHidden();
		await expect(openButton(page)).toBeHidden();
		await expect
			.poll(async () => Math.round((await container.boundingBox())?.width ?? 0))
			.toBe(1600);
		expect(await hasHorizontalScroll(page)).toBe(false);
	});

	test('1279px ではメニューも開くボタンも出ない', async ({ page }) => {
		await page.setViewportSize({ width: 1279, height: 900 });
		await page.addInitScript(() =>
			localStorage.setItem('side_nav_closed', '1'),
		);
		await page.goto('/json-formatter/');
		await expect(sideNav(page)).toBeHidden();
		await expect(openButton(page)).toBeHidden();
		const box = await page.locator('#tool-layout-container').boundingBox();
		expect(Math.round(box?.width ?? 0)).toBe(800);
	});

	test('計測を無効にしているページでは、メニューのクリックも送信しない', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		const events: string[] = [];
		await page.route('**/api/event', async (route) => {
			events.push(route.request().postData() ?? '');
			await route.fulfill({ status: 204, body: '' });
		});
		await page.goto('/transcribe/');
		const nav = sideNav(page);
		await expect(nav).toBeVisible();
		await nav.locator('a').nth(1).click();
		await expect(page).not.toHaveURL(/\/transcribe\/$/);
		expect(
			events.filter((body) => body.includes('"from":"transcribe"')),
		).toEqual([]);
	});
});

test.describe('サイドメニュー（スマホ幅）', () => {
	test('スマホではメニューも開くボタンも出ず、横スクロールしない', async ({
		page,
		isMobile,
	}) => {
		test.skip(!isMobile, 'モバイルプロジェクトで検証する');
		await page.goto('/json-formatter/');
		await expect(sideNav(page)).toBeHidden();
		await expect(openButton(page)).toBeHidden();
		expect(await hasHorizontalScroll(page)).toBe(false);
	});
});
