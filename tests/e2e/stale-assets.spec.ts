import type { Page } from '@playwright/test';
import { expect, test, waitForClientLoadIslands } from './fixtures/base';

// ページを開いたまま公開（デプロイ）をまたぐと、あとから読み込む部品の古いファイル名が
// 配信元から消えて 404（HTML の 404 ページ）になることがある（#1100）。その状態を模す。
async function removeAssets(page: Page, pattern: string) {
	await page.route(pattern, (route) =>
		route.fulfill({
			status: 404,
			contentType: 'text/html; charset=utf-8',
			body: '<!doctype html><title>404</title><h1>ページが見つかりません</h1>',
		}),
	);
}

function notice(page: Page) {
	return page.getByRole('alert').filter({
		hasText: '必要なファイルを読み込めませんでした',
	});
}

const RAW_ERROR =
	/Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/;

test.describe('あとから読み込む部品が 404 のとき（#1100）', () => {
	test('検索ボタンを押すと、再読み込みの案内が出る（自動では再読み込みしない）', async ({
		page,
	}) => {
		await removeAssets(page, '**/_astro/SearchModal*.js');
		await page.goto('/base64/');
		await page.evaluate(() => {
			Reflect.set(window, '__staleAssetsMarker', true);
		});
		await page.locator('textarea').first().fill('入力中の内容');

		await expect(notice(page)).toBeHidden();
		await page.locator('#search-trigger').click();

		await expect(notice(page)).toBeVisible();
		await expect(notice(page)).toContainText('サイトが更新された可能性');
		await expect(
			notice(page).getByRole('button', { name: '再読み込み' }),
		).toBeVisible();
		// 入力中の内容を、確認なしの再読み込みで消さない
		expect(
			await page.evaluate(() => Reflect.get(window, '__staleAssetsMarker')),
		).toBe(true);
		await expect(page.locator('textarea').first()).toHaveValue('入力中の内容');
	});

	test('Ctrl+K でも案内が出て、閉じられる', async ({ page }) => {
		await removeAssets(page, '**/_astro/SearchModal*.js');
		await page.goto('/base64/');

		await page.keyboard.press('Control+k');
		await expect(notice(page)).toBeVisible();

		await notice(page).getByRole('button', { name: '閉じる' }).click();
		await expect(notice(page)).toBeHidden();

		// 閉じたあとも、もう一度操作すれば案内が出る
		await page.keyboard.press('Control+k');
		await expect(notice(page)).toBeVisible();
	});

	test('先読み（ポインターを乗せただけ）の失敗では案内を出さない', async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, 'ポインターを乗せる操作は PC だけ');
		await removeAssets(page, '**/_astro/SearchModal*.js');
		await page.goto('/base64/');

		let failures = 0;
		page.on('response', (response) => {
			if (
				/\/_astro\/SearchModal.*\.js/.test(response.url()) &&
				response.status() === 404
			) {
				failures += 1;
			}
		});
		const trigger = page.locator('#search-trigger');
		await trigger.hover();
		await expect.poll(() => failures).toBeGreaterThanOrEqual(1);

		// 2回目の先読みは、1回目の失敗の処理が終わってからでないと始まらない（失敗するまで同じ取得を使い回す）。
		// 2回目の取得を見てから確かめることで、1回目の失敗の処理が済んでいることを保証する（#1125）
		await page.mouse.move(0, 400);
		await trigger.hover();
		await expect.poll(() => failures).toBeGreaterThanOrEqual(2);
		await expect(notice(page)).toBeHidden();
	});

	test('「再読み込み」を押すとページを読み直し、検索を開ける', async ({
		page,
	}) => {
		await removeAssets(page, '**/_astro/SearchModal*.js');
		await page.goto('/base64/');
		await page.locator('#search-trigger').click();
		await expect(notice(page)).toBeVisible();

		// 再読み込み後は新しいファイル名を指すので、読み込める
		await page.unroute('**/_astro/SearchModal*.js');
		await Promise.all([
			page.waitForEvent('load'),
			notice(page).getByRole('button', { name: '再読み込み' }).click(),
		]);
		// ボタンによる再読み込みは fixture の reload を通らないので、検索の待ち受けの準備が済むのを自分で待つ
		// （本番の速さでは、待たずに押すと取りこぼした。#1125）
		await waitForClientLoadIslands(page);
		await expect(notice(page)).toBeHidden();
		await page.locator('#search-trigger').click();
		await expect(page.getByRole('dialog')).toBeVisible();
	});

	test('読み込みに成功したら、案内は消える（検索・Markdown・ワードクラウド）', async ({
		page,
	}) => {
		// 検索
		await removeAssets(page, '**/_astro/SearchModal*.js');
		await page.goto('/base64/');
		await page.locator('#search-trigger').click();
		await expect(notice(page)).toBeVisible();
		await page.unroute('**/_astro/SearchModal*.js');
		await page.locator('#search-trigger').click();
		await expect(page.getByRole('dialog')).toBeVisible();
		await expect(notice(page)).toHaveCount(0);

		// Markdown
		await removeAssets(page, '**/_astro/marked*.js');
		await page.goto('/markdown/');
		const markdownInput = page.getByLabel('Markdown入力');
		await markdownInput.fill('# 見出し');
		await expect(notice(page)).toBeVisible();
		await page.unroute('**/_astro/marked*.js');
		await markdownInput.fill('# 見出し2');
		await expect(notice(page)).toHaveCount(0);

		// ワードクラウド
		await removeAssets(page, '**/_astro/wordcloud.worker*.js');
		await page.goto('/wordcloud/');
		const wordcloudInput = page.getByLabel('解析対象テキスト');
		await wordcloudInput.fill('吾輩は猫である。名前はまだ無い。');
		await expect(notice(page)).toBeVisible();
		await page.unroute('**/_astro/wordcloud.worker*.js');
		await wordcloudInput.fill(
			'吾輩は猫である。名前はまだ無い。名前は猫である。',
		);
		await expect(page.getByRole('table')).toContainText('猫');
		await expect(notice(page)).toHaveCount(0);
	});

	test('/markdown/: 英語の生のエラーではなく、再読み込みの案内が出る', async ({
		page,
	}) => {
		await removeAssets(page, '**/_astro/marked*.js');
		await page.goto('/markdown/');
		await page.getByLabel('Markdown入力').fill('# 見出し');
		// 画面の下の案内は、入力のタブを開いたままでも見える
		await expect(notice(page)).toBeVisible();

		// 狭い幅では、変換結果とエラーは「プレビュー」のタブの中に出る
		const previewTab = page.getByRole('tab', { name: 'プレビュー' });
		if (await previewTab.isVisible()) await previewTab.click();
		const main = page.locator('main');
		await expect(
			main.getByText('ページを再読み込みしてください').first(),
		).toBeVisible();
		await expect(main.getByText(RAW_ERROR)).toHaveCount(0);
		await expect(notice(page)).toBeVisible();
	});

	test('/sql-formatter/: 通信のせいにせず、再読み込みの案内が出る', async ({
		page,
	}) => {
		await removeAssets(page, '**/_astro/sql-format.*.js');
		await page.goto('/sql-formatter/');
		await page.locator('textarea').first().fill('select id from users');

		const main = page.locator('main');
		await expect(
			main.getByText('ページを再読み込みしてください').first(),
		).toBeVisible();
		await expect(main.getByText('通信状態を確認して')).toHaveCount(0);
		await expect(notice(page)).toBeVisible();
	});

	test('/wordcloud/: 解析の部品が 404 のとき、再読み込みの案内が出る', async ({
		page,
	}) => {
		await removeAssets(page, '**/_astro/wordcloud.worker*.js');
		await page.goto('/wordcloud/');
		await page
			.getByLabel('解析対象テキスト')
			.fill('吾輩は猫である。名前はまだ無い。');

		const main = page.locator('main');
		await expect(
			main.getByText('ページを再読み込みしてください').first(),
		).toBeVisible();
		await expect(main.getByText('予測せぬエラー')).toHaveCount(0);
		await expect(notice(page)).toBeVisible();
	});

	test('オフラインのときは、通信状態の確認を案内する', async ({
		page,
		context,
	}) => {
		await page.goto('/sql-formatter/');
		await context.setOffline(true);
		await page.locator('textarea').first().fill('select id from users');

		const main = page.locator('main');
		await expect(main.getByText('通信状態を確認して').first()).toBeVisible();
		await expect(main.getByText('サイトが更新された可能性')).toHaveCount(0);
		// 再読み込みしても直らないので、再読み込みのボタンは出さない
		await expect(notice(page)).toContainText('オフラインのようです');
		await expect(
			notice(page).getByRole('button', { name: '再読み込み' }),
		).toHaveCount(0);

		// 通信が戻ってから失敗したときは、再読み込みの案内に置き換わる
		await context.setOffline(false);
		await removeAssets(page, '**/_astro/sql-format.*.js');
		await page.locator('textarea').first().fill('select name from users');
		await expect(notice(page)).toContainText('サイトが更新された可能性');
		await expect(notice(page)).toHaveCount(1);
	});
});
