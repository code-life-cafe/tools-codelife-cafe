import fs from 'node:fs';
import { expect, test } from './fixtures/base';

const lpPath = '/dummy-data/phone/';
const canonical = `https://tools.codelife.cafe${lpPath}`;
const PHONE =
	/^(0[789]0-[1-9]\d{3}-\d{4}|050-[1-9]\d{3}-\d{4}|0\d{1,3}-[2-9]\d{1,3}-\d{4})$/;

const listItems = (page: import('@playwright/test').Page) =>
	page.getByTestId('dummy-phone-list').locator('li > span:first-child');

test.describe('ダミー電話番号のLP（/dummy-data/phone/）', () => {
	test('SEO・形式の表・FAQ・相互リンク', async ({ page }) => {
		await page.goto(lpPath);
		await expect(page).toHaveTitle(
			'ダミー電話番号生成｜携帯・固定・050の架空の番号をランダムに作成（無料） | CODE:LIFE Tools',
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
		await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
			'content',
			'https://tools.codelife.cafe/og/dummy-data.png',
		);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'ダミー電話番号を作る（携帯・固定・IP電話）',
		);
		await expect(page.getByTestId('phone-format-table')).toContainText(
			'070・080・090',
		);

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
		expect(
			breadcrumbs.itemListElement.map((i: { item: string }) => i.item),
		).toEqual([
			'https://tools.codelife.cafe/',
			'https://tools.codelife.cafe/dummy-data/',
			canonical,
		]);
		const faq = page.getByRole('region', { name: 'よくある質問 (FAQ)' });
		const structuredFaq = graphs.find((node) => node['@type'] === 'FAQPage');
		expect(structuredFaq.mainEntity).toHaveLength(6);
		for (const question of structuredFaq.mainEntity) {
			await expect(faq).toContainText(question.name);
			await expect(faq).toContainText(question.acceptedAnswer.text);
		}

		await page
			.getByRole('link', { name: 'ダミーデータ生成ツールへ', exact: true })
			.click();
		await expect(page).toHaveURL(/\/dummy-data\/$/);
		await page.getByRole('link', { name: /ダミー電話番号だけを作る/ }).click();
		await expect(page).toHaveURL(new RegExp(`${lpPath}$`));
	});

	test('初期表示で3種類の電話番号を10件作り、ハイフンは表示だけ切り替わる', async ({
		page,
	}) => {
		await page.goto(lpPath);
		for (const name of ['携帯電話', '固定電話', 'IP電話（050）']) {
			await expect(page.getByRole('checkbox', { name })).toBeChecked();
		}
		await expect(page.getByText('10件を生成しました')).toBeVisible();
		await expect(listItems(page)).toHaveCount(10);
		const withHyphen = await listItems(page).allTextContents();
		for (const value of withHyphen) expect(value).toMatch(PHONE);

		await page.getByRole('checkbox', { name: /ハイフンを入れる/ }).click();
		const withoutHyphen = withHyphen.map((v) => v.replaceAll('-', ''));
		await expect
			.poll(async () => listItems(page).allTextContents())
			.toEqual(withoutHyphen);

		await page.getByRole('button', { name: '再生成' }).click();
		await expect
			.poll(async () => listItems(page).allTextContents())
			.not.toEqual(withoutHyphen);
	});

	test('種類を1つに絞れる・すべて外すと警告してコピーと保存を止める', async ({
		page,
	}) => {
		await page.goto(lpPath);
		await page.getByRole('checkbox', { name: '固定電話' }).click();
		await page.getByRole('checkbox', { name: 'IP電話（050）' }).click();
		await expect
			.poll(async () =>
				(await listItems(page).allTextContents()).every((v) =>
					/^0[789]0-[1-9]\d{3}-\d{4}$/.test(v),
				),
			)
			.toBe(true);

		await page.getByRole('checkbox', { name: '携帯電話' }).click();
		await expect(page.getByRole('alert')).toHaveText(
			'電話番号の種類を1つ以上選択してください。',
		);
		await expect(page.getByRole('button', { name: 'コピー' })).toBeDisabled();
		await expect(
			page.getByRole('button', { name: 'CSVで保存' }),
		).toBeDisabled();
		await expect(page.getByRole('button', { name: '再生成' })).toBeDisabled();
	});

	test('上限1,000件を作り、表示は100件・コピーとCSV保存は全件', async ({
		page,
		context,
	}) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.goto(lpPath);
		const count = page.getByLabel(/生成件数/);
		await count.fill('1000');
		await expect(page.getByText(/1,000件を生成しました/)).toBeVisible();
		await expect(listItems(page)).toHaveCount(100);

		await page.getByRole('button', { name: 'コピー' }).click();
		const copied = await page.evaluate(() => navigator.clipboard.readText());
		const lines = copied.split('\n');
		expect(lines).toHaveLength(1000);
		for (const value of lines) expect(value).toMatch(PHONE);

		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: 'CSVで保存' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('dummy-phone.csv');
		const csv = fs.readFileSync(await download.path(), 'utf8').split('\n');
		expect(csv[0]).toBe('電話番号,種類');
		expect(csv).toHaveLength(1001);
		expect(csv.slice(1).map((row) => row.split(',')[0])).toEqual(lines);

		// 上限を超える値はフォーカスを外すと上限に戻る
		await count.fill('1001');
		await count.blur();
		await expect(count).toHaveValue('1000');
	});

	test('テキストで保存すると1行1件のファイルになる', async ({ page }) => {
		await page.goto(lpPath);
		await expect(listItems(page)).toHaveCount(10);
		const shown = await listItems(page).allTextContents();
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: 'テキストで保存' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('dummy-phone.txt');
		expect(fs.readFileSync(await download.path(), 'utf8')).toBe(
			shown.join('\n'),
		);
	});

	for (const width of [375, 1440]) {
		test(`${width}px で横にはみ出さない`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await page.goto(lpPath);
			await expect(listItems(page)).toHaveCount(10);
			const overflow = await page.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth,
			);
			expect(overflow).toBeLessThanOrEqual(0);
		});
	}
});
