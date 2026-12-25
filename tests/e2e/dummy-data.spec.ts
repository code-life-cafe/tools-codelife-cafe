import fs from 'node:fs';
import { expect, test } from './fixtures/base';

test.describe('Dummy Data Generator Tool', () => {
	test('生成待ち中はコピー・保存できず、完了後は指定件数を保存できる', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(() => {
			const original = window.setTimeout.bind(window);
			const pending: (() => void)[] = [];
			Object.assign(window, {
				releaseGeneration: () => {
					for (const run of pending.splice(0)) run();
				},
			});
			Object.defineProperty(window, 'setTimeout', {
				value: (handler: TimerHandler, delay?: number, ...args: unknown[]) => {
					if (delay !== 50 || typeof handler !== 'function') {
						return original(handler, delay, ...args);
					}
					const timer = original(() => handler(...args), 60_000);
					pending.push(() => {
						clearTimeout(timer);
						handler(...args);
					});
					return timer;
				},
			});
		});
		await createToolPage('dummy-data').goto();
		const save = page.getByRole('button', { name: '保存', exact: true });
		const copy = page.getByRole('button', { name: 'コピー', exact: true });
		const release = () =>
			page.evaluate(() => {
				(
					window as unknown as { releaseGeneration: () => void }
				).releaseGeneration();
			});
		await expect(page.getByText('生成中...', { exact: true })).toBeVisible();
		await expect(save).toBeDisabled();
		await expect(copy).toBeDisabled();
		await release();
		await expect(save).toBeEnabled();

		const count = page.locator('input[type="number"]');
		await count.fill('0');
		await expect(save).toBeDisabled();
		await count.fill('5');
		await page.getByRole('tab', { name: 'CSV', exact: true }).click();
		await expect(page.getByText('生成中...', { exact: true })).toBeVisible();
		await expect(save).toBeDisabled();
		await expect(copy).toBeDisabled();
		await release();
		await expect(save).toBeEnabled();
		const downloaded = page.waitForEvent('download');
		await save.click();
		const download = await downloaded;
		const stream = await download.createReadStream();
		const chunks: Buffer[] = [];
		for await (const chunk of stream) chunks.push(Buffer.from(chunk));
		expect(
			Buffer.concat(chunks).toString('utf8').trim().split('\n'),
		).toHaveLength(6);
	});
	test('should load the page correctly', async ({ page, createToolPage }) => {
		const toolPage = createToolPage('dummy-data');
		await toolPage.goto();
		await toolPage.expectTitle(
			'ダミーデータ作成ツール｜日本語の氏名・住所・電話番号を一括生成 | CODE:LIFE Tools',
		);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'ダミーデータ生成（日本語）',
		);
		await toolPage.expectSafetyBadge();
	});

	test('should generate dummy data and switch formats', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('dummy-data');
		await toolPage.goto();

		// 1. Check if the default preview data is generated in JSON
		const previewContainer = page.locator('pre');
		await expect(previewContainer).toBeVisible();
		await expect(previewContainer).toContainText('"name"');

		// 2. Change count to 5
		const countInput = page.locator('input[type="number"]');
		await countInput.fill('5');

		// 3. Switch format to CSV
		await page.getByRole('tab', { name: 'CSV' }).click();

		// 4. Verify output changes to CSV layout (Japanese header, no JSON quoting)
		await expect(previewContainer).toContainText('氏名');
		await expect(previewContainer).not.toContainText('"name"');
	});
	test('TSV出力の1行目も日本語ラベルになる', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('dummy-data');
		await toolPage.goto();

		const previewContainer = page.locator('pre');
		await expect(previewContainer).toBeVisible();

		await page.getByRole('tab', { name: 'TSV' }).click();

		await expect(previewContainer).toContainText('氏名');
		await expect(previewContainer).not.toContainText('"name"');
		const headerLine = (await previewContainer.textContent())
			?.split('\n')[0]
			?.trim();
		expect(headerLine).not.toContain('name');
	});

	test('形式切替(JSON→CSV→TSV→JSON)ではレコードが再生成されない', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('dummy-data');
		await toolPage.goto();

		const previewContainer = page.locator('pre');
		await expect(previewContainer).toBeVisible();
		await expect(previewContainer).toContainText('"name"');
		const jsonBefore = await previewContainer.textContent();
		const emails = [
			...(jsonBefore ?? '').matchAll(/[a-z]+\.[a-z]+@[a-z.]+/g),
		].map((m) => m[0]);
		expect(emails.length).toBeGreaterThan(0);

		await page.getByRole('tab', { name: 'CSV' }).click();
		await expect(previewContainer).toContainText('氏名');
		const csvText = await previewContainer.textContent();
		for (const email of emails) {
			expect(csvText).toContain(email);
		}

		await page.getByRole('tab', { name: 'TSV' }).click();
		await expect(previewContainer).toContainText('氏名');
		const tsvText = await previewContainer.textContent();
		for (const email of emails) {
			expect(tsvText).toContain(email);
		}

		await page.getByRole('tab', { name: 'JSON' }).click();
		await expect(previewContainer).toContainText('"name"');
		const jsonAfter = await previewContainer.textContent();
		expect(jsonAfter).toEqual(jsonBefore);
	});

	test('同一設定の再生成クリックで出力が変わる', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('dummy-data');
		await toolPage.goto();

		const previewContainer = page.locator('pre');
		await expect(previewContainer).toBeVisible();
		const before = await previewContainer.textContent();

		await page.getByRole('button', { name: '再生成' }).click();
		await expect
			.poll(async () => previewContainer.textContent())
			.not.toEqual(before);
	});
});

