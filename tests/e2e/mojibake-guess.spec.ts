import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

const SENTENCE = '会議は来週の月曜日に変更になりました。';
const LONG_SENTENCE =
	'お世話になっております。添付の見積書をご確認ください。引っ越しの準備で部屋が段ボールだらけになっている。';

/** ブラウザ自身の TextDecoder で、UTF-8 の文章を Shift_JIS として読んだ表示を作る。 */
function garble(page: Page, text: string): Promise<string> {
	return page.evaluate(
		(value) =>
			new TextDecoder('shift_jis').decode(new TextEncoder().encode(value)),
		text,
	);
}

test.describe('文字化け変換: 欠けた文字の推定（#1186）', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('mojibake').goto();
	});

	test('「�」を残した候補はそのままで、推定した文を印つきで別に出す', async ({
		page,
	}) => {
		await page
			.getByLabel('文字化けしたテキスト')
			.fill(await garble(page, SENTENCE));
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			/\ufffd/,
		);
		const guess = page.getByTestId('mojibake-guess');
		const text = page.getByTestId('mojibake-guess-text');
		await expect(text).toHaveText(SENTENCE);
		await expect(guess).toContainText('元の文章と違うことがある');
		// 推定した文字だけに印が付き、色だけに頼らず下線でも見分けられる。
		const marks = text.locator('mark');
		expect(await marks.count()).toBeGreaterThan(0);
		await expect(marks.first()).toHaveCSS('text-decoration-line', 'underline');
	});

	test('キーボードでほかの文字を選ぶと、推定した文に反映し、入力を変えると選び直しを捨てる', async ({
		page,
	}) => {
		const input = page.getByLabel('文字化けしたテキスト');
		await input.fill(await garble(page, SENTENCE));
		const text = page.getByTestId('mojibake-guess-text');
		await expect(text).toHaveText(SENTENCE);
		const summary = page.getByText('ほかの文字を選ぶ');
		await summary.focus();
		await summary.press('Enter');
		const select = page
			.getByTestId('mojibake-guess')
			.getByRole('combobox')
			.last();
		await expect(select).toHaveAccessibleName(/なりました/);
		const options = await select.locator('option').allTextContents();
		expect(options.at(-1)).toBe('�のまま');
		expect(options.length).toBeLessThanOrEqual(6);
		await select.selectOption('�のまま');
		await expect(text).toHaveText(SENTENCE.replace(/。$/, '\ufffd'));
		await select.selectOption({ index: 1 });
		await expect(text).toHaveText(SENTENCE.replace(/。$/, options[1]));

		await input.fill(await garble(page, `${SENTENCE}${SENTENCE}`));
		await expect(text).toHaveText(`${SENTENCE}${SENTENCE}`);
	});

	test('推定した文をコピーできる', async ({ page, context }, testInfo) => {
		test.skip(
			testInfo.project.name !== 'chromium',
			'クリップボードの読み取りはデスクトップChromiumだけで確認する',
		);
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page
			.getByLabel('文字化けしたテキスト')
			.fill(await garble(page, SENTENCE));
		await page.getByRole('button', { name: '推定した文をコピー' }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe(SENTENCE);
	});

	test('欠けのない候補・ほかの取り違え・「�」の跡では、推定を出さず、表も読み込まない', async ({
		page,
	}) => {
		const loaded: string[] = [];
		page.on('request', (request) => {
			if (request.url().includes('mojibake-guess-model')) {
				loaded.push(request.url());
			}
		});
		const input = page.getByLabel('文字化けしたテキスト');
		for (const value of [
			'縺薙ｓ縺ｫ縺｡縺ｯ',
			'æ—¥æœ¬èªž',
			'ﾆ�ﾜｸ�',
			'鐃緒申鐃緒申',
			'ふつうの文章です。',
		]) {
			await input.fill(value);
			await expect(input).toHaveValue(value);
			await expect(
				page.getByText(
					/復元の候補(が\d+件見つかりました|は見つかりませんでした)/,
				),
			).toBeVisible();
			await expect(page.getByText('欠けた文字の推定（参考）')).toHaveCount(0);
		}
		expect(loaded).toEqual([]);
	});

	test('外部へのリクエストも保存もせず、表は同じサイトから読み込む', async ({
		page,
	}) => {
		const origin = new URL(page.url()).origin;
		const external: string[] = [];
		const bodies: string[] = [];
		await page.route('**/api/event', async (route) => {
			bodies.push(route.request().postData() ?? '');
			await route.fulfill({ status: 204 });
		});
		page.on('request', (request) => {
			const url = request.url();
			if (!url.startsWith(origin) && !url.startsWith('data:'))
				external.push(url);
			expect(decodeURIComponent(url)).not.toContain('会議');
		});
		await page
			.getByLabel('文字化けしたテキスト')
			.fill(await garble(page, SENTENCE));
		await expect(page.getByTestId('mojibake-guess-text')).toHaveText(SENTENCE);
		await expect.poll(() => bodies.length).toBeGreaterThan(0);
		expect(external).toEqual([]);
		for (const body of bodies) expect(body).not.toMatch(/会議|莨夊/);
		const stored = await page.evaluate(() =>
			JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
		);
		expect(stored).not.toMatch(/会議|莨夊/);
	});

	test('表を読み込めないときも、いまの候補は使え、理由を出す', async ({
		page,
	}) => {
		await page.route('**/mojibake-guess-model*', (route) => route.abort());
		await page
			.getByLabel('文字化けしたテキスト')
			.fill(await garble(page, SENTENCE));
		await expect(
			page.getByText('推定に使うデータを読み込めませんでした。'),
		).toBeVisible();
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			/^会議/,
		);
	});

	test('文字の途中で切れただけの入力では、推定も「多すぎる」の案内も出さない', async ({
		page,
	}) => {
		const loaded = page.waitForResponse((response) =>
			response.url().includes('mojibake-guess-model'),
		);
		await page.getByLabel('文字化けしたテキスト').fill('縺薙ｓ縺ｫ縺｡縺');
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'こんにち�',
		);
		await loaded;
		await expect(page.getByTestId('mojibake-guess')).toHaveCount(0);
		await expect(page.locator('[data-reason="partial-loss"]')).toBeVisible();
	});

	test('推定できない箇所は「�」のまま残し、数と理由を示す', async ({
		page,
	}) => {
		await page
			.getByLabel('文字化けしたテキスト')
			.fill(`${await garble(page, SENTENCE)}\n縺薙ｓ縺ｫ縺｡縺`);
		await expect(page.getByTestId('mojibake-guess-text')).toHaveText(
			`${SENTENCE}\nこんにち\ufffd`,
			{ useInnerText: true },
		);
		await expect(page.getByTestId('mojibake-guess')).toContainText(
			'「�」の1か所は、手がかりが足りないか、欠けが続く箇所が多いため、推定できませんでした。',
		);
	});

	test('長い文の枠は、キーボードで入ってスクロールできる', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 900 });
		await page
			.getByLabel('文字化けしたテキスト')
			.fill((await garble(page, `${LONG_SENTENCE}\n`)).repeat(12));
		const region = page.getByRole('region', { name: '推定した文' });
		await expect(region).toBeVisible();
		await region.focus();
		await expect(region).toBeFocused();
		await page.keyboard.press('End');
		await expect
			.poll(() => region.evaluate((element) => element.scrollTop))
			.toBeGreaterThan(0);
		const { violations } = await new AxeBuilder({ page })
			.include('[data-testid="mojibake-guess"]')
			.withTags(['wcag2a', 'wcag2aa'])
			.analyze();
		expect(violations.map((v) => v.id)).toEqual([]);
	});

	test('欠けが多すぎるときは推定せず、理由を出す', async ({ page }) => {
		await page
			.getByLabel('文字化けしたテキスト')
			.fill((await garble(page, 'です。\n')).repeat(301));
		await expect(
			page.getByText('欠けた箇所が300か所を超えるため、推定しません。'),
		).toBeVisible();
	});

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`選び直しを開いた状態で A/AA 違反がなく、横にはみ出さない（${colorScheme}）`, async ({
			page,
		}) => {
			await page.emulateMedia({ colorScheme });
			await page
				.getByLabel('文字化けしたテキスト')
				.fill(await garble(page, LONG_SENTENCE));
			await page.getByText('ほかの文字を選ぶ').click();
			await expect(
				page.getByTestId('mojibake-guess').getByRole('combobox').first(),
			).toBeVisible();
			for (const width of [375, 1440]) {
				await page.setViewportSize({ width, height: 900 });
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= window.innerWidth,
					),
				).toBe(true);
			}
			const { violations } = await new AxeBuilder({ page })
				.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
				.analyze();
			expect(
				violations.map((v) => [v.id, v.nodes.map((n) => n.target.join(' '))]),
			).toEqual([]);
		});
	}
});
