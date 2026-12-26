import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { MOJIBAKE_SYMPTOMS } from '../../src/lib/tools/mojibake-symptoms.ts';
import { expect, test } from './fixtures/base';

// 「こんにちは、世界」を UTF-8 で保存し、Shift_JIS として読んだときの表示。
const SJIS_MOJIBAKE = '縺薙ｓ縺ｫ縺｡縺ｯ縲∽ｸ也阜';

test.describe('文字化け変換: 文字化けを元に戻す', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('mojibake').goto();
	});

	test('ページ表示: タイトル・安全表示・初期の案内', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('mojibake');
		await toolPage.expectTitle('文字化け変換・解読ツール');
		await toolPage.expectSafetyBadge();
		await expect(page.locator('h1')).toContainText('文字化け変換・解読');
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
		// クリアするとボタンが無効になる。フォーカスがページの先頭へ落ちず、入力欄へ移ること。
		await expect(clear).toBeDisabled();
		await expect(page.getByLabel('文字化けしたテキスト')).toBeFocused();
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

// 「文字化けのテストです。」の EUC-JP のバイト列（文字コード表から書き起こした固定値）。
const EUC_JP_TEST_SENTENCE = [
	0xca, 0xb8, 0xbb, 0xfa, 0xb2, 0xbd, 0xa4, 0xb1, 0xa4, 0xce, 0xa5, 0xc6, 0xa5,
	0xb9, 0xa5, 0xc8, 0xa4, 0xc7, 0xa4, 0xb9, 0xa1, 0xa3,
];

test.describe('文字化け変換: EUC-JP の文章を Shift_JIS として読んだ文字化けを元に戻す（#973）', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('mojibake').goto();
	});

	test('IBM拡張漢字として表示される箇所があっても、元の文章が欠けなしの最上位の候補になる', async ({
		page,
	}) => {
		// ブラウザ自身の TextDecoder で、EUC-JP のバイト列を Shift_JIS として読んだ表示を作る。
		// 「字」の2バイト目と「化」の1バイト目（FA B2）が、IBM拡張漢字の「嵂」として表示される。
		const shown = await page.evaluate((bytes) => {
			const data = Uint8Array.from(bytes);
			return {
				source: new TextDecoder('euc-jp').decode(data),
				display: new TextDecoder('shift_jis').decode(data),
			};
		}, EUC_JP_TEST_SENTENCE);
		expect(shown.source).toBe('文字化けのテストです。');
		expect(shown.display).toBe('ﾊｸｻ嵂ｽ､ｱ､ﾎ･ﾆ･ｹ･ﾈ､ﾇ､ｹ｡｣');

		await page.getByLabel('文字化けしたテキスト').fill(shown.display);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'文字化けのテストです。',
		);
		const first = page.getByRole('listitem').filter({ hasText: '候補1' });
		await expect(first).toContainText(
			'EUC-JP の文章を Shift_JIS として読み込んだ文字化け',
		);
		await expect(first).toContainText('欠けなし');
	});

	test('半角カタカナと記号だけの表示では、逆向きの読み方の漢字だけの候補を出さない', async ({
		page,
	}) => {
		// 「GitHub Flavored Markdown（GFM）。」を EUC-JP で保存し、Shift_JIS として読んだ表示。
		await page
			.getByLabel('文字化けしたテキスト')
			.fill('GitHub Flavored Markdown｡ﾊGFM｡ﾋ｡｣');
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'GitHub Flavored Markdown（GFM）。',
		);
		const panel = page.getByRole('tabpanel', { name: '文字化けを元に戻す' });
		await expect(
			panel.getByRole('listitem').filter({ hasText: '候補1' }),
		).toContainText('EUC-JP の文章を Shift_JIS として読み込んだ文字化け');
		// 半角カタカナ1文字を漢字1文字に読み替えただけの候補（Shift_JIS の文章を EUC-JP として読んだもの）は出さない。
		await expect(
			panel.getByText('Shift_JIS の文章を EUC-JP として読み込んだ文字化け'),
		).toHaveCount(0);
	});

	test('2通りに読める漢字の並びは、まれな文字にならない読み方で戻し、決められないときは理由を知らせる', async ({
		page,
	}) => {
		const shownAs = (bytes: number[]) =>
			page.evaluate((list) => {
				const data = Uint8Array.from(list);
				return {
					source: new TextDecoder('euc-jp').decode(data),
					display: new TextDecoder('shift_jis').decode(data),
				};
			}, bytes);
		const input = page.getByLabel('文字化けしたテキスト');
		const panel = page.getByRole('tabpanel', { name: '文字化けを元に戻す' });

		// 「博物館」の EUC-JP のバイト列（文字コード表から書き起こした固定値）。「博」の2バイト目と「物」の1バイト目
		// （EE CA）が IBM拡張漢字として表示される。「縛罟館」（C7 FB・E6 AA・B4 DB）も同じ表示になるが、
		// 「罟」は第2水準の漢字なので、「博物館」のほうで読む。
		const museum = await shownAs([0xc7, 0xee, 0xca, 0xaa, 0xb4, 0xdb]);
		expect(museum.source).toBe('博物館');
		expect(await shownAs([0xc7, 0xfb, 0xe6, 0xaa, 0xb4, 0xdb])).toEqual({
			source: '縛罟館',
			display: museum.display,
		});
		await input.fill(museum.display);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'博物館',
		);
		await expect(
			panel.getByRole('listitem').filter({ hasText: '候補1' }),
		).toContainText('欠けなし');
		// 半角カタカナを漢字に読み替えた候補（Shift_JIS の文章を EUC-JP として読んだもの）は出さない。
		await expect(page.getByLabel('候補2', { exact: true })).toHaveCount(0);

		// 「作ります」（BA EE・A4 EA…）は「笹占ます」（BA FB・C0 EA…）と同じ表示になる。
		// どちらもありふれた文字なので決めずに、その箇所を「�」にして、理由を知らせる。
		const make = await shownAs([
			0xba, 0xee, 0xa4, 0xea, 0xa4, 0xde, 0xa4, 0xb9,
		]);
		expect(make.source).toBe('作ります');
		await input.fill(make.display);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'\ufffdます',
		);
		await expect(
			page.locator('[data-reason="ambiguous-reading"]'),
		).toContainText('元の文章が2通り');
		await expect(page.locator('[data-reason="partial-loss"]')).toHaveCount(0);

		// 「渡邊」（C5 CF・EE B4）は「渡綷」（C5 CF・FB D0）と同じ表示になる。違うのは1文字だけで、
		// 「綷」は JIS X 0208 にない文字なので、「渡邊」のほうで読む。
		const name = await shownAs([0xc5, 0xcf, 0xee, 0xb4]);
		expect(name.source).toBe('渡邊');
		expect(await shownAs([0xc5, 0xcf, 0xfb, 0xd0])).toEqual({
			source: '渡綷',
			display: name.display,
		});
		await input.fill(name.display);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue('渡邊');
		await expect(
			panel.getByRole('listitem').filter({ hasText: '候補1' }),
		).toContainText('欠けなし');
		await expect(page.getByLabel('候補2', { exact: true })).toHaveCount(0);
		await expect(panel.locator('[data-reason]')).toHaveCount(0);
	});

	test('「文字化けを作る」で、2通りに読めて決められない箇所だけが欠ける結果には、その理由を出す', async ({
		page,
	}) => {
		const input = await openGarble(page);
		// 「作ります」の EUC-JP → Shift_JIS の表示には「�」がない。欠けるのは、決められない1か所だけ。
		await input.fill('作ります');
		const card = garbleCard(page, 'euc-jp@shift_jis');
		await expect(card).toHaveAttribute('data-restore', 'partial');
		await expect(card.getByRole('textbox')).not.toHaveValue(/\ufffd/);
		await expect(card.getByRole('heading')).toContainText(
			'一部が欠けます（1か所）',
		);
		await expect(card).toContainText(
			'同じ表示になる文章が2通りあり、表示からは決められない箇所は、元に戻せません。',
		);
		await expect(card).not.toContainText('読めなかったデータが');
		// 「渡邊」は欠けなく戻せる。
		await input.fill('渡邊');
		await expect(card).toHaveAttribute('data-restore', 'full');
		await expect(card.getByRole('listitem')).toHaveCount(0);
	});

	test('半角カタカナと「�」だけの入力から、漢字だけの候補を作らない', async ({
		page,
	}) => {
		const input = page.getByLabel('文字化けしたテキスト');
		// 「ﾆ�ﾜｸ�」は、「日本語」を EUC-JP で保存して Shift_JIS として読んだ表示。
		for (const text of ['\ufffdｽ', '\ufffdｽ abc \ufffdｽ', 'ﾆ\ufffdﾜｸ\ufffd']) {
			await input.fill(text);
			await expect(
				page.getByText('復元の候補は見つかりませんでした。'),
			).toBeVisible();
			await expect(page.getByLabel('候補1', { exact: true })).toHaveCount(0);
			await expect(page.locator('[data-reason="has-replacement"]')).toHaveCount(
				1,
			);
			// 「�ｽ」が1回だけ、または離れているときは、「�」を読み違えた跡とはみなさない。
			await expect(
				page.locator('[data-reason="replacement-garbled"]'),
			).toHaveCount(0);
			await input.fill('');
		}
	});

	test('「�」が1つだけの表示は「�」のとなりだけが欠け、決められない並びでは逆向きの候補だけを出さない', async ({
		page,
	}) => {
		const shownAs = (bytes: number[]) =>
			page.evaluate((list) => {
				const data = Uint8Array.from(list);
				return {
					source: new TextDecoder('euc-jp').decode(data),
					display: new TextDecoder('shift_jis').decode(data),
				};
			}, bytes);
		const input = page.getByLabel('文字化けしたテキスト');
		const panel = page.getByRole('tabpanel', { name: '文字化けを元に戻す' });

		// 「京都の逞しい職人」の EUC-JP のバイト列（文字コード表から書き起こした固定値）。「京」の2バイト目（FE）が
		// 「�」になる。「逞」（ED F7）は、前後のバイトと組になって IBM拡張漢字として表示され、その文字は
		// 「2バイト目が FB の文字＋英字」とも読めるが、そう読むと「の」が別の文字になる。
		const craftsman = await shownAs([
			0xb5, 0xfe, 0xc5, 0xd4, 0xa4, 0xce, 0xed, 0xf7, 0xa4, 0xb7, 0xa4, 0xa4,
			0xbf, 0xa6, 0xbf, 0xcd,
		]);
		expect(craftsman.source).toBe('京都の逞しい職人');
		expect(craftsman.display.split('\ufffd')).toHaveLength(2);
		await input.fill(craftsman.display);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'\ufffd都の逞しい職人',
		);
		await expect(
			panel.getByRole('listitem').filter({ hasText: '候補1' }),
		).toContainText('EUC-JP の文章を Shift_JIS として読み込んだ文字化け');
		await expect(panel.getByLabel(/^候補\d$/)).toHaveCount(1);

		// 「10月AM」（31 30 B7 EE 41 4D）。「月」の2バイト目と「A」（EE 41）が1文字として表示され、その文字は
		// 「2バイト目が FA の文字＋]」とも読めるので、決められない。半角カタカナから作った漢字の候補
		// （Shift_JIS の文章を EUC-JP として読んだもの）だけを出さず、理由を知らせる。
		const october = await shownAs([0x31, 0x30, 0xb7, 0xee, 0x41, 0x4d]);
		expect(october.source).toBe('10月AM');
		await input.fill(october.display);
		await expect(
			page.getByText('復元の候補は見つかりませんでした。'),
		).toBeVisible();
		await expect(panel.getByLabel(/^候補\d$/)).toHaveCount(0);
		await expect(
			page.locator('[data-reason="ambiguous-reading"]'),
		).toBeVisible();
	});
});