test.describe('生成件数の入力と項目の並べ替え（#814）', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('dummy-data').goto();
	});

	test('生成件数はBackspaceで空にでき、打った値がそのまま反映される', async ({
		page,
	}) => {
		const count = page.getByLabel('生成件数 (1〜1000)');
		await count.click();
		await count.press('End');
		await count.press('Backspace');
		await count.press('Backspace');
		await expect(count).toHaveValue('');
		await expect(page.getByTestId('dummy-data-error')).toBeVisible();
		await expect(page.getByTestId('dummy-data-error')).toHaveText(
			'生成件数は 1〜1000 件の範囲で指定してください。',
		);
		await expect(page.getByRole('button', { name: '保存' })).toBeDisabled();

		await count.pressSequentially('25');
		await expect(count).toHaveValue('25');
		await expect(page.getByTestId('dummy-data-error')).toHaveCount(0);

		await page.getByRole('tab', { name: 'CSV' }).click();
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '保存' }).click();
		const csv = fs.readFileSync(await (await downloadPromise).path(), 'utf8');
		// 見出し1行＋25件
		expect(csv.trimEnd().split('\n')).toHaveLength(26);
	});

	test('キーボードで項目を並べ替えると出力の列順に反映され、端ではフォーカスが反対のボタンへ移る', async ({
		page,
	}) => {
		const preview = page.getByTestId('dummy-data-preview');
		await page.getByRole('tab', { name: 'CSV' }).click();
		await expect(preview).toContainText(
			'氏名,フリガナ,メールアドレス,電話番号',
		);

		// 先頭の「氏名」は前へ移動できない
		await expect(
			page.getByRole('button', { name: '氏名を前へ移動' }),
		).toBeDisabled();

		const up = page.getByRole('button', { name: 'フリガナを前へ移動' });
		await up.focus();
		await page.keyboard.press('Enter');
		// 先頭に着いたので「前へ」は無効になり、フォーカスは「後ろへ」へ移る
		await expect(
			page.getByRole('button', { name: 'フリガナを前へ移動' }),
		).toBeDisabled();
		await expect(
			page.getByRole('button', { name: 'フリガナを後ろへ移動' }),
		).toBeFocused();
		await expect(preview).toContainText(
			'フリガナ,氏名,メールアドレス,電話番号',
		);

		await page.keyboard.press('Enter');
		await expect(preview).toContainText(
			'氏名,フリガナ,メールアドレス,電話番号',
		);
		await expect(
			page.getByRole('button', { name: 'フリガナを後ろへ移動' }),
		).toBeFocused();
	});
});
