import { expect, test } from './fixtures/base';

test.describe('かな変換', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('kana-converter').goto();
	});

	test('ページ表示: タイトル・安全表示・既定はひらがな→カタカナ', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('kana-converter');
		await toolPage.expectTitle('ひらがな・カタカナ・ローマ字変換');
		await toolPage.expectSafetyBadge();
		await expect(page.locator('h1')).toContainText('かな変換');
		await expect(
			page.getByRole('button', { name: 'ひらがな → カタカナ', exact: true }),
		).toHaveAttribute('aria-pressed', 'true');
		await page.getByLabel('入力テキスト').fill('やまだ たろう 山田ABC');
		await expect(page.getByLabel('変換結果')).toHaveValue(
			'ヤマダ タロウ 山田ABC',
		);
	});

	test('カタカナ→ひらがな: 半角カタカナの変換を切り替えられる', async ({
		page,
	}) => {
		await page
			.getByRole('button', { name: 'カタカナ → ひらがな', exact: true })
			.click();
		await page.getByLabel('入力テキスト').fill('ヤマダ ﾀﾛｳ ラーメン');
		await expect(page.getByLabel('変換結果')).toHaveValue(
			'やまだ たろう らーめん',
		);
		await page.getByRole('checkbox', { name: /半角カタカナ/ }).uncheck();
		await expect(page.getByLabel('変換結果')).toHaveValue(
			'やまだ ﾀﾛｳ らーめん',
		);
	});

	test('かな→ローマ字: 方式・長音・大文字の設定を反映する', async ({
		page,
	}) => {
		await page
			.getByRole('button', { name: 'かな → ローマ字', exact: true })
			.click();
		await page.getByLabel('入力テキスト').fill('しんじゅく ラーメン まっちゃ');
		const output = page.getByLabel('変換結果');
		await expect(output).toHaveValue('shinjuku ra-men matcha');
		await expect(
			page.getByRole('group', { name: 'ローマ字の方式' }),
		).toBeVisible();

		await page.getByRole('button', { name: /^訓令式/ }).click();
		await expect(output).toHaveValue('sinzyuku ra-men mattya');

		await page.getByRole('button', { name: /^ヘボン式/ }).click();
		await page.getByRole('button', { name: /^母音を重ねる/ }).click();
		await expect(output).toHaveValue('shinjuku raamen matcha');

		await page.getByRole('button', { name: /^長音符号/ }).click();
		await expect(output).toHaveValue('shinjuku rāmen matcha');

		await page.getByRole('checkbox', { name: /大文字で出力/ }).check();
		await expect(output).toHaveValue('SHINJUKU RĀMEN MATCHA');
	});

	test('ローマ字→ひらがな・カタカナ: 変換できない文字は残す', async ({
		page,
	}) => {
		await page
			.getByRole('button', { name: 'ローマ字 → ひらがな', exact: true })
			.click();
		await page.getByLabel('入力テキスト').fill("gakkou kin'en 123-456 漢字");
		await expect(page.getByLabel('変換結果')).toHaveValue(
			'がっこう きんえん 123-456 漢字',
		);
		await page
			.getByRole('button', { name: 'ローマ字 → カタカナ', exact: true })
			.click();
		await expect(page.getByLabel('変換結果')).toHaveValue(
			'ガッコウ キンエン 123-456 漢字',
		);
		// ローマ字の方式などの設定は、かな→ローマ字のときだけ表示する
		await expect(
			page.getByRole('group', { name: 'ローマ字の方式' }),
		).toHaveCount(0);
	});

	test('ローマ字→かな: 大文字の略語や英語はそのまま残し、かなにできる語は変換する（#1089）', async ({
		page,
	}) => {
		await page
			.getByRole('button', { name: 'ローマ字 → ひらがな', exact: true })
			.click();
		await page
			.getByLabel('入力テキスト')
			.fill('NHK no bangumi\nABC iPhone\nKONNICHIWA Yamada');
		await expect(page.getByLabel('変換結果')).toHaveValue(
			'NHK の ばんぐみ\nABC iPhone\nこんにちわ やまだ',
		);
	});

	test('クリアで入力と結果を消し、キーボードで種類を切り替えられる', async ({
		page,
	}) => {
		await page.getByLabel('入力テキスト').fill('かな');
		await expect(page.getByLabel('変換結果')).toHaveValue('カナ');
		const kataToHira = page.getByRole('button', {
			name: 'カタカナ → ひらがな',
			exact: true,
		});
		await kataToHira.focus();
		await kataToHira.press('Enter');
		await expect(kataToHira).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByLabel('変換結果')).toHaveValue('かな');
		await page.getByRole('button', { name: /クリア/ }).click();
		await expect(page.getByLabel('入力テキスト')).toHaveValue('');
		await expect(page.getByLabel('変換結果')).toHaveValue('');
		await expect(page.getByRole('button', { name: /クリア/ })).toBeDisabled();
	});

	test('設定値だけを保存し、再読み込み後に復元する（入力本文は保存しない）', async ({
		page,
	}) => {
		await page
			.getByRole('button', { name: 'かな → ローマ字', exact: true })
			.click();
		await page.getByRole('button', { name: /^訓令式/ }).click();
		await page.getByLabel('入力テキスト').fill('ひみつのにゅうりょく');
		await expect(page.getByLabel('変換結果')).toHaveValue('himitunonyuuryoku');

		const stored = await page.evaluate(() => ({ ...localStorage }));
		expect(JSON.parse(stored['tool_settings_kana-converter'])).toEqual({
			mode: 'kana-to-romaji',
			system: 'kunrei',
			longVowel: 'hyphen',
			upperCase: false,
			halfWidth: true,
		});
		expect(JSON.stringify(stored)).not.toContain('ひみつ');
		expect(JSON.stringify(stored)).not.toContain('himitu');

		await page.reload();
		await expect(
			page.getByRole('button', { name: 'かな → ローマ字', exact: true }),
		).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByRole('button', { name: /^訓令式/ })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		await expect(page.getByLabel('入力テキスト')).toHaveValue('');
	});

	test('不正な保存値は既定値に戻す', async ({ page }) => {
		await page.evaluate(() =>
			localStorage.setItem(
				'tool_settings_kana-converter',
				JSON.stringify({ mode: 'evil', system: 5, halfWidth: 'no' }),
			),
		);
		await page.reload();
		await expect(
			page.getByRole('button', { name: 'ひらがな → カタカナ', exact: true }),
		).toHaveAttribute('aria-pressed', 'true');
		await page.getByLabel('入力テキスト').fill('かな');
		await expect(page.getByLabel('変換結果')).toHaveValue('カナ');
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
		await page
			.getByRole('button', { name: 'かな → ローマ字', exact: true })
			.click();
		await page.getByLabel('入力テキスト').fill('そうしんしないでください');
		await expect(page.getByLabel('変換結果')).toHaveValue(
			'soushinshinaidekudasai',
		);
		expect(external).toEqual([]);
	});

	test('PC・スマホで操作エリアが横にはみ出さない', async ({ page }) => {
		await page
			.getByRole('button', { name: 'かな → ローマ字', exact: true })
			.click();
		await page.getByLabel('入力テキスト').fill('やまだ たろう');
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			await expect(
				page.getByRole('button', { name: /^長音符号/ }),
			).toBeVisible();
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
		}
	});
});
