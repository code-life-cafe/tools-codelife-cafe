import { expect, test } from './fixtures/base.ts';

test('入力の編集・クリアでURLへcron本文や不正入力を保存しない', async ({
	page,
}) => {
	await page.goto('/cron-checker?keep=1#result');
	const originalUrl = page.url();
	const input = page.getByLabel('cron式', { exact: true });
	await input.fill(
		'0 9 * * * curl https://example.invalid/job?token=DEMO_SECRET',
	);
	await expect(page.getByRole('alert')).toContainText('フィールド数が不正です');
	expect(page.url()).toBe(originalUrl);
	await expect(
		page.getByRole('button', { name: '共有URLをコピー' }),
	).toHaveCount(0);
	await input.fill('0 18 * * *');
	await expect(page.getByTestId('cron-description')).toContainText('18:00');
	expect(page.url()).toBe(originalUrl);
	await input.clear();
	await expect(page.getByRole('alert')).toBeVisible();
	expect(page.url()).toBe(originalUrl);
});

test('明示操作時だけ検証済みcron式の共有URLをコピーする', async ({ page }) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: {
				writeText: async (text: string) => {
					document.documentElement.dataset.copiedShare = text;
				},
			},
		});
	});
	await page.goto('/cron-checker?keep=1#result');
	const originalUrl = page.url();
	await page.getByLabel('cron式', { exact: true }).fill('  */5 * * * * *  ');
	const share = page.getByRole('button', { name: '共有URLをコピー' });
	await expect(share).toBeVisible();
	await expect(page.locator('html')).not.toHaveAttribute('data-copied-share');
	expect(page.url()).toBe(originalUrl);
	await share.click();
	await expect(page.locator('html')).toHaveAttribute(
		'data-copied-share',
		/#expr=/,
	);
	// 式は # より後ろに入れ、クエリには入れない（#1055）。ほかのクエリは残す
	const copied = new URL(
		(await page.locator('html').getAttribute('data-copied-share')) ?? '',
	);
	expect(copied.pathname).toBe(new URL(originalUrl).pathname);
	expect(copied.search).toBe('?keep=1');
	expect(new URLSearchParams(copied.hash.slice(1)).get('expr')).toBe(
		'*/5 * * * * *',
	);
	expect(page.url()).toBe(originalUrl);
});

test('共有URLを開くと式が入り、式はテスト環境で出るどのリクエストにも含まれず、アドレスバーにも残らない（#1055）', async ({
	page,
}) => {
	const marker = '37 13 * * 4';
	const requests: string[] = [];
	page.on('request', (request) => {
		requests.push(`${request.url()}\n${request.postData() ?? ''}`);
	});
	await page.goto(`/cron-checker/#expr=${encodeURIComponent(marker)}`);
	await expect(page.getByLabel('cron式', { exact: true })).toHaveValue(marker);
	await expect(page.getByTestId('cron-description')).toContainText('13:37');
	expect(new URL(page.url()).hash).toBe('');
	// ページと部品の取得が落ち着いてから、すべてのリクエストのURLと本文を調べる
	await page.waitForLoadState('networkidle');
	expect(requests.length).toBeGreaterThan(0);
	for (const request of requests) {
		// % の並びが壊れたリクエストがあっても調べられるよう、そのままの文字と、戻した文字の両方を見る
		const forms = [request, request.replace(/\+/g, ' ')];
		try {
			forms.push(decodeURIComponent(request.replace(/\+/g, ' ')));
		} catch {
			// 戻せないリクエストは、そのままの文字で調べる
		}
		for (const form of forms) {
			expect(form).not.toContain(marker);
			expect(form).not.toContain(encodeURIComponent(marker));
			expect(form).not.toContain('expr=');
		}
	}
});