// 「文字化けを作る」の結果の並び（保存した文字コード@読み違えた文字コード）と、説明の文言。
const GARBLE_PATTERNS: readonly (readonly [string, string])[] = [
	['utf-8@shift_jis', 'UTF-8 の文章を Shift_JIS として読み込んだ文字化け'],
	[
		'utf-8@windows-1252',
		'UTF-8 の文章を Windows-1252（ISO-8859-1） として読み込んだ文字化け',
	],
	[
		'shift_jis@windows-1252',
		'Shift_JIS の文章を Windows-1252（ISO-8859-1） として読み込んだ文字化け',
	],
	[
		'euc-jp@windows-1252',
		'EUC-JP の文章を Windows-1252（ISO-8859-1） として読み込んだ文字化け',
	],
	['euc-jp@shift_jis', 'EUC-JP の文章を Shift_JIS として読み込んだ文字化け'],
	['shift_jis@utf-8', 'Shift_JIS の文章を UTF-8 として読み込んだ文字化け'],
	['euc-jp@utf-8', 'EUC-JP の文章を UTF-8 として読み込んだ文字化け'],
];

function garblePanel(page: Page): Locator {
	return page.getByRole('tabpanel', { name: '文字化けを作る' });
}

function garbleCard(page: Page, id: string): Locator {
	return page.locator(`li[data-pattern="${id}"]`);
}

/** 「文字化けを作る」の結果の更新を読み上げに知らせる領域。 */
function garbleStatus(page: Page): Locator {
	return garblePanel(page).locator('[aria-live="polite"]');
}

/** 件数の文が変わらないまま結果が変わったことを、読み上げに知らせる領域（画面には表示しない）。 */
function garbleUpdateNotice(page: Page): Locator {
	return garblePanel(page).getByRole('status');
}

async function openGarble(page: Page): Promise<Locator> {
	await page.getByRole('tab', { name: '文字化けを作る' }).click();
	const input = page.getByLabel('元の文章');
	await expect(input).toBeVisible();
	return input;
}

