import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures/base';

test.describe('Cipher Tool', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/cipher');
	});

	test('Page loads correctly and defaults to Caesar cipher', async ({
		page,
	}) => {
		await expect(page).toHaveTitle(/シーザー暗号変換・解読ツール｜日本語対応/);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'シーザー暗号変換・解読ツール',
		);
		await expect(
			page
				.getByRole('navigation', { name: 'パンくずリスト' })
				.locator('[aria-current="page"]'),
		).toHaveText('シーザー暗号変換・解読ツール');
		await expect(page.locator('meta[name="description"]')).toHaveAttribute(
			'content',
			'日本語（ひらがな・カタカナ）と英字のシーザー暗号を変換・解読できる無料ツール。対応表と全パターン表示つき。ROT13・モールス信号・五十音表の座標・文字↔数字にも対応。入力内容は外部に送信せず、ブラウザ内で処理します。',
		);

		// SafetyBadge component check (usually has text like 完全クライアントサイド処理)
		await expect(page.locator('text=完全クライアントサイド処理')).toBeVisible();

		// Default tab check
		const caesarTabBtn = page.getByRole('tab', { name: 'シーザー暗号' });
		await expect(caesarTabBtn).toHaveAttribute('aria-selected', 'true');
	});

	test('シフトスライダーを可視ラベルの名前で取得できる', async ({ page }) => {
		await expect(
			page.getByRole('slider', { name: 'シフト数:', exact: true }),
		).toBeVisible();
	});

	test('Tab switching resets state and changes UI', async ({ page }) => {
		const inputArea = page.getByPlaceholder(
			/「こんにちは」や「Hello World」を入力.../,
		);
		await inputArea.fill('test');

		// Switch to ROT13
		await page.getByRole('tab', { name: 'ROT13' }).click();

		// Verify different placeholder and empty input
		const rot13InputArea = page.getByPlaceholder(/「Hello World」を入力.../);
		await expect(rot13InputArea).toBeVisible();
		await expect(rot13InputArea).toHaveValue('');

		// Shift slider should not be visible
		await expect(page.getByText('シフト数:')).not.toBeVisible();
	});

	test('Caesar cipher transformations', async ({ page }) => {
		const inputArea = page.getByPlaceholder(
			/「こんにちは」や「Hello World」を入力.../,
		);

		// Basic ASCII
		await inputArea.fill('abc');
		const outputArea = page.getByPlaceholder('変換結果がここに表示されます');
		await expect(outputArea).toHaveValue('def'); // Default shift is 3

		// Japanese inputs
		await inputArea.fill('あいう');
		// Set shift to 1 (need to interact with slider or input)
		// There are visually two parts but the number input is easier to target
		const shiftInput = page.getByRole('spinbutton', { name: 'シフト数:' });
		await shiftInput.fill('1');
		await shiftInput.press('Enter');

		await expect(outputArea).toHaveValue('いうえ');

		// Check max shift attribute dynamically changed to 45
		await expect(shiftInput).toHaveAttribute('max', '45');
	});

	test('Direction toggle updates output for Caesar', async ({ page }) => {
		const inputArea = page.getByPlaceholder(
			/「こんにちは」や「Hello World」を入力.../,
		);
		await inputArea.fill('def');

		// Encode 'def' with shift 3 gives 'ghi', but let's change direction
		await page.getByRole('button', { name: 'デコード（復号）' }).click();

		const outputArea = page.getByPlaceholder('変換結果がここに表示されます');
		await expect(outputArea).toHaveValue('abc');
	});

	test('ROT13 transformation', async ({ page }) => {
		await page.getByRole('tab', { name: 'ROT13' }).click();

		const inputArea = page.getByPlaceholder(/「Hello World」を入力.../);
		await inputArea.fill('Hello');

		const outputArea = page.getByPlaceholder('変換結果がここに表示されます');
		await expect(outputArea).toHaveValue('Uryyb');

		// Self-inverse check
		await inputArea.fill('Uryyb');
		await expect(outputArea).toHaveValue('Hello');
	});

	test('String reversal transformation', async ({ page }) => {
		await page.getByRole('tab', { name: '文字列反転' }).click();

		const inputArea =
			page.getByPlaceholder(/「テキストを反転します」を入力.../);
		await inputArea.fill('Hello🎉'); // includes surrogate pair / emoji

		const outputArea = page.getByPlaceholder('変換結果がここに表示されます');
		await expect(outputArea).toHaveValue('🎉olleH');
	});

	test('Morse code encode and decode', async ({ page }) => {
		await page.getByRole('tab', { name: 'モールス信号' }).click();

		const inputArea = page.getByPlaceholder(/「SOS」や「Hello」を入力.../);

		// Encode
		await inputArea.fill('SOS');
		const outputArea = page.getByPlaceholder('変換結果がここに表示されます');
		await expect(outputArea).toHaveValue('... --- ...');

		await inputArea.fill('Hello World');
		await expect(outputArea).toHaveValue(
			'.... . .-.. .-.. --- / .-- --- .-. .-.. -..',
		);

		// Decode
		await page.getByRole('button', { name: 'デコード（文字に戻す）' }).click();
		await inputArea.fill('... --- ...');
		await expect(outputArea).toHaveValue('SOS');
	});

	test('Morse: 未対応文字・不明符号を通知し、状態遷移で古い通知が残らない', async ({
		page,
	}) => {
		await page.getByRole('tab', { name: 'モールス信号' }).click();
		const inputArea = page.getByPlaceholder(/「SOS」や「Hello」を入力.../);
		const outputArea = page.getByPlaceholder('変換結果がここに表示されます');
		const notice = page.getByTestId('morse-notice');

		await inputArea.fill('SOS');
		await expect(outputArea).toHaveValue('... --- ...');
		await expect(notice).toHaveCount(0);

		await inputArea.fill('SOS 日本語 😀');
		await expect(outputArea).toHaveValue('... --- ...');
		await expect(notice).toContainText('一部の文字は変換されません');
		await expect(notice).toContainText('4件');
		await expect(notice).toContainText('「日」');
		await expect(notice).toContainText('「😀」');

		await page.getByTitle('クリア').click();
		await expect(notice).toHaveCount(0);

		await page.getByRole('button', { name: 'デコード（文字に戻す）' }).click();
		await inputArea.fill('... ....... ---');
		await expect(outputArea).toHaveValue('S?O');
		await expect(notice).toContainText('1件');
		await expect(notice).toContainText('「.......」');
		await expect(notice).toContainText('正規の疑問符');

		await inputArea.fill('..--..');
		await expect(outputArea).toHaveValue('?');
		await expect(notice).toHaveCount(0);

		await inputArea.fill('... ....... ---');
		await expect(notice).toBeVisible();
		await page.getByRole('tab', { name: 'ROT13' }).click();
		await expect(notice).toHaveCount(0);
	});

	test('Brute force panel functionality', async ({ page }) => {
		await page.getByRole('tab', { name: 'シーザー暗号' }).click();
		const inputArea = page.getByPlaceholder(
			/「こんにちは」や「Hello World」を入力.../,
		);
		await inputArea.fill('abc');

		// Open brute force
		await page
			.getByRole('button', { name: '鍵がわからないとき：全候補を見る' })
			.click();

		// The panel should show 25 items for ASCII
		await expect(
			page
				.locator('button')
				.filter({ hasText: 'シフト 1:' })
				.filter({ hasText: 'zab' }),
		).toBeVisible();
		await expect(
			page
				.locator('button')
				.filter({ hasText: 'シフト 25:' })
				.filter({ hasText: 'bcd' }),
		).toBeVisible();

		// Click a pattern to set shift
		await page
			.locator('button')
			.filter({ hasText: 'シフト 5:' })
			.filter({ hasText: 'vwx' })
			.click();

		// The shift slider input should now be 5
		const shiftInput = page.getByRole('spinbutton', { name: 'シフト数:' });
		await expect(shiftInput).toHaveValue('5');
	});

	test('全候補パネルは開閉・入力変更の後も最新の入力から候補を出す', async ({
		page,
	}) => {
		const inputArea = page.getByPlaceholder(
			/「こんにちは」や「Hello World」を入力.../,
		);
		const toggle = page.getByRole('button', {
			name: '鍵がわからないとき：全候補を見る',
		});
		const candidate = (shift: number, text: string) =>
			page
				.locator('button')
				.filter({ hasText: `シフト ${shift}:` })
				.filter({ hasText: text });

		// 閉じたまま入力してから開くと、その入力の候補が出る
		await inputArea.fill('abc');
		await toggle.click();
		await expect(candidate(1, 'zab')).toBeVisible();
		await expect(
			page.locator('button').filter({ hasText: /^シフト \d+:/ }),
		).toHaveCount(25);

		// 開いたまま入力を変えると候補が追従する（かな入力は45候補）
		await inputArea.fill('こんにちは');
		await expect(
			page.locator('button').filter({ hasText: /^シフト \d+:/ }),
		).toHaveCount(45);
		await expect(candidate(1, 'abc')).toHaveCount(0);

		// 閉じて入力を変え、開き直すと新しい入力の候補になる
		await toggle.click();
		await expect(
			page.locator('button').filter({ hasText: /^シフト \d+:/ }),
		).toHaveCount(0);
		await inputArea.fill('bcd');
		await toggle.click();
		await expect(candidate(1, 'abc')).toBeVisible();
		await expect(
			page.locator('button').filter({ hasText: /^シフト \d+:/ }),
		).toHaveCount(25);
	});

	test('Common UI elements (copy, clear, text info)', async ({ page }) => {
		const inputArea = page.getByPlaceholder(
			/「こんにちは」や「Hello World」を入力.../,
		);
		await inputArea.fill('test');

		// Character count
		await expect(page.getByText('4 文字')).toBeVisible();

		// Clear button
		await page.getByRole('button', { name: 'クリア' }).click();
		await expect(inputArea).toHaveValue('');
		await expect(page.getByText('0 文字')).toBeVisible();

		// Algorithm Info
		await page
			.getByRole('button', { name: 'アルゴリズムの説明を開閉' })
			.click();
		await expect(page.getByText('ジュリアス・シーザー')).toBeVisible();
	});

	test('鍵不明の日本語45候補をキーボードで選び、復号結果に反映する', async ({
		page,
	}) => {
		const input = page.getByPlaceholder(
			/「こんにちは」や「Hello World」を入力.../,
		);
		const output = page.getByPlaceholder('変換結果がここに表示されます');
		await input.fill('いうえ');
		const trigger = page.getByRole('button', {
			name: '鍵がわからないとき：全候補を見る',
		});
		await trigger.focus();
		await trigger.press('Enter');
		await expect(trigger).toHaveAttribute('aria-expanded', 'true');
		const candidates = page.getByRole('button', { name: /^シフト \d+:/ });
		await expect(candidates).toHaveCount(45);
		const first = page.getByRole('button', {
			name: 'シフト 1: あいう',
			exact: true,
		});
		await first.focus();
		await first.press('Enter');
		await expect(
			page.getByRole('spinbutton', { name: 'シフト数:' }),
		).toHaveValue('1');
		await expect(input).toHaveValue('いうえ');
		await expect(output).toHaveValue('あいう');
		await page.getByRole('button', { name: 'エンコード（暗号化）' }).click();
		await expect(output).toHaveValue('うえお');
		await input.fill('abc 漢字ゃーｶﾞ😀');
		await expect(
			page.getByRole('spinbutton', { name: 'シフト数:' }),
		).toHaveAttribute('max', '25');
		await expect(candidates).toHaveCount(25);
		await input.fill('んンZz がぱゃー漢字ｶﾞ😀Ａ１');
		await expect(output).toHaveValue('あアAa ぎぴゃー漢字ｶﾞ😀Ａ１');
		await expect(candidates).toHaveCount(45);
		await expect(
			page
				.getByText('秘密情報を保護する安全な暗号化には使えません。', {
					exact: false,
				})
				.first(),
		).toBeVisible();
	});

	test('鍵不明の入口と候補がPC・スマホで収まり、設定相当値を維持する', async ({
		page,
	}, testInfo) => {
		const saved = JSON.stringify({
			algorithm: 'caesar',
			shift: 12,
			direction: 'decode',
		});
		await page.evaluate(
			(value) => localStorage.setItem('tool_settings_cipher', value),
			saved,
		);
		await page.goto('/cipher?settings=existing-value');
		const input = page.getByPlaceholder(
			/「こんにちは」や「Hello World」を入力.../,
		);
		await input.fill('いうえ ABC');
		await page
			.getByRole('button', { name: '鍵がわからないとき：全候補を見る' })
			.click();
		await page
			.getByRole('button', { name: 'シフト 1: あいう ZAB', exact: true })
			.click();
		await expect(
			page.getByPlaceholder('変換結果がここに表示されます'),
		).toHaveValue('あいう ZAB');
		await expect(input).toHaveValue('いうえ ABC');
		expect(
			await page.evaluate(() => localStorage.getItem('tool_settings_cipher')),
		).toBe(saved);
		expect(new URL(page.url()).searchParams.get('settings')).toBe(
			'existing-value',
		);
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
			await page
				.locator('[data-slot="collapsible"]')
				.filter({
					has: page.getByRole('heading', {
						name: 'ブルートフォース（全パターン表示）',
					}),
				})
				.screenshot({
					path: testInfo.outputPath(`cipher-ui-${width}.png`),
					style: 'header { visibility: hidden !important; }',
				});
		}
	});

	test('Responsive display', async ({ page }) => {
		// 375px mobile
		await page.setViewportSize({ width: 375, height: 667 });
		await expect(page.getByRole('tablist')).toBeVisible();

		// It stacks grid-cols-1 automatically using Tailwind, difficult to test layout intrinsically via locator
		// but we can ensure elements are still visible.
		const inputArea = page.getByPlaceholder(
			/「こんにちは」や「Hello World」を入力.../,
		);
		await expect(inputArea).toBeVisible();

		// 1440px desktop
		await page.setViewportSize({ width: 1440, height: 900 });
		await expect(inputArea).toBeVisible();
	});

	// #792: 対応表・五十音座標・文字↔数字・送信なしの表示
	test.describe('対応表と数字に置き換える方式（#792）', () => {
		const input = (page: import('@playwright/test').Page) =>
			page.getByRole('textbox').first();
		const output = (page: import('@playwright/test').Page) =>
			page.getByPlaceholder('変換結果がここに表示されます');
		const kanaMap = (page: import('@playwright/test').Page) =>
			page.getByTestId('cipher-mapping-kana');
		const latinMap = (page: import('@playwright/test').Page) =>
			page.getByTestId('cipher-mapping-latin');
		const pair = (list: import('@playwright/test').Locator, from: string) =>
			list.locator('li').filter({ hasText: new RegExp(`^${from}→`) });

		test('入力を送信しないことと無料・登録不要を画面内に表示する', async ({
			page,
		}) => {
			await expect(page.getByTestId('cipher-privacy')).toHaveText(
				'無料・登録不要です。入力した文字は送信せず、ブラウザ内だけで処理します。',
			);
		});

		test('シーザー暗号の対応表がシフト数と方向に連動する', async ({ page }) => {
			// 既定はシフト3・エンコード。かな46文字と英字26文字
			await expect(kanaMap(page).locator('li')).toHaveCount(46);
			await expect(latinMap(page).locator('li')).toHaveCount(26);
			await expect(pair(kanaMap(page), 'あ')).toHaveText('あ→はえ');
			await expect(pair(kanaMap(page), 'ん')).toHaveText('ん→はう');
			await expect(pair(latinMap(page), 'A')).toHaveText('A→はD');
			await expect(pair(latinMap(page), 'Z')).toHaveText('Z→はC');

			// シフトを1にすると表も変わり、実際の変換結果と一致する
			await page.locator('#shift-input').fill('1');
			await expect(pair(kanaMap(page), 'あ')).toHaveText('あ→はい');
			await expect(pair(latinMap(page), 'A')).toHaveText('A→はB');
			await input(page).fill('あA');
			await expect(output(page)).toHaveValue('いB');

			// デコードにすると逆向きの対応になる
			await page.getByRole('button', { name: 'デコード（復号）' }).click();
			await expect(pair(kanaMap(page), 'あ')).toHaveText('あ→はん');
			await expect(pair(latinMap(page), 'A')).toHaveText('A→はZ');
			await expect(output(page)).toHaveValue('んZ');
		});

		test('対応表は閉じて開き直せる', async ({ page }) => {
			await page.getByRole('button', { name: '対応表を閉じる' }).click();
			await expect(kanaMap(page)).toHaveCount(0);
			await page.getByRole('button', { name: '対応表を開く' }).click();
			await expect(kanaMap(page).locator('li')).toHaveCount(46);
		});

		test('ROT13 は英字だけの対応表、文字列反転には対応表を出さない（モールスは符号の対応表）', async ({
			page,
		}) => {
			await page.getByRole('tab', { name: 'ROT13' }).click();
			await expect(pair(latinMap(page), 'A')).toHaveText('A→はN');
			await expect(kanaMap(page)).toHaveCount(0);

			await page.getByRole('tab', { name: '文字列反転' }).click();
			await expect(page.getByTestId('cipher-mapping')).toHaveCount(0);
			// #856: モールス信号は符号の対応表を出す（欧文は英字26・数字10・記号18）
			await page.getByRole('tab', { name: 'モールス信号' }).click();
			await expect(latinMap(page).locator('li')).toHaveCount(26);
			await expect(pair(latinMap(page), 'A')).toHaveText('A→は.-');
			await expect(kanaMap(page)).toHaveCount(0);
		});

		test('五十音座標: かなを2桁の数字にし、数字からかなに戻す', async ({
			page,
		}) => {
			await page.getByRole('tab', { name: '五十音座標' }).click();
			await expect(kanaMap(page).locator('li')).toHaveCount(48);
			await expect(pair(kanaMap(page), 'あ')).toHaveText('あ→は11');
			await expect(pair(kanaMap(page), 'ん')).toHaveText('ん→は03');
			await expect(pair(kanaMap(page), '゛')).toHaveText('゛→は04');

			await input(page).fill('ごくろうさん');
			await expect(output(page)).toHaveValue('25 04 23 95 13 31 03');
			await expect(page.getByTestId('morse-notice')).toHaveCount(0);

			// 変換できない文字は除外して知らせ、小書きのかなは読み替えを知らせる
			await input(page).fill('きゃっとA');
			await expect(output(page)).toHaveValue('22 81 43 45');
			await expect(page.getByTestId('morse-notice')).toContainText(
				'一部の文字は変換されません（1件を除外）: 「A」',
			);
			await expect(page.getByTestId('morse-notice')).toContainText(
				'小書きのかな（ゃ・っ など）は大きいかなとして変換しました',
			);

			await page.getByRole('button', { name: '数字 → 文字' }).click();
			await expect(
				page.getByRole('button', { name: '数字 → 文字' }),
			).toHaveAttribute('aria-pressed', 'true');
			await input(page).fill('25042395133103 / 81225223');
			await expect(output(page)).toHaveValue('ごくろうさん やきにく');
			await expect(page.getByTestId('morse-notice')).toHaveCount(0);

			// 表にない2桁と余った1桁は「?」にして知らせる
			await input(page).fill('11 82 1');
			await expect(output(page)).toHaveValue('あ??');
			await expect(page.getByTestId('morse-notice')).toContainText(
				'文字にできない部分が2件あり「?」に置き換えました: 「82」「1」',
			);
		});

		test('文字↔数字: かなと英字を番号にし、番号から戻す', async ({ page }) => {
			await page.getByRole('tab', { name: '文字↔数字' }).click();
			// 既定はかな（あ=1〜ん=46）
			await expect(kanaMap(page).locator('li')).toHaveCount(46);
			await expect(pair(kanaMap(page), 'ん')).toHaveText('ん→は46');
			await input(page).fill('がっこう ぱん');
			await expect(output(page)).toHaveValue('6゛-18-10-3 26゜-46');

			await page.getByRole('button', { name: '数字 → 文字' }).click();
			await input(page).fill('6゛-18-10-3 26゜-46 47');
			await expect(output(page)).toHaveValue('がつこう ぱん ?');
			await expect(page.getByTestId('morse-notice')).toContainText(
				'文字にできない部分が1件あり「?」に置き換えました: 「47」',
			);

			// 英字（A=1〜Z=26）に切り替える
			await page.getByRole('button', { name: '英字（A=1〜Z=26）' }).click();
			await expect(latinMap(page).locator('li')).toHaveCount(26);
			await expect(kanaMap(page)).toHaveCount(0);
			await input(page).fill('8-5-12-12-15 23-15-18-12-4');
			await expect(output(page)).toHaveValue('HELLO WORLD');

			await page.getByRole('button', { name: '文字 → 数字' }).click();
			await input(page).fill('Hello, World');
			await expect(output(page)).toHaveValue('8-5-12-12-15 23-15-18-12-4');
			await expect(page.getByTestId('morse-notice')).toContainText(
				'一部の文字は変換されません（1件を除外）: 「,」',
			);
		});

		// #796: 日本語IMEのまま打った全角数字・全角の区切りでも戻せる
		test('数字 → 文字は全角数字と全角の区切りを受ける', async ({ page }) => {
			await page.getByRole('tab', { name: '文字↔数字' }).click();
			await page.getByRole('button', { name: '数字 → 文字' }).click();
			await input(page).fill('６゛ー１８ー１０ー３　２６゜－４６');
			await expect(output(page)).toHaveValue('がつこう ぱん');
			await expect(page.getByTestId('morse-notice')).toHaveCount(0);

			await page.getByRole('tab', { name: '五十音座標' }).click();
			await page.getByRole('button', { name: '数字 → 文字' }).click();
			await input(page).fill('２５０４２３９５１３３１０３／８１２２５２２３');
			await expect(output(page)).toHaveValue('ごくろうさん やきにく');
			await expect(page.getByTestId('morse-notice')).toHaveCount(0);
		});

		// #796: 新しい2タブを開いた状態（両方の向き）でも A/AA 違反がない
		for (const tab of ['五十音座標', '文字↔数字']) {
			test(`「${tab}」タブを開いた状態で axe の A/AA 違反がない`, async ({
				page,
			}) => {
				await page.getByRole('tab', { name: tab }).click();
				for (const direction of ['文字 → 数字', '数字 → 文字']) {
					await page.getByRole('button', { name: direction }).click();
					await expect(
						page.getByRole('button', { name: direction }),
					).toHaveAttribute('aria-pressed', 'true');
					await input(page).fill(
						direction === '文字 → 数字' ? 'ねこ' : '54 25',
					);
					await expect(output(page)).not.toHaveValue('');
					const { violations } = await new AxeBuilder({ page })
						.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
						.analyze();
					expect(
						violations.map((v) => ({
							rule: v.id,
							targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')),
						})),
						`${tab}（${direction}）の axe 違反`,
					).toEqual([]);
				}
			});
		}

		test('タブを切り替えると入力と向き・文字種が既定に戻る', async ({
			page,
		}) => {
			await page.getByRole('tab', { name: '文字↔数字' }).click();
			await page.getByRole('button', { name: '英字（A=1〜Z=26）' }).click();
			await page.getByRole('button', { name: '数字 → 文字' }).click();
			await input(page).fill('1-2-3');
			await expect(output(page)).toHaveValue('ABC');

			await page.getByRole('tab', { name: '五十音座標' }).click();
			await expect(input(page)).toHaveValue('');
			await page.getByRole('tab', { name: '文字↔数字' }).click();
			await expect(
				page.getByRole('button', { name: 'かな（あ=1〜ん=46）' }),
			).toHaveAttribute('aria-pressed', 'true');
			await expect(
				page.getByRole('button', { name: '文字 → 数字' }),
			).toHaveAttribute('aria-pressed', 'true');
		});

		for (const width of [375, 1440]) {
			test(`対応表と新しいタブが横にはみ出さない (${width}px)`, async ({
				page,
			}) => {
				await page.setViewportSize({ width, height: 800 });
				for (const name of ['シーザー暗号', '五十音座標', '文字↔数字']) {
					const tab = page.getByRole('tab', { name });
					await tab.scrollIntoViewIfNeeded();
					await tab.click();
					await expect(page.getByTestId('cipher-mapping')).toBeVisible();
					const overflow = await page.evaluate(
						() =>
							document.documentElement.scrollWidth -
							document.documentElement.clientWidth,
					);
					expect(overflow).toBeLessThanOrEqual(0);
				}
			});
		}
	});

	test.describe('シフト数の手入力と上限（#801）', () => {
		test('Backspaceで空にでき、続けて打った2桁の値がそのまま反映される', async ({
			page,
		}) => {
			const shiftInput = page.getByRole('spinbutton', { name: 'シフト数:' });
			const inputArea = page.getByPlaceholder(
				/「こんにちは」や「Hello World」を入力.../,
			);
			const outputArea = page.getByPlaceholder('変換結果がここに表示されます');
			await inputArea.fill('abc');
			await shiftInput.click();
			await shiftInput.press('End');
			await shiftInput.press('Backspace');
			await expect(shiftInput).toHaveValue('');
			await shiftInput.pressSequentially('12');
			await expect(shiftInput).toHaveValue('12');
			await expect(outputArea).toHaveValue('mno');
			await expect(
				page.getByRole('slider', { name: 'シフト数:' }),
			).toHaveAttribute('aria-valuenow', '12');
		});

		test('範囲外や空のままフォーカスを外すと範囲内の値に戻る', async ({
			page,
		}) => {
			const shiftInput = page.getByRole('spinbutton', { name: 'シフト数:' });
			await shiftInput.fill('99');
			await shiftInput.blur();
			await expect(shiftInput).toHaveValue('25');
			await shiftInput.fill('');
			await shiftInput.blur();
			await expect(shiftInput).toHaveValue('25');
			await shiftInput.fill('0');
			await shiftInput.blur();
			await expect(shiftInput).toHaveValue('1');
		});

		test('かなが消えて上限が25に下がると、出力・対応表・スライダーが同じ有効値を使う', async ({
			page,
		}) => {
			const shiftInput = page.getByRole('spinbutton', { name: 'シフト数:' });
			const slider = page.getByRole('slider', { name: 'シフト数:' });
			const inputArea = page.getByPlaceholder(
				/「こんにちは」や「Hello World」を入力.../,
			);
			const outputArea = page.getByPlaceholder('変換結果がここに表示されます');
			await inputArea.fill('あいう');
			await shiftInput.fill('40');
			await expect(slider).toHaveAttribute('aria-valuenow', '40');

			await inputArea.fill('ABC');
			await expect(shiftInput).toHaveValue('25');
			await expect(slider).toHaveAttribute('aria-valuemax', '25');
			await expect(slider).toHaveAttribute('aria-valuenow', '25');
			await expect(outputArea).toHaveValue('ZAB');
			await expect(page.getByText(/シフト25でエンコード/)).toBeVisible();
			// →キーで上限を超えた値から飛ばない
			await slider.focus();
			await slider.press('ArrowLeft');
			await expect(shiftInput).toHaveValue('24');
		});

		test('向きの切替ボタンが選択状態を aria-pressed で伝える', async ({
			page,
		}) => {
			const encode = page.getByRole('button', { name: 'エンコード（暗号化）' });
			const decode = page.getByRole('button', { name: 'デコード（復号）' });
			await expect(encode).toHaveAttribute('aria-pressed', 'true');
			await expect(decode).toHaveAttribute('aria-pressed', 'false');
			await decode.click();
			await expect(decode).toHaveAttribute('aria-pressed', 'true');
			await expect(encode).toHaveAttribute('aria-pressed', 'false');

			await page.getByRole('tab', { name: 'モールス信号' }).click();
			const morseDecode = page.getByRole('button', {
				name: 'デコード（文字に戻す）',
			});
			await expect(morseDecode).toHaveAttribute('aria-pressed', 'false');
			await morseDecode.click();
			await expect(morseDecode).toHaveAttribute('aria-pressed', 'true');
		});
	});
});
