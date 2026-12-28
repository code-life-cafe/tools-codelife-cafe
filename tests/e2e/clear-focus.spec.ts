import { expect, test } from './fixtures/base';

/**
 * 「クリア」を押すと、押したボタンが無効になるか消える。フォーカスがページの先頭（body）へ
 * 落ちないよう、入力欄へ移す（#1074）。
 */
const TOOLS: { slug: string; input: string; clear?: number }[] = [
	{ slug: 'base64', input: '#base64-text-input' },
	{ slug: 'case-converter', input: 'main textarea' },
	{ slug: 'cipher', input: 'main textarea' },
	{ slug: 'json-diff', input: 'main textarea' },
	{ slug: 'json-to-types', input: 'main textarea' },
	{ slug: 'jwt-decoder', input: '#jwt-input' },
	{ slug: 'kana-converter', input: 'main textarea' },
	{ slug: 'log-time-analyzer', input: '#log-time-input' },
	{ slug: 'markdown', input: 'main textarea' },
	{ slug: 'masking', input: '#masking-input-textarea' },
	{ slug: 'random-sort', input: '#random-sort-input' },
	{ slug: 'regex-tester', input: '#regex-test-string-textarea' },
	{ slug: 'sql-formatter', input: 'main textarea' },
	{ slug: 'text-diff', input: 'main textarea >> nth=0', clear: 0 },
	{ slug: 'text-diff', input: 'main textarea >> nth=1', clear: 1 },
	{ slug: 'unicode-converter', input: 'main textarea' },
	{ slug: 'url-encoder', input: 'main textarea' },
	{ slug: 'url-parser', input: '#url-parser-input' },
	{ slug: 'wordcloud', input: '#wordcloud-text-input' },
	{ slug: 'xml-formatter', input: 'main textarea' },
	{ slug: 'zenkaku-hankaku', input: 'main textarea' },
];

test.describe('クリアを押したあとのフォーカス（#1074）', () => {
	for (const { slug, input, clear = 0 } of TOOLS) {
		test(`${slug}: 入力欄へ移る${clear ? `（${clear + 1}つ目）` : ''}`, async ({
			page,
			createToolPage,
		}) => {
			await createToolPage(slug).goto();
			const field = page.locator(input).first();
			await field.fill('https://example.com/?a=1');
			const button = page
				.getByRole('main')
				.getByRole('button', { name: 'クリア', exact: true })
				.nth(clear);
			await expect(button).toBeEnabled();
			await button.press('Enter');
			await expect(field).toHaveValue('');
			await expect(field).toBeFocused();
		});
	}

	test('markdown: 狭い画面でプレビューを見ていても、入力欄へ移る', async ({
		page,
		createToolPage,
	}) => {
		await page.setViewportSize({ width: 360, height: 740 });
		await createToolPage('markdown').goto();
		const field = page.getByLabel('Markdown入力');
		await field.fill('# 見出し');
		await page.getByRole('tab', { name: 'プレビュー' }).click();
		await expect(field).toBeHidden();
		await page.getByRole('button', { name: 'クリア', exact: true }).click();
		await expect(field).toHaveValue('');
		await expect(field).toBeFocused();
	});

	test('base64: ファイルのクリアで、ファイル選択へ移る', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('base64').goto();
		await page.getByRole('tab', { name: /ファイル/ }).click();
		const fileInput = page.locator('#base64-file-input');
		await fileInput.setInputFiles({
			name: 'a.txt',
			mimeType: 'text/plain',
			buffer: Buffer.from('abc'),
		});
		const button = page.getByRole('button', { name: 'クリア', exact: true });
		await expect(button).toBeEnabled();
		await button.press('Enter');
		await expect(page.locator('#base64-file-output')).toHaveValue('');
		await expect(fileInput).toBeFocused();
	});

	test('hash: 「選択をクリア」で、ファイル選択のボタンへ移る', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('hash').goto();
		await page.getByRole('tab', { name: 'ファイル' }).click();
		const panel = page.getByRole('tabpanel', { name: 'ファイル' });
		await panel.locator('input[type="file"]').setInputFiles({
			name: 'a.txt',
			mimeType: 'text/plain',
			buffer: Buffer.from('abc'),
		});
		const button = panel.getByRole('button', { name: '選択をクリア' });
		await button.press('Enter');
		await expect(button).toHaveCount(0);
		await expect(
			panel.getByRole('button', { name: /ドラッグ＆ドロップ/ }),
		).toBeFocused();
	});
});

test.describe('幅360pxで横スクロールが出ないこと（#1074）', () => {
	test.use({ viewport: { width: 360, height: 740 } });

	test('json-csv: 変換したあと', async ({ page, createToolPage }) => {
		await createToolPage('json-csv').goto();
		await page
			.locator('main textarea:not([readonly])')
			.first()
			.fill('[{"name":"山田","age":1}]');
		await expect(page.getByText('1行を変換しました')).toBeVisible();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(360);
	});

	test('sql-formatter: 開いた時点', async ({ page, createToolPage }) => {
		await createToolPage('sql-formatter').goto();
		await expect(page.getByLabel('自動整形')).toBeVisible();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(360);
	});
});
