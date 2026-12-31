import { expect, test } from './fixtures/base';

// ページのHTMLは公開のときに作るので、開いた時刻とは差がある（#1174）。
// ビルドと開いた時刻で表示が違うと、React がエラー（#418）を出してページを作り直す。
const HOUR = 60 * 60 * 1000;
const DELAYS = [
	{ name: '26時間後', ms: 26 * HOUR },
	{ name: '8日後', ms: 8 * 24 * HOUR },
	{ name: '400日後', ms: 400 * 24 * HOUR },
];

for (const path of ['/cron-checker/', '/wareki-converter/']) {
	for (const delay of DELAYS) {
		test(`${path} をビルドの${delay.name}に開いても、エラーが出ない（#1174）`, async ({
			page,
		}) => {
			const errors: string[] = [];
			page.on('pageerror', (error) => errors.push(error.message));
			await page.clock.setFixedTime(new Date(Date.now() + delay.ms));
			await page.goto(path);
			await page.waitForLoadState('networkidle');
			expect(errors).toEqual([]);
		});
	}
}

test('cron式チェッカーの次回実行日時は、開いた時刻から計算する（#1174）', async ({
	page,
}) => {
	// 2030-03-06 は水曜日
	await page.clock.setFixedTime(new Date('2030-03-06T10:00:00+09:00'));
	await page.goto('/cron-checker/');

	// 初期表示の式は「毎週月曜 9:00」
	const rows = page.getByTestId('cron-next-runs').locator('tbody tr');
	await expect(rows).toHaveCount(10);
	await expect(rows.first()).toContainText(/2030\/03\/11.*09:00:00/);
	await expect(rows.last()).toContainText(/2030\/05\/13.*09:00:00/);

	// ウィザードの初期値は「平日 9:00」
	const wizardRuns = page.getByTestId('cron-wizard-runs').locator('li');
	await expect(wizardRuns).toHaveText([
		/2030\/03\/07.*09:00/,
		/2030\/03\/08.*09:00/,
		/2030\/03\/11.*09:00/,
	]);
});

test('cron式チェッカーのHTMLに、ビルドの時点で計算した日時を入れない（#1174）', async ({
	request,
}) => {
	const html = await (await request.get('/cron-checker/')).text();
	const runs = html.match(
		/data-testid="cron-(?:next-runs|wizard-runs)".*?<\/(?:table|ol)>/gs,
	);
	expect(runs).toHaveLength(2);
	for (const run of runs ?? []) expect(run).not.toMatch(/20\d\d\/\d\d\/\d\d/);
});

test('和暦変換の初期の年と年齢は、開いた日から決める（#1174）', async ({
	page,
}) => {
	await page.clock.setFixedTime(new Date('2030-03-06T10:00:00+09:00'));
	await page.goto('/wareki-converter/');
	const year = page.getByLabel('西暦（年）');
	await expect(year).toHaveValue('2030');
	const row = (value: number) =>
		page.locator(`[data-testid="wareki-row"][data-year="${value}"]:visible`);
	await expect(row(2030)).toContainText('基準年');
	await expect(row(2029)).toContainText('0〜1歳');

	// 入力した年は、そのまま使う
	await year.fill('2000');
	await expect(row(2000)).toContainText('29〜30歳');
	await year.clear();
	await expect(year).toHaveValue('');
	await expect(page.getByTestId('wareki-error')).toBeVisible();
});
