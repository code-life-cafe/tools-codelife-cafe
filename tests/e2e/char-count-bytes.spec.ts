import { expect, test } from './fixtures/base';

const path = '/char-count/bytes/';
const canonical = `https://tools.codelife.cafe${path}`;

test.describe('バイト数計算LP（/char-count/bytes/）', () => {
	test('SEO・早見表・1文字のバイト数・FAQ・相互リンク', async ({ page }) => {
		await page.goto(path);
		await expect(page).toHaveTitle(
			'バイト数計算・チェック｜Nバイトは何文字？早見表つき（Shift-JIS/UTF-8） | CODE:LIFE Tools',
		);
		const description = await page
			.locator('meta[name="description"]')
			.getAttribute('content');
		expect(description?.length).toBeGreaterThanOrEqual(80);
		expect(description?.length).toBeLessThanOrEqual(120);
		await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
			'href',
			canonical,
		);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'バイト数計算：Nバイトは何文字かを確認',
		);

		const capacity = page.getByTestId('byte-capacity-table');
		const row40 = capacity.getByRole('row', { name: /^40バイト/ });
		await expect(row40.getByRole('cell')).toHaveText([
			'20文字',
			'40文字',
			'13文字',
			'40文字',
		]);
		const row255 = capacity.getByRole('row', { name: /^255バイト/ });
		await expect(row255.getByRole('cell')).toHaveText([
			'127文字',
			'255文字',
			'85文字',
			'255文字',
		]);

		const perChar = page.getByTestId('byte-per-char-table');
		await expect(
			perChar
				.getByRole('row', { name: /ひらがな・全角カタカナ/ })
				.getByRole('cell'),
		).toHaveText(['あ', '2バイト', '3バイト']);
		await expect(
			perChar.getByRole('row', { name: /^絵文字/ }).getByRole('cell'),
		).toHaveText(['😀', '表せない', '4バイト']);
		await expect(page.getByText('「東京都ABC」は')).toContainText(
			'Shift-JISでは全角3文字×2バイト＋半角3文字×1バイトで9バイト',
		);
		await expect(page.getByText('「東京都ABC」は')).toContainText(
			'UTF-8では3文字×3バイト＋3文字×1バイトで12バイト',
		);

		const faq = page.getByRole('region', { name: 'よくある質問 (FAQ)' });
		const data = await page
			.locator('script[type="application/ld+json"]')
			.allTextContents();
		const graphs = data.flatMap((value) => JSON.parse(value)['@graph'] ?? []);
		for (const type of ['SoftwareApplication', 'FAQPage', 'BreadcrumbList']) {
			expect(graphs.some((node) => node['@type'] === type)).toBe(true);
		}
		const breadcrumbs = graphs.find(
			(node) => node['@type'] === 'BreadcrumbList',
		);
		expect(breadcrumbs.itemListElement.at(-1).item).toBe(canonical);
		const structuredFaq = graphs.find((node) => node['@type'] === 'FAQPage');
		expect(structuredFaq.mainEntity).toHaveLength(6);
		for (const question of structuredFaq.mainEntity) {
			await expect(faq).toContainText(question.name);
			await expect(faq).toContainText(question.acceptedAnswer.text);
		}

		await page
			.getByRole('link', { name: '文字数カウントツールへ', exact: true })
			.click();
		await expect(page).toHaveURL(/\/char-count\/$/);
		await page
			.getByRole('link', { name: /バイト数計算（Nバイトは何文字か/ })
			.click();
		await expect(page).toHaveURL(new RegExp(`${path}$`));
	});

	test('入力でバイト数を計算し、上限の以内・超過を表示する', async ({
		page,
	}) => {
		await page.goto(path);
		await expect(page.getByRole('tab', { name: 'SNS' })).toHaveCount(0);
		const input = page.getByRole('textbox', { name: '入力テキスト' });
		const limit = page.getByRole('spinbutton', { name: '上限' });
		await expect(limit).toHaveValue('40');
		const sjis = page.getByRole('progressbar', { name: 'Shift-JIS' });
		const utf8 = page.getByRole('progressbar', { name: 'UTF-8' });

		await input.fill('東京都ABC');
		await expect(sjis).toHaveAttribute(
			'aria-valuetext',
			'9バイト / 上限40バイト（残り31バイト）',
		);
		await expect(utf8).toHaveAttribute(
			'aria-valuetext',
			'12バイト / 上限40バイト（残り28バイト）',
		);

		// ちょうど上限（全角20文字 = 40バイト）と1バイト超過
		await input.fill('あ'.repeat(20));
		await expect(sjis).toHaveAttribute(
			'aria-valuetext',
			'40バイト / 上限40バイト（残り0バイト）',
		);
		await input.fill(`${'あ'.repeat(20)}a`);
		await expect(sjis).toHaveAttribute(
			'aria-valuetext',
			'41バイト / 上限40バイト（1バイト超過）',
		);
		await expect(sjis).toHaveAttribute('aria-valuenow', '40');

		// 上限を変えると判定が変わる
		await limit.fill('100');
		await limit.blur();
		await expect(sjis).toHaveAttribute(
			'aria-valuetext',
			'41バイト / 上限100バイト（残り59バイト）',
		);
		await expect(utf8).toHaveAttribute(
			'aria-valuetext',
			'61バイト / 上限100バイト（残り39バイト）',
		);
	});

	test('Shift-JISにない文字は警告し、Shift-JISのバイト数に含めない', async ({
		page,
	}) => {
		await page.goto(path);
		await page.getByRole('textbox', { name: '入力テキスト' }).fill('あ😀');
		await expect(
			page.getByText('Shift-JIS 非対応文字が検出されました', { exact: false }),
		).toBeVisible();
		await expect(
			page.getByRole('progressbar', { name: 'Shift-JIS' }),
		).toHaveAttribute(
			'aria-valuetext',
			'2バイト / 上限40バイト（残り38バイト）',
		);
		await expect(
			page.getByRole('progressbar', { name: 'UTF-8' }),
		).toHaveAttribute(
			'aria-valuetext',
			'7バイト / 上限40バイト（残り33バイト）',
		);
	});

	test('375pxで上限・入力が大きくても横にはみ出さない', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 900 });
		await page.goto(path);
		const limit = page.getByRole('spinbutton', { name: '上限' });
		await limit.fill('1000000');
		await limit.blur();
		await page
			.getByRole('textbox', { name: '入力テキスト' })
			.fill('あ'.repeat(200_000));
		await expect(
			page.getByRole('progressbar', { name: 'UTF-8' }),
		).toHaveAttribute(
			'aria-valuetext',
			'600,000バイト / 上限1,000,000バイト（残り400,000バイト）',
		);
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
		);
		expect(overflow).toBeLessThanOrEqual(0);
	});

	for (const width of [375, 1440]) {
		test(`${width}px で横にはみ出さない`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await page.goto(path);
			const overflow = await page.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth,
			);
			expect(overflow).toBeLessThanOrEqual(0);
		});
	}
});
