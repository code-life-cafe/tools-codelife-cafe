import { expect, test } from './fixtures/base';

test.describe('消費税・税込計算ツール', () => {
	test('ページが正しく表示されること', async ({ createToolPage }) => {
		const toolPage = createToolPage('tax');
		await toolPage.goto();
		// <title>要素はSEO用に詳細な名称を維持する
		await toolPage.expectTitle(
			'消費税計算ツール｜8%と10%の混在・税込税抜・内税の逆算に対応',
		);
		await toolPage.expectSafetyBadge();
	});

	test('H1・パンくずが簡潔な名称になっていること（SEOキーワード詰め込み解消）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('tax');
		await toolPage.goto();

		// H1は機能列挙の括弧書きを含まない簡潔な名称
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'消費税・税込計算',
		);

		// パンくずの現在ページ表示も同様に簡潔
		const nav = page.getByRole('navigation', { name: 'パンくずリスト' });
		await expect(nav.locator('[aria-current="page"]')).toHaveText(
			'消費税・税込計算',
		);

		// <title>要素はSEO用に詳細な名称を維持する（H1簡潔化の影響を受けない）
		await expect(page).toHaveTitle(
			/消費税計算ツール｜8%と10%の混在・税込税抜・内税の逆算に対応/,
		);
	});

	test('10,000円・10%・税抜→税込で税額1,000円・税込11,000円が表示されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('tax');
		await toolPage.goto();

		await page.getByLabel('金額', { exact: true }).fill('10000');

		const resultArea = page.getByTestId('tax-result');
		await expect(resultArea).toContainText('1,000円');
		await expect(resultArea).toContainText('11,000円');
		await expect(resultArea).toContainText('10,000円');
	});

	test('見積書からコピーした「¥10,000」「10000円」でも計算できる（#1087）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('tax').goto();
		const resultArea = page.getByTestId('tax-result');
		for (const pasted of ['¥10,000', '10000円', '￥１０，０００円']) {
			await page.getByLabel('金額', { exact: true }).fill(pasted);
			await expect(resultArea).toContainText('11,000円');
			await expect(page.getByText('数値を入力してください。')).toHaveCount(0);
		}
	});

	test('101円・10%で端数処理（切り捨て/切り上げ）が反映されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('tax');
		await toolPage.goto();

		await page.getByLabel('金額', { exact: true }).fill('101');

		const resultArea = page.getByTestId('tax-result');
		// デフォルトは切り捨てなので税額は10円
		await expect(resultArea).toContainText('10円');

		// 端数処理を切り上げに変更
		await page.getByLabel('端数処理').click();
		await page.getByRole('option', { name: '切り上げ' }).click();

		await expect(resultArea).toContainText('11円');
	});

	test('税込→税抜タブで11,000円から税抜10,000円が求まること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('tax');
		await toolPage.goto();

		await page.getByRole('tab', { name: '税込 → 税抜' }).click();
		await page.getByLabel('金額', { exact: true }).fill('11000');

		const resultArea = page.getByTestId('tax-result');
		await expect(resultArea).toContainText('10,000円');
		await expect(resultArea).toContainText('1,000円');
		await expect(resultArea).toContainText('11,000円');
	});

	test('全角カンマ入力が正規化されて計算されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('tax');
		await toolPage.goto();

		await page.getByLabel('金額', { exact: true }).fill('１０，０００');

		const resultArea = page.getByTestId('tax-result');
		await expect(resultArea).toContainText('11,000円');
	});

	test('負数・非数値の入力で日本語エラーが表示されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('tax');
		await toolPage.goto();

		const amountInput = page.getByLabel('金額', { exact: true });

		await amountInput.fill('-100');
		await expect(page.getByTestId('tax-error')).toContainText('0以上');

		await amountInput.fill('abc');
		await expect(page.getByTestId('tax-error')).toContainText('数値を入力');
	});

	test('複数明細で数量00・００はエラーになり合計に混入しないこと', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('tax');
		await toolPage.goto();

		await page.getByRole('tab', { name: '複数明細（インボイス）' }).click();

		const amount = page.getByLabel('単価').first();
		const quantity = page.getByLabel('数量').first();
		const result = page.getByTestId('tax-invoice-result');

		await amount.fill('1000');
		await quantity.fill('2');
		await expect(result).toContainText('2,200円');

		for (const zero of ['00', '００', '0', ' 0,0 ']) {
			await quantity.fill(zero);
			await expect(page.getByRole('alert')).toContainText('数量は1以上');
			await expect(result).toHaveCount(0);
		}

		await quantity.fill('999');
		await expect(page.getByRole('alert')).toHaveCount(0);
		await expect(result).toBeVisible();
	});

	test('飲食料品の1%を選ぶと、税込・税抜の計算と対象期間の説明が出ること（#1163）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('tax').goto();
		const note = page.getByTestId('tax-temporary-rate-note');
		const resultArea = page.getByTestId('tax-result');
		await page.getByLabel('金額', { exact: true }).fill('1010');
		await expect(resultArea).toContainText('1,111円');
		await expect(note).toHaveCount(0);

		await page.getByRole('combobox', { name: '税率' }).click();
		const group = page.getByRole('group', { name: '期間限定の税率' });
		await expect(group.getByRole('option')).toHaveCount(1);
		await group
			.getByRole('option', {
				name: '1%（飲食料品）（2027-04-01〜2029-03-31）',
			})
			.click();
		await expect(resultArea).toContainText('1,020円');
		await expect(note).toContainText('2027年4月1日から2029年3月31日まで');
		await expect(note).toContainText(
			'契約・申し込みや支払いの時期によっては8%のまま',
		);

		await page.getByRole('tab', { name: '税込 → 税抜' }).click();
		await expect(resultArea).toContainText('1,000円');
		await expect(resultArea.getByText('10円', { exact: true })).toBeVisible();

		// 幅の狭い画面でも、長い税率名で横にはみ出さない
		await page.setViewportSize({ width: 375, height: 667 });
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
		);
		expect(overflow).toBeLessThanOrEqual(0);

		await page.getByRole('button', { name: '消費税率の変遷' }).click();
		await expect(
			page.getByRole('row').filter({ hasText: '2027-04-01〜2029-03-31' }),
		).toContainText('1%');
		await expect(
			page.getByRole('row').filter({ hasText: '2019-10-01〜現在' }),
		).toHaveCount(2);
	});

	test('複数明細で1%・8%・10%を混ぜると税率ごとに集計されること（#1163）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('tax').goto();
		await page.getByRole('tab', { name: '複数明細（インボイス）' }).click();
		await page.getByRole('button', { name: '明細を追加' }).click();
		const note = page.getByTestId('tax-temporary-rate-note');
		await expect(note).toHaveCount(0);

		for (const index of [0, 1, 2]) {
			await page.getByLabel('単価').nth(index).fill('1000');
		}
		await page.getByRole('combobox', { name: '税率' }).nth(2).click();
		await page.getByRole('option', { name: /^1%（飲食料品）/ }).click();
		await expect(note).toBeVisible();

		const result = page.getByTestId('tax-invoice-result');
		await expect(
			result.getByRole('row').filter({ hasText: /^1%（軽減税率）/ }),
		).toContainText('1,010円');
		await expect(
			result.getByRole('row').filter({ hasText: /^8%（軽減税率）/ }),
		).toContainText('1,080円');
		await expect(
			result.getByRole('row').filter({ hasText: /^10%/ }),
		).toContainText('1,100円');
		await expect(result).toContainText('3,190円');
	});

	test('共有URLから飲食料品の1%が復元されること（#1163）', async ({ page }) => {
		const settings = Buffer.from(
			JSON.stringify({
				mode: 'single',
				direction: 'inclusive-to-exclusive',
				rateSelection: '1-reduced',
				rounding: 'floor',
			}),
		).toString('base64');
		await page.goto(`/tax/?settings=${encodeURIComponent(settings)}`);
		await expect(page.getByRole('combobox', { name: '税率' })).toContainText(
			'1%（飲食料品）',
		);
		await expect(page.getByTestId('tax-temporary-rate-note')).toBeVisible();
	});

	test('レスポンシブ表示（375px / 1440px）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('tax');
		await toolPage.goto();

		await page.setViewportSize({ width: 375, height: 667 });
		await expect(page.getByLabel('金額', { exact: true })).toBeVisible();
		await page.getByLabel('金額', { exact: true }).fill('10000');
		await expect(page.getByTestId('tax-result')).toBeVisible();

		await page.setViewportSize({ width: 1440, height: 900 });
		await expect(page.getByLabel('金額', { exact: true })).toBeVisible();
		await expect(page.getByTestId('tax-result')).toBeVisible();
	});
});
