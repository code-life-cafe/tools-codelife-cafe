import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base.ts';
import { textContrast } from './helpers/contrast.ts';

// 共通ボタンの outline / ghost は、ダークモードでは乗せたときの背景だけを暗い色へ
// 差し替えている。文字色が明るい背景用のままだと読めなくなる（#972）。

async function openIn(page: Page, theme: 'light' | 'dark', path: string) {
	await page.addInitScript(
		(value) => localStorage.setItem('theme', value),
		theme,
	);
	await page.goto(path);
	await expect(page.locator('html')).toHaveClass(
		theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
	);
}

test.describe('ボタンに乗せたときの文字の濃さ（#972）', () => {
	test.skip(({ isMobile }) => isMobile, 'マウスを乗せる操作はPCだけ');

	test('ダーク: 枠線ボタンの文字が4.5:1以上', async ({ page }) => {
		await openIn(page, 'dark', '/mermaid/');
		const button = page.getByRole('button', { name: 'SVG保存' });
		await expect(button).toHaveAttribute('data-variant', 'outline');
		await expect(button).toBeEnabled();
		await button.hover();
		expect(await textContrast(button)).toBeGreaterThanOrEqual(4.5);
	});

	test('ダーク: 赤い文字の枠線ボタンと、カードの上の枠なしボタンの文字が4.5:1以上', async ({
		page,
	}) => {
		await openIn(page, 'dark', '/csv-editor/');
		await page
			.getByRole('textbox')
			.first()
			.fill('カテゴリ,値\n売上,3\nその他,5');

		const clear = page.getByRole('button', { name: /^全消去/ });
		await expect(clear).toHaveAttribute('data-variant', 'outline');
		await expect(clear).toBeEnabled();
		await clear.hover();
		expect(await textContrast(clear)).toBeGreaterThanOrEqual(4.5);

		await page.getByRole('button', { name: 'パースして編集へ' }).click();
		await page.getByRole('tab', { name: /絞込・ソート/ }).click();
		await page.getByRole('button', { name: /条件を追加/ }).click();
		const ghosts = page
			.getByRole('tabpanel')
			.locator('[data-variant="ghost"]:enabled');
		await expect(ghosts.first()).toBeVisible();
		for (const ghost of await ghosts.all()) {
			await ghost.hover();
			expect(
				await textContrast(ghost),
				(await ghost.getAttribute('aria-label')) ?? (await ghost.innerText()),
			).toBeGreaterThanOrEqual(4.5);
		}
	});

	// 背景は Toggle と同じ teal-700（#0F766E、白文字と5.47:1。#874・#994）
	test('ライト: 枠線ボタンの文字が4.5:1以上', async ({ page }) => {
		await openIn(page, 'light', '/mermaid/');
		const button = page.getByRole('button', { name: 'SVG保存' });
		await expect(button).toBeEnabled();
		await button.hover();
		await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)');
		await expect(button).toHaveCSS('background-color', 'rgb(15, 118, 110)');
		expect(await textContrast(button)).toBeGreaterThanOrEqual(4.5);
	});

	test('ライト: 赤い文字の枠線ボタンと、絞り込み・並べ替えの枠なしボタンの文字が4.5:1以上', async ({
		page,
	}) => {
		await openIn(page, 'light', '/csv-editor/');
		await page
			.getByRole('textbox')
			.first()
			.fill('カテゴリ,値\n売上,3\nその他,5');

		const clear = page.getByRole('button', { name: /^全消去/ });
		await expect(clear).toBeEnabled();
		await clear.hover();
		expect(await textContrast(clear)).toBeGreaterThanOrEqual(4.5);

		await page.getByRole('button', { name: 'パースして編集へ' }).click();
		await page.getByRole('tab', { name: /絞込・ソート/ }).click();
		await page.getByRole('button', { name: /条件を追加/ }).click();
		await page.getByRole('button', { name: /キーを追加|ソート.*追加/ }).click();
		const ghosts = page
			.getByRole('tabpanel')
			.locator('[data-variant="ghost"]:enabled');
		await expect(ghosts.first()).toBeVisible();
		for (const ghost of await ghosts.all()) {
			await ghost.hover();
			expect(
				await textContrast(ghost),
				(await ghost.getAttribute('aria-label')) ?? (await ghost.innerText()),
			).toBeGreaterThanOrEqual(4.5);
		}
	});

	test('ライト: /wordcloud/ のクリアボタンの文字が4.5:1以上', async ({
		page,
	}) => {
		await openIn(page, 'light', '/wordcloud/');
		const clear = page.getByRole('button', { name: 'クリア', exact: true });
		await page.getByRole('textbox').first().fill('東京 大阪 名古屋');
		await clear.hover();
		expect(await textContrast(clear)).toBeGreaterThanOrEqual(4.5);
	});

	for (const path of [
		'/masking/',
		'/sql-formatter/',
		'/cipher/',
		'/mermaid/',
	]) {
		test(`ライト: ${path} のクリアボタンの文字・アイコンが4.5:1以上`, async ({
			page,
		}) => {
			await openIn(page, 'light', path);
			await expect(
				page.locator('astro-island[ssr][client="load"]'),
			).toHaveCount(0);
			await page.getByRole('textbox').first().fill('graph TD; A-->B');
			const clear = page.getByRole('main').getByRole('button', {
				name: 'クリア',
				exact: true,
			});
			await expect(clear).toBeEnabled();
			await clear.hover();
			expect(await textContrast(clear)).toBeGreaterThanOrEqual(4.5);
		});
	}

	test('ライト: 色の付いたアイコンも、乗せると背景に埋もれない', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await openIn(page, 'light', '/url-encoder/');
		const swap = page.getByTitle('入力と出力を入れ替える');
		await swap.hover();
		// ボタンの背景の変化が終わってから、アイコンを測る
		expect(await textContrast(swap)).toBeGreaterThanOrEqual(4.5);
		expect(await textContrast(swap.locator('svg'))).toBeGreaterThanOrEqual(4.5);
	});

	for (const theme of ['light', 'dark'] as const) {
		test(`${theme}: Mermaidの自動修復の知らせにあるボタンも4.5:1以上`, async ({
			page,
		}) => {
			await openIn(page, theme, '/mermaid/');
			await page
				.getByRole('textbox')
				.first()
				.fill('graph TD\n  A［開始］ --> B［終了］');
			for (const name of [/修復内訳を見る/, /修復コードをエディタに反映/]) {
				const button = page.getByRole('button', { name });
				await button.hover();
				expect(await textContrast(button)).toBeGreaterThanOrEqual(4.5);
			}
		});
	}

	for (const theme of ['light', 'dark'] as const) {
		test(`${theme}: 共通ボタンを使わない404ページの枠線ボタンとリンクも4.5:1以上`, async ({
			page,
		}) => {
			await openIn(page, theme, '/404.html');
			const search = page.locator('#not-found-search');
			await search.hover();
			expect(await textContrast(search)).toBeGreaterThanOrEqual(4.5);
			expect(await textContrast(search.locator('kbd'))).toBeGreaterThanOrEqual(
				4.5,
			);
			const tool = page.getByRole('main').getByRole('listitem').first();
			await tool.getByRole('link').hover();
			expect(await textContrast(tool.getByRole('link'))).toBeGreaterThanOrEqual(
				4.5,
			);
		});
	}

	// ボタン以外で、アクセント色に白い文字を重ねていた部品（#1017）
	for (const theme of ['light', 'dark'] as const) {
		test(`${theme}: 選択肢の一覧で選んでいる行の文字と印が4.5:1以上`, async ({
			page,
		}) => {
			await openIn(page, theme, '/unix-time/');
			await page.getByLabel('タイムゾーン').click();
			const current = page.locator('[role="option"][data-state="checked"]');
			await expect(current).toBeFocused();
			expect(await textContrast(current)).toBeGreaterThanOrEqual(4.5);
			expect(await textContrast(current.locator('svg'))).toBeGreaterThanOrEqual(
				4.5,
			);
		});

		test(`${theme}: CSVの表の行・列の削除ボタンが4.5:1以上`, async ({
			page,
		}) => {
			await openIn(page, theme, '/csv-editor/');
			await page
				.getByRole('textbox')
				.first()
				.fill('カテゴリ,値\n売上,3\nその他,5');
			await page.getByRole('button', { name: 'パースして編集へ' }).click();
			for (const name of ['列を削除', '行を削除']) {
				const button = page.getByTitle(name).first();
				await button.hover();
				expect(await textContrast(button), name).toBeGreaterThanOrEqual(4.5);
			}
		});

		test(`${theme}: コーヒーの抽出中の手順番号が4.5:1以上`, async ({
			page,
		}) => {
			await openIn(page, theme, '/drip-coffee-guide/');
			await page
				.getByRole('button', { name: /ガイド.*開始|抽出.*開始/ })
				.click();
			const number = page.locator('[aria-current="step"] span').first();
			await expect(number).toBeVisible();
			expect(await textContrast(number)).toBeGreaterThanOrEqual(4.5);
		});
	}
});