// 本番では、ページの最後で読み込むアクセス解析（defer のスクリプト）が、ページのURLを読む。
// E2E の build にはそのスクリプトがないので、同じ場所に、URLを記録するだけのスクリプトを足して確かめる。
// 式は読み込みの途中でアドレスバーから消すので、あとから動くスクリプトが location を読んでも入っていない。
// 確かめる範囲は location だけ。読み込みの計測の記録（performance の navigation エントリの name）には、
// 開いたときの # つきのURLが残り、ページ側では消せない（Chromium で実測）
test('ページの最後で読み込むスクリプトが location を読んでも、共有URLの式は入っていない（#1055）', async ({
	page,
}) => {
	await page.route('**/__e2e-late-script.js', (route) =>
		route.fulfill({
			contentType: 'text/javascript',
			body: `
				window.__seenUrls = [location.href];
				// # だけが違うURLへ移ると、ブラウザは hashchange より先に popstate を出す
				for (const type of ['popstate', 'hashchange', 'load', 'pageshow']) {
					window.addEventListener(type, () => window.__seenUrls.push(type + ' ' + location.href));
					// capture の待ち受けでも同じ
					window.addEventListener(type, () => window.__seenUrls.push(type + ' capture ' + location.href), true);
				}
				setInterval(() => window.__seenUrls.push(location.href), 50);
			`,
		}),
	);
	await page.route(/\/cron-checker\/(\?|$)/, async (route) => {
		const response = await route.fetch();
		const html = await response.text();
		expect(html).toContain('</body>');
		await route.fulfill({
			response,
			body: html.replace(
				'</body>',
				'<script defer src="/__e2e-late-script.js"></script></body>',
			),
		});
	});
	const seen = () =>
		page.evaluate(
			() => (window as unknown as { __seenUrls: string[] }).__seenUrls,
		);

	await page.goto('/cron-checker/?keep=1#expr=37+13+*+*+4');
	const input = page.getByLabel('cron式', { exact: true });
	await expect(input).toHaveValue('37 13 * * 4');
	// ほかのクエリは残し、# より後ろだけを消す
	expect(page.url()).toMatch(/\/cron-checker\/\?keep=1$/);

	// 開いたままのページで、# より後ろだけが違う共有URLへ移ったとき
	await page.evaluate(() => {
		window.location.hash = 'expr=0+18+*+*+5';
	});
	await expect(input).toHaveValue('0 18 * * 5');
	await expect.poll(() => new URL(page.url()).hash).toBe('');

	const urls = await seen();
	expect(urls.length).toBeGreaterThan(3);
	for (const url of urls) expect(url).not.toContain('expr');
});

test('以前の形（?expr=）で開いたページから作る共有URLは、式をクエリに残さない（#1055）', async ({
	page,
}) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: {
				writeText: async (text: string) => {
					document.documentElement.dataset.copiedShare = text;
				},
			},
		});
	});
	await page.goto('/cron-checker/?expr=0+9+*+*+1-5&keep=1');
	const input = page.getByLabel('cron式', { exact: true });
	await expect(input).toHaveValue('0 9 * * 1-5');
	await input.fill('30 6 * * *');
	await page.getByRole('button', { name: '共有URLをコピー' }).click();
	await expect(page.locator('html')).toHaveAttribute(
		'data-copied-share',
		/#expr=/,
	);
	const copied = new URL(
		(await page.locator('html').getAttribute('data-copied-share')) ?? '',
	);
	expect(copied.search).toBe('?keep=1');
	expect(new URLSearchParams(copied.hash.slice(1)).get('expr')).toBe(
		'30 6 * * *',
	);
});

test('開いたままのページで # より後ろだけが変わっても、式が入る。壊れた値では止まらない（#1055）', async ({
	page,
}) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/cron-checker/');
	const input = page.getByLabel('cron式', { exact: true });
	await page.evaluate(() => {
		window.location.hash = 'expr=0+18+*+*+5';
	});
	await expect(input).toHaveValue('0 18 * * 5');
	// 式ではない値は、手で入力したときと同じようにエラーを出す
	await page.evaluate(() => {
		window.location.hash = 'expr=%E3%81%ZZ%25not-cron';
	});
	await expect(page.getByRole('alert')).toBeVisible();
	// 式のない # では、入力を変えない
	const before = await input.inputValue();
	await page.evaluate(() => {
		window.location.hash = 'result';
	});
	await expect.poll(() => new URL(page.url()).hash).toBe('#result');
	await expect(input).toHaveValue(before);
	expect(errors).toEqual([]);
});