test.describe('文字化け変換: 文字化けを作る（#965）', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('mojibake').goto();
	});

	test('タブ: 初期は「元に戻す」で、切り替えてもそれぞれの入力は消えない', async ({
		page,
	}) => {
		const restoreTab = page.getByRole('tab', { name: '文字化けを元に戻す' });
		const garbleTab = page.getByRole('tab', { name: '文字化けを作る' });
		const restoreInput = page.getByLabel('文字化けしたテキスト');
		const garbleInput = page.getByLabel('元の文章');
		await expect(restoreTab).toHaveAttribute('aria-selected', 'true');
		await expect(garbleTab).toHaveAttribute('aria-selected', 'false');
		await expect(restoreInput).toBeVisible();
		await expect(garbleInput).toBeHidden();
		await restoreInput.fill(SJIS_MOJIBAKE);

		await garbleTab.click();
		await expect(garbleTab).toHaveAttribute('aria-selected', 'true');
		await expect(restoreInput).toBeHidden();
		await expect(
			page.getByText('文章を入力すると、ここに文字化けした表示が出ます。'),
		).toBeVisible();
		await expect(
			garblePanel(page).getByRole('button', { name: 'クリア' }),
		).toBeDisabled();
		await garbleInput.fill('こんにちは');
		await expect(page.locator('li[data-pattern]')).toHaveCount(7);

		await restoreTab.click();
		await expect(restoreInput).toHaveValue(SJIS_MOJIBAKE);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'こんにちは、世界',
		);
		await garbleTab.click();
		await expect(garbleInput).toHaveValue('こんにちは');
		await expect(page.locator('li[data-pattern]')).toHaveCount(7);
	});

	test('7通りの取り違えの表示が、ブラウザ自身の TextDecoder の結果と一致する', async ({
		page,
	}) => {
		// 固定のバイト列を、ブラウザ自身の TextDecoder で読み違えた結果を期待値にする。
		const expected = await page.evaluate(() => {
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
				sjisSource: read('shift_jis', sjis),
				eucSource: read('euc-jp', euc),
				texts: {
					'utf-8@shift_jis': read('shift_jis', utf8),
					'utf-8@windows-1252': read('windows-1252', utf8),
					'shift_jis@windows-1252': read('windows-1252', sjis),
					'euc-jp@windows-1252': read('windows-1252', euc),
					'euc-jp@shift_jis': read('shift_jis', euc),
					'shift_jis@utf-8': read('utf-8', sjis),
					'euc-jp@utf-8': read('utf-8', euc),
				} as Record<string, string>,
			};
		});
		expect(expected.sjisSource).toBe('請求書を送付します');
		expect(expected.eucSource).toBe('請求書を送付します');

		const input = await openGarble(page);
		await input.fill('請求書を送付します');
		const cards = page.locator('li[data-pattern]');
		await expect(cards).toHaveCount(7);
		expect(
			await cards.evaluateAll((items) =>
				items.map((item) => item.getAttribute('data-pattern')),
			),
		).toEqual(GARBLE_PATTERNS.map(([id]) => id));
		for (const [id, description] of GARBLE_PATTERNS) {
			const card = garbleCard(page, id);
			await expect(card.getByRole('textbox')).toHaveValue(expected.texts[id]);
			await expect(card.getByRole('heading')).toContainText(description);
			// 元の文章とは違う表示になっている。
			expect(expected.texts[id]).not.toBe('請求書を送付します');
		}
		// 結果の更新は aria-live の領域で知らせる。
		await expect(garbleStatus(page)).toHaveText(
			'7通りの文字化けを作りました。文字コードの取り違え方ごとに表示しています。',
		);
		// 表せる文字がない組み合わせを出さないときは、件数もそれに合わせ、残りが作れない理由を続ける（#980）。
		await input.fill('😀');
		await expect(cards).toHaveCount(2);
		await expect(garbleStatus(page)).toHaveText(
			'2通りの文字化けを作りました。文字コードの取り違え方ごとに表示しています。残りの5通り（Shift_JIS・EUC-JP で保存する場合）は作れません。保存すると、どの文字も英数字か記号（表せない文字は「?」）になり、読み違えても文字化けしないためです。',
		);
	});

	test('元に戻せる表示の「元に戻してみる」を押すと、元の文章が候補に出る', async ({
		page,
	}) => {
		const source = 'こんにちは、世界';
		const restoreInput = page.getByLabel('文字化けしたテキスト');
		const input = await openGarble(page);
		await input.fill(source);
		const restorable = GARBLE_PATTERNS.slice(0, 5).map(([id]) => id);
		for (const id of restorable) {
			const card = garbleCard(page, id);
			await expect(card).toHaveAttribute('data-restore', 'full');
			await expect(card.getByRole('heading')).toContainText('元に戻せます');
		}
		// UTF-8 として読んだ表示は「�」になり、元に戻せない。ボタンも出さない。
		for (const id of ['shift_jis@utf-8', 'euc-jp@utf-8']) {
			const card = garbleCard(page, id);
			await expect(card).toHaveAttribute('data-restore', 'none');
			await expect(card.getByRole('heading')).toContainText('元に戻せません');
			await expect(card).toContainText(
				'読めなかったデータが「�」に置き換わっているため、この表示からは元に戻せません。',
			);
			await expect(card.getByRole('textbox')).toHaveValue(/\ufffd/);
			await expect(
				card.getByRole('button', { name: /元に戻してみる/ }),
			).toHaveCount(0);
		}

		for (const id of restorable) {
			await page.getByRole('tab', { name: '文字化けを作る' }).click();
			const card = garbleCard(page, id);
			const garbled = await card.getByRole('textbox').inputValue();
			expect(garbled).not.toBe(source);
			await card.getByRole('button', { name: /元に戻してみる/ }).click();
			await expect(
				page.getByRole('tab', { name: '文字化けを元に戻す' }),
			).toHaveAttribute('aria-selected', 'true');
			// 切り替え先の入力欄へフォーカスが移り、作った文字化けがそのまま入る。
			await expect(restoreInput).toBeFocused();
			await expect(restoreInput).toHaveValue(garbled);
			// 候補のなかに、元の文章が完全一致で含まれる。
			await expect
				.poll(() =>
					page
						.getByLabel(/^候補\d$/)
						.evaluateAll((outputs) =>
							outputs.map((output) => (output as HTMLTextAreaElement).value),
						),
				)
				.toContain(source);
		}
	});

	test('「�」の跡と同じ並びを含む表示でも、欠けなく戻せるなら、元に戻せない理由を出さない', async ({
		page,
	}) => {
		// EUC-JP の「居申」（B5EF BFBD）は、Windows-1252 として読むと「�」の跡と同じ「ï¿½」になる。
		const input = await openGarble(page);
		await input.fill('入居申込');
		const card = garbleCard(page, 'euc-jp@windows-1252');
		await expect(card).toHaveAttribute('data-restore', 'full');
		await expect(card.getByRole('textbox')).toHaveValue('Æþµï¿½¹þ');
		await card.getByRole('button', { name: /元に戻してみる/ }).click();
		const restorePanel = page.getByRole('tabpanel', {
			name: '文字化けを元に戻す',
		});
		await expect(restorePanel.getByLabel('候補1', { exact: true })).toHaveValue(
			'入居申込',
		);
		await expect(
			restorePanel.getByRole('listitem').filter({ hasText: '候補1' }),
		).toContainText('欠けなし');
		// 「復元できません」の理由（どの種類も）を出さない。
		await expect(restorePanel.locator('[data-reason]')).toHaveCount(0);
	});

	test('一部が欠ける表示は、欠ける箇所の数と理由を示し、元に戻すと同じ数の「�」が残る', async ({
		page,
	}) => {
		const input = await openGarble(page);
		await input.fill('文字化けのテストです。');
		const card = garbleCard(page, 'utf-8@shift_jis');
		await expect(card).toHaveAttribute('data-restore', 'partial');
		const heading = (await card.getByRole('heading').textContent()) ?? '';
		const lost = Number(/一部が欠けます（(\d+)か所）/.exec(heading)?.[1]);
		expect(lost).toBeGreaterThan(0);
		await expect(card).toContainText(
			'読めなかったデータが「�」に置き換わった箇所は、元に戻せません。',
		);
		await expect(card).toContainText(
			'Windows のアプリでは、「�」の箇所が「・」と表示されます。',
		);

		await card.getByRole('button', { name: /元に戻してみる/ }).click();
		const output = page.getByLabel('候補1', { exact: true });
		// 欠けた箇所は推測で埋めず、「�」のまま示す。読めた部分は元の文章のとおり。
		await expect(output).toHaveValue(/化け/);
		const restored = await output.inputValue();
		expect(restored.match(/\ufffd+/g)?.length).toBe(lost);
		expect(
			new RegExp(
				`^${restored
					.split(/\ufffd+/)
					.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
					.join('.+')}$`,
				'u',
			).test('文字化けのテストです。'),
		).toBe(true);
		await expect(
			page.getByRole('listitem').filter({ hasText: '候補1' }),
		).toContainText(`${lost}か所は復元できません`);
	});

	test('保存する文字コードにない文字は「?」になり、見えない文字の数と一緒に知らせる', async ({
		page,
	}) => {
		const input = await openGarble(page);
		// 😀 と —（U+2014）は、Shift_JIS にも EUC-JP にもない。
		await input.fill('😀メモ—');
		for (const [id, label] of [
			['shift_jis@windows-1252', 'Shift_JIS'],
			['euc-jp@windows-1252', 'EUC-JP'],
		]) {
			const card = garbleCard(page, id);
			await expect(card).toContainText(
				`${label} にない文字が2文字あり、「?」に置き換えました。この文字は元に戻せません。`,
			);
			const value = await card.getByRole('textbox').inputValue();
			expect(value.startsWith('?')).toBe(true);
			expect(value.endsWith('?')).toBe(true);
			expect(value.split('?').length - 1).toBe(2);
			await expect(card).not.toHaveAttribute('data-restore', 'full');
		}
		// UTF-8 はどの文字も表せるので、置き換えはない。
		await expect(garbleCard(page, 'utf-8@windows-1252')).not.toContainText(
			'にない文字',
		);

		// 「こ」「に」「ち」「は」「、」の UTF-8 にある 0x81 は、Windows-1252 では見えない制御文字になる。
		await input.fill('こんにちは、世界');
		const latin = garbleCard(page, 'utf-8@windows-1252');
		await expect(latin).toContainText(
			'目に見えない文字や、画面に表示できない文字が5個含まれています。手で打ち直さず、コピーボタンでコピーしてください。',
		);
		const value = await latin.getByRole('textbox').inputValue();
		expect(value.split('\u0081').length - 1).toBe(5);
	});

	test('コピーボタンで、見えない文字を含めてコピーできる', async ({
		page,
		context,
	}, testInfo) => {
		test.skip(
			testInfo.project.name !== 'chromium',
			'クリップボードの読み取りはデスクトップChromiumだけで確認する',
		);
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		const input = await openGarble(page);
		await input.fill('こんにちは、世界');
		const card = garbleCard(page, 'utf-8@windows-1252');
		const value = await card.getByRole('textbox').inputValue();
		expect(value).toContain('\u0081');
		await card.getByRole('button', { name: /^コピー/ }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe(value);
	});

	test('ゼロ幅の文字・文字の方向を変える文字・制御文字を含む表示にも、見えない文字の注意書きを出す（#1002）', async ({
		page,
	}) => {
		const input = await openGarble(page);
		const note = (count: number) =>
			`目に見えない文字や、画面に表示できない文字が${count}個含まれています。手で打ち直さず、コピーボタンでコピーしてください。`;
		// 「窶ｮ」の Shift_JIS（E2 80 AE）は、UTF-8 では U+202E（文字の方向を右から左に変える文字）だけになる。
		await input.fill('窶ｮ');
		const rlo = garbleCard(page, 'shift_jis@utf-8');
		await expect(rlo.getByRole('textbox')).toHaveValue('\u202e');
		await expect(rlo).toContainText(note(1));
		// 「窶機」（E2 80 8B 40）は、U+200B（ゼロ幅スペース）と「@」になる。
		await input.fill('窶機');
		const zeroWidth = garbleCard(page, 'shift_jis@utf-8');
		await expect(zeroWidth.getByRole('textbox')).toHaveValue('\u200b@');
		await expect(zeroWidth).toContainText(note(1));
		// 入力にある制御文字（ESC）は、そのまま表示に残る。
		await input.fill('\u001b日本語');
		const escaped = garbleCard(page, 'utf-8@shift_jis');
		await expect
			.poll(async () =>
				(await escaped.getByRole('textbox').inputValue()).startsWith('\u001b'),
			)
			.toBe(true);
		await expect(escaped).toContainText(note(1));
		// 改行とタブは数えない。
		await input.fill('日本語\tです\n改行');
		await expect(garbleCard(page, 'utf-8@shift_jis')).not.toContainText(
			'目に見えない文字',
		);
	});

	test('件数が同じまま結果が変わったときも、更新を読み上げで知らせる（#1002）', async ({
		page,
	}) => {
		// 知らせは、入力が止まってから出す。待ち時間は、時計を進めて確かめる。
		await page.clock.install();
		const input = await openGarble(page);
		const cards = page.locator('li[data-pattern]');
		const status = garbleStatus(page);
		const notice = garbleUpdateNotice(page);
		const latin = garbleCard(page, 'utf-8@windows-1252').getByRole('textbox');
		const summary = (count: number) =>
			`${count}通りの文字化けを作りました。文字コードの取り違え方ごとに表示しています。`;
		const UPDATED = '文字化けした文章を更新しました。';
		await expect(notice).toHaveCount(1);
		await expect(notice).toHaveText('');

		// はじめて結果が出たときは、件数の文が変わる。そちらが読み上げられるので、重ねて知らせない。
		await input.fill('こんにちは、世界');
		await expect(cards).toHaveCount(7);
		await expect(status).toHaveText(summary(7));
		await page.clock.runFor(3000);
		await expect(notice).toHaveText('');

		// 件数は同じ7通りのまま、内容（「元に戻せます」の数も）が変わる。件数の文は変わらない。
		await input.fill('日本語');
		await expect(latin).toHaveValue('æ—¥æœ¬èªž');
		await expect(cards).toHaveCount(7);
		await expect(status).toHaveText(summary(7));
		await page.clock.runFor(3000);
		await expect(notice).toHaveText(UPDATED);

		// 続けて変えたときは、同じ知らせでも、いったん空にしてから入れ直す（内容が変わるので読み上げ直される）。
		await notice.evaluate((element) => {
			const history: string[] = [];
			(window as unknown as { noticeHistory: string[] }).noticeHistory =
				history;
			new MutationObserver(() => {
				history.push(element.textContent ?? '');
			}).observe(element, {
				childList: true,
				characterData: true,
				subtree: true,
			});
		});
		await input.fill('日本');
		await expect(latin).toHaveValue('æ—¥æœ¬');
		await expect(status).toHaveText(summary(7));
		await page.clock.runFor(3000);
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(window as unknown as { noticeHistory: string[] }).noticeHistory,
				),
			)
			.toEqual(['', UPDATED]);

		// 出した知らせは、しばらくすると消す。残したままだと、あとからこの場所を読んだ人や、
		// 別のタブから戻った人に、いつのものか分からない知らせが読まれる。
		await page.clock.runFor(10_000);
		await expect(notice).toHaveText('');

		// 消えたあとに結果が変われば、また知らせる。
		await input.fill('日本語');
		await expect(latin).toHaveValue('æ—¥æœ¬èªž');
		await expect(status).toHaveText(summary(7));
		await page.clock.runFor(3000);
		await expect(notice).toHaveText(UPDATED);

		// 件数が変わったときは、件数の文で知らせて、短い知らせは消す。
		// （一部しか作れないときは、件数の文のあとに、残りが作れない理由が続く。#980）
		await input.fill('😀');
		await expect(cards).toHaveCount(2);
		await expect(status).toContainText(summary(2));
		await page.clock.runFor(3000);
		await expect(notice).toHaveText('');

		// 結果がないまま入力だけが変わったときは、知らせない。
		await input.fill('abc');
		await expect(status).toHaveText('文字化けは作れませんでした。');
		await input.fill('abcd');
		await page.clock.runFor(3000);
		await expect(notice).toHaveText('');
	});

	test('知らせは、結果が変わった直後には出さず、ちょうど1秒たってから出す（#1006）', async ({
		page,
	}) => {
		const input = await openGarble(page);
		// 時計を止めて、進めた分だけで待ち時間を確かめる。
		await pauseClock(page);
		const cards = page.locator('li[data-pattern]');
		const status = garbleStatus(page);
		const notice = garbleUpdateNotice(page);
		const latin = garbleCard(page, 'utf-8@windows-1252').getByRole('textbox');
		const summary =
			'7通りの文字化けを作りました。文字コードの取り違え方ごとに表示しています。';
		const UPDATED = '文字化けした文章を更新しました。';
		await input.fill('こんにちは、世界');
		await expect(cards).toHaveCount(7);
		await expect(status).toHaveText(summary);

		// 件数は同じ7通りのまま、内容が変わる。直後と 0.999秒では空で、1秒ちょうどで出る。
		const history = await recordNotice(page, notice);
		await input.fill('日本語');
		await expect(latin).toHaveValue('æ—¥æœ¬èªž');
		await expect(status).toHaveText(summary);
		await expect(notice).toHaveText('');
		await page.clock.runFor(999);
		await expect(notice).toHaveText('');
		await page.clock.runFor(1);
		await expect(notice).toHaveText(UPDATED);
		expect(await history()).toEqual([[UPDATED, 1000]]);

		// 知らせが出ているあいだに変わったときも、いったん空にして、そこから1秒待つ。
		await input.fill('日本');
		await expect(latin).toHaveValue('æ—¥æœ¬');
		await expect(status).toHaveText(summary);
		await expect(notice).toHaveText('');
		await page.clock.runFor(999);
		await expect(notice).toHaveText('');
		await page.clock.runFor(1);
		await expect(notice).toHaveText(UPDATED);
		expect(await history()).toEqual([
			[UPDATED, 1000],
			['', 1000],
			[UPDATED, 2000],
		]);
	});

	test('空・英数字だけ・上限超えでは結果を出さず、理由を表示する', async ({
		page,
	}) => {
		const input = await openGarble(page);
		const cards = page.locator('li[data-pattern]');
		const status = garbleStatus(page);
		await expect(status).toHaveCount(1);
		await expect(status).toHaveText(
			'文章を入力すると、ここに文字化けした表示が出ます。',
		);
		await expect(cards).toHaveCount(0);
		// 空白だけの入力も「空」として扱う。
		await input.fill(' \n　');
		await expect(status).toHaveText(
			'文章を入力すると、ここに文字化けした表示が出ます。',
		);
		await expect(cards).toHaveCount(0);

		await input.fill('Hello, World! 123');
		await expect(
			garblePanel(page).locator('[data-reason="ascii-only"]'),
		).toHaveText(
			'英数字と記号だけの文章は、どの文字コードでも同じデータになるため、文字化けしません。ひらがな・カタカナ・漢字などを含む文章を入力してください。',
		);
		await expect(status).toHaveText('文字化けは作れませんでした。');
		await expect(cards).toHaveCount(0);

		// 上限を1文字でも超えたら変換しない。入力は切り詰めない。
		await input.fill('あ'.repeat(5001));
		const alert = garblePanel(page)
			.getByRole('alert')
			.filter({ hasText: '入力が長すぎます' });
		await expect(alert).toContainText('5,000文字以内');
		await expect(input).toHaveAttribute('aria-invalid', 'true');
		await expect(cards).toHaveCount(0);
		// 上限超えは alert で知らせるので、aria-live の領域は空にする（二重に読ませない）。
		await expect(status).toHaveText('');
		expect((await input.inputValue()).length).toBe(5001);

		// ちょうど上限の長さは変換できる。
		await input.fill('あ'.repeat(5000));
		await expect(cards).toHaveCount(7);
		await expect(status).toContainText('7通りの文字化けを作りました。');
		await expect(alert).toHaveCount(0);
		await expect(input).not.toHaveAttribute('aria-invalid', 'true');
	});

	test('サンプル入力・クリアをキーボードで操作できる', async ({ page }) => {
		const input = await openGarble(page);
		const panel = garblePanel(page);
		await panel.getByRole('button', { name: 'サンプルを入力' }).focus();
		await page.keyboard.press('Enter');
		await expect(input).toHaveValue('こんにちは、世界');
		await expect(page.locator('li[data-pattern]')).toHaveCount(7);
		const clear = panel.getByRole('button', { name: 'クリア' });
		await clear.focus();
		await page.keyboard.press('Enter');
		await expect(input).toHaveValue('');
		await expect(page.locator('li[data-pattern]')).toHaveCount(0);
		// クリアするとボタンが無効になる。フォーカスがページの先頭へ落ちず、入力欄へ移ること。
		await expect(clear).toBeDisabled();
		await expect(input).toBeFocused();
	});

	test('文字化けを作っても外部へのリクエストが発生せず、保存もしない', async ({
		page,
	}) => {
		const external: string[] = [];
		const origin = new URL(page.url()).origin;
		// 利用回数の計測（/api/event）は送られるが、入力と結果を含まないことを確かめる。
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
		const input = await openGarble(page);
		await input.fill('こんにちは、世界');
		await expect(
			garbleCard(page, 'utf-8@shift_jis').getByRole('textbox'),
		).toHaveValue(SJIS_MOJIBAKE);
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
		expect(new URL(page.url()).search).toBe('');
		expect(new URL(page.url()).hash).toBe('');
		// 作成の実行は、既存の tool_run（入力が止まって 500ms 後）として数える。
		// タブのクリックで tool_engage が先に届くので、tool_run が届くまで待ってから調べる。
		const receivedEvents = () =>
			eventBodies.map(
				(body) =>
					JSON.parse(body) as {
						event: string;
						props: Record<string, unknown>;
					},
			);
		await expect
			.poll(() => receivedEvents().some((item) => item.event === 'tool_run'))
			.toBe(true);
		const events = receivedEvents();
		// 送るのは既存の2種類だけで、項目も既存のまま（新しいイベント・項目を足していない）。
		expect([...new Set(events.map((item) => item.event))].sort()).toEqual([
			'tool_engage',
			'tool_run',
		]);
		for (const item of events) {
			expect(Object.keys(item).sort()).toEqual([
				'event',
				'props',
				'sessionId',
				'timestamp',
				'webdriver',
			]);
			expect(item.props).toEqual(
				item.event === 'tool_run'
					? {
							tool: 'mojibake',
							source: 'debounced-input',
							dedupeKey: expect.any(String),
						}
					: { tool: 'mojibake' },
			);
		}
		for (const body of eventBodies) {
			expect(body).not.toContain('縺');
			expect(body).not.toContain('こんにちは');
			expect(body).not.toContain('世界');
			expect(body).not.toContain('\\u3053');
			expect(body).not.toContain('\\u7e3a');
			expect(body).not.toContain(encodeURIComponent('こ'));
			expect(body).not.toContain(encodeURIComponent('縺'));
		}
	});

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`文字化けを作った状態と、作れない理由を表示した状態で A/AA 違反がない（${colorScheme}）`, async ({
			page,
		}) => {
			await page.emulateMedia({ colorScheme });
			const input = await openGarble(page);
			// 「元に戻せます」「一部が欠けます」「元に戻せません」と注意書きがそろう文章と、英数字だけの入力。
			for (const [text, ready] of [
				['文字化けのテストです。', garbleCard(page, 'utf-8@shift_jis')],
				[
					'Hello, World! 123',
					garblePanel(page).locator('[data-reason="ascii-only"]'),
				],
			] as const) {
				await input.fill(text);
				await expect(ready).toBeVisible();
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

	test('PC・スマホで、作成の結果と早見表がページを横にはみ出させない', async ({
		page,
	}) => {
		const input = await openGarble(page);
		await input.fill('文字化けのテストです。'.repeat(40));
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			await expect(
				garbleCard(page, 'utf-8@shift_jis').getByRole('textbox'),
			).toBeVisible();
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
		}

		// 早見表は、どちらの幅でも表として読み上げられ、ページも表の枠も横にはみ出さない。
		// スマホ幅では行ごとの縦並びになり、「元に戻せるか」まで横スクロールなしで読める。
		const table = page.getByRole('table', {
			name: '文字化けの見た目ごとの原因と、元に戻せるか',
		});
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			await expect(table.getByRole('columnheader')).toHaveCount(3);
			await expect(table.getByRole('rowheader')).toHaveCount(12);
			await expect(table.getByRole('row')).toHaveCount(13);
			await expect(table.getByRole('cell')).toHaveCount(24);
			const verdicts = table.locator('[data-verdict]');
			await expect(verdicts).toHaveCount(12);
			for (const verdict of await verdicts.all()) {
				await verdict.scrollIntoViewIfNeeded();
				await expect(verdict).toBeVisible();
				const box = await verdict.boundingBox();
				expect(box).not.toBeNull();
				expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
				expect((box?.x ?? 0) + (box?.width ?? width)).toBeLessThanOrEqual(
					width,
				);
			}
			expect(
				await table.evaluate((el) => {
					const frame = el.parentElement;
					return frame !== null && frame.scrollWidth <= frame.clientWidth;
				}),
			).toBe(true);
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
		}
	});
});

