import { expect, test } from './fixtures/base';

test.describe('Character Counter', () => {
	test('loads page and shows character count UI', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		// Verify the character count UI elements are present
		await expect(
			page.getByText('文字数（空白含む）', { exact: true }),
		).toBeVisible();
		await expect(
			page.getByText('バイト数（UTF-8）', { exact: true }),
		).toBeVisible();
		await expect(page.getByRole('textbox').first()).toBeVisible();
	});

	test('長い文章の末尾に続けて打っても、最後の入力まで数え終える（#1085）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		// 集計は入力より後回しにしている。打ち終えたあとの数字が、最後の入力のものになること
		const input = page.getByRole('textbox').first();
		await input.fill('あ'.repeat(50_000));
		const total = page
			.locator('p', { hasText: '文字数（空白含む）' })
			.locator('xpath=following-sibling::p[1]');
		await expect(total).toHaveText('50,000');

		await input.press('Control+End');
		await page.keyboard.type('abc');
		await expect(input).toHaveValue(/あabc$/);
		await expect(total).toHaveText('50,003');
		const sjis = page
			.locator('p', { hasText: 'バイト数（Shift-JIS）' })
			.locator('xpath=following-sibling::p[1]');
		await expect(sjis).toHaveText('100,003');
	});

	test('SEO文言（title/meta description/H1）が最新のfrontmatterと一致すること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		await expect(page).toHaveTitle(
			'文字数カウント・バイト数計算｜Shift-JIS/UTF-8対応 | CODE:LIFE Tools',
		);
		await expect(page.locator('meta[name="description"]')).toHaveAttribute(
			'content',
			'全角・半角のバイト数（Shift-JIS/UTF-8）と文字数を同時に計算できる無料ツール。Shift-JISなら全角1文字＝2バイト、40バイトは全角20文字。空白を除く文字数・行数も入力と同時に表示し、入力内容は外部に送信しません。',
		);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'文字数カウント・バイト数計算（Shift-JIS対応）',
		);
	});

	test('新しいFAQがページとFAQPage JSON-LDの両方に出力されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		const newFaqs = [
			{
				question: '40バイトは全角何文字？',
				answerFragment: '40バイトは全角20文字、半角なら40文字',
			},
			{
				question: '日本語1文字は何バイト？',
				answerFragment: '半角英数字と半角カナが1バイト',
			},
			{
				question: '全角と半角でバイト数はどう変わる？',
				// frontmatterの回答文中の特徴的な一部（docs/content/tools/char-count.md参照）
				answerFragment: '全角（ひらがな・カタカナ・漢字など）が2バイト',
			},
			{
				question: '改行や空白は文字数に含まれる？',
				answerFragment: '改行で区切った行の数',
			},
			{
				question:
					'Shift-JISで表せない文字（絵文字・一部のUnicode漢字）はどう扱われる？',
				answerFragment: '0バイト扱い',
			},
			{
				question: 'Wordやスプレッドシートの文字数と結果が違うのはなぜ？',
				answerFragment: 'コードポイント単位',
			},
		];

		for (const { question } of newFaqs) {
			await expect(page.getByText(question)).toBeVisible();
		}

		const jsonLdRaw = await page
			.locator('script[type="application/ld+json"]')
			.innerHTML();
		const jsonLd = JSON.parse(jsonLdRaw);
		const faqPage = jsonLd['@graph'].find(
			(node: { '@type': string }) => node['@type'] === 'FAQPage',
		);
		const faqEntries: { name: string; acceptedAnswer: { text: string } }[] =
			faqPage.mainEntity;

		for (const { question, answerFragment } of newFaqs) {
			const entry = faqEntries.find((item) => item.name === question);
			expect(entry).toBeDefined();
			expect(entry?.acceptedAnswer.text).not.toHaveLength(0);
			expect(entry?.acceptedAnswer.text).toContain(answerFragment);
		}
	});

	test('should count characters and bytes in real-time', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		// Input "テスト" (3 characters, UTF-8 9 bytes)
		const textbox = page.getByRole('textbox').first();
		await textbox.fill('テスト');

		// Verify stats are calculated correctly
		const charCountCard = page.locator('.rounded-xl', {
			hasText: '文字数（空白含む）',
		});
		await expect(charCountCard.locator('.text-2xl')).toHaveText('3');

		const byteCountCard = page.locator('.rounded-xl', {
			hasText: 'バイト数（UTF-8）',
		});
		await expect(byteCountCard.locator('.text-2xl')).toHaveText('9');
	});

	test('shows primary SNS limits by default and reflects input in the progress bar', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		await expect(page.getByRole('tab', { name: 'SNS' })).toHaveAttribute(
			'aria-selected',
			'true',
		);

		const xBar = page.getByRole('progressbar', { name: 'X' });
		const blueskyBar = page.getByRole('progressbar', { name: 'Bluesky' });
		const threadsBar = page.getByRole('progressbar', { name: 'Threads' });
		await expect(xBar).toBeVisible();
		await expect(blueskyBar).toBeVisible();
		await expect(threadsBar).toBeVisible();

		// Instagram・LinkedInは「その他のSNS」の折りたたみ内にあり、初期状態では非表示
		await expect(
			page.getByRole('progressbar', { name: 'Instagram' }),
		).toBeHidden();

		const textbox = page.getByRole('textbox').first();
		await textbox.fill('あ'.repeat(10));
		await expect(xBar).toHaveAttribute('aria-valuenow', '20');
		await expect(blueskyBar).toHaveAttribute('aria-valuenow', '10');
	});

	test('expands "その他のSNS" to reveal Instagram and LinkedIn', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		await page.getByRole('button', { name: /その他のSNS/ }).click();
		await expect(
			page.getByRole('progressbar', { name: 'Instagram' }),
		).toBeVisible();
		await expect(
			page.getByRole('progressbar', { name: 'LinkedIn' }),
		).toBeVisible();
	});

	test('moves keyboard focus into the revealed panel when expanding "その他のSNS"', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		const trigger = page.getByRole('button', { name: /その他のSNS/ });
		await trigger.focus();
		await page.keyboard.press('Enter');

		await expect(trigger).toHaveAttribute('data-state', 'open');
		await expect(page.getByLabel('その他のSNSの文字数制限')).toBeFocused();
	});

	test('switches to the SEO tab and shows title/meta description limits', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		await page.getByRole('tab', { name: 'SEO' }).click();
		await expect(
			page.getByRole('progressbar', { name: 'title' }),
		).toBeVisible();
		await expect(
			page.getByRole('progressbar', { name: 'meta description' }),
		).toBeVisible();
	});

	test('日本語140文字はXの上限ちょうど、141文字は2文字超過と表示する（#620）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		const textbox = page.getByRole('textbox').first();
		const xBar = page.getByRole('progressbar', { name: 'X' });
		await textbox.fill('あ'.repeat(140));
		await expect(xBar).toHaveAttribute(
			'aria-valuetext',
			'280文字 / 上限280文字（残り 0文字）',
		);
		await textbox.fill('あ'.repeat(141));
		await expect(xBar).toHaveAttribute('aria-valuenow', '280');
		await expect(xBar).toHaveAttribute(
			'aria-valuetext',
			'282文字 / 上限280文字（2文字オーバー）',
		);
		// 表示は「<sr-only>超過: </sr-only>2文字オーバー」のため末尾一致で確認する。
		await expect(page.getByText(/^超過: 2文字オーバー$/)).toBeVisible();
		await textbox.fill('👨‍👩‍👧‍👦 https://example.com あ');
		await expect(xBar).toHaveAttribute('aria-valuenow', '29');
	});

	test('reveals the X URL note via keyboard focus and exposes it through aria-describedby', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		const infoButton = page.getByRole('button', { name: 'Xの補足情報' });
		const noteId = await infoButton.getAttribute('aria-describedby');
		expect(noteId).toBeTruthy();

		const note = page.locator(`#${noteId}`);
		await expect(note).toHaveText('URLは1件23字として換算');

		// フォーカス前は非表示、フォーカス後（キーボード操作相当）に表示される
		await expect(note).toBeHidden();
		await infoButton.focus();
		await expect(note).toBeVisible();

		// フォーカスを外すと再び非表示に戻る
		await page.keyboard.press('Tab');
		await expect(note).toBeHidden();
	});

	test('still reveals the SEO note via mouse hover', async ({
		page,
		createToolPage,
	}, testInfo) => {
		// タッチエミュレーション（hasTouch）が有効なプロジェクトではCSSの:hoverが
		// 発火しないため、マウス操作を前提とする本テストはスキップする。
		test.skip(
			testInfo.project.name === 'mobile-chrome',
			'mobile-chromeはタッチエミュレーションのためマウスホバーの検証対象外',
		);

		const toolPage = createToolPage('char-count');
		await toolPage.goto();

		await page.getByRole('tab', { name: 'SEO' }).click();

		const infoButton = page.getByRole('button', {
			name: 'meta descriptionの補足情報',
		});
		const noteId = await infoButton.getAttribute('aria-describedby');
		const note = page.locator(`#${noteId}`);

		await expect(note).toBeHidden();
		await infoButton.hover();
		await expect(note).toBeVisible();
		await expect(note).toHaveText(
			'検索結果表示の目安であり、仕様上の厳密な上限ではない',
		);
	});

	test('クリア後にフォーカスが入力欄へ戻る（#803）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('char-count').goto();
		const input = page.getByLabel('入力テキスト', { exact: true });
		await input.fill('テスト');
		await page.getByRole('button', { name: '入力テキストをクリア' }).click();
		await expect(input).toHaveValue('');
		await expect(input).toBeFocused();
	});
});
