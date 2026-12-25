import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';
import { textContrast } from './helpers/contrast';

// 「設定を共有」ボタンと共有URL経由の計測の動作を固定する

const PNG_1PX = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
	'base64',
);

async function uploadImage(page: Page) {
	await page
		.locator('input[type="file"]')
		.first()
		.setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG_1PX });
}

const shareTools: {
	slug: string;
	settings: Record<string, unknown>;
	prepare?: (page: Page) => Promise<void>;
}[] = [
	{ slug: 'json-formatter', settings: { indent: '4' } },
	{ slug: 'regex-tester', settings: { flags: 'gi', showReplace: true } },
	{
		slug: 'sql-formatter',
		settings: {
			autoFormat: true,
			dialect: 'mysql',
			indent: '4spaces',
			uppercase: false,
			compress: false,
			isExpanded: false,
			layout: 'vertical',
		},
	},
	{
		slug: 'mermaid',
		settings: { autoRepair: false, theme: 'forest', isExpanded: false },
	},
	{ slug: 'csv-editor', settings: { delimiter: '\t', hasHeader: false } },
	{
		slug: 'tax',
		settings: {
			mode: 'single',
			direction: 'inclusive-to-exclusive',
			rateSelection: '8-reduced',
			rounding: 'ceil',
		},
	},
	{
		slug: 'image-compress',
		settings: {
			format: 'webp',
			quality: 0.72,
			resizeKind: 'long-edge',
			resizeValue: 1024,
			useTargetSize: false,
			targetKB: 300,
			background: '#ffffff',
		},
		prepare: uploadImage,
	},
	{
		slug: 'image-convert',
		settings: {
			target: 'webp',
			quality: 0.7,
			exif: 'strip',
			background: '#ffffff',
		},
		prepare: uploadImage,
	},
];

async function collectSharedUrlOpens(page: Page) {
	const tools: string[] = [];
	await page.route('**/api/event', async (route) => {
		const body = JSON.parse(route.request().postData() ?? '{}');
		if (body.event === 'shared_url_open') tools.push(body.props.tool);
		await route.fulfill({ status: 204 });
	});
	return tools;
}

function withSettings(slug: string, settings: Record<string, unknown>) {
	const encoded = Buffer.from(JSON.stringify(settings)).toString('base64');
	return `/${slug}/?settings=${encodeURIComponent(encoded)}`;
}

/** Clipboard API と execCommand の両方を差し替え、コピーの成否を決める */
async function stubClipboard(page: Page, ok: boolean) {
	await page.evaluate((ok) => {
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: {
				writeText: async (text: string) => {
					if (!ok) throw new Error('denied');
					document.documentElement.dataset.copied = text;
				},
			},
		});
		document.execCommand = () => false;
	}, ok);
}

for (const { slug, settings, prepare } of shareTools) {
	test.describe(`${slug}: 設定を共有`, () => {
		test('成功の文言を出し、設定入りのURLをコピーする。計測は1回だけ', async ({
			page,
		}) => {
			const opens = await collectSharedUrlOpens(page);
			await page.goto(withSettings(slug, settings));
			await prepare?.(page);
			await stubClipboard(page, true);
			await page.getByRole('button', { name: '設定を共有' }).click();
			await expect(
				page.getByRole('button', { name: 'コピー完了！' }),
			).toBeVisible();

			const copied = new URL(
				(await page.locator('html').getAttribute('data-copied')) ?? '',
			);
			expect(copied.origin).toBe(new URL(page.url()).origin);
			expect(copied.pathname).toBe(`/${slug}/`);
			expect([...copied.searchParams.keys()]).toEqual(['settings']);
			expect(copied.hash).toBe('');
			expect(
				JSON.parse(
					Buffer.from(
						copied.searchParams.get('settings') ?? '',
						'base64',
					).toString(),
				),
			).toEqual(settings);

			// 2秒で元の文言に戻る
			await expect(
				page.getByRole('button', { name: '設定を共有' }),
			).toBeVisible();
			expect(opens).toEqual([slug]);
		});

		test('コピーに失敗したら失敗の文言を出す', async ({ page }) => {
			await page.goto(`/${slug}/`);
			await prepare?.(page);
			await stubClipboard(page, false);
			await page.getByRole('button', { name: '設定を共有' }).click();
			const failed = page.getByRole('button', { name: 'コピーに失敗しました' });
			await expect(failed).toBeVisible();
			await expect(failed).toHaveClass(/text-destructive/);
		});
	});
}

// 乗せたときの配色が勝つと、失敗の赤が消える（#1045）
for (const theme of ['light', 'dark'] as const) {
	test(`${theme}: 共有のコピーに失敗したら、マウスを乗せたままでも赤い文字で読める`, async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, 'マウスを乗せる操作はPCだけ');
		await page.addInitScript(
			(value) => localStorage.setItem('theme', value),
			theme,
		);
		await page.goto('/json-formatter/');
		await stubClipboard(page, false);
		await page.getByRole('button', { name: '設定を共有' }).click();
		const failed = page.getByRole('button', { name: 'コピーに失敗しました' });
		await expect(failed).toBeVisible();
		expect(await failed.evaluate((el) => el.matches(':hover'))).toBe(true);
		const red = theme === 'dark' ? 'rgb(239, 68, 68)' : 'rgb(220, 38, 38)';
		await expect(failed).toHaveCSS('color', red);
		expect(await textContrast(failed)).toBeGreaterThanOrEqual(4.5);

		// 失敗の表示は2秒で戻るので、もう一度失敗させてからマウスを外す
		await failed.click();
		await page.mouse.move(0, 0);
		await expect(failed).toHaveCSS('color', red);
		expect(await textContrast(failed)).toBeGreaterThanOrEqual(4.5);
	});
}

// 共有ボタンのないツール。計測だけ
for (const slug of ['pdf-to-text', 'image-ocr']) {
	test(`${slug}: 共有URLで開いたときだけ shared_url_open を1回送る`, async ({
		page,
	}) => {
		const opens = await collectSharedUrlOpens(page);
		await page.goto(`/${slug}/`);
		await page.locator('body').click();
		await page.goto(withSettings(slug, {}));
		await expect.poll(() => opens).toEqual([slug]);
		await page.locator('body').click();
		expect(opens).toEqual([slug]);
	});
}
