import { expect, test } from './fixtures/base';

test.describe('営業日計算', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('business-days').goto();
	});

	test('ページ表示と、祝日をはさむ期間の営業日数', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('business-days');
		await toolPage.expectTitle('営業日計算ツール');
		await toolPage.expectSafetyBadge();
		await expect(page.locator('h1')).toContainText('営業日計算');
		await expect(
			page.getByRole('button', { name: '期間の営業日数を数える' }),
		).toHaveAttribute('aria-pressed', 'true');
		// 開始日には端末の今日の日付が入る
		await expect(page.getByLabel('開始日', { exact: true })).not.toHaveValue(
			'',
		);

		await page.getByLabel('開始日', { exact: true }).fill('2026-04-27');
		await page.getByLabel('終了日').fill('2026-05-08');
		const result = page.getByTestId('business-days-result');
		// 4/28・4/30・5/1・5/7・5/8 の5日
		await expect(result).toContainText('5営業日');
		const list = page.getByTestId('closed-day-list');
		await expect(list.getByRole('listitem')).toHaveText([
			'2026年4月29日（水） 昭和の日',
			'2026年5月4日（月） みどりの日',
			'2026年5月5日（火） こどもの日',
			'2026年5月6日（水） 振替休日',
		]);

		await page.getByLabel('開始日も1日目として数える').click();
		await expect(result).toContainText('6営業日');
	});

	test('N営業日後・N営業日前の日付', async ({ page }) => {
		await page.getByRole('button', { name: 'N営業日後の日付を求める' }).click();
		await page.getByLabel('起算日').fill('2026-04-28');
		const offset = page.getByLabel('営業日数（マイナスで「前」）');
		await offset.fill('3');
		const result = page.getByTestId('business-days-result');
		await expect(result).toContainText('2026年5月7日（木）');
		await expect(
			page.getByTestId('closed-day-list').getByRole('listitem'),
		).toHaveCount(4);

		await offset.fill('-1');
		await expect(result).toContainText('2026年4月27日（月）');

		// 休みの日が起算日のとき
		await page.getByLabel('起算日').fill('2026-12-12');
		await offset.fill('1');
		await expect(result).toContainText('2026年12月14日（月）');
		await expect(result).toContainText('起算日は休みの日です。');
	});

	test('定休日・年末年始・独自の休業日の設定が結果に反映される', async ({
		page,
	}) => {
		await page.getByLabel('開始日', { exact: true }).fill('2026-12-25');
		await page.getByLabel('終了日').fill('2027-01-05');
		const result = page.getByTestId('business-days-result');
		// 12/28〜12/31・1/4・1/5（1/1 は元日）
		await expect(result).toContainText('6営業日');

		await page.getByLabel('年末年始（12月29日〜1月3日）を休みにする').click();
		await expect(result).toContainText('3営業日');

		await page.getByLabel('独自の休業日（1行に1つ）').fill('2026-12-28\nabc');
		await expect(result).toContainText('2営業日');
		await expect(page.getByRole('alert')).toContainText(
			'日付として読めない行があります: abc',
		);

		// 土曜を営業日にする
		await page.getByLabel('土曜').click();
		await expect(result).toContainText('3営業日');

		// 祝日を休みにしない（1/1 は年末年始の設定で休みのまま）
		await page.getByLabel('日本の祝日・振替休日を休みにする').click();
		await expect(result).toContainText('3営業日');
	});

	test('入力エラーを表示する', async ({ page }) => {
		// 開始日と終了日が逆でも、早い方から数える（12/2〜12/10 の平日7日）
		await page.getByLabel('開始日', { exact: true }).fill('2026-12-10');
		await page.getByLabel('終了日').fill('2026-12-01');
		await expect(page.getByTestId('business-days-result')).toContainText(
			'7営業日',
		);
		await expect(page.getByRole('alert')).toHaveCount(0);

		// 対応範囲外の日付
		await page.getByLabel('終了日').fill('2100-01-05');
		await expect(page.getByRole('alert')).toHaveText(
			'2007年1月1日から2099年12月31日までの日付を指定してください。',
		);
		await expect(
			page.getByRole('button', { name: '結果をコピー' }),
		).toBeDisabled();

		await page.getByRole('button', { name: 'N営業日後の日付を求める' }).click();
		const offset = page.getByLabel('営業日数（マイナスで「前」）');
		await offset.fill('1.5');
		await expect(page.getByRole('alert')).toHaveText(
			'営業日数は -5000〜5000 の整数で指定してください。',
		);
		await expect(offset).toHaveAttribute('aria-invalid', 'true');
		await offset.fill('5001');
		await expect(page.getByRole('alert')).toHaveText(
			'営業日数は -5000〜5000 の整数で指定してください。',
		);
		await page.getByLabel('起算日').fill('2099-12-30');
		await offset.fill('5');
		await expect(page.getByRole('alert')).toHaveText(
			'結果が対応範囲（2007〜2099年）を超えました。',
		);
		// 営業日数の欄が原因でないエラーでは、営業日数の欄を不正として示さない
		await expect(offset).not.toHaveAttribute('aria-invalid', 'true');
	});

	test('結果をコピーできる', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.getByLabel('開始日', { exact: true }).fill('2026-04-27');
		await page.getByLabel('終了日').fill('2026-05-08');
		await page.getByRole('button', { name: '結果をコピー' }).click();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
			'2026年4月28日（火）〜2026年5月8日（金）: 5営業日',
		);
	});

	test('開始日と終了日が同じとき、コピー文の期間が逆転しない', async ({
		page,
		context,
	}) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.getByLabel('開始日', { exact: true }).fill('2026-12-10');
		await page.getByLabel('終了日').fill('2026-12-10');
		await expect(page.getByTestId('business-days-result')).toContainText(
			'0営業日',
		);
		await page.getByRole('button', { name: '結果をコピー' }).click();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
			'2026年12月10日（木）: 0営業日',
		);
	});

	test('設定の復元と今日の自動入力だけでは計測せず、操作後の再計算で1回だけ計測する', async ({
		page,
	}) => {
		const events: { event: string; props: Record<string, unknown> }[] = [];
		await page.route('**/api/event', async (route) => {
			events.push(JSON.parse(route.request().postData() ?? '{}'));
			await route.fulfill({ status: 204 });
		});
		// 「N営業日後」を前回使った状態で開き直すと、操作なしで結果（今日の5営業日後）が出る
		await page.evaluate(() =>
			localStorage.setItem(
				'tool_settings_business-days',
				JSON.stringify({ mode: 'add' }),
			),
		);
		await page.clock.install();
		await page.reload();
		await expect(page.getByTestId('business-days-result')).toContainText('年');
		// デバウンス（500ms）が確定する時間を進めても、実行・利用開始のイベントは送られない
		await page.clock.runFor(3000);
		const runOrEngage = () =>
			events.filter((item) => ['tool_run', 'tool_engage'].includes(item.event));
		expect(runOrEngage()).toEqual([]);

		await page.getByLabel('営業日数（マイナスで「前」）').fill('3');
		await page.clock.runFor(3000);
		await expect
			.poll(() => events.filter((item) => item.event === 'tool_run').length)
			.toBe(1);
		const run = events.find((item) => item.event === 'tool_run');
		expect(run?.props).toMatchObject({
			tool: 'business-days',
			source: 'debounced-input',
		});
	});

	test('設定値だけを保存し、再読み込み後に復元する（計算する日付は保存しない）', async ({
		page,
	}) => {
		await page.getByRole('button', { name: 'N営業日後の日付を求める' }).click();
		await page.getByLabel('年末年始（12月29日〜1月3日）を休みにする').click();
		await page.getByLabel('水曜').click();
		await page.getByLabel('起算日').fill('2031-07-07');
		await expect(page.getByTestId('business-days-result')).toContainText(
			'2031年',
		);
		await expect
			.poll(async () =>
				JSON.parse(
					(await page.evaluate(() =>
						localStorage.getItem('tool_settings_business-days'),
					)) ?? '{}',
				),
			)
			.toEqual({
				mode: 'add',
				closedWeekdays: [0, 3, 6],
				excludeHolidays: true,
				excludeYearEnd: true,
				includeStart: false,
				customHolidays: '',
			});
		const stored = await page.evaluate(() =>
			JSON.stringify({ ...localStorage }),
		);
		expect(stored).not.toContain('2031');

		await page.reload();
		await expect(
			page.getByRole('button', { name: 'N営業日後の日付を求める' }),
		).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByLabel('水曜')).toBeChecked();
		await expect(
			page.getByLabel('年末年始（12月29日〜1月3日）を休みにする'),
		).toBeChecked();
		await expect(page.getByLabel('起算日')).not.toHaveValue('2031-07-07');
	});

	test('不正な保存値は既定値に戻す', async ({ page }) => {
		await page.evaluate(() =>
			localStorage.setItem(
				'tool_settings_business-days',
				JSON.stringify({
					mode: 'x',
					closedWeekdays: [9, 'a'],
					excludeHolidays: 'yes',
					customHolidays: 1,
				}),
			),
		);
		await page.reload();
		await expect(
			page.getByRole('button', { name: '期間の営業日数を数える' }),
		).toHaveAttribute('aria-pressed', 'true');
		await expect(
			page.getByLabel('日本の祝日・振替休日を休みにする'),
		).toBeChecked();
		await expect(page.getByLabel('独自の休業日（1行に1つ）')).toHaveValue('');
	});

	test('外部へのリクエストが発生しない', async ({ page }) => {
		const external: string[] = [];
		const origin = new URL(page.url()).origin;
		page.on('request', (request) => {
			const url = request.url();
			if (!url.startsWith(origin) && !url.startsWith('data:')) {
				external.push(url);
			}
		});
		await page.getByLabel('開始日', { exact: true }).fill('2026-01-01');
		await page.getByLabel('終了日').fill('2026-12-31');
		await expect(page.getByTestId('business-days-result')).toContainText(
			'営業日',
		);
		expect(external).toEqual([]);
	});

	test('PC・スマホで操作エリアが横にはみ出さない', async ({ page }) => {
		await page.getByLabel('開始日', { exact: true }).fill('2026-01-01');
		await page.getByLabel('終了日').fill('2026-12-31');
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			await expect(page.getByTestId('business-days-result')).toBeVisible();
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
		}
	});

	test('独自の休業日を全角の数字で書いても読み、読み取った日付を表示する（#1087）', async ({
		page,
	}) => {
		await page.getByLabel('開始日', { exact: true }).fill('2026-12-25');
		await page.getByLabel('終了日').fill('2027-01-05');
		const result = page.getByTestId('business-days-result');
		await expect(result).toContainText('6営業日');

		await page
			.getByLabel('独自の休業日（1行に1つ）')
			.fill('２０２６年１２月２８日\n２０２６／１２／３０');
		await expect(result).toContainText('4営業日');
		await expect(page.getByTestId('custom-holidays-read')).toContainText(
			'読み取った休業日: 2件（2026年12月28日',
		);
		await expect(page.getByText('日付として読めない行があります')).toHaveCount(
			0,
		);
	});
});