// 一部の組み合わせしか作れないときに、件数の文のあとへ続ける説明（#980）。
function garbleSummaryText(count: number): string {
	return `${count}通りの文字化けを作りました。文字コードの取り違え方ごとに表示しています。`;
}
const GARBLE_SKIPPED_REASON =
	'保存すると、どの文字も英数字か記号（表せない文字は「?」）になり、読み違えても文字化けしないためです。';
const GARBLE_SKIPPED_BOTH = `残りの5通り（Shift_JIS・EUC-JP で保存する場合）は作れません。${GARBLE_SKIPPED_REASON}`;
const GARBLE_SKIPPED_SJIS = `残りの2通り（Shift_JIS で保存する場合）は作れません。${GARBLE_SKIPPED_REASON}`;

test.describe('文字化け変換: 保存のしかたが特別な文字と、作れない組み合わせ（#980）', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('mojibake').goto();
	});

	test('「¥」「〜」は「?」にならず、元に戻すと別の文字になることを知らせる', async ({
		page,
	}) => {
		// 「料金は¥100〜¥200です」。見た目が似た文字があるので、コードポイントで書く（¥ は U+00A5、〜 は U+301C）。
		const source = '料金は\u00a5100\u301c\u00a5200です';
		// 元に戻すと、「¥」は「\」（U+005C）、「〜」は「～」（U+FF5E）になる。
		const readBack = '料金は\\100\uff5e\\200です';
		// Shift_JIS で保存したバイト列（¥ は 5C、〜 は 81 60。ほかは文字コード表から書き起こした固定値）を、
		// ブラウザ自身の TextDecoder で読んだ結果を期待値にする。
		const expected = await page.evaluate(() => {
			const sjis = Uint8Array.from([
				0x97, 0xbf, 0x8b, 0xe0, 0x82, 0xcd, 0x5c, 0x31, 0x30, 0x30, 0x81, 0x60,
				0x5c, 0x32, 0x30, 0x30, 0x82, 0xc5, 0x82, 0xb7,
			]);
			return {
				asShiftJis: new TextDecoder('shift_jis').decode(sjis),
				asWindows1252: new TextDecoder('windows-1252').decode(sjis),
			};
		});
		expect(expected.asShiftJis).toBe(readBack);

		const input = await openGarble(page);
		await input.fill(source);
		await expect(page.locator('li[data-pattern]')).toHaveCount(7);
		// 7通りすべて作れたときの件数の文は、いままでと同じ。
		await expect(garbleStatus(page)).toHaveText(garbleSummaryText(7));

		const card = garbleCard(page, 'shift_jis@windows-1252');
		const output = card.getByRole('textbox');
		await expect(output).toHaveValue(expected.asWindows1252);
		// 「?」に置き換えず、「保存する文字コードにない文字」にも数えない。
		expect(await output.inputValue()).not.toContain('?');
		await expect(card).not.toContainText('にない文字');
		// 「元に戻せます」とは表示せず、どの文字がどの文字になるかを知らせる。
		await expect(card.getByRole('heading')).toContainText(
			'一部が別の文字になります',
		);
		await expect(card.getByRole('heading')).not.toContainText('元に戻せます');
		await expect(card).not.toHaveAttribute('data-restore', 'full');
		await expect(card).toContainText(
			'Shift_JIS で保存すると、「\u00a5」（U+00A5）は「\\」（U+005C）、「\u301c」（U+301C）は「\uff5e」（U+FF5E）と同じデータになります。元に戻しても、元の文字にはなりません。',
		);
		// EUC-JP で保存した結果にも、同じ注意書きが出る。
		await expect(garbleCard(page, 'euc-jp@windows-1252')).toContainText(
			'EUC-JP で保存すると、「\u00a5」（U+00A5）は「\\」（U+005C）、「\u301c」（U+301C）は「\uff5e」（U+FF5E）と同じデータになります。元に戻しても、元の文字にはなりません。',
		);
		// UTF-8 はどの文字もそのまま保存できるので、この注意書きは出ない。
		for (const id of ['utf-8@shift_jis', 'utf-8@windows-1252']) {
			await expect(garbleCard(page, id)).not.toContainText(
				'と同じデータになります',
			);
		}

		// 「元に戻してみる」は出す。戻した結果は、対象の文字だけが別の文字になった文章。
		await card.getByRole('button', { name: /元に戻してみる/ }).click();
		const restorePanel = page.getByRole('tabpanel', {
			name: '文字化けを元に戻す',
		});
		await expect(page.getByLabel('文字化けしたテキスト')).toHaveValue(
			expected.asWindows1252,
		);
		const candidates = () =>
			restorePanel
				.getByLabel(/^候補\d$/)
				.evaluateAll((outputs) =>
					outputs.map((item) => (item as HTMLTextAreaElement).value),
				);
		await expect.poll(candidates).toContain(readBack);
		expect(await candidates()).not.toContain(source);
	});

	test('一部の組み合わせしか作れないときは、件数の文のあとに、残りが作れない理由を出す', async ({
		page,
	}) => {
		const input = await openGarble(page);
		const cards = page.locator('li[data-pattern]');
		const status = garbleStatus(page);
		await expect(status).toHaveCount(1);

		// ハングルは Shift_JIS にも EUC-JP にもない。保存すると「?」だけになるので、UTF-8 の2通りだけを出す。
		await input.fill('한국어');
		await expect(cards).toHaveCount(2);
		await expect(status).toHaveText(
			`${garbleSummaryText(2)}${GARBLE_SKIPPED_BOTH}`,
		);

		// 「é」は EUC-JP では保存できるが、Shift_JIS にはない。
		await input.fill('café');
		await expect(cards).toHaveCount(5);
		expect(
			await cards.evaluateAll((items) =>
				items.map((item) => item.getAttribute('data-pattern')),
			),
		).toEqual([
			'utf-8@shift_jis',
			'utf-8@windows-1252',
			'euc-jp@windows-1252',
			'euc-jp@shift_jis',
			'euc-jp@utf-8',
		]);
		await expect(status).toHaveText(
			`${garbleSummaryText(5)}${GARBLE_SKIPPED_SJIS}`,
		);

		// 「¥」（U+00A5）は「\」と同じ 5C で保存するので、「¥100」は英数字と記号だけのデータになる。
		await input.fill('\u00a5100');
		await expect(cards).toHaveCount(2);
		await expect(status).toHaveText(
			`${garbleSummaryText(2)}${GARBLE_SKIPPED_BOTH}`,
		);

		// 7通りすべて作れたときは、件数の文だけ（いままでと同じ）。
		await input.fill('こんにちは');
		await expect(cards).toHaveCount(7);
		await expect(status).toHaveText(garbleSummaryText(7));
	});
});

