import { expect, test } from './fixtures/base';

test.describe('Personal Info Masking Tool', () => {
	test('should load the page correctly', async ({ createToolPage }) => {
		const toolPage = createToolPage('masking');
		await toolPage.goto();
		await toolPage.expectTitle('個人情報マスキング | CODE:LIFE Tools');
		await toolPage.expectSafetyBadge();
	});

	test('should mask personal information automatically', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('masking');
		await toolPage.goto();

		// 1. Fill personal info in the input textbox
		const textareas = page.getByRole('textbox');
		await textareas
			.first()
			.fill(
				'私のメールは test@example.com です。電話番号は 090-1234-5678 です。',
			);

		// 2. Check if output textbox contains masked values
		await expect(textareas.last()).toContainText('***');
		await expect(textareas.last()).not.toContainText('test@example.com');
		await expect(textareas.last()).not.toContainText('090-1234-5678');
	});

	test('既定の検出対象でカード番号とマイナンバーを伏せ、件数とハイライトが一致する', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('masking');
		await toolPage.goto();

		const textareas = page.getByRole('textbox');
		await textareas
			.first()
			.fill(
				'カード 4111-1111-1111-1111 / 4111111111111111、マイナンバー 101234567890',
			);

		const output = textareas.last();
		await expect(output).toHaveValue(
			'カード ****-****-****-1111 / ************1111、マイナンバー ************',
		);
		await expect(page.locator('#mask-highlight-overlay mark')).toHaveCount(3);
	});

	test('長音記号・空白・かっこで区切った番号や全角のメールも伏せ、地名は伏せない（#1108）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('masking');
		await toolPage.goto();

		const textareas = page.getByRole('textbox');
		await textareas
			.first()
			.fill(
				[
					'電話 ０９０ー１２３４ー５６７８ / 03(1234)5678 / +81 90 1234 5678',
					'〒1234567 石川県金沢市',
					'カード 3782 822463 10005、番号 1234 5678 9012',
					'ｔａｒｏ＠ｅｘａｍｐｌｅ．ｃｏｍ',
				].join('\n'),
			);

		await expect(textareas.last()).toHaveValue(
			[
				'電話 ０９０ー****ー５６７８ / 03(****)5678 / +81 ** **** 5678',
				'〒******* 石川県金沢市',
				'カード **** ****** *0005、番号 **** **** ****',
				'ｔ***＠ｅｘａｍｐｌｅ．ｃｏｍ',
			].join('\n'),
		);
		await expect(page.locator('#mask-highlight-overlay mark')).toHaveCount(7);
	});

	test('長い文章の末尾で改行しても、色付けの重ね書きが入力欄と同じ位置までスクロールする（#1085）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('masking');
		await toolPage.goto();

		// 色付けは入力より後回しにしている。入力欄が先にスクロールしても、重ね書きが追いつくこと
		const input = page.locator('#masking-input-textarea');
		const line = '山田太郎 (yamada@example.com) 090-1234-5678\n';
		await input.fill(line.repeat(1200));
		await input.press('Control+End');
		const positions = () =>
			page.evaluate(() => {
				const textarea = document.getElementById('masking-input-textarea');
				const overlay = document.getElementById('mask-highlight-overlay');
				return {
					textarea: Math.round(textarea?.scrollTop ?? -1),
					overlay: Math.round(overlay?.scrollTop ?? -2),
				};
			});
		await expect
			.poll(async () => (await positions()).textarea)
			.toBeGreaterThan(1000);

		for (let i = 0; i < 5; i++) {
			await page.keyboard.press('Enter');
			await page.keyboard.type('test@example.com');
		}
		await expect(input).toHaveValue(/test@example\.com$/);
		// 後回しの色付けが最後の入力まで終わるのを待つ（追加した5件のメールアドレスが帯になる）
		await expect(page.locator('#mask-highlight-overlay mark')).toHaveCount(
			1200 * 2 + 5,
		);
		const settled = await positions();
		expect(settled.overlay).toBe(settled.textarea);
	});

	test('input and output textareas allow vertical resize with min/max height on desktop', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('masking');
		await toolPage.goto();
		await page.setViewportSize({ width: 1280, height: 900 });

		for (const id of ['#masking-input-textarea', '#masking-output-textarea']) {
			const textarea = page.locator(id);
			const style = await textarea.evaluate((el) => {
				const computed = getComputedStyle(el);
				return {
					resize: computed.resize,
					minHeight: computed.minHeight,
					maxHeight: computed.maxHeight,
				};
			});

			expect(style.resize).toBe('vertical');
			expect(style.minHeight).toBe('240px');
			// 80dvh はビューポート高さ 900px の80% = 720px
			expect(style.maxHeight).toBe('720px');
		}
	});

	test('input and output textareas disable resize on mobile viewport', async ({
		page,
		createToolPage,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		const toolPage = createToolPage('masking');
		await toolPage.goto();

		for (const id of ['#masking-input-textarea', '#masking-output-textarea']) {
			const resize = await page
				.locator(id)
				.evaluate((el) => getComputedStyle(el).resize);
			expect(resize).toBe('none');
		}
	});

	test('input textarea keeps a fixed height on mobile even with long content', async ({
		page,
		createToolPage,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		const toolPage = createToolPage('masking');
		await toolPage.goto();

		const textarea = page.locator('#masking-input-textarea');
		const heightBefore = await textarea.evaluate((el) => el.clientHeight);

		await textarea.fill(
			Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n'),
		);

		const heightAfter = await textarea.evaluate((el) => el.clientHeight);
		expect(heightAfter).toBe(heightBefore);
	});
});

test.describe('Personal Info Masking Tool - FAQとUIの整合', () => {
	test('FAQの記号の説明が実際のマスク文字の選択肢と一致する', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('masking');
		await toolPage.goto();

		// 実UIの選択肢は * と ● の2つだけ
		await page.getByRole('combobox').first().click();
		const options = page.getByRole('option');
		await expect(options).toHaveCount(2);
		await expect(options.nth(0)).toContainText('*');
		await expect(options.nth(1)).toContainText('●');
		await page.keyboard.press('Escape');

		// 対象のFAQ回答が2択と任意文字列の指定不可を明示する
		const faqAnswer = page
			.locator('section[aria-labelledby="faq-heading"] dl > div')
			.filter({
				has: page.locator('dt', {
					hasText: 'マスキングに使用する記号を変更できますか？',
				}),
			})
			.locator('dd');
		await expect(faqAnswer).toHaveCount(1);
		await expect(faqAnswer).toHaveText(
			'はい。「マスク文字」の設定から * （アスタリスク）と ●（黒丸）のいずれかを選べます。それ以外の記号や [MASK] のような任意の文字列は、現在は指定できません。',
		);
	});
});
