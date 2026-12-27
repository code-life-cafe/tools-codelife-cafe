import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures/base';
import { textContrast } from './helpers/contrast';

// コピーに失敗している間は、マウスを乗せたままでも赤い文字と赤い枠線が見える（#1048）。
// 乗せたときの配色（明: 濃い緑の背景と白い文字、暗: 明るい文字）が勝つと、失敗の赤が消える。

async function failClipboard(page: Page) {
	await page.evaluate(() => {
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: {
				writeText: async () => {
					throw new Error('denied');
				},
			},
		});
		document.execCommand = () => false;
	});
}

const buttons: {
	name: string;
	path: string;
	/** コピーのボタンを押せる状態にして、そのボタンを返す */
	open: (page: Page) => Promise<Locator>;
	/** 失敗している間のボタン */
	failed: (page: Page) => Locator;
	/** 枠線のないボタン（ghost）は、枠線を確かめない */
	borderless?: boolean;
}[] = [
	{
		name: '共通のコピーのボタン（枠線あり）',
		path: '/cron-checker/',
		// フォーマット別コピーの1つ目（crontab）
		open: async (page) =>
			page.getByRole('button', { name: 'コピー', exact: true }).first(),
		failed: (page) =>
			page.getByRole('button', { name: 'コピーに失敗しました' }),
	},
	{
		name: '共通のコピーのボタン（枠線なし）',
		path: '/hash/',
		open: async (page) => {
			await page.locator('textarea').first().fill('合成テキスト');
			return page.getByRole('button', { name: 'コピー' }).first();
		},
		failed: (page) =>
			page.getByRole('button', { name: 'コピーに失敗しました' }),
		borderless: true,
	},
	{
		name: 'cron式チェッカーの共有URL',
		path: '/cron-checker/',
		open: async (page) => page.getByRole('button', { name: '共有URLをコピー' }),
		failed: (page) =>
			page.getByRole('button', { name: 'コピーに失敗しました' }),
	},
	{
		name: '電話番号の一覧のコピー',
		path: '/phone-formatter/',
		open: async (page) => {
			await page.getByRole('tab', { name: '一括入力' }).click();
			await page
				.getByLabel('電話番号一覧（1行1件）')
				.fill('03-1234-5678\n090-1234-5678');
			await page.getByRole('button', { name: '変換' }).click();
			await expect(page.getByText('合計: 2件')).toBeVisible();
			return page.getByRole('button', {
				name: 'E.164番号一覧をクリップボードにコピー',
			});
		},
		failed: (page) =>
			page.getByRole('button', {
				name: 'E.164番号一覧をクリップボードにコピー',
			}),
	},
	{
		name: 'AI向けプロンプトのコピー',
		path: '/ai-spreadsheet-prompt/',
		open: async (page) => {
			await page.locator('textarea').first().fill('名前,売上\n商品A,1000');
			const copy = page.getByRole('button', { name: 'コピー', exact: true });
			await expect(copy).toBeEnabled();
			return copy;
		},
		failed: (page) =>
			page.getByRole('button', { name: 'コピーに失敗しました' }),
	},
	{
		name: '設定を共有',
		path: '/json-formatter/',
		open: async (page) => page.getByRole('button', { name: '設定を共有' }),
		failed: (page) =>
			page.getByRole('button', { name: 'コピーに失敗しました' }),
	},
];

for (const theme of ['light', 'dark'] as const) {
	// テーマごとの失敗の色（--destructive）。枠線は同じ色の半透明
	const red = theme === 'dark' ? '239, 68, 68' : '220, 38, 38';
	for (const { name, path, open, failed, borderless } of buttons) {
		test(`${theme}: ${name} は、失敗している間、マウスを乗せたままでも赤く読める`, async ({
			page,
			isMobile,
		}) => {
			test.skip(isMobile, 'マウスを乗せる操作はPCだけ');
			await page.addInitScript(
				(value) => localStorage.setItem('theme', value),
				theme,
			);
			await page.goto(path);
			const button = await open(page);
			await failClipboard(page);
			await button.click();

			const target = failed(page);
			await expect(target).toContainText(/失敗/);
			expect(await target.evaluate((el) => el.matches(':hover'))).toBe(true);
			await expect(target).toHaveCSS('color', `rgb(${red})`);
			expect(await textContrast(target)).toBeGreaterThanOrEqual(4.5);
			if (!borderless) {
				// 枠線は、文字と同じ赤の半透明。白の上に重ねた色で比べる（色の書き方の違いに左右されない）
				await expect
					.poll(() =>
						target.evaluate((el) => {
							const canvas = document.createElement('canvas');
							canvas.width = 1;
							canvas.height = 1;
							const ctx = canvas.getContext('2d', {
								willReadFrequently: true,
							});
							if (!ctx) throw new Error('canvasを使えません');
							const over = (color: string, alpha: number) => {
								ctx.globalAlpha = 1;
								ctx.fillStyle = '#ffffff';
								ctx.fillRect(0, 0, 1, 1);
								ctx.globalAlpha = alpha;
								ctx.fillStyle = color;
								ctx.fillRect(0, 0, 1, 1);
								return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
							};
							const style = getComputedStyle(el);
							const expected = over(style.color, 0.5);
							const actual = over(style.borderTopColor, 1);
							return Math.max(
								...expected.map((value, i) => Math.abs(value - actual[i])),
							);
						}),
					)
					.toBeLessThanOrEqual(3);
			}
		});
	}
}