// 早見表の「戻せない」「文字化けではない」の行を貼ったときに表示される理由。
const SYMPTOM_REASONS: Record<string, string> = {
	'legacy-as-utf8': 'has-replacement',
	'question-marks': 'has-question-marks',
	'replacement-garbled': 'replacement-garbled',
	tofu: 'no-pattern',
	'url-encoded': 'ascii-only',
	'unicode-escape': 'ascii-only',
};

test.describe('文字化け変換: 見た目・原因・元に戻せるかの早見表（#965）', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('mojibake').goto();
	});

	test('早見表は静的なHTMLに含まれ、全行と案内先のリンクを表示する', async ({
		page,
	}) => {
		// JavaScript を実行する前の HTML に、表の全行と例が入っている。
		const html = await (await page.request.get('/mojibake/')).text();
		expect(html).toContain('data-testid="mojibake-symptoms-table"');
		for (const row of MOJIBAKE_SYMPTOMS) {
			expect(html).toContain(`data-symptom="${row.id}"`);
			for (const example of row.examples) {
				expect(html).toContain(`>${example}</code>`);
			}
		}

		await expect(
			page.getByRole('heading', {
				level: 2,
				name: '文字化けの見た目・原因・元に戻せるかの早見表',
			}),
		).toBeVisible();
		const table = page.getByTestId('mojibake-symptoms-table');
		const rows = table.locator('tbody tr');
		await expect(rows).toHaveCount(12);
		expect(
			await rows.evaluateAll((items) =>
				items.map((item) => item.getAttribute('data-symptom')),
			),
		).toEqual([
			'utf8-as-sjis',
			'utf8-as-latin',
			'sjis-as-latin',
			'eucjp-as-latin',
			'eucjp-as-sjis',
			'jis-escape-lost',
			'legacy-as-utf8',
			'question-marks',
			'replacement-garbled',
			'tofu',
			'url-encoded',
			'unicode-escape',
		]);
		for (const row of MOJIBAKE_SYMPTOMS) {
			const tr = table.locator(`tr[data-symptom="${row.id}"]`);
			await expect(tr.locator('[data-example]')).toHaveText([...row.examples]);
			await expect(tr).toContainText(row.cause);
			await expect(tr.locator('[data-verdict]')).toHaveText(row.verdict);
		}
		for (const [id, href, name] of [
			['legacy-as-utf8', '/csv-fixer/', 'CSV文字化け修復'],
			['url-encoded', '/url-encoder/', 'URLエンコード/デコード'],
			['unicode-escape', '/unicode-converter/', 'ユニコード変換'],
		]) {
			await expect(
				table.locator(`tr[data-symptom="${id}"]`).getByRole('link', { name }),
			).toHaveAttribute('href', href);
		}
	});

	test('「戻せる」の例をそのまま貼ると、表に書いた元の文章が最上位の候補になる', async ({
		page,
	}) => {
		const table = page.getByTestId('mojibake-symptoms-table');
		const input = page.getByLabel('文字化けしたテキスト');
		const restorable = MOJIBAKE_SYMPTOMS.filter(
			(row) => row.kind === 'restorable',
		);
		expect(restorable.map((row) => row.id)).toEqual([
			'utf8-as-sjis',
			'utf8-as-latin',
			'sjis-as-latin',
			'eucjp-as-latin',
			'eucjp-as-sjis',
			'jis-escape-lost',
		]);
		for (const row of restorable) {
			// ページに表示されている例の文字列を、そのまま入力する。
			const tr = table.locator(`tr[data-symptom="${row.id}"]`);
			const example = (await tr.locator('[data-example]').textContent()) ?? '';
			expect(example).not.toBe('');
			await expect(tr).toContainText(`例の元の文章: ${row.original}`);
			await input.fill(example);
			await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
				row.original ?? '',
			);
			await expect(
				page.getByRole('listitem').filter({ hasText: '候補1' }),
			).toContainText('欠けなし');
		}
	});

	test('「戻せない」「文字化けではない」の例を貼ると、候補は出ず、理由が表示される', async ({
		page,
	}) => {
		const table = page.getByTestId('mojibake-symptoms-table');
		const input = page.getByLabel('文字化けしたテキスト');
		const panel = page.getByRole('tabpanel', { name: '文字化けを元に戻す' });
		const others = MOJIBAKE_SYMPTOMS.filter((row) => row.kind !== 'restorable');
		expect(others.map((row) => row.id)).toEqual(Object.keys(SYMPTOM_REASONS));
		for (const row of others) {
			const examples = await table
				.locator(`tr[data-symptom="${row.id}"] [data-example]`)
				.allTextContents();
			expect(examples).toEqual([...row.examples]);
			for (const example of examples) {
				await input.fill(example);
				await expect(
					page.getByText('復元の候補は見つかりませんでした。'),
				).toBeVisible();
				await expect(page.getByLabel('候補1', { exact: true })).toHaveCount(0);
				const reasons = panel.locator('[data-reason]');
				await expect(reasons).toHaveCount(1);
				await expect(reasons).toHaveAttribute(
					'data-reason',
					SYMPTOM_REASONS[row.id],
				);
				await expect(reasons).not.toBeEmpty();
				await input.fill('');
				await expect(reasons).toHaveCount(0);
			}
		}
	});

	test('「鐃緒申」「ï¿½」のような跡は、候補を出さずに元に戻せない理由を表示する', async ({
		page,
	}) => {
		const input = page.getByLabel('文字化けしたテキスト');
		for (const text of ['鐃緒申鐃緒申', 'ï¿½ï¿½', 'ｿｽｿｽ', '・ｿｽ・ｿｽ']) {
			await input.fill(text);
			await expect(
				page.locator('[data-reason="replacement-garbled"]'),
			).toContainText(
				'その部分の元のデータは残っていないため、復元できません。',
			);
			await expect(page.getByLabel('候補1', { exact: true })).toHaveCount(0);
			await input.fill('');
		}
	});

	test('跡と JIS の並びがまじる入力では、JIS の部分を戻した候補と、元に戻せない理由の両方を表示する', async ({
		page,
	}) => {
		const input = page.getByLabel('文字化けしたテキスト');
		for (const [text, restored] of [
			['$B$3$s$K$A$O(B ï¿½', 'こんにちは ï¿½'],
			['$B$3$s$K$A$O(B 鐃緒申', 'こんにちは 鐃緒申'],
		]) {
			await input.fill(text);
			await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
				restored,
			);
			// 跡を別の文字として読み直しただけの候補は出さない。
			await expect(page.getByLabel('候補2', { exact: true })).toHaveCount(0);
			await expect(
				page.locator('[data-reason="replacement-garbled"]'),
			).toContainText(
				'その部分の元のデータは残っていないため、復元できません。',
			);
			await input.fill('');
		}
	});

	test('ふつうの文字化けの一部が跡と同じ並びなら、ほかの箇所が欠けていても、選び直しの案内を表示する', async ({
		page,
	}) => {
		// 「各種申請書の提出について」を EUC-JP で保存して Windows-1252 として読んだ表示から、
		// 末尾の1文字を選び損ねた貼り付け。「ï¿½」は「種申」（BCEF BFBD）の一部で、「�」の跡ではない。
		// A0〜FF のバイトは、Windows-1252 でも Unicode でも同じ番号の文字になる。
		const text = String.fromCharCode(
			...[
				0xb3, 0xc6, 0xbc, 0xef, 0xbf, 0xbd, 0xc0, 0xc1, 0xbd, 0xf1, 0xa4, 0xce,
				0xc4, 0xf3, 0xbd, 0xd0, 0xa4, 0xcb, 0xa4, 0xc4, 0xa4, 0xa4, 0xa4,
			],
		);
		expect(text).toContain('ï¿½');
		await page.getByLabel('文字化けしたテキスト').fill(text);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'各種申請書の提出につい\ufffd',
		);
		await expect(
			page.getByRole('listitem').filter({ hasText: '候補1' }),
		).toContainText('1か所は復元できません');
		await expect(page.locator('[data-reason="partial-loss"]')).toContainText(
			'文字化けしている範囲を選び直して、コピーし直してください。',
		);
		await expect(
			page.locator('[data-reason="replacement-garbled"]'),
		).toHaveCount(0);
	});

	test('文字化けしていない文章に「ｿｽｿｽ」が付いた入力では、候補が出ても、跡の説明を表示する', async ({
		page,
	}) => {
		// 「ｿｽｿｽ」は EUC-JP として読むと「申申」になるので、欠けのある候補が出る。
		// 前後の文字とつながった読み方ではないため、「選び直してください」ではなく跡の説明を出す。
		await page.getByLabel('文字化けしたテキスト').fill('可能です。ｿｽｿｽ');
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			/申申$/,
		);
		await expect(
			page.locator('[data-reason="replacement-garbled"]'),
		).toContainText('その部分の元のデータは残っていないため、復元できません。');
		await expect(page.locator('[data-reason="partial-loss"]')).toHaveCount(0);
	});

	test('文字化けしていない文章に跡がまじり、候補が出ない入力でも、跡の説明だけを表示する', async ({
		page,
	}) => {
		// 候補が1件も出ないときも、「文字化けのパターンが見つかりません」ではなく、跡の説明を出す
		// （PR #974 の独立レビュー F7。unit は Node、ここはブラウザの TextDecoder で確かめる）。
		const input = page.getByLabel('文字化けしたテキスト');
		for (const text of [
			'こんにちは鐃緒申',
			'テストï¿½です',
			'日本語の文ｿｽｿｽ',
		]) {
			await input.fill(text);
			await expect(
				page.locator('[data-reason="replacement-garbled"]'),
			).toContainText(
				'その部分の元のデータは残っていないため、復元できません。',
			);
			await expect(page.locator('[data-reason]')).toHaveCount(1);
			await expect(page.getByLabel('候補1', { exact: true })).toHaveCount(0);
			await input.fill('');
		}
	});

	test('「�」を Shift_JIS として読んだ「�ｽ�ｽ」「・ｽ・ｽ」は、誤った候補を出さずに、元に戻せない理由を表示する（#1002）', async ({
		page,
	}) => {
		// ブラウザ自身の TextDecoder で、「�」2つの UTF-8（EF BF BD ×2）を Shift_JIS として読んだ表示。
		const shown = await page.evaluate(() =>
			new TextDecoder('shift_jis').decode(
				new TextEncoder().encode('\ufffd\ufffd'),
			),
		);
		expect(shown).toBe('\ufffdｽ\ufffdｽ');
		const input = page.getByLabel('文字化けしたテキスト');
		// 「・ｽ・ｽ」は、Windows の表示（読めない2バイトを「・」にする）。
		for (const text of [shown, '・ｽ・ｽ', `ID: ${shown} (1)`]) {
			await input.fill(text);
			await expect(
				page.locator('[data-reason="replacement-garbled"]'),
			).toContainText(
				'その部分の元のデータは残っていないため、復元できません。',
			);
			await expect(page.locator('[data-reason]')).toHaveCount(1);
			await expect(page.getByLabel('候補1', { exact: true })).toHaveCount(0);
			await expect(
				page.getByText('復元の候補は見つかりませんでした。'),
			).toBeVisible();
			await input.fill('');
		}
		// ふつうの文字化けにまじった「�ｽ�ｽ」は、読める部分を戻す（全角の「］」を Shift_JIS として読んだ表示でもある）。
		const mojibake = await page.evaluate(() =>
			new TextDecoder('shift_jis').decode(
				new TextEncoder().encode('こんにちは］］'),
			),
		);
		expect(mojibake).toContain(shown);
		await input.fill(mojibake);
		await expect(page.getByLabel('候補1', { exact: true })).toHaveValue(
			'こんにちは\ufffd',
		);
		await expect(
			page.locator('[data-reason="replacement-garbled"]'),
		).toHaveCount(0);
	});

	test('跡と「???」がまじる入力では、両方の理由を表示する（#1002）', async ({
		page,
	}) => {
		const input = page.getByLabel('文字化けしたテキスト');
		for (const text of ['??? ï¿½', '??? 鐃緒申']) {
			await input.fill(text);
			await expect(
				page.locator('[data-reason="replacement-garbled"]'),
			).toContainText(
				'その部分の元のデータは残っていないため、復元できません。',
			);
			await expect(
				page.locator('[data-reason="has-question-marks"]'),
			).toContainText(
				'保存や送信の時点で元のデータが失われているため、復元できません。',
			);
			await expect(page.locator('[data-reason]')).toHaveCount(2);
			await expect(page.getByLabel('候補1', { exact: true })).toHaveCount(0);
			await input.fill('');
		}
	});
});

