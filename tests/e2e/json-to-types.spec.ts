import { JSON_SYNTAX_ERROR_CASES } from '../fixtures/json-syntax-errors';
import { expect, test } from './fixtures/base';

test.describe('JSON→型定義生成', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('json-to-types').goto();
	});

	test('ページ表示と初期状態', async ({ page, createToolPage }) => {
		const toolPage = createToolPage('json-to-types');
		await toolPage.expectTitle('JSONから型定義を生成');
		await toolPage.expectSafetyBadge();
		await expect(page.locator('h1')).toContainText('JSON→型定義生成');
		await expect(page.getByTestId('json-to-types-status')).toContainText(
			'JSONを入力すると',
		);
		await expect(
			page.getByRole('button', { name: 'コードをコピー' }),
		).toBeDisabled();
		await expect(page.getByRole('button', { name: /クリア/ })).toBeDisabled();
		await expect(
			page.getByRole('radio', { name: 'TypeScript' }),
		).toHaveAttribute('aria-checked', 'true');
	});

	test('JSONからTypeScriptの型を生成する', async ({ page }) => {
		await page
			.getByLabel('JSON', { exact: true })
			.fill(
				'{"id":1,"name":"山田","profile":{"age":30},"users":[{"id":1},{"id":2,"admin":true,"email":null}]}',
			);
		const output = page.getByTestId('json-to-types-output');
		await expect(output).toContainText('export interface Root {');
		await expect(output).toContainText('profile: Profile;');
		await expect(output).toContainText('users: User[];');
		await expect(output).toContainText('admin?: boolean;');
		await expect(output).toContainText('email?: null;');
		await expect(output).toContainText('export interface Profile {');
	});

	test('出力形式を Zod・JSON Schema に切り替えられる', async ({ page }) => {
		await page
			.getByLabel('JSON', { exact: true })
			.fill('{"name":"a","tags":["x"],"note":null}');
		const output = page.getByTestId('json-to-types-output');

		await page.getByRole('radio', { name: 'Zod' }).click();
		await expect(
			page.getByRole('heading', { name: '生成結果（Zod）' }),
		).toBeVisible();
		await expect(output).toContainText("import { z } from 'zod';");
		await expect(output).toContainText('tags: z.array(z.string()),');
		await expect(output).toContainText(
			'export type Root = z.infer<typeof rootSchema>;',
		);

		await page.getByRole('radio', { name: 'JSON Schema' }).click();
		const schema = JSON.parse((await output.textContent()) ?? '');
		expect(schema).toEqual({
			$schema: 'https://json-schema.org/draft/2020-12/schema',
			title: 'Root',
			type: 'object',
			properties: {
				name: { type: 'string' },
				tags: { type: 'array', items: { type: 'string' } },
				note: { type: 'null' },
			},
			required: ['name', 'tags', 'note'],
		});
	});

	test('ルートの型名を変更できる', async ({ page }) => {
		await page.getByLabel('JSON', { exact: true }).fill('[{"a":1}]');
		await page.getByLabel('ルートの型名').fill('order list');
		await expect(page.getByText('使用する型名: OrderList')).toBeVisible();
		const output = page.getByTestId('json-to-types-output');
		await expect(output).toContainText(
			'export type OrderList = OrderListItem[];',
		);
		await page.getByLabel('ルートの型名').fill('');
		await expect(output).toContainText('export type Root = RootItem[];');
	});

	test('書き間違いの種類によらず、位置（行・列）を表示する（#1133）', async ({
		page,
	}) => {
		const input = page.getByLabel('JSON', { exact: true });
		for (const item of JSON_SYNTAX_ERROR_CASES) {
			await input.fill(item.input);
			await expect(page.getByRole('alert'), item.name).toContainText(
				`JSONの構文エラーです（${item.line}行目 ${item.column}文字目付近）。`,
			);
		}
	});

	test('構文エラーは位置付きで表示する', async ({ page }) => {
		const input = page.getByLabel('JSON', { exact: true });
		await input.fill('{\n  "a": 1,\n}');
		await expect(page.getByRole('alert')).toContainText(
			'JSONの構文エラーです（3行目',
		);
		await expect(input).toHaveAttribute('aria-invalid', 'true');
		await expect(page.getByTestId('json-to-types-output')).toHaveCount(0);
		await expect(
			page.getByRole('button', { name: 'コードをコピー' }),
		).toBeDisabled();

		await input.fill('{"a":1}');
		await expect(page.getByRole('alert')).toHaveCount(0);
		await expect(page.getByTestId('json-to-types-output')).toContainText(
			'a: number;',
		);
	});

	test('サンプル・クリアと出力形式をキーボードで操作できる', async ({
		page,
	}) => {
		const sample = page.getByRole('button', { name: 'サンプルを入れる' });
		await sample.focus();
		await sample.press('Enter');
		const output = page.getByTestId('json-to-types-output');
		await expect(output).toContainText('orders: Order[];');
		await expect(output).toContainText('coupon?: string;');
		await expect(output).toContainText('shippedAt: string | null;');

		const tsRadio = page.getByRole('radio', { name: 'TypeScript' });
		await tsRadio.focus();
		await page.keyboard.press('ArrowRight');
		await expect(page.getByRole('radio', { name: 'Zod' })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(output).toContainText('export const orderSchema');

		// 出力欄にもキーボードで入れる（スクロールのため）
		await output.focus();
		await expect(output).toBeFocused();

		const clear = page.getByRole('button', { name: /クリア/ });
		await clear.focus();
		await clear.press('Enter');
		await expect(page.getByLabel('JSON', { exact: true })).toHaveValue('');
		await expect(page.getByTestId('json-to-types-status')).toContainText(
			'JSONを入力すると',
		);
	});

	test('生成したコードをコピーできる', async ({ page, context }, testInfo) => {
		test.skip(
			testInfo.project.name !== 'chromium',
			'クリップボードの読み取りはデスクトップChromiumだけで確認する',
		);
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.getByLabel('JSON', { exact: true }).fill('{"a":1}');
		await page.getByRole('button', { name: 'コードをコピー' }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe('export interface Root {\n  a: number;\n}\n');
	});

	test('設定値だけを保存し、入力したJSONは保存しない', async ({ page }) => {
		await page.getByRole('radio', { name: 'JSON Schema' }).click();
		await page.getByLabel('ルートの型名').fill('Payload');
		await page
			.getByLabel('JSON', { exact: true })
			.fill('{"secretKey":"himitsu"}');
		await expect(page.getByTestId('json-to-types-output')).toContainText(
			'"title": "Payload"',
		);
		const stored = await page.evaluate(() => ({ ...localStorage }));
		expect(JSON.parse(stored['tool_settings_json-to-types'])).toEqual({
			format: 'json-schema',
			rootName: 'Payload',
		});
		expect(JSON.stringify(stored)).not.toContain('himitsu');
		expect(JSON.stringify(stored)).not.toContain('secretKey');

		await page.reload();
		await expect(
			page.getByRole('radio', { name: 'JSON Schema' }),
		).toHaveAttribute('aria-checked', 'true');
		await expect(page.getByLabel('ルートの型名')).toHaveValue('Payload');
		await expect(page.getByLabel('JSON', { exact: true })).toHaveValue('');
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
			.getByLabel('JSON', { exact: true })
			.fill('{"token":"do-not-send"}');
		await expect(page.getByTestId('json-to-types-output')).toContainText(
			'token: string;',
		);
		expect(external).toEqual([]);
	});

	test('PC・スマホで操作エリアが横にはみ出さない', async ({ page }) => {
		const long = 'x'.repeat(300);
		await page
			.getByLabel('JSON', { exact: true })
			.fill(`{"${long}":"${long}","nested":{"${long}":[1]}}`);
		const output = page.getByTestId('json-to-types-output');
		await expect(output).toContainText('nested: Nested;');
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			await expect(output).toBeVisible();
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
		}
	});
});
