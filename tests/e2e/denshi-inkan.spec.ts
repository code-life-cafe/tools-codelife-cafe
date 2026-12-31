import fs from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import sharp from 'sharp';
import { HANKO_FONT_FILES } from '../../src/lib/tools/denshi-inkan-font-files.ts';
import { expect, test } from './fixtures/base';

type Page = import('@playwright/test').Page;

const preview = (page: Page) => page.getByTestId('seal-preview');
const nameInput = (page: Page) => page.getByLabel('名前（改行すると2行）');
const notice = (page: Page) => page.getByTestId('seal-notice');

/** 字形データの取得を記録する */
function recordFontRequests(page: Page): string[] {
	const files: string[] = [];
	page.on('request', (request) => {
		const { pathname } = new URL(request.url());
		if (pathname.startsWith('/data/hanko/')) {
			files.push(pathname.split('/').pop() ?? '');
		}
	});
	return files;
}

async function savePng(page: Page) {
	const downloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: 'PNGで保存' }).click();
	const download = await downloadPromise;
	const { data, info } = await sharp(await download.path())
		.ensureAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });
	const pixel = (x: number, y: number) => [
		...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4),
	];
	return { name: download.suggestedFilename(), info, pixel, data };
}

test.describe('電子印鑑 作成', () => {
	test('ページ表示と、効力がないことの説明。触れるまで字形データを読まない', async ({
		page,
		createToolPage,
	}) => {
		const files = recordFontRequests(page);
		const toolPage = createToolPage('denshi-inkan');
		await toolPage.goto();
		await toolPage.expectTitle('電子印鑑 作成');
		await toolPage.expectSafetyBadge();
		await expect(
			page.getByText('電子署名のような本人確認や改ざん検知の効力はありません', {
				exact: false,
			}),
		).toBeVisible();
		await expect(
			page.getByRole('button', { name: 'PNGで保存' }),
		).toBeDisabled();
		expect(files).toEqual([]);

		await nameInput(page).fill('佐藤');
		await expect(preview(page)).toBeVisible();
		expect(files).toEqual([HANKO_FONT_FILES['zen-antique'].basic.file]);
	});

	test('丸印を透過PNGで保存でき、名前は通信・保存・ファイル名に出ない', async ({
		page,
		createToolPage,
	}) => {
		const sent: string[] = [];
		await page.context().route('**/api/event', (route) => {
			sent.push(route.request().postData() ?? '');
			return route.fulfill({ status: 204 });
		});
		page.on('request', (request) => {
			sent.push(decodeURIComponent(request.url()), request.postData() ?? '');
		});
		await createToolPage('denshi-inkan').goto();
		await nameInput(page).fill('佐藤');
		await expect(preview(page)).toBeVisible();

		const { name, info, pixel, data } = await savePng(page);
		expect(name).toBe('denshi-inkan-round.png');
		expect([info.width, info.height]).toEqual([800, 800]);
		// 角と、枠の内側の字のない所は透明。枠は朱色
		expect(pixel(2, 2)[3]).toBe(0);
		expect(pixel(60, 400)[3]).toBe(0);
		expect(pixel(20, 400)).toEqual([0xd3, 0x38, 0x1c, 255]);
		// 中央の列に字がある
		let ink = 0;
		for (let y = 100; y < 700; y++) {
			for (let x = 250; x < 550; x++) {
				if (data[(y * info.width + x) * 4 + 3] > 128) ink++;
			}
		}
		expect(ink / (600 * 300)).toBeGreaterThan(0.15);
		await expect(notice(page)).toContainText(
			'透過PNG（800×800px）を保存しました',
		);

		// data: のプレビューは通信ではないので除く
		const external = sent.filter((text) => !text.startsWith('data:'));
		expect(external.join('\n')).not.toMatch(/佐|藤/);
		const stored = await page.evaluate(() =>
			JSON.stringify({ ...localStorage }),
		);
		expect(stored).toContain('zen-antique');
		expect(stored).not.toMatch(/佐|藤/);
	});

	test('角印は自動で並び、「之印」を足してSVGで保存できる。文字は輪郭になる', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('denshi-inkan').goto();
		await page.getByRole('radio', { name: '角印（社印）' }).click();
		await page.getByLabel('社名・団体名').fill('株式会社丸山商事');
		await page.getByLabel('末尾の「印」').click();
		await page.getByRole('option', { name: '「之印」を付ける' }).click();
		await expect(preview(page)).toBeVisible();
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: 'SVGで保存' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('denshi-inkan-square.svg');
		const svg = fs.readFileSync(await download.path(), 'utf8');
		expect(svg.match(/<path /g)).toHaveLength(10);
		expect(svg).not.toMatch(/株|<text/);
	});

	test('日付印は今日の日付が入り、書き方と色を変えられる', async ({
		page,
		createToolPage,
	}) => {
		await page.clock.setFixedTime(new Date('2027-02-03T03:00:00Z'));
		await createToolPage('denshi-inkan').goto();
		await page.getByRole('radio', { name: '日付印' }).click();
		await expect(page.getByLabel('日付', { exact: true })).toHaveValue(
			'2027-02-03',
		);
		await expect(preview(page)).toBeVisible();
		const before = await preview(page).getAttribute('src');
		await page.getByLabel('上段').fill('営業部');
		await page.getByLabel('下段').fill('佐藤');
		await page.getByLabel('日付の書き方').click();
		await page.getByRole('option', { name: '和暦' }).click();
		await page.getByRole('button', { name: '藍色' }).click();
		await expect(preview(page)).not.toHaveAttribute('src', before ?? '');
		const { name, pixel } = await savePng(page);
		expect(name).toBe('denshi-inkan-date.png');
		expect(pixel(20, 400)).toEqual([0x1b, 0x3a, 0x78, 255]);

		await page.getByLabel('日付', { exact: true }).fill('');
		await expect(page.getByRole('alert')).toContainText('日付を1989年');
		await expect(preview(page)).toHaveCount(0);
	});

	test('珍しい字は追加で読み、書体にない字は知らせる', async ({
		page,
		createToolPage,
	}) => {
		const files = recordFontRequests(page);
		await createToolPage('denshi-inkan').goto();
		await nameInput(page).fill('𠮷埀');
		await expect(page.getByTestId('seal-missing')).toContainText(
			'この書体にない文字は出ていません: 𠮷（',
		);
		await expect(preview(page)).toBeVisible();
		const zen = HANKO_FONT_FILES['zen-antique'];
		expect(files).toEqual([zen.basic.file, zen.extra.file]);
		// ゴシックには入っている
		await page.getByRole('radio', { name: 'ゴシック' }).click();
		await expect(preview(page)).toBeVisible();
		await expect(page.getByTestId('seal-missing')).toHaveCount(0);
	});

	test('字形データを読めなければ知らせ、やり直せる', async ({
		page,
		createToolPage,
	}) => {
		let fail = true;
		await page.route('**/data/hanko/**', (route) =>
			fail ? route.fulfill({ status: 503 }) : route.fallback(),
		);
		await createToolPage('denshi-inkan').goto();
		await nameInput(page).fill('佐藤');
		await expect(page.getByRole('alert')).toContainText(
			'機能を読み込めませんでした',
		);
		await expect(page.getByText('プレビューを表示できません')).toBeVisible();
		fail = false;
		await page.getByRole('button', { name: 'もう一度読み込む' }).click();
		await expect(preview(page)).toBeVisible();
		await expect(page.getByRole('alert')).toHaveCount(0);
	});

	test('長すぎる名前は理由を出し、保存できない', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('denshi-inkan').goto();
		await nameInput(page).fill('あいうえおかき');
		await expect(page.getByRole('alert')).toContainText('1行6文字まで');
		await expect(
			page.getByRole('button', { name: 'PNGで保存' }),
		).toBeDisabled();
		await nameInput(page).fill('あいう\nえおかき');
		await expect(preview(page)).toBeVisible();
	});

	test('印影が出ても、プレビューの枠と画像は正方形のまま', async ({
		page,
		createToolPage,
	}) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await createToolPage('denshi-inkan').goto();
		await nameInput(page).fill('佐藤');
		await expect(preview(page)).toBeVisible();
		const image = await preview(page).boundingBox();
		const frame = await preview(page).locator('..').boundingBox();
		if (!image || !frame) throw new Error('プレビューの大きさを取れません');
		expect(image.width).toBeGreaterThan(200);
		expect(Math.abs(image.height - image.width)).toBeLessThan(1);
		expect(Math.abs(frame.height - frame.width)).toBeLessThan(1);
	});

	test('画像をコピーできる', async ({ page, context, createToolPage }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await createToolPage('denshi-inkan').goto();
		await nameInput(page).fill('佐藤');
		await page.getByRole('button', { name: '画像をコピー' }).click();
		await expect(notice(page)).toHaveText('透過PNGをコピーしました。');
		const types = await page.evaluate(async () =>
			(await navigator.clipboard.read()).flatMap((item) => item.types),
		);
		expect(types).toEqual(['image/png']);
	});

	test('再読み込みすると、設定は残り、名前は残らない', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('denshi-inkan').goto();
		await page.getByRole('radio', { name: '楷書' }).click();
		await page.getByRole('slider', { name: /枠の太さ/ }).press('Home');
		await expect(page.getByText('枠の太さ: 枠なし')).toBeVisible();
		await nameInput(page).fill('佐藤');
		await expect(preview(page)).toBeVisible();
		await createToolPage('denshi-inkan').goto();
		await expect(page.getByRole('radio', { name: '楷書' })).toHaveAttribute(
			'aria-checked',
			'true',
		);
		await expect(page.getByText('枠の太さ: 枠なし')).toBeVisible();
		await expect(nameInput(page)).toHaveValue('');
	});

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`アクセシビリティ違反がなく、360pxではみ出さない（${colorScheme}）`, async ({
			page,
			createToolPage,
		}) => {
			await page.emulateMedia({ colorScheme });
			await page.addInitScript((theme) => {
				localStorage.setItem('theme', theme);
			}, colorScheme);
			await page.setViewportSize({ width: 360, height: 740 });
			await createToolPage('denshi-inkan').goto();
			await page.addStyleTag({
				content: '*, *::before, *::after { transition: none !important; }',
			});
			for (const kind of ['角印（社印）', '日付印', '丸印（認印）']) {
				await page.getByRole('radio', { name: kind }).click();
				const overflow = await page.evaluate(
					() =>
						document.documentElement.scrollWidth -
						document.documentElement.clientWidth,
				);
				expect(overflow).toBeLessThanOrEqual(0);
				const { violations } = await new AxeBuilder({ page }).analyze();
				expect(violations).toEqual([]);
			}
			await nameInput(page).fill('佐藤');
			await expect(preview(page)).toBeVisible();
			const { violations } = await new AxeBuilder({ page }).analyze();
			expect(violations).toEqual([]);
		});
	}
});
