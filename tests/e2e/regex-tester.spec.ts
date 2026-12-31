import { expect, test } from './fixtures/base';

test.describe('Regex Tester Tool', () => {
	test('テスト文字列と置換結果を可視ラベルで取得できる（#634）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('regex-tester').goto();
		const input = page.getByLabel('テスト文字列', { exact: true });
		await expect(input).toHaveRole('textbox');
		await input.fill('郵便番号: 100-0001');
		await page.getByText('テスト文字列', { exact: true }).click();
		await expect(input).toBeFocused();

		await page.getByLabel('置換モードを有効にする').click();
		await page.getByPlaceholder('***-**** または $1 など').fill('***-****');
		const output = page.getByLabel('置換結果', { exact: true });
		await expect(output).toHaveRole('textbox');
		await expect(output).toHaveValue('郵便番号: ***-****');
		await expect(output).toHaveAttribute('readonly', '');
		await page.getByText('置換結果', { exact: true }).click();
		await expect(output).toBeFocused();
	});

	test('零幅一致の件数と位置がUnicodeフラグに従う（#621）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('regex-tester').goto();
		await page.locator('input').first().fill('(?:)');
		await page.locator('input').nth(1).fill('g');
		await page.locator('#regex-test-string-textarea').fill('😀');
		await expect(page.locator('.text-4xl.font-bold')).toHaveText('3');
		await expect(page.getByText(/^Index: \d+$/)).toHaveText([
			'Index: 0',
			'Index: 1',
			'Index: 2',
		]);
		for (const flags of ['gu', 'gv']) {
			await page.locator('input').nth(1).fill(flags);
			await expect(page.locator('.text-4xl.font-bold')).toHaveText('2');
			await expect(page.getByText(/^Index: \d+$/)).toHaveText([
				'Index: 0',
				'Index: 2',
			]);
		}
	});

	test('sticky検索の一致位置と置換位置が揃う（#622）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('regex-tester').goto();
		await page.locator('input').first().fill('a');
		await page.locator('input').nth(1).fill('y');
		await page.locator('#regex-test-string-textarea').fill('aa');
		await page.getByLabel('置換モードを有効にする').click();
		await page.getByPlaceholder('***-**** または $1 など').fill('X');
		await expect(page.getByText(/^Index: \d+$/)).toHaveText(['Index: 0']);
		await expect(page.locator('#regex-replace-output-textarea')).toHaveValue(
			'Xa',
		);
	});

	test('should load the page correctly', async ({ createToolPage }) => {
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();
		await toolPage.expectTitle('正規表現テスター | CODE:LIFE Tools');
		await toolPage.expectSafetyBadge();
	});

	test('パターン・置換文字列は既定で保存・共有せず、明示した場合だけURLの#以降で共有する', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();
		await page.evaluate(() => {
			Object.defineProperty(navigator, 'clipboard', {
				configurable: true,
				value: {
					writeText: async (text: string) => {
						window.sessionStorage.setItem('lastShareUrl', text);
					},
				},
			});
		});

		const secretPattern = '合成秘密[0-9]+';
		const secretReplacement = '合成置換値';
		await page.locator('input').first().fill(secretPattern);
		await page.getByLabel('置換モードを有効にする').click();
		await page
			.getByPlaceholder('***-**** または $1 など')
			.fill(secretReplacement);

		// localStorage にはフラグ等だけが保存され、パターン・置換文字列は残らない
		await expect
			.poll(() =>
				page.evaluate(() => localStorage.getItem('tool_settings_regex-tester')),
			)
			.toContain('"showReplace":true');
		const stored = await page.evaluate(
			() => localStorage.getItem('tool_settings_regex-tester') ?? '',
		);
		expect(stored).not.toContain('合成');

		const share = page.getByRole('button', { name: /設定を共有/ });
		const lastShareUrl = () =>
			page.evaluate(() => window.sessionStorage.getItem('lastShareUrl') ?? '');

		// 既定（チェックなし）ではパターンも置換文字列も共有URLに入らない
		await share.click();
		const plainUrl = new URL(await lastShareUrl());
		expect(plainUrl.hash).toBe('');
		expect(decodeURIComponent(plainUrl.href)).not.toContain('合成');
		const query = Buffer.from(
			plainUrl.searchParams.get('settings') ?? '',
			'base64',
		).toString('utf8');
		expect(query).not.toContain('合成');

		// 明示的に含めた場合は、サーバーに送られないフラグメントだけに入る
		await page.getByLabel('共有URLにパターンと置換文字列を含める').click();
		await expect(page.locator('#regex-share-include-note')).toContainText(
			'URLを知る人は誰でも',
		);
		await page.waitForTimeout(2100);
		await share.click();
		const fullUrl = new URL(await lastShareUrl());
		expect(fullUrl.search).not.toContain('pattern');
		expect(
			Buffer.from(
				fullUrl.searchParams.get('settings') ?? '',
				'base64',
			).toString('utf8'),
		).not.toContain('合成');
		expect(decodeURIComponent(fullUrl.hash)).toContain(secretPattern);

		// 共有URLを開くとパターン・置換文字列が復元され、アドレスバーからは消える
		const serverRequests: string[] = [];
		page.on('request', (request) => {
			if (request.url().includes('regex-tester'))
				serverRequests.push(request.url());
		});
		await page.evaluate(() => localStorage.clear());
		await page.goto(`${fullUrl.pathname}${fullUrl.search}${fullUrl.hash}`);
		await expect(page.locator('input').first()).toHaveValue(secretPattern);
		await expect(page.getByPlaceholder('***-**** または $1 など')).toHaveValue(
			secretReplacement,
		);
		await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('');
		expect(page.url()).not.toContain('settings=');
		for (const url of serverRequests) {
			expect(decodeURIComponent(url)).not.toContain('合成');
		}
	});

	test('旧形式の保存値（パターン・置換文字列を含む）は読み込まず、フラグ等だけで上書きする', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			if (sessionStorage.getItem('seeded')) return;
			sessionStorage.setItem('seeded', '1');
			localStorage.setItem(
				'tool_settings_regex-tester',
				JSON.stringify({
					pattern: '合成旧パターン',
					flags: 'gi',
					showReplace: true,
					replacement: '合成旧置換',
				}),
			);
		});
		await page.goto('/regex-tester');
		await expect(page.locator('input').first()).toHaveValue('\\d{3}-\\d{4}');
		await expect(page.getByPlaceholder('***-**** または $1 など')).toHaveValue(
			'',
		);
		await expect
			.poll(async () =>
				JSON.parse(
					(await page.evaluate(() =>
						localStorage.getItem('tool_settings_regex-tester'),
					)) ?? '{}',
				),
			)
			.toEqual({ flags: 'gi', showReplace: true });
	});

	test('旧形式の共有URL（クエリにパターンを含む）も復元し、アドレスバーから消す', async ({
		page,
	}) => {
		const legacy = Buffer.from(
			JSON.stringify({
				pattern: '[A-Z]+',
				flags: 'gi',
				showReplace: true,
				replacement: '置換',
			}),
			'utf8',
		).toString('base64');
		await page.goto(`/regex-tester?settings=${encodeURIComponent(legacy)}`);
		await expect(page.locator('input').first()).toHaveValue('[A-Z]+');
		await expect(page.getByPlaceholder('***-**** または $1 など')).toHaveValue(
			'置換',
		);
		await expect.poll(() => page.url()).not.toContain('settings=');
		const stored = await page.evaluate(
			() => localStorage.getItem('tool_settings_regex-tester') ?? '',
		);
		expect(stored).not.toContain('[A-Z]+');
		expect(stored).toContain('"flags":"gi"');
	});

	test('should display regex matches and handle pattern changes', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();

		// 1. Verify default match count (2 matches for \d{3}-\d{4} on default text)
		const matchCount = page.locator('.text-4xl.font-bold');
		await expect(matchCount).toHaveText('2');

		// 2. Change pattern to \d+
		const patternInput = page.locator('input').first();
		await patternInput.fill('\\d+');

		// 3. Verify match count updates to 4 (100, 0001, 530, 0001)
		await expect(matchCount).toHaveText('4');
	});

	test('マッチ数が5000件を超えたら確定件数ではなく「5000+」と打ち切りを表示し、置換は全件に適用される', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();

		const matchCount = page.locator('.text-4xl.font-bold');
		const textarea = page.locator('#regex-test-string-textarea');
		const patternInput = page.locator('input').first();
		await patternInput.fill('a');

		// 境界: ちょうど5000件は確定件数として表示（打ち切り注記なし）
		await textarea.fill('a'.repeat(5000));
		await expect(matchCount).toHaveText('5000');
		await expect(page.getByTestId('regex-truncated-note')).toHaveCount(0);

		// 境界: 5001件は上限超過として「5000+」表示
		await textarea.fill('a'.repeat(5001));
		await expect(matchCount).toHaveText('5000+');
		await expect(page.getByTestId('regex-truncated-note')).toBeVisible();

		// 置換は表示上限に関係なく全一致が対象
		await page.locator('#replace-mode-switch').click();
		await page.getByPlaceholder('***-**** または $1 など').fill('b');
		await expect(page.locator('#regex-replace-output-textarea')).toHaveValue(
			'b'.repeat(5001),
		);
		await expect(page.getByTestId('regex-replace-scope-note')).toBeVisible();
	});

	test('不正なパターン・フラグは日本語の通知になり、有効な入力へ戻すとマッチが復帰する', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();

		const patternInput = page.locator('input').first();
		const flagsInput = page.locator('input').nth(1);
		const matchCount = page.locator('.text-4xl.font-bold');
		const errorMessage = page.locator('p.text-red-500');

		// 不正パターン: 英語のブラウザ例外文や入力原文を表示しない
		await patternInput.fill('[secret');
		await expect(errorMessage).toContainText(
			'正規表現の構文が正しくありません',
		);
		await expect(errorMessage).not.toContainText(
			/Invalid|Unterminated|regular expression|secret/i,
		);
		await expect(matchCount).toHaveText('0');

		// 不正フラグ（重複）: 構文エラーとは別の日本語通知
		await patternInput.fill('\\d+');
		await flagsInput.fill('gg');
		await expect(errorMessage).toContainText('フラグが正しくありません');
		await expect(errorMessage).not.toContainText(/Invalid|flags supplied/i);

		// 有効な入力へ戻すとエラーが消えてマッチが復帰する
		await flagsInput.fill('g');
		await expect(errorMessage).toHaveCount(0);
		await expect(matchCount).toHaveText('4');
	});

	test('replace output textarea allows vertical resize with min/max height on desktop', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();
		await page.setViewportSize({ width: 1280, height: 900 });

		// 置換結果欄は行番号ガターを持たないため、textarea本体が引き続き縦リサイズを担う
		const textarea = page.locator('#regex-replace-output-textarea');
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
	});

	test('test string frame (wrapper) allows vertical resize with min/max height on desktop', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();
		await page.setViewportSize({ width: 1280, height: 900 });

		// 高さの責務は入力外枠（data-resize="vertical"）に一本化されている
		const inputFrame = page.locator('#regex-line-numbers').locator('xpath=..');
		const style = await inputFrame.evaluate((el) => {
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

		// textarea本体は二重の高さ責務を持たないよう、自身の縦リサイズは無効化されている
		const textareaResize = await page
			.locator('#regex-test-string-textarea')
			.evaluate((el) => getComputedStyle(el).resize);
		expect(textareaResize).toBe('none');
	});

	test('test string and replace textareas disable resize on mobile viewport', async ({
		page,
		createToolPage,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();

		const testStringFrame = page
			.locator('#regex-line-numbers')
			.locator('xpath=..');
		expect(
			await testStringFrame.evaluate((el) => getComputedStyle(el).resize),
		).toBe('none');

		const replaceResize = await page
			.locator('#regex-replace-output-textarea')
			.evaluate((el) => getComputedStyle(el).resize);
		expect(replaceResize).toBe('none');
	});

	test('test string textarea keeps a fixed height on mobile even with long content', async ({
		page,
		createToolPage,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();

		const textarea = page.locator('#regex-test-string-textarea');
		const heightBefore = await textarea.evaluate((el) => el.clientHeight);

		await textarea.fill(
			Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n'),
		);

		const heightAfter = await textarea.evaluate((el) => el.clientHeight);
		expect(heightAfter).toBe(heightBefore);
	});

	test('test string frame, gutter, and textarea heights stay in sync as line count grows', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();
		await page.setViewportSize({ width: 1280, height: 900 });

		const inputFrame = page.locator('#regex-line-numbers').locator('xpath=..');
		const gutter = page.locator('#regex-line-numbers');
		const textarea = page.locator('#regex-test-string-textarea');

		// ブラウザのボーダー計算・サブピクセル丸めによる数px程度の誤差は許容する
		const HEIGHT_TOLERANCE_PX = 3;

		const initialFrameBox = await inputFrame.boundingBox();
		expect(initialFrameBox).not.toBeNull();
		const initialFrameHeight = initialFrameBox?.height ?? Number.NaN;

		for (const lineCount of [8, 30, 100]) {
			await textarea.fill(
				Array.from({ length: lineCount }, (_, i) => `line ${i}`).join('\n'),
			);

			const frameBox = await inputFrame.boundingBox();
			const gutterBox = await gutter.boundingBox();
			const textareaBox = await textarea.boundingBox();
			expect(frameBox).not.toBeNull();
			expect(gutterBox).not.toBeNull();
			expect(textareaBox).not.toBeNull();

			const frameHeight = frameBox?.height ?? Number.NaN;
			const gutterHeight = gutterBox?.height ?? Number.NaN;
			const textareaHeight = textareaBox?.height ?? Number.NaN;

			expect(Math.abs(frameHeight - gutterHeight)).toBeLessThanOrEqual(
				HEIGHT_TOLERANCE_PX,
			);
			expect(Math.abs(frameHeight - textareaHeight)).toBeLessThanOrEqual(
				HEIGHT_TOLERANCE_PX,
			);

			// 行数が増えても外枠は自動拡張せず、初期高さ付近を維持する（内部スクロールになる）
			expect(Math.abs(frameHeight - initialFrameHeight)).toBeLessThanOrEqual(
				HEIGHT_TOLERANCE_PX,
			);
		}
	});

	test('long lines do not wrap, keeping line numbers aligned with text lines', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();
		await page.setViewportSize({ width: 1280, height: 900 });

		const textarea = page.locator('#regex-test-string-textarea');
		const overlay = page.locator('#highlight-overlay');
		const gutter = page.locator('#regex-line-numbers');

		const longLine = 'a'.repeat(300);
		await textarea.fill(`${longLine}\nline2`);

		// 折り返しが無効化されている（whitespace: pre）
		expect(
			await textarea.evaluate((el) => getComputedStyle(el).whiteSpace),
		).toBe('pre');
		expect(
			await overlay.evaluate((el) => getComputedStyle(el).whiteSpace),
		).toBe('pre');

		// 折り返されず横スクロールになるため、scrollWidth が可視幅を超える
		const scrollWidth = await textarea.evaluate((el) => el.scrollWidth);
		const clientWidth = await textarea.evaluate((el) => el.clientWidth);
		expect(scrollWidth).toBeGreaterThan(clientWidth);

		// 改行が1個のみなので行番号は1・2の2行分しか生成されない
		await expect(gutter.locator('div', { hasText: /^2$/ })).toHaveCount(1);
	});

	test('horizontal scroll of the textarea stays synced with the highlight overlay', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();
		await page.setViewportSize({ width: 1280, height: 900 });

		const textarea = page.locator('#regex-test-string-textarea');
		const overlay = page.locator('#highlight-overlay');

		await textarea.fill('b'.repeat(300));
		await textarea.evaluate((el) => {
			el.scrollLeft = 50;
			el.dispatchEvent(new Event('scroll', { bubbles: true }));
		});

		await expect(async () => {
			const overlayScrollLeft = await overlay.evaluate((el) => el.scrollLeft);
			expect(overlayScrollLeft).toBe(50);
		}).toPass();
	});

	test('horizontal scroll stays aligned with the overlay at the far-right edge even when a vertical scrollbar is present', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('regex-tester');
		await toolPage.goto();
		await page.setViewportSize({ width: 1280, height: 900 });

		const textarea = page.locator('#regex-test-string-textarea');

		// 縦スクロールバーが出るのに十分な行数、かつ横スクロールも発生する長さの行を用意する
		await textarea.fill(
			Array.from({ length: 30 }, (_, i) => `${i}: ${'c'.repeat(300)}`).join(
				'\n',
			),
		);

		// scrollbar-gutter: stable により、縦スクロールバーの有無に関わらず
		// テキストエリアとオーバーレイの実効表示幅（clientWidth）はほぼ一致する。
		// textarea（フォームコントロール）とoverlay（div）はブラウザ内部の
		// サブピクセル丸めが異なるため、数px程度の差は許容する。
		const PIXEL_TOLERANCE_PX = 20;
		// 2つの幅は、同じ瞬間に読む（1回の evaluate）。表示幅を変えた直後は本文の幅がしばらく動くので、
		// 別々に読むと、読み取りの間に進んだぶんが2つの幅の差に見えてしまう（#1097）
		const widths = await page.evaluate(() => {
			const width = (selector: string) =>
				(document.querySelector(selector) as HTMLElement).clientWidth;
			return {
				textarea: width('#regex-test-string-textarea'),
				overlay: width('#highlight-overlay'),
			};
		});
		expect(widths.textarea).toBeGreaterThan(0);
		expect(
			Math.abs(widths.textarea - widths.overlay),
			`入力欄 ${widths.textarea}px / 重ね書き ${widths.overlay}px`,
		).toBeLessThanOrEqual(PIXEL_TOLERANCE_PX);

		// テキストエリアを横方向の最右端まで移動する
		await textarea.evaluate((el) => {
			el.scrollLeft = el.scrollWidth;
			el.dispatchEvent(new Event('scroll', { bubbles: true }));
		});

		// 検証すべきなのはピクセル完全一致ではなく「テキストエリアが末尾まで
		// スクロールされたら、オーバーレイも自身の末尾付近まで到達し、
		// コンテンツ末尾が大きく見切れない」ことなので、オーバーレイ側が
		// 自身の最大スクロール位置の近傍にあるかを許容誤差付きで見る。
		// evaluate() はブラウザ内で独立実行されるため、外側の定数は
		// 使わずNode側で比較する。
		await expect(async () => {
			// ここも、3つの値を同じ瞬間に読む（#1097）
			const { textareaEndGap, overlayScrollLeft, overlayMaxScrollLeft } =
				await page.evaluate(() => {
					const textareaEl = document.querySelector(
						'#regex-test-string-textarea',
					) as HTMLElement;
					const overlayEl = document.querySelector(
						'#highlight-overlay',
					) as HTMLElement;
					return {
						textareaEndGap:
							textareaEl.scrollWidth -
							(textareaEl.scrollLeft + textareaEl.clientWidth),
						overlayScrollLeft: overlayEl.scrollLeft,
						overlayMaxScrollLeft: overlayEl.scrollWidth - overlayEl.clientWidth,
					};
				});
			expect(textareaEndGap).toBeLessThanOrEqual(PIXEL_TOLERANCE_PX);
			expect(
				Math.abs(overlayScrollLeft - overlayMaxScrollLeft),
			).toBeLessThanOrEqual(PIXEL_TOLERANCE_PX);
		}).toPass();
	});

	test('部品の読み込みが遅くても、式が複雑だとは知らせず、最後の入力の結果を出す（#1170）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('regex-tester').goto();
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route('**/_astro/regex-worker*.js', async (route) => {
			await held;
			await route.continue();
		});
		const input = page.getByLabel('テスト文字列', { exact: true });
		await input.fill('100-0001');
		await input.fill('100-0001 530-0001 060-0001');
		// 判定の上限（500ms）より長く、読み込みを止めておく
		await page.evaluate(
			() => new Promise((resolve) => setTimeout(resolve, 1000)),
		);
		const main = page.locator('main');
		await expect(main.getByText('タイムアウト')).toHaveCount(0);

		release();
		await expect(page.locator('.text-4xl.font-bold')).toHaveText('3');
		await expect(main.getByText('タイムアウト')).toHaveCount(0);
	});

	test('部品が 404 のときは、パターンではなく読み込みの問題だと知らせ、入力し直すと直る（#1170）', async ({
		page,
		createToolPage,
	}) => {
		await page.route('**/_astro/regex-worker*.js', (route) =>
			route.fulfill({
				status: 404,
				contentType: 'text/html; charset=utf-8',
				body: '<!doctype html><title>404</title>',
			}),
		);
		await createToolPage('regex-tester').goto();
		const main = page.locator('main');
		await expect(
			main.getByText('機能を読み込めませんでした').first(),
		).toBeVisible();
		await expect(main.getByText('パターンを見直してください')).toHaveCount(0);

		await page.unroute('**/_astro/regex-worker*.js');
		await page.getByLabel('テスト文字列', { exact: true }).fill('100-0001');
		await expect(page.locator('.text-4xl.font-bold')).toHaveText('1');
		await expect(main.getByText('機能を読み込めませんでした')).toHaveCount(0);
	});

	test('終わらない式は、これまでどおり途中で止めてタイムアウトを知らせる（#1170）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('regex-tester').goto();
		await page.getByPlaceholder('\\d{3}-\\d{4}').fill('(a+)+$');
		await page
			.getByLabel('テスト文字列', { exact: true })
			.fill(`${'a'.repeat(40)}!`);
		await expect(
			page.locator('main').getByText('タイムアウト').first(),
		).toBeVisible();
	});
});