/** 「元に戻す」の件数の文（読み上げの対象）。 */
function restoreStatus(page: Page): Locator {
	return page
		.getByRole('tabpanel', { name: '文字化けを元に戻す', includeHidden: true })
		.locator('[aria-live="polite"]');
}

/** 件数の文が変わらないまま候補や理由が変わったことを、読み上げに知らせる領域（画面には表示しない）。 */
function restoreUpdateNotice(page: Page): Locator {
	return page
		.getByRole('tabpanel', { name: '文字化けを元に戻す', includeHidden: true })
		.getByRole('status', { includeHidden: true });
}

/**
 * ページの時計を止める。止めているあいだは `page.clock.runFor` で進めた分だけ時間がたつので、
 * 知らせを出すまでの待ち時間を、1ミリ秒の単位で確かめられる。
 * ページが操作できるようになってから呼ぶ（止めた時計では、部品の読み込みが始まらない）。
 */
async function pauseClock(page: Page): Promise<void> {
	const start = new Date('2026-01-01T00:00:00Z');
	await page.clock.install({ time: start });
	await page.clock.pauseAt(new Date(start.getTime() + 60_000));
}

/**
 * 知らせの領域の内容が変わるたびに、内容と、そのときのページの時計を記録しはじめる。
 * 返す関数は、記録を「内容と、記録を始めてからの経過ミリ秒」の並びで返す。
 */
