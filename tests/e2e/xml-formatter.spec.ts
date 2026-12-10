import { expect, test } from './fixtures/base';

test.describe('XML整形・XML⇔JSON変換', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('xml-formatter').goto();
	});

	test('ページ表示と、既定のXML整形', async ({ page, createToolPage }) => {
		const toolPage = createToolPage('xml-formatter');
		await toolPage.expectTitle('XML整形ツール');
		await toolPage.expectSafetyBadge();
		await expect(page.locator('h1')).toContainText('XML整形');
		await expect(
			page.getByRole('button', { name: 'XML整形', exact: true }),
		).toHaveAttribute('aria-pressed', 'true');
		await page
			.getByLabel('入力（XML）')
			.fill(
				'<root><item id="1"><name>茶 &amp; 菓子</name><empty></empty></item></root>',
			);
		await expect(page.getByLabel('結果（整形したXML）')).toHaveValue(
			[
				'<root>',
				'  <item id="1">',
				'    <name>茶 &amp; 菓子</name>',
				'    <empty/>',
				'  </item>',
				'</root>',
			].join('\n'),
		);
	});

	test('インデントを切り替えられる', async ({ page }) => {
		await page.getByLabel('入力（XML）').fill('<a><b>1</b></a>');
		const output = page.getByLabel('結果（整形したXML）');
		await expect(output).toHaveValue('<a>\n  <b>1</b>\n</a>');
		await page.getByRole('button', { name: 'スペース4つ' }).click();
		await expect(output).toHaveValue('<a>\n    <b>1</b>\n</a>');
		await page.getByRole('button', { name: 'タブ', exact: true }).click();
		await expect(output).toHaveValue('<a>\n\t<b>1</b>\n</a>');
	});

	test('XML圧縮: 要素の間の改行とインデントを取り除く', async ({ page }) => {
		await page.getByRole('button', { name: 'XML圧縮', exact: true }).click();
		await page
			.getByLabel('入力（XML）')
			.fill('<a>\n  <b> x y </b>\n  <c/>\n</a>');
		await expect(page.getByLabel('結果（圧縮したXML）')).toHaveValue(
			'<a><b> x y </b><c/></a>',
		);
		// 圧縮ではインデントの選択を出さない
		await expect(page.getByRole('group', { name: 'インデント' })).toHaveCount(
			0,
		);
	});

	test('XML→JSON と JSON→XML', async ({ page }) => {
		await page.getByRole('button', { name: 'XML → JSON', exact: true }).click();
		await page
			.getByLabel('入力（XML）')
			.fill(
				'<order id="1"><item>a</item><item>b</item><note>x &lt; y</note></order>',
			);
		await expect(page.getByLabel('結果（JSON）')).toHaveValue(
			JSON.stringify(
				{ order: { '@id': '1', item: ['a', 'b'], note: 'x < y' } },
				null,
				2,
			),
		);

		await page.getByRole('button', { name: 'JSON → XML', exact: true }).click();
		await page
			.getByLabel('入力（JSON）')
			.fill('{"order":{"@id":1,"item":["a","b"],"note":"x < y"}}');
		await expect(page.getByLabel('結果（XML）')).toHaveValue(
			[
				'<?xml version="1.0" encoding="UTF-8"?>',
				'<order id="1">',
				'  <item>a</item>',
				'  <item>b</item>',
				'  <note>x &lt; y</note>',
				'</order>',
			].join('\n'),
		);
	});

	test('構文エラーを位置付きで表示し、結果を空にする', async ({ page }) => {
		await page.getByLabel('入力（XML）').fill('<a>\n  <b>1</c>\n</a>');
		const alert = page.getByRole('alert');
		await expect(alert).toHaveText(
			'XMLの構文エラー: 開始タグ <b> と終了タグ </c> が一致しません（2行目 7文字目）',
		);
		await expect(page.getByLabel('入力（XML）')).toHaveAttribute(
			'aria-invalid',
			'true',
		);
		await expect(page.getByLabel('結果（整形したXML）')).toHaveValue('');
		await expect(page.getByRole('button', { name: 'コピー' })).toBeDisabled();

		await page.getByLabel('入力（XML）').fill('<a>\n  <b>1</b>\n</a>');
		await expect(alert).toHaveCount(0);

		await page.getByRole('button', { name: 'JSON → XML', exact: true }).click();
		await page.getByLabel('入力（JSON）').fill('{"a b": 1}');
		await expect(page.getByRole('alert')).toContainText(
			'「a b」はXMLの要素名に使えません',
		);
	});

	test('DOCTYPEの実体は展開せず、外部へのリクエストも発生しない', async ({
		page,
	}) => {
		const external: string[] = [];
		const origin = new URL(page.url()).origin;
		page.on('request', (request) => {
			const url = request.url();
			if (!url.startsWith(origin) && !url.startsWith('data:')) {
				external.push(url);
			}
		});
		await page.getByRole('button', { name: 'XML → JSON', exact: true }).click();
		await page
			.getByLabel('入力（XML）')
			.fill(
				'<!DOCTYPE a [<!ENTITY xxe SYSTEM "https://example.invalid/secret">]><a>&xxe;</a>',
			);
		await expect(page.getByLabel('結果（JSON）')).toHaveValue(
			JSON.stringify({ a: '&xxe;' }, null, 2),
		);
		expect(external).toEqual([]);
	});

	test('サンプル・クリアをキーボードで操作できる', async ({ page }) => {
		const sample = page.getByRole('button', { name: 'サンプルを入れる' });
		await sample.focus();
		await sample.press('Enter');
		await expect(page.getByLabel('結果（整形したXML）')).toHaveValue(
			/<customer>山田 太郎<\/customer>/,
		);
		await page.getByRole('button', { name: 'JSON → XML', exact: true }).click();
		// XMLのサンプルはJSONとして読めないのでエラーになる
		await expect(page.getByRole('alert')).toContainText('JSONの構文エラー');
		await sample.click();
		await expect(page.getByLabel('結果（XML）')).toHaveValue(
			/<item sku="A-1" qty="2">ドリップバッグ<\/item>/,
		);
		const clear = page.getByRole('button', { name: /クリア/ });
		await clear.click();
		await expect(page.getByLabel('入力（JSON）')).toHaveValue('');
		await expect(page.getByLabel('結果（XML）')).toHaveValue('');
		await expect(clear).toBeDisabled();
	});

	test('設定値だけを保存し、再読み込み後に復元する（入力本文は保存しない）', async ({
		page,
	}) => {
		await page.getByRole('button', { name: 'XML → JSON', exact: true }).click();
		await page.getByRole('button', { name: 'スペース4つ' }).click();
		await page.getByLabel('入力（XML）').fill('<secret>himitsu</secret>');
		await expect(page.getByLabel('結果（JSON）')).toHaveValue(/himitsu/);
		const stored = await page.evaluate(() => ({ ...localStorage }));
		expect(JSON.parse(stored['tool_settings_xml-formatter'])).toEqual({
			mode: 'xml-to-json',
			indent: '4',
		});
		expect(JSON.stringify(stored)).not.toContain('himitsu');

		await page.reload();
		await expect(page.locator('astro-island[ssr][client="load"]')).toHaveCount(
			0,
		);
		await expect(
			page.getByRole('button', { name: 'XML → JSON', exact: true }),
		).toHaveAttribute('aria-pressed', 'true');
		await expect(
			page.getByRole('button', { name: 'スペース4つ' }),
		).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByLabel('入力（XML）')).toHaveValue('');
	});

	test('PC・スマホで操作エリアが横にはみ出さない', async ({ page }) => {
		await page
			.getByLabel('入力（XML）')
			.fill(`<a><b attr="${'x'.repeat(300)}">${'y'.repeat(300)}</b></a>`);
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			await expect(page.getByLabel('結果（整形したXML）')).toBeVisible();
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
		}
	});
});
