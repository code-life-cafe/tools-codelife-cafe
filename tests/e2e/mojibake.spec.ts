import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures/base';

// 「こんにちは、世界」を UTF-8 で保存し、Shift_JIS として読んだときの表示。
const SJIS_MOJIBAKE = '縺薙ｓ縺ｫ縺｡縺ｯ縲∽ｸ也阜';

test.describe('文字化け解読', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('mojibake').goto();
	});

	test('ページ表示: タイトル・安全表示・初期の案内', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('mojibake');
		await toolPage.expectTitle('文字化け解読・復元ツール');
		await toolPage.expectSafetyBadge();
		await expect(page.locator('h1')).toContainText('文字化け解読・復元');
		await expect(
			page.getByText('テキストを貼り付けると、ここに候補が表示されます。'),
		).toBeVisible();
		await expect(page.getByRole('button', { name: 'クリア' })).toBeDisabled();
	});

	test('UTF-8 を Shift_JIS として読んだ文字化けを復元し、原因を表示する', async ({
		page,
	}) => {
		await page.getByLabel('文字化けしたテキスト').fill(SJIS_MOJIBAKE);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'こんにちは、世界',
		);
		const first = page.getByRole('listitem').filter({ hasText: '候補1' });
		await expect(first).toContainText(
			'UTF-8 の文章を Shift_JIS として読み込んだ文字化け',
		);
		await expect(first).toContainText('欠けなし');
		await expect(page.getByText('復元の候補が1件見つかりました')).toBeVisible();
	});

	test('ブラウザの文字コード表で作った各種の文字化けを復元する', async ({
		page,
	}) => {
		// ブラウザ自身の TextDecoder で文字化けを作り、同じブラウザで戻せることを確かめる。
		const cases = await page.evaluate(() => {
			const utf8 = new TextEncoder().encode('請求書を送付します');
			const sjis = Uint8Array.from([
				0x90, 0xbf, 0x8b, 0x81, 0x8f, 0x91, 0x82, 0xf0, 0x91, 0x97, 0x95, 0x74,
				0x82, 0xb5, 0x82, 0xdc, 0x82, 0xb7,
			]);
			const euc = Uint8Array.from([
				0xc0, 0xc1, 0xb5, 0xe1, 0xbd, 0xf1, 0xa4, 0xf2, 0xc1, 0xf7, 0xc9, 0xd5,
				0xa4, 0xb7, 0xa4, 0xde, 0xa4, 0xb9,
			]);
			const read = (label: string, bytes: Uint8Array) =>
				new TextDecoder(label).decode(bytes);
			return {
				expected: read('shift_jis', sjis),
				expectedEuc: read('euc-jp', euc),
				utf8AsLatin: read('windows-1252', utf8),
				sjisAsLatin: read('windows-1252', sjis),
				eucAsLatin: read('windows-1252', euc),
			};
		});
		expect(cases.expected).toBe('請求書を送付します');
		expect(cases.expectedEuc).toBe('請求書を送付します');

		const input = page.getByLabel('文字化けしたテキスト');
		const first = page.getByRole('listitem').filter({ hasText: '候補1' });
		for (const [mojibake, description] of [
			[cases.utf8AsLatin, 'UTF-8 の文章を Windows-1252'],
			[cases.sjisAsLatin, 'Shift_JIS の文章を Windows-1252'],
			[cases.eucAsLatin, 'EUC-JP の文章を Windows-1252'],
		]) {
			await input.fill(mojibake);
			await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
				'請求書を送付します',
			);
			await expect(first).toContainText(description);
		}

		await input.fill('$B$3$s$K$A$O(B');
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'こんにちは',
		);
		await expect(first).toContainText('ISO-2022-JP（JIS）');
	});

	test('欠けのある文字化けは「�」を残し、復元できない理由を表示する', async ({
		page,
	}) => {
		await page
			.getByLabel('文字化けしたテキスト')
			.fill('縺ゅｊ縺後→縺�＃縺悶＞縺ｾ縺吶�ゅユ繧ｹ繝医〒縺�');
		const output = page.getByLabel('候補1', { exact: true });
		await expect(output).toHaveValue(/^ありがと�ざいます/);
		await expect(
			page.getByRole('listitem').filter({ hasText: '候補1' }),
		).toContainText(/\dか所は復元できません/);
		await expect(
			page.getByText('その部分の元のデータは残っていないため'),
		).toBeVisible();
	});

	test('入力に「�」がなくても、欠けのある候補には復元できない理由を表示する', async ({
		page,
	}) => {
		// サンプルの末尾1文字が抜けた入力（文字の途中までをコピーした場合）。
		await page.getByLabel('文字化けしたテキスト').fill('縺薙ｓ縺ｫ縺｡縺');
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'こんにち�',
		);
		await expect(
			page.getByRole('listitem').filter({ hasText: '候補1' }),
		).toContainText('1か所は復元できません');
		await expect(page.locator('[data-reason="partial-loss"]')).toContainText(
			'「�」の箇所は復元できません',
		);
	});

	test('Windows が「・」に置き換えた文字化けでは、誤った文字を出さずに理由を表示する', async ({
		page,
	}) => {
		await page.getByLabel('文字化けしたテキスト').fill('繝・せ繝・');
		await expect(page.locator('[data-reason="has-middle-dot"]')).toContainText(
			'「・」に置き換えて表示します',
		);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveCount(0);
	});

	test('「・」の箇所だけが欠けた文字化けは、読める部分を戻して理由を表示する', async ({
		page,
	}) => {
		// 「リスト」を Windows が Shift_JIS として読んだ表示（末尾の1バイトが「・」）。
		await page.getByLabel('文字化けしたテキスト').fill('繝ｪ繧ｹ繝・');
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'リス�',
		);
		await expect(
			page.getByRole('listitem').filter({ hasText: '候補1' }),
		).toContainText('1か所は復元できません');
		await expect(page.locator('[data-reason="has-middle-dot"]')).toContainText(
			'入力の「・」の箇所は復元できません（候補では「�」で示します）。',
		);
	});

	test('文字化けしていない文・英数字だけの入力では候補を出さず、理由を表示する', async ({
		page,
	}) => {
		const input = page.getByLabel('文字化けしたテキスト');
		await input.fill('これは普通の日本語です。');
		await expect(
			page.getByText('復元の候補は見つかりませんでした。'),
		).toBeVisible();
		await expect(
			page.getByText(
				'対応している文字コードの取り違えには当てはまりませんでした',
			),
		).toBeVisible();
		await expect(page.getByLabel('候補1', { exact: true })).toHaveCount(0);

		await input.fill('Hello %E3%81%82');
		await expect(
			page.getByText('英数字と記号だけのテキストには'),
		).toBeVisible();
	});

	test('上限を超える入力は解析せず、案内を表示する', async ({ page }) => {
		const input = page.getByLabel('文字化けしたテキスト');
		await input.fill(SJIS_MOJIBAKE.repeat(2000) + SJIS_MOJIBAKE);
		const alert = page
			.getByRole('alert')
			.filter({ hasText: '入力が長すぎます' });
		await expect(alert).toContainText('20,000文字以内');
		await expect(input).toHaveAttribute('aria-invalid', 'true');
		await expect(page.getByLabel('候補1', { exact: true })).toHaveCount(0);
		// 入力は切り詰めない。
		expect((await input.inputValue()).length).toBe(SJIS_MOJIBAKE.length * 2001);
	});

	test('サンプル入力・クリアをキーボードで操作できる', async ({ page }) => {
		const sample = page.getByRole('button', { name: 'サンプルを入力' });
		await sample.focus();
		await page.keyboard.press('Enter');
		await expect(page.getByLabel('文字化けしたテキスト')).toHaveValue(
			SJIS_MOJIBAKE,
		);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'こんにちは、世界',
		);
		const clear = page.getByRole('button', { name: 'クリア' });
		await clear.focus();
		await page.keyboard.press('Enter');
		await expect(page.getByLabel('文字化けしたテキスト')).toHaveValue('');
		await expect(page.getByLabel('候補1', { exact: true })).toHaveCount(0);
	});

	test('候補ごとのコピーボタンで復元結果をコピーできる', async ({
		page,
		context,
	}, testInfo) => {
		test.skip(
			testInfo.project.name !== 'chromium',
			'クリップボードの読み取りはデスクトップChromiumだけで確認する',
		);
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.getByLabel('文字化けしたテキスト').fill(SJIS_MOJIBAKE);
		await page.getByRole('button', { name: '候補1をコピー' }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe('こんにちは、世界');
	});

	test('入力しても外部へのリクエストが発生せず、保存もしない', async ({
		page,
	}) => {
		const external: string[] = [];
		const origin = new URL(page.url()).origin;
		// 利用回数の計測（/api/event）は送られるが、入力と復元結果を含まないことを確かめる。
		const eventBodies: string[] = [];
		await page.route('**/api/event', async (route) => {
			eventBodies.push(route.request().postData() ?? '');
			await route.fulfill({ status: 204 });
		});
		page.on('request', (request) => {
			const url = request.url();
			if (!url.startsWith(origin) && !url.startsWith('data:')) {
				external.push(url);
			}
		});
		await page.getByLabel('文字化けしたテキスト').fill(SJIS_MOJIBAKE);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'こんにちは、世界',
		);
		expect(external).toEqual([]);
		const stored = await page.evaluate(() => {
			const values: string[] = [];
			for (const storage of [localStorage, sessionStorage]) {
				for (let i = 0; i < storage.length; i++) {
					values.push(storage.getItem(storage.key(i) ?? '') ?? '');
				}
			}
			return values.join('\n');
		});
		expect(stored).not.toContain('縺薙');
		expect(stored).not.toContain('こんにちは');
		expect(page.url()).not.toContain('%');
		await expect
			.poll(() => eventBodies.some((body) => body.includes('"mojibake"')))
			.toBe(true);
		for (const body of eventBodies) {
			expect(body).not.toContain('縺');
			expect(body).not.toContain('こんにちは');
			expect(body).not.toContain('\\u7e3a');
			expect(body).not.toContain(encodeURIComponent('縺'));
		}
	});

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`候補と理由を表示した状態で A/AA 違反がない（${colorScheme}）`, async ({
			page,
		}) => {
			await page.emulateMedia({ colorScheme });
			const input = page.getByLabel('文字化けしたテキスト');
			// 「欠けなし」と「復元できません」の両方の表示を点検する。
			for (const text of [
				SJIS_MOJIBAKE,
				'縺ゅｊ縺後→縺�＃縺悶＞縺ｾ縺吶�ゅユ繧ｹ繝医〒縺�',
			]) {
				await input.fill(text);
				await expect(page.getByLabel('候補1', { exact: true })).toBeVisible();
				await page.evaluate(() =>
					Promise.all(
						document
							.getAnimations()
							.filter((a) => a.effect?.getTiming().iterations !== Infinity)
							.map((a) => a.finished.catch(() => undefined)),
					),
				);
				const { violations } = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
					.analyze();
				expect(
					violations.map((v) => ({
						id: v.id,
						targets: v.nodes.map((n) => n.target.join(' ')),
					})),
				).toEqual([]);
			}
		});
	}

	test('PC・スマホで操作エリアが横にはみ出さない', async ({ page }) => {
		await page
			.getByLabel('文字化けしたテキスト')
			.fill(SJIS_MOJIBAKE.repeat(30));
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			await expect(page.getByLabel('候補1', { exact: true })).toBeVisible();
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
		}
	});
});