async function recordNotice(
	page: Page,
	notice: Locator,
): Promise<() => Promise<[string, number][]>> {
	const startedAt = await notice.evaluate((element) => {
		const log: [string, number][] = [];
		(window as unknown as { noticeLog: [string, number][] }).noticeLog = log;
		new MutationObserver(() => {
			log.push([element.textContent ?? '', Date.now()]);
		}).observe(element, {
			childList: true,
			characterData: true,
			subtree: true,
		});
		return Date.now();
	});
	return async () => {
		const log = await page.evaluate(
			() => (window as unknown as { noticeLog: [string, number][] }).noticeLog,
		);
		return log.map(([text, at]) => [text, at - startedAt]);
	};
}

test.describe('文字化け変換: 「元に戻す」の結果が変わったことを、読み上げで知らせる（#1003）', () => {
	// 「こん」「こんに」「こんにち」「こんにちは」「東京」を UTF-8 で保存し、Shift_JIS として読んだ表示。どれも候補は1件。
	const KON = '縺薙ｓ';
	const KONNI = '縺薙ｓ縺ｫ';
	const KONNICHI = '縺薙ｓ縺ｫ縺｡';
	const KONNICHIWA = '縺薙ｓ縺ｫ縺｡縺ｯ';
	const TOKYO = '譚ｱ莠ｬ';
	// 「リスト」の文字化けの、最後の文字が欠けたもの。候補は「リス�」の1件で、理由が出る。
	const LIST_CUT = '繝ｪ繧ｹ繝・';
	const UPDATED = '復元の候補を更新しました。';
	const NOT_FOUND = '復元の候補は見つかりませんでした。';
	const found = (count: number) =>
		`復元の候補が${count}件見つかりました。日本語として自然な順に並べています。`;

	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('mojibake').goto();
	});

	test('件数が同じまま候補が変わると、直後には出さず、ちょうど1秒たってから知らせる', async ({
		page,
	}) => {
		await pauseClock(page);
		const input = page.getByLabel('文字化けしたテキスト');
		const first = page.getByLabel('候補1', { exact: true });
		const status = restoreStatus(page);
		const notice = restoreUpdateNotice(page);
		await expect(notice).toHaveCount(1);
		await expect(notice).toHaveText('');

		// はじめて候補が出たときは、件数の文が変わる。そちらが読み上げられるので、重ねて知らせない。
		await input.fill(KONNICHIWA);
		await expect(first).toHaveValue('こんにちは');
		await expect(status).toHaveText(found(1));
		await page.clock.runFor(3000);
		await expect(notice).toHaveText('');

		// 件数は1件のまま、候補の内容と理由が変わる。件数の文は変わらない。
		const history = await recordNotice(page, notice);
		await input.fill(LIST_CUT);
		await expect(first).toHaveValue('リス\ufffd');
		await expect(page.locator('[data-reason="has-middle-dot"]')).toBeVisible();
		await expect(status).toHaveText(found(1));
		await expect(notice).toHaveText('');
		await page.clock.runFor(999);
		await expect(notice).toHaveText('');
		await page.clock.runFor(1);
		await expect(notice).toHaveText(UPDATED);
		expect(await history()).toEqual([[UPDATED, 1000]]);

		// 知らせが出ているあいだに変わると、いったん空にしてから、1秒後に入れ直す（内容が変わるので読み上げ直される）。
		await input.fill(TOKYO);
		await expect(first).toHaveValue('東京');
		await expect(status).toHaveText(found(1));
		await expect(notice).toHaveText('');
		await page.clock.runFor(999);
		await expect(notice).toHaveText('');
		await page.clock.runFor(1);
		await expect(notice).toHaveText(UPDATED);
		expect(await history()).toEqual([
			[UPDATED, 1000],
			['', 1000],
			[UPDATED, 2000],
		]);
	});

	test('続けて変わるあいだは知らせず、入力が止まってから1回だけ知らせる', async ({
		page,
	}) => {
		await pauseClock(page);
		const input = page.getByLabel('文字化けしたテキスト');
		const first = page.getByLabel('候補1', { exact: true });
		const status = restoreStatus(page);
		const notice = restoreUpdateNotice(page);
		await input.fill(KON);
		await expect(first).toHaveValue('こん');
		await expect(status).toHaveText(found(1));

		// 0.6秒おきに3回変える。どの変化からも、次の変化まで1秒たっていない。
		const history = await recordNotice(page, notice);
		await input.fill(KONNI);
		await expect(first).toHaveValue('こんに');
		await page.clock.runFor(600);
		await input.fill(KONNICHI);
		await expect(first).toHaveValue('こんにち');
		await page.clock.runFor(600);
		await input.fill(KONNICHIWA);
		await expect(first).toHaveValue('こんにちは');
		await expect(status).toHaveText(found(1));
		// 最後の変化（1.2秒の時点）から 0.999秒。最初の変化からは 2.199秒たっている。
		await page.clock.runFor(999);
		await expect(notice).toHaveText('');
		expect(await history()).toEqual([]);
		await page.clock.runFor(1);
		await expect(notice).toHaveText(UPDATED);
		expect(await history()).toEqual([[UPDATED, 2200]]);
	});

	test('理由だけが変わったときは知らせ、結果が同じときと、件数の文が変わったときは知らせない', async ({
		page,
	}) => {
		await pauseClock(page);
		const input = page.getByLabel('文字化けしたテキスト');
		const status = restoreStatus(page);
		const notice = restoreUpdateNotice(page);
		const reasons = page.locator('[data-reason]');
		await expect(notice).toHaveCount(1);

		// 候補が出ない入力。案内の文から「見つかりませんでした」に変わるので、重ねて知らせない。
		await input.fill('abc');
		await expect(status).toHaveText(NOT_FOUND);
		await expect(reasons).toHaveCount(1);
		await expect(page.locator('[data-reason="ascii-only"]')).toBeVisible();
		await page.clock.runFor(3000);
		await expect(notice).toHaveText('');

		// 入力が変わっても、候補も理由も同じなら、知らせない。
		await input.fill('abcd');
		await expect(input).toHaveValue('abcd');
		await expect(page.locator('[data-reason="ascii-only"]')).toBeVisible();
		await page.clock.runFor(3000);
		await expect(notice).toHaveText('');

		// 候補は0件のまま、下に出る理由だけが変わる。件数の文は変わらない。
		await input.fill('こんにちは');
		await expect(page.locator('[data-reason="no-pattern"]')).toBeVisible();
		await expect(reasons).toHaveCount(1);
		await expect(status).toHaveText(NOT_FOUND);
		await page.clock.runFor(999);
		await expect(notice).toHaveText('');
		await page.clock.runFor(1);
		await expect(notice).toHaveText(UPDATED);

		// 件数の文が変わったとき（0件 → 1件）は、その文が読み上げられるので、出ていた知らせを消して、重ねて知らせない。
		await input.fill(KONNICHIWA);
		await expect(status).toHaveText(found(1));
		await expect(notice).toHaveText('');
		await page.clock.runFor(3000);
		await expect(notice).toHaveText('');

		// 入力を消したとき（案内の文に戻る）も、知らせない。
		await input.fill('');
		await expect(status).toHaveText(
			'テキストを貼り付けると、ここに候補が表示されます。',
		);
		await page.clock.runFor(3000);
		await expect(notice).toHaveText('');
	});

	test('出した知らせは、しばらくすると消える。別のタブを開いているあいだも消え、戻っても残っていない', async ({
		page,
	}) => {
		await pauseClock(page);
		const input = page.getByLabel('文字化けしたテキスト');
		const first = page.getByLabel('候補1', { exact: true });
		const notice = restoreUpdateNotice(page);
		await input.fill(KONNICHIWA);
		await expect(first).toHaveValue('こんにちは');
		await input.fill(TOKYO);
		await expect(first).toHaveValue('東京');
		await page.clock.runFor(1000);
		await expect(notice).toHaveText(UPDATED);

		// 出してから5秒では残り、10秒では消えている。
		await page.clock.runFor(5000);
		await expect(notice).toHaveText(UPDATED);
		await page.clock.runFor(5000);
		await expect(notice).toHaveText('');

		// 知らせが出ているあいだに「文字化けを作る」タブへ移る。パネルは隠れるだけで、残っている。
		await input.fill(KONNICHIWA);
		await expect(first).toHaveValue('こんにちは');
		await page.clock.runFor(1000);
		await expect(notice).toHaveText(UPDATED);
		await page.getByRole('tab', { name: '文字化けを作る' }).click();
		await expect(input).toBeHidden();
		await expect(notice).toHaveText(UPDATED);
		// 隠れているあいだも、時間がたてば消える。戻ったときに、古い知らせは残っていない。
		await page.clock.runFor(10_000);
		await expect(notice).toHaveText('');
		await page.getByRole('tab', { name: '文字化けを元に戻す' }).click();
		await expect(input).toBeVisible();
		await expect(first).toHaveValue('こんにちは');
		await expect(notice).toHaveText('');
	});

	test('知らせは画面に表示せず、出ても候補の位置は変わらない。「作る」タブの知らせとは別に動く', async ({
		page,
	}) => {
		await pauseClock(page);
		const input = page.getByLabel('文字化けしたテキスト');
		const first = page.getByLabel('候補1', { exact: true });
		const status = restoreStatus(page);
		const notice = restoreUpdateNotice(page);
		await input.fill(KONNICHIWA);
		await expect(first).toHaveValue('こんにちは');
		await input.fill(TOKYO);
		await expect(first).toHaveValue('東京');
		const before = {
			status: await status.boundingBox(),
			first: await first.boundingBox(),
		};
		await page.clock.runFor(1000);
		await expect(notice).toHaveText(UPDATED);
		expect({
			status: await status.boundingBox(),
			first: await first.boundingBox(),
		}).toEqual(before);
		// 読み上げ専用。画面には 1px 四方に切り取られて、見えない。
		const box = await notice.boundingBox();
		expect(box?.width).toBeLessThanOrEqual(1);
		expect(box?.height).toBeLessThanOrEqual(1);
		await expect(notice).toHaveCSS('position', 'absolute');
		await expect(notice).toHaveCSS('overflow', 'hidden');
		// 「作る」タブの知らせは、「元に戻す」の結果が変わっても出ない。
		await expect(
			page
				.getByRole('tabpanel', { name: '文字化けを作る', includeHidden: true })
				.getByRole('status', { includeHidden: true }),
		).toHaveText('');
	});
});

