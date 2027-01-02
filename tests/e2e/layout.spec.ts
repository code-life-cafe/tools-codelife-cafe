import { getCategoryId, toolCatalog } from '../../src/lib/tools/catalog';
import { POPULAR_TOOL_SLUGS } from '../../src/lib/tools/popularity';
import { expect, test } from './fixtures/base';

test.describe('Layout & Navigation', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/');
	});

	test('Header logo navigates to top', async ({ page }) => {
		// Navigate to a tool page first
		await page.goto('/char-count');

		// Click logo
		await page
			.getByRole('link', { name: /CODE:LIFE/i })
			.first()
			.click();

		// Verify we are back on top page
		await expect(page).toHaveURL(/\/$/);
	});

	test('トップページ上部で同じ文言を繰り返さず、バッジがスマホ幅で1行に収まる', async ({
		page,
	}) => {
		const hero = page
			.locator('#home-tools-container > div')
			.filter({ has: page.getByRole('heading', { level: 1 }) });
		const heroText = await hero.innerText();
		expect(heroText.match(/サーバーへ送信されません/g)).toHaveLength(1);

		const badge = hero.getByText('登録不要・無料・広告なし', { exact: true });
		for (const width of [320, 375]) {
			await page.setViewportSize({ width, height: 800 });
			await expect(badge).toBeVisible();
			const layout = await badge.evaluate((el) => {
				const range = document.createRange();
				range.selectNodeContents(el);
				const rect = el.getBoundingClientRect();
				return {
					textHeight: range.getBoundingClientRect().height,
					lineHeight: Number.parseFloat(getComputedStyle(el).lineHeight),
					left: rect.left,
					right: rect.right,
				};
			});
			expect(layout.textHeight).toBeLessThan(layout.lineHeight * 1.5);
			expect(layout.left).toBeGreaterThanOrEqual(0);
			expect(layout.right).toBeLessThanOrEqual(width);
		}
	});

	test('Dark mode toggle works', async ({ page }) => {
		// Wait for React hydration before interacting with the toggle
		await page.waitForLoadState('networkidle');

		// The dark mode toggle is a button with aria-label 'ダークモードに切替'
		const toggleButton = page.getByRole('button', { name: /モードに切替/i });
		await expect(toggleButton).toBeVisible();

		// Click to switch to dark mode
		await toggleButton.click();

		// After clicking, the html element should have 'dark' class
		await expect(page.locator('html')).toHaveClass(/dark/);

		// The button's aria-label should now contain 'ライト'
		const lightToggle = page.getByRole('button', {
			name: /ライトモードに切替/i,
		});
		await expect(lightToggle).toBeVisible();
	});

	test('Cmd+K Search focuses search input', async ({ page }) => {
		// 検索の待ち受け（SearchLauncher）の登録は beforeEach の page.goto（client:load のハイドレーション待ち）までに済んでいる

		// Press Ctrl+K
		await page.keyboard.press('Control+k');

		// Verify search modal/input is visible and focused
		const searchInput = page.getByPlaceholder(/ツールを検索/i);
		await expect(searchInput).toBeVisible({ timeout: 5000 });
		await expect(searchInput).toBeFocused();
	});

	test('Breadcrumbs are displayed on tool pages', async ({ page }) => {
		await page.goto('/csv-editor');

		const nav = page.getByRole('navigation', { name: 'パンくずリスト' });
		await expect(nav).toBeVisible();

		// ホームリンク
		const homeLink = nav.getByRole('link', { name: 'ホーム' });
		await expect(homeLink).toBeVisible();
		await expect(homeLink).toHaveAttribute('href', '/');

		// カテゴリリンク（/?category=<英語ID> へのリンク。#108 のフィルタ形式と整合）
		const categoryLink = nav.getByRole('link', { name: 'データ処理' });
		await expect(categoryLink).toBeVisible();
		await expect(categoryLink).toHaveAttribute(
			'href',
			`/?category=${getCategoryId('データ処理')}`,
		);

		// 現在ページ（リンクなし、aria-current="page"）
		// displayTitle により簡潔な名称になり、括弧書きの機能列挙（詰め込み）は含まない
		const current = nav.locator('[aria-current="page"]');
		await expect(current).toHaveText('CSVビューア/エディタ');
		await expect(
			nav.getByRole('link', { name: /^CSVビューア\/エディタ/ }),
		).toHaveCount(0);
	});

	test('BreadcrumbList JSON-LD is present and valid', async ({ page }) => {
		await page.goto('/csv-editor');

		const jsonLdTexts = await page
			.locator('script[type="application/ld+json"]')
			.allTextContents();
		const schemas = jsonLdTexts.flatMap((text) => {
			const parsed = JSON.parse(text);
			return parsed['@graph'] ? parsed['@graph'] : [parsed];
		});
		const breadcrumb = schemas.find(
			(schema) => schema['@type'] === 'BreadcrumbList',
		);

		expect(breadcrumb).toBeTruthy();
		expect(breadcrumb.itemListElement).toHaveLength(3);

		const [home, category, current] = breadcrumb.itemListElement;
		expect(home).toMatchObject({
			'@type': 'ListItem',
			position: 1,
			name: 'ホーム',
			item: 'https://tools.codelife.cafe/',
		});
		expect(category).toMatchObject({
			'@type': 'ListItem',
			position: 2,
			name: 'データ処理',
			item: `https://tools.codelife.cafe/?category=${getCategoryId('データ処理')}`,
		});
		// BreadcrumbList の name は表示中のパンくず文言（displayTitle）と一致させる
		expect(current).toMatchObject({
			'@type': 'ListItem',
			position: 3,
			name: 'CSVビューア/エディタ',
			item: 'https://tools.codelife.cafe/csv-editor/',
		});
	});

	test('パンくずのカテゴリリンクからトップページのフィルタが適用される', async ({
		page,
	}) => {
		// csv-editor は「データ処理」カテゴリ
		const categoryName = 'データ処理';
		const categoryId = getCategoryId(categoryName);
		const categoryCount = toolCatalog.filter((t) =>
			t.categories.includes(categoryName),
		).length;

		await page.goto('/csv-editor');

		const nav = page.getByRole('navigation', { name: 'パンくずリスト' });
		await nav.getByRole('link', { name: categoryName }).click();

		// トップページに遷移し、?category=<英語ID> が付与される
		await expect(page).toHaveURL(new RegExp(`/\\?category=${categoryId}$`));

		// 該当カテゴリのカードのみ表示され、それ以外は非表示になる
		const visibleCards = page.locator('#tool-grid [data-categories]:visible');
		await expect(visibleCards).toHaveCount(categoryCount);
		for (const card of await visibleCards.all()) {
			const cardCategories =
				(await card.getAttribute('data-categories'))?.split(' ') ?? [];
			expect(cardCategories).toContain(categoryId);
		}

		// 対象カテゴリのフィルタチップがアクティブになる
		await expect(
			page
				.locator('#category-filter')
				.getByRole('button', { name: categoryName }),
		).toHaveAttribute('aria-pressed', 'true');
	});

	test('ヘッダーのオフライン表示は状態確定前に「接続確認中」を出さない', async ({
		page,
		request,
	}) => {
		// SSR直後（ハイドレーション前）のHTMLにも文言が含まれないこと
		const html = await (await request.get('/')).text();
		expect(html).not.toContain('接続確認中');

		// E2EはService Workerをblockしており、状態確定はフォールバックまで遅れる
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.goto('/');
		const header = page.locator('header');
		await expect(header.getByText('接続確認中')).toHaveCount(0);
		await expect(
			header.getByRole('button', { name: 'オフラインモードを有効化' }),
		).toBeVisible({ timeout: 10_000 });
	});

	test('Footer links are present', async ({ page }) => {
		const footer = page.locator('footer');
		await expect(footer).toBeVisible();

		// Check for standard footer links
		await expect(
			footer.getByRole('link', { name: /プライバシーポリシー/i }),
		).toBeVisible();
		await expect(
			footer.getByRole('link', { name: /このサイトについて/i }),
		).toBeVisible();
	});

	test('ヘッダーとフッターからGitHub・プライバシーポリシー・利用規約へ到達できる', async ({
		page,
	}) => {
		const header = page.locator('header');
		await expect(
			header.getByRole('link', { name: 'プライバシーポリシー' }),
		).toHaveAttribute('href', '/privacy/');
		await expect(header.getByRole('link', { name: 'GitHub' })).toHaveAttribute(
			'href',
			'https://github.com/code-life-cafe/tools-codelife-cafe',
		);

		const footer = page.locator('footer');
		await expect(
			footer.getByRole('link', { name: /プライバシーポリシー/i }),
		).toHaveAttribute('href', '/privacy/');
		await expect(
			footer.getByRole('link', { name: '利用規約' }),
		).toHaveAttribute('href', '/terms/');
		await expect(footer.getByRole('link', { name: /GitHub/i })).toHaveAttribute(
			'href',
			'https://github.com/code-life-cafe/tools-codelife-cafe',
		);
	});

	test('トップ一覧のツールカードに信頼バッジが重複表示されない', async ({
		page,
	}) => {
		const firstCard = page.locator('#tool-grid [data-tool-id]').first();
		await expect(firstCard).toBeVisible();

		await expect(firstCard.locator('[aria-label="信頼バッジ"]')).toHaveCount(0);
	});

	test('「よく使われるツール」は、利用の多い順の8件を並べる（#1082）', async ({
		page,
	}) => {
		const section = page
			.getByRole('heading', { name: 'よく使われるツール' })
			.locator('xpath=..');
		const cards = section.locator('[data-tool-id]');
		await expect(cards).toHaveCount(POPULAR_TOOL_SLUGS.length);
		const ids = await cards.evaluateAll((els) =>
			els.map((el) => el.getAttribute('data-tool-id')),
		);
		expect(ids).toEqual([...POPULAR_TOOL_SLUGS]);
		// 一覧の中身が入れ替わっても、実際の利用で上位のツールが先頭にあること
		expect(ids.slice(0, 3)).toEqual(['cipher', 'mojibake', 'qr-restore']);
		for (const [index, slug] of POPULAR_TOOL_SLUGS.entries()) {
			const tool = toolCatalog.find((t) => t.id === slug);
			await expect(cards.nth(index)).toHaveAttribute('href', tool?.href ?? '');
		}
	});

	test('ツールページの「ソースコード」は、そのツールの実装へ向く（#1082）', async ({
		page,
	}) => {
		const repo = 'https://github.com/code-life-cafe/tools-codelife-cafe';
		const cases = [
			// ロジックのファイルがある
			['/hash/', `${repo}/blob/main/src/lib/tools/hash.ts`],
			// ロジックが同名のフォルダ
			['/wordcloud/', `${repo}/tree/main/src/lib/tools/wordcloud`],
			// 同名のロジックがないので、ページのファイル
			['/cipher/', `${repo}/blob/main/src/pages/cipher.astro`],
			// ToolLayout を使わないページは、これまでどおりトップ
			['/cipher/morse/', repo],
		] as const;
		for (const [path, href] of cases) {
			await page.goto(path);
			const link = page
				.locator('main')
				.getByRole('link', { name: 'ソースコード', exact: true });
			await expect(link).toHaveCount(1);
			await expect(link).toHaveAttribute('href', href);
			await expect(link).toHaveAttribute('target', '_blank');
			await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
		}
	});
});
