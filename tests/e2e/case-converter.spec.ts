import { expect, test } from './fixtures/base';

test.describe('ケース変換・slug生成', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('case-converter').goto();
	});

	test('ページ表示と、10形式への同時変換', async ({ page, createToolPage }) => {
		const toolPage = createToolPage('case-converter');
		await toolPage.expectTitle('ケース変換ツール');
		await toolPage.expectSafetyBadge();
		await expect(page.locator('h1')).toContainText('ケース変換');

		await page.getByLabel('入力テキスト').fill('getHTTPResponse_code');
		for (const [label, value] of [
			['camelCase', 'getHttpResponseCode'],
			['PascalCase', 'GetHttpResponseCode'],
			['snake_case', 'get_http_response_code'],
			['CONSTANT_CASE', 'GET_HTTP_RESPONSE_CODE'],
			['kebab-case', 'get-http-response-code'],
			['Train-Case', 'Get-Http-Response-Code'],
			['dot.case', 'get.http.response.code'],
			['Title Case', 'Get Http Response Code'],
			['lower case', 'get http response code'],
			['UPPER CASE', 'GET HTTP RESPONSE CODE'],
		]) {
			await expect(page.getByLabel(label, { exact: true })).toHaveValue(value);
		}
		await expect(page.getByLabel('slug', { exact: true })).toHaveValue(
			'gethttpresponse-code',
		);
	});

	test('複数行は1行ずつ変換する', async ({ page }) => {
		await page
			.getByLabel('入力テキスト')
			.fill('user name\norder_id\n\nItemCount');
		await expect(page.getByLabel('camelCase', { exact: true })).toHaveValue(
			'userName\norderId\n\nitemCount',
		);
		await expect(page.getByLabel('snake_case', { exact: true })).toHaveValue(
			'user_name\norder_id\n\nitem_count',
		);
	});

	test('slug: 区切り文字と英数字以外の除去を切り替えられる', async ({
		page,
	}) => {
		await page.getByLabel('入力テキスト').fill('Café 日本語のタイトル Blog!');
		const slug = page.getByLabel('slug', { exact: true });
		await expect(slug).toHaveValue('cafe-日本語のタイトル-blog');
		await page.getByRole('button', { name: 'アンダースコア（_）' }).click();
		await expect(slug).toHaveValue('cafe_日本語のタイトル_blog');
		await page
			.getByRole('checkbox', { name: /英数字以外の文字を取り除く/ })
			.check();
		await expect(slug).toHaveValue('cafe_blog');
	});

	test('コピーボタンは形式ごとの名前を持ち、結果をコピーできる', async ({
		page,
		context,
	}, testInfo) => {
		test.skip(
			testInfo.project.name !== 'chromium',
			'クリップボードの読み取りはデスクトップChromiumだけで確認する',
		);
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		const copySnake = page.getByRole('button', { name: 'snake_case をコピー' });
		await expect(copySnake).toBeDisabled();
		await page.getByLabel('入力テキスト').fill('userName');
		await expect(copySnake).toBeEnabled();
		await copySnake.click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe('user_name');
	});

	test('クリアで入力と結果を消す', async ({ page }) => {
		await page.getByLabel('入力テキスト').fill('user name');
		await expect(page.getByLabel('kebab-case', { exact: true })).toHaveValue(
			'user-name',
		);
		const clear = page.getByRole('button', { name: /クリア/ });
		await clear.focus();
		await clear.press('Enter');
		await expect(page.getByLabel('入力テキスト')).toHaveValue('');
		await expect(page.getByLabel('kebab-case', { exact: true })).toHaveValue(
			'',
		);
		await expect(clear).toBeDisabled();
	});

	test('slugの設定値だけを保存し、再読み込み後に復元する（入力本文は保存しない）', async ({
		page,
	}) => {
		await page.getByRole('button', { name: 'アンダースコア（_）' }).click();
		await page
			.getByRole('checkbox', { name: /英数字以外の文字を取り除く/ })
			.check();
		await page.getByLabel('入力テキスト').fill('secret Input Text');
		await expect(page.getByLabel('slug', { exact: true })).toHaveValue(
			'secret_input_text',
		);
		const stored = await page.evaluate(() => ({ ...localStorage }));
		expect(JSON.parse(stored['tool_settings_case-converter'])).toEqual({
			separator: '_',
			asciiOnly: true,
		});
		expect(JSON.stringify(stored).toLowerCase()).not.toContain('secret');

		await page.reload();
		await expect(page.locator('astro-island[ssr][client="load"]')).toHaveCount(
			0,
		);
		await expect(
			page.getByRole('button', { name: 'アンダースコア（_）' }),
		).toHaveAttribute('aria-pressed', 'true');
		await expect(
			page.getByRole('checkbox', { name: /英数字以外の文字を取り除く/ }),
		).toBeChecked();
		await expect(page.getByLabel('入力テキスト')).toHaveValue('');
	});

	test('不正な保存値は既定値に戻す', async ({ page }) => {
		await page.evaluate(() =>
			localStorage.setItem(
				'tool_settings_case-converter',
				JSON.stringify({ separator: '.*', asciiOnly: 'yes' }),
			),
		);
		await page.reload();
		await expect(page.locator('astro-island[ssr][client="load"]')).toHaveCount(
			0,
		);
		await page.getByLabel('入力テキスト').fill('a b 日本');
		await expect(page.getByLabel('slug', { exact: true })).toHaveValue(
			'a-b-日本',
		);
	});

	test('入力しても外部へのリクエストが発生しない', async ({ page }) => {
		const external: string[] = [];
		const origin = new URL(page.url()).origin;
		page.on('request', (request) => {
			const url = request.url();
			if (!url.startsWith(origin) && !url.startsWith('data:')) {
				external.push(url);
			}
		});
		await page.getByLabel('入力テキスト').fill('do not send this');
		await expect(page.getByLabel('camelCase', { exact: true })).toHaveValue(
			'doNotSendThis',
		);
		expect(external).toEqual([]);
	});

	test('PC・スマホで操作エリアが横にはみ出さない', async ({ page }) => {
		await page
			.getByLabel('入力テキスト')
			.fill('aVeryLongIdentifierNameThatShouldNotOverflowTheViewportWidth');
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			await expect(page.getByLabel('slug', { exact: true })).toBeVisible();
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
		}
	});
});