test('以前の形（?expr=）で開いて式を書きかえたあと、# だけが変わっても、入力はクエリの式に戻らない（#1055）', async ({
	page,
}) => {
	await page.goto('/cron-checker/?expr=0+9+*+*+1-5');
	const input = page.getByLabel('cron式', { exact: true });
	await expect(input).toHaveValue('0 9 * * 1-5');
	await input.fill('30 6 * * *');
	// 「本文へスキップ」と同じ、式のない # への移動
	await page.evaluate(() => {
		window.location.hash = 'main';
	});
	await expect.poll(() => new URL(page.url()).hash).toBe('#main');
	await page.evaluate(() => {
		window.location.hash = 'result';
	});
	await expect.poll(() => new URL(page.url()).hash).toBe('#result');
	await expect(input).toHaveValue('30 6 * * *');
	await expect(page.getByTestId('cron-description')).toContainText('6:30');
});

test.describe('cron式チェッカー', () => {
	test('ページが正しく表示されること', async ({ createToolPage }) => {
		const toolPage = createToolPage('cron-checker');
		await toolPage.goto();
		await toolPage.expectTitle('cron式チェッカー');
		await toolPage.expectSafetyBadge();
	});

	test('titleに生成と次回実行日時の確認を含め、H1は簡潔な名称のままにすること', async ({
		page,
	}) => {
		await page.goto('/cron-checker/');
		await expect(page).toHaveTitle(
			/^cron式チェッカー・生成ツール｜次回実行日時をJSTで確認 \| /,
		);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'cron式チェッカー',
		);
		const current = page
			.getByRole('navigation', { name: 'パンくずリスト' })
			.locator('[aria-current="page"]');
		await expect(current).toHaveText('cron式チェッカー');
	});

	test('検索結果用の説明文が途中で切れない長さで、主な検索語を含むこと', async ({
		page,
	}) => {
		await page.goto('/cron-checker/');
		const description = await page
			.locator('meta[name="description"]')
			.getAttribute('content');
		// 目安は70〜120字（#1180 の受け入れ条件）
		expect(description?.length).toBeGreaterThanOrEqual(70);
		expect(description?.length).toBeLessThanOrEqual(120);
		for (const term of [
			'cron式',
			'日本語',
			'次回実行日時',
			'JST',
			'生成',
			'crontab',
			'GitHub Actions',
			'AWS EventBridge',
			'systemd timer',
		]) {
			expect(description).toContain(term);
		}
	});

	test('cron式を入力すると日本語解説と次回実行日時が表示されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('cron-checker');
		await toolPage.goto();

		const input = page.getByLabel('cron式');
		await input.fill('0 9 * * 1');

		await expect(page.getByTestId('cron-description')).toHaveText(
			'毎週月曜 9:00',
		);
		await expect(page.getByTestId('cron-next-runs')).toBeVisible();
	});

	test('不正なcron式はエラーメッセージが表示されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('cron-checker');
		await toolPage.goto();

		const input = page.getByLabel('cron式');
		await input.fill('* * *');

		await expect(page.getByRole('alert')).toContainText(
			'フィールド数が不正です',
		);
	});

	test('JST入力・既存の日時表示・GitHub Actionsのコピーが一致すること', async ({
		page,
		createToolPage,
	}) => {
		await page.clock.setFixedTime(new Date('2026-01-31T14:00:00Z'));
		await page.addInitScript(() => {
			let copied = '';
			Object.defineProperty(navigator, 'clipboard', {
				configurable: true,
				value: {
					writeText: async (text: string) => {
						copied = text;
					},
					readText: async () => copied,
				},
			});
		});
		await createToolPage('cron-checker').goto();
		await page.getByLabel('cron式', { exact: true }).fill('0 9 * * *');
		await expect(
			page.getByText('入力タイムゾーン: Asia/Tokyo（JST）'),
		).toBeVisible();
		await expect(page.getByTestId('cron-description')).toHaveText('毎日 9:00');
		const table = page.getByTestId('cron-next-runs');
		await expect(
			table.getByRole('columnheader', { name: 'JST', exact: true }),
		).toBeVisible();
		await expect(
			table.getByRole('columnheader', { name: 'UTC', exact: true }),
		).toBeVisible();
		const cells = table.locator('tbody tr').first().getByRole('cell');
		await expect(cells.nth(1)).toContainText(/2026\/02\/01.*09:00:00/);
		await expect(cells.nth(2)).toContainText(/2026\/02\/01.*00:00:00/);
		const github = page.getByTestId('cron-github-actions');
		const expected =
			"schedule:\n  - cron: '0 9 * * *'\n    timezone: 'Asia/Tokyo'";
		await expect(github).toContainText('出力タイムゾーン: Asia/Tokyo（JST）');
		await expect(github.locator('pre')).toHaveText(expected);
		await github.getByRole('button', { name: 'コピー', exact: true }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe(expected);

		// 追加タイムゾーンは表示列だけを変え、入力や出力の解釈は変えない。
		await page.getByLabel('次回実行日時（10件）').click();
		await page
			.getByRole('option', { name: 'America/New_York', exact: true })
			.click();
		await expect(
			table.getByRole('columnheader', { name: 'America/New_York' }),
		).toBeVisible();
		await expect(cells.nth(1)).toContainText(/2026\/02\/01.*09:00:00/);
		await expect(github.locator('pre')).toHaveText(expected);
	});

	test('秒付きcron式ではGitHub Actionsの警告を表示しコピーを出さない', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('cron-checker').goto();
		for (const expression of ['*/5 * * * * *', '0 0 9 * * *']) {
			await page.getByLabel('cron式', { exact: true }).fill(expression);
			const github = page.getByTestId('cron-github-actions');
			await expect(github).toContainText('秒フィールドに対応していません');
			await expect(github.getByRole('button')).toHaveCount(0);
			await expect(
				page.getByTestId('cron-next-runs').locator('tbody tr'),
			).toHaveCount(10);
		}
	});

	test('systemd timer形式のOnCalendar=をコピーでき、日と曜日の両指定は2行に分けること', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(() => {
			let copied = '';
			Object.defineProperty(navigator, 'clipboard', {
				configurable: true,
				value: {
					writeText: async (text: string) => {
						copied = text;
					},
					readText: async () => copied,
				},
			});
		});
		await createToolPage('cron-checker').goto();
		const input = page.getByLabel('cron式', { exact: true });
		const systemd = page.getByTestId('cron-systemd-timer');

		await input.fill('0 9 * * 1-5');
		const weekdays = '[Timer]\nOnCalendar=Mon..Fri *-*-* 09:00:00 Asia/Tokyo';
		await expect(systemd).toContainText('出力タイムゾーン: Asia/Tokyo（JST）');
		await expect(systemd.locator('pre')).toHaveText(weekdays);
		await expect(systemd).not.toContainText('OR条件');
		await systemd.getByRole('button', { name: 'コピー', exact: true }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe(weekdays);

		await input.fill('0 0 1,15 * 1');
		await expect(systemd.locator('pre')).toHaveText(
			'[Timer]\nOnCalendar=*-*-01,15 00:00:00 Asia/Tokyo\nOnCalendar=Mon *-*-* 00:00:00 Asia/Tokyo',
		);
		await expect(systemd).toContainText('OR条件');

		// 秒付きでもsystemdは秒まで表せるため、警告ではなく変換結果を出す。
		await input.fill('*/10 * * * * *');
		await expect(systemd.locator('pre')).toHaveText(
			'[Timer]\nOnCalendar=*-*-* *:*:00/10 Asia/Tokyo',
		);
	});

	test('フォーマット別コピーはモバイル幅でも横にはみ出さないこと', async ({
		page,
		createToolPage,
	}) => {
		await page.setViewportSize({ width: 375, height: 812 });
		await createToolPage('cron-checker').goto();
		await page.getByLabel('cron式', { exact: true }).fill('0 0 1,15 * 1');
		await expect(page.getByTestId('cron-systemd-timer')).toBeVisible();
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth,
		);
		expect(overflow).toBeLessThanOrEqual(0);
	});

	test('EventBridgeのcron式をJSTへ換算して解析欄に反映できること', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('cron-checker').goto();
		const panel = page.getByTestId('cron-import');
		const importInput = page.getByLabel(
			'読み込む式（AWS EventBridge・GitHub Actions・systemd timer）',
		);

		await importInput.fill('cron(0 9 ? * MON-FRI *)');
		await expect(panel).toContainText('AWS EventBridge（cron式）');
		await expect(page.getByTestId('cron-import-source')).toHaveText(
			'0 9 * * MON-FRI',
		);
		await expect(page.getByTestId('cron-import-jst')).toHaveText(
			'0 18 * * MON-FRI',
		);
		await panel.getByRole('button', { name: '解析欄へ反映' }).click();
		await expect(page.getByLabel('cron式', { exact: true })).toHaveValue(
			'0 18 * * MON-FRI',
		);
		await expect(page.getByTestId('cron-description')).toContainText('18:00');
		// 貼り付けた内容はURLに入れない
		expect(page.url()).not.toContain('MON-FRI');

		// AWSが受け付けない式はエラーを出し、反映ボタンを出さない
		await importInput.fill('cron(0 9 * * MON *)');
		await expect(page.getByTestId('cron-import-error')).toContainText(
			'どちらか一方を「?」',
		);
		await expect(
			panel.getByRole('button', { name: '解析欄へ反映' }),
		).toHaveCount(0);
	});

	test('GitHub Actionsのscheduleを読み込み、UTCの換算と5分未満の注意を出すこと', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('cron-checker').goto();
		const importInput = page.getByLabel(
			'読み込む式（AWS EventBridge・GitHub Actions・systemd timer）',
		);

		await importInput.fill("on:\n  schedule:\n    - cron: '*/2 0 * * *'");
		await expect(page.getByTestId('cron-import-jst')).toHaveText('*/2 9 * * *');
		const notes = page.getByTestId('cron-import-notes');
		await expect(notes).toContainText('既定どおりUTC');
		await expect(notes).toContainText('最短5分間隔');

		// 日付をまたぐ時刻が混在する式はJSTへ換算せず、反映ボタンを出さない
		await importInput.fill("- cron: '0 10,20 * * 1'");
		await expect(page.getByTestId('cron-import-source')).toHaveText(
			'0 10,20 * * 1',
		);
		await expect(page.getByTestId('cron-import-jst')).toHaveCount(0);
		await expect(page.getByTestId('cron-import')).toContainText(
			'換算できませんでした',
		);
	});

	test('systemd timerのOnCalendar=を読み込み、UTCの換算とAND条件のエラーを出すこと', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('cron-checker').goto();
		const panel = page.getByTestId('cron-import');
		const importInput = page.getByLabel(
			'読み込む式（AWS EventBridge・GitHub Actions・systemd timer）',
		);

		await importInput.fill(
			'[Timer]\nOnCalendar=Mon..Fri *-*-* 09:00:00 Asia/Tokyo\nPersistent=true',
		);
		await expect(panel).toContainText('systemd timer（OnCalendar=）');
		await expect(page.getByTestId('cron-import-jst')).toHaveText('0 9 * * 1-5');
		await panel.getByRole('button', { name: '解析欄へ反映' }).click();
		await expect(page.getByLabel('cron式', { exact: true })).toHaveValue(
			'0 9 * * 1-5',
		);
		await expect(page.getByTestId('cron-description')).toContainText('9:00');
		// 貼り付けた内容はURLに入れない
		expect(page.url()).not.toContain('OnCalendar');

		// UTCはJSTへ換算する
		await importInput.fill('OnCalendar=*-*-* 22:30:00 UTC');
		await expect(page.getByTestId('cron-import-source')).toHaveText(
			'30 22 * * *',
		);
		await expect(page.getByTestId('cron-import-jst')).toHaveText('30 7 * * *');

		// 1行に曜日と日の両指定（systemdはAND条件）はエラーにし、反映ボタンを出さない
		await importInput.fill('OnCalendar=Mon *-*-01 00:00:00');
		await expect(page.getByTestId('cron-import-error')).toContainText(
			'AND条件',
		);
		await expect(
			panel.getByRole('button', { name: '解析欄へ反映' }),
		).toHaveCount(0);
	});

	for (const width of [375, 1440]) {
		test(`他の形式からの読み込み欄は${width}px幅でも横にはみ出さないこと`, async ({
			page,
			createToolPage,
		}) => {
			await page.setViewportSize({ width, height: 900 });
			await createToolPage('cron-checker').goto();
			await page
				.getByLabel(
					'読み込む式（AWS EventBridge・GitHub Actions・systemd timer）',
				)
				.fill('cron(0/15 0-23 ? JAN,FEB,MAR,APR,MAY,JUN * 2027-2030)');
			await expect(page.getByTestId('cron-import-result')).toBeVisible();
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - window.innerWidth,
			);
			expect(overflow).toBeLessThanOrEqual(0);
		});
	}

	test('毎分実行は危険パターンとして警告されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('cron-checker');
		await toolPage.goto();

		const input = page.getByLabel('cron式');
		await input.fill('* * * * *');

		await expect(page.getByTestId('cron-lint-issues')).toContainText(
			'毎分実行',
		);
	});

	test('日本語からcron式を逆引き生成し、解析欄に反映できること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('cron-checker');
		await toolPage.goto();

		await page
			.getByPlaceholder('例: 平日の9時と18時 / 毎週月曜9時 / 15分おき')
			.fill('15分おき');

		const reverseResult = page.getByTestId('cron-reverse-result');
		await expect(reverseResult).toContainText('*/15 * * * *');

		await reverseResult.getByRole('button', { name: '解析欄へ反映' }).click();
		await expect(page.getByLabel('cron式')).toHaveValue('*/15 * * * *');
	});

	test('ウィザードで頻度・時刻・曜日を選んでcron式を作り、解析欄に反映できること', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('cron-checker').goto();
		const wizard = page.getByTestId('cron-wizard');

		// 初期値は毎週・平日9時0分
		await expect(page.getByTestId('cron-wizard-expr')).toHaveText(
			'0 9 * * 1-5',
		);
		await expect(
			page.getByTestId('cron-wizard-runs').locator('li'),
		).toHaveCount(3);

		await wizard.getByLabel('火曜').click();
		await wizard.getByLabel('木曜').click();
		await wizard.getByLabel('時', { exact: true }).selectOption('7');
		await wizard.getByLabel('分', { exact: true }).selectOption('30');
		await expect(page.getByTestId('cron-wizard-expr')).toHaveText(
			'30 7 * * 1,3,5',
		);

		await wizard.getByRole('button', { name: '解析欄へ反映' }).click();
		await expect(page.getByLabel('cron式')).toHaveValue('30 7 * * 1,3,5');
		await expect(page.getByTestId('cron-description')).toBeVisible();

		// 曜日をすべて外すとエラーになり、反映ボタンを出さない
		for (const day of ['月曜', '水曜', '金曜']) {
			await wizard.getByLabel(day).click();
		}
		await expect(page.getByTestId('cron-wizard-error')).toContainText(
			'曜日を1つ以上',
		);
		await expect(
			wizard.getByRole('button', { name: '解析欄へ反映' }),
		).toHaveCount(0);

		// n分ごと・毎月31日の注意
		await wizard.getByLabel('頻度').selectOption('minutes');
		await wizard.getByLabel('間隔（分）').selectOption('20');
		await expect(page.getByTestId('cron-wizard-expr')).toHaveText(
			'*/20 * * * *',
		);
		await wizard.getByLabel('頻度').selectOption('monthly');
		await wizard.getByLabel('日', { exact: true }).selectOption('31');
		await expect(page.getByTestId('cron-wizard-expr')).toHaveText(
			'30 7 31 * *',
		);
		await expect(page.getByTestId('cron-wizard-notes')).toContainText(
			'31日がない月',
		);
	});

	test('ウィザードの選択内容はURLに保存しないこと', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('cron-checker').goto();
		const before = page.url();
		await page
			.getByTestId('cron-wizard')
			.getByLabel('頻度')
			.selectOption('daily');
		await expect(page.getByTestId('cron-wizard-expr')).toHaveText('0 9 * * *');
		expect(page.url()).toBe(before);
	});

	for (const width of [375, 1440]) {
		test(`ウィザード欄は${width}px幅でも横にはみ出さないこと`, async ({
			page,
			createToolPage,
		}) => {
			await page.setViewportSize({ width, height: 900 });
			await createToolPage('cron-checker').goto();
			const wizard = page.getByTestId('cron-wizard');
			await wizard.getByLabel('頻度').selectOption('monthly');
			await wizard.getByLabel('日', { exact: true }).selectOption('31');
			await expect(page.getByTestId('cron-wizard-notes')).toBeVisible();
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - window.innerWidth,
			);
			expect(overflow).toBeLessThanOrEqual(0);
		});
	}

	test('プリセットボタンからcron式を入力できること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('cron-checker');
		await toolPage.goto();

		await page.getByRole('button', { name: '平日9時', exact: true }).click();
		await expect(page.getByLabel('cron式')).toHaveValue('0 9 * * 1-5');
	});

	test('?expr= 付きURLへアクセスするとcron式が復元されること', async ({
		page,
	}) => {
		await page.goto('/cron-checker?expr=*/15+*+*+*+*');
		await page.waitForLoadState('networkidle');

		await expect(page.getByLabel('cron式')).toHaveValue('*/15 * * * *');
		await expect(page.getByTestId('cron-description')).toContainText(
			'15分おき',
		);
	});
});

test.describe('cron式チェッカー: @daily などの書き方（#1087）', () => {
	test('@daily は「0 0 * * *」として読み、読み替えを知らせる', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('cron-checker').goto();
		await page.getByLabel('cron式', { exact: true }).fill('@daily');
		await expect(page.getByTestId('cron-description')).toHaveText('毎日 0:00');
		await expect(page.getByTestId('cron-macro-note')).toHaveText(
			'「@daily」は「0 0 * * *」と同じ意味として読みました。',
		);
		await expect(page.getByTestId('cron-next-runs')).toBeVisible();

		// 通常の式では知らせを出さない
		await page.getByLabel('cron式', { exact: true }).fill('0 9 * * *');
		await expect(page.getByTestId('cron-description')).toHaveText('毎日 9:00');
		await expect(page.getByTestId('cron-macro-note')).toHaveText('');
	});

	test('@reboot は次回の実行日時がない旨を出す', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('cron-checker').goto();
		await page.getByLabel('cron式', { exact: true }).fill('@reboot');
		await expect(page.getByRole('alert')).toContainText(
			'起動時に1回だけ実行する指定で、次回の実行日時はありません',
		);
		await expect(page.getByTestId('cron-checker-result')).toHaveCount(0);
	});
});