test.describe('文字化け変換: よくある質問（#1040）', () => {
	test('「文字化けを作る」の4つの表示を説明し、構造化データと同じ文になっている', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mojibake').goto();
		const faq = page.getByRole('region', { name: 'よくある質問' });
		const answer = faq
			.locator('dd')
			.filter({ hasText: '取り違え方と文章によります。' });
		await expect(answer).toHaveCount(1);
		for (const label of [
			'「元に戻せます」',
			'「一部が別の文字になります」',
			'「一部が欠けます」',
			'「元に戻せません」',
		]) {
			await expect(answer).toContainText(label);
		}
		await expect(answer).toContainText(
			'「一部が別の文字になります」は、「¥」「〜」などが、保存するときに似た別の文字に置き換わる場合の表示です。',
		);
		await expect(answer).toContainText(
			'戻したい場合は「元に戻せます」の表示を使ってください。',
		);

		const visibleAnswers = (await faq.locator('dd').allTextContents()).map(
			(text) => text.trim(),
		);
		expect(visibleAnswers.length).toBeGreaterThan(0);
		const structuredAnswers = await page
			.locator('script[type="application/ld+json"]')
			.evaluateAll((scripts) => {
				type SchemaNode = {
					'@type': string;
					mainEntity?: { acceptedAnswer: { text: string } }[];
				};
				return scripts.flatMap((script) => {
					const data = JSON.parse(script.textContent ?? '{}') as {
						'@graph'?: SchemaNode[];
					};
					return (data['@graph'] ?? [])
						.filter((node) => node['@type'] === 'FAQPage')
						.flatMap((node) =>
							(node.mainEntity ?? []).map((item) => item.acceptedAnswer.text),
						);
				});
			});
		expect(structuredAnswers).toEqual(visibleAnswers);
	});
});
