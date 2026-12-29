import { JSON_SYNTAX_ERROR_CASES } from '../fixtures/json-syntax-errors';
import { expect, test } from './fixtures/base';

test.describe('JSON diff（構造比較）', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('json-diff').goto();
	});

	test('ページ表示と初期状態', async ({ page, createToolPage }) => {
		const toolPage = createToolPage('json-diff');
		await toolPage.expectTitle('JSON diff');
		await toolPage.expectSafetyBadge();
		await expect(page.locator('h1')).toContainText('JSON diff');
		await expect(page.getByTestId('json-diff-status')).toContainText(
			'2つのJSONを入力すると',
		);
		await expect(
			page.getByRole('button', { name: '差分をコピー' }),
		).toBeDisabled();
		await expect(page.getByRole('button', { name: /クリア/ })).toBeDisabled();
	});

	test('追加・削除・変更をJSONパス付きで表示する', async ({ page }) => {
		await page
			.getByLabel('変更前のJSON')
			.fill('{"a":1,"b":2,"c":{"d":"x"},"list":[1,2]}');
		await page
			.getByLabel('変更後のJSON')
			.fill('{"c":{"d":"y"},"a":"1","list":[1,2,3],"new":true}');

		const status = page.getByTestId('json-diff-status');
		await expect(status).toContainText('5件の差分');
		await expect(status).toContainText('追加 2');
		await expect(status).toContainText('削除 1');
		await expect(status).toContainText('変更 2');

		const items = page.getByTestId('json-diff-list').locator('li');
		await expect(items).toHaveCount(5);
		const changedA = items.filter({ hasText: '$.a' }).first();
		await expect(changedA).toHaveAttribute('data-kind', 'changed');
		await expect(changedA).toContainText('変更前（数値）');
		await expect(changedA).toContainText('変更後（文字列）');
		await expect(items.filter({ hasText: '$.b' })).toHaveAttribute(
			'data-kind',
			'removed',
		);
		await expect(items.filter({ hasText: '$.list[2]' })).toHaveAttribute(
			'data-kind',
			'added',
		);
		await expect(items.filter({ hasText: '$.c.d' })).toContainText('"y"');
	});

	test('キーの並び順と整形の違いは差分にしない', async ({ page }) => {
		await page.getByLabel('変更前のJSON').fill('{"a":1,"b":[1,2]}');
		await page
			.getByLabel('変更後のJSON')
			.fill('{\n  "b": [1, 2],\n  "a": 1\n}');
		await expect(page.getByTestId('json-diff-status')).toContainText(
			'差分はありません',
		);
		await expect(page.getByTestId('json-diff-list')).toHaveCount(0);
	});

	test('配列の並び順の違いを無視する設定', async ({ page }) => {
		await page.getByLabel('変更前のJSON').fill('{"tags":["a","b","c"]}');
		await page.getByLabel('変更後のJSON').fill('{"tags":["c","a","b"]}');
		await expect(page.getByTestId('json-diff-status')).toContainText(
			'3件の差分',
		);
		await page
			.getByRole('checkbox', { name: /配列の並び順の違いを無視/ })
			.check();
		await expect(page.getByTestId('json-diff-status')).toContainText(
			'差分はありません',
		);
	});

	test('書き間違いの種類によらず、位置（行・列）を表示する（#1133）', async ({
		page,
	}) => {
		await page.getByLabel('変更後のJSON').fill('{"a":1}');
		for (const item of JSON_SYNTAX_ERROR_CASES) {
			await page.getByLabel('変更前のJSON').fill(item.input);
			await expect(page.getByRole('alert'), item.name).toContainText(
				`変更前: JSONの構文エラーです（${item.line}行目 ${item.column}文字目付近）。`,
			);
		}
	});

	test('構文エラーは入力欄ごとに位置付きで表示する', async ({ page }) => {
		await page.getByLabel('変更前のJSON').fill('{"a":1,}');
		await page.getByLabel('変更後のJSON').fill('{"a":1}');
		const alert = page.getByRole('alert');
		await expect(alert).toHaveCount(1);
		await expect(alert).toContainText('変更前: JSONの構文エラーです（1行目');
		await expect(page.getByLabel('変更前のJSON')).toHaveAttribute(
			'aria-invalid',
			'true',
		);
		await expect(page.getByLabel('変更後のJSON')).not.toHaveAttribute(
			'aria-invalid',
			'true',
		);
		await expect(page.getByTestId('json-diff-list')).toHaveCount(0);

		// 片方だけ入力したときは、エラーではなく案内を出す
		await page.getByLabel('変更前のJSON').fill('{"a":1}');
		await page.getByLabel('変更後のJSON').fill('');
		await expect(page.getByRole('alert')).toHaveCount(0);
		await expect(page.getByTestId('json-diff-status')).toContainText(
			'もう一方のJSONも入力してください',
		);
	});

	test('サンプル・左右の入れ替え・クリアをキーボードで操作できる', async ({
		page,
	}) => {
		const sample = page.getByRole('button', { name: 'サンプルを入れる' });
		await sample.focus();
		await sample.press('Enter');
		const status = page.getByTestId('json-diff-status');
		await expect(status).toContainText('件の差分');
		const added = page
			.getByTestId('json-diff-list')
			.locator('li[data-kind="added"]');
		await expect(added.filter({ hasText: '$.updatedAt' })).toHaveCount(1);

		await page.getByRole('button', { name: '左右を入れ替え' }).click();
		await expect(
			page
				.getByTestId('json-diff-list')
				.locator('li[data-kind="removed"]')
				.filter({ hasText: '$.updatedAt' }),
		).toHaveCount(1);

		await page.getByRole('button', { name: /クリア/ }).click();
		await expect(page.getByLabel('変更前のJSON')).toHaveValue('');
		await expect(page.getByLabel('変更後のJSON')).toHaveValue('');
		await expect(status).toContainText('2つのJSONを入力すると');
	});

	test('差分をテキストでコピーできる', async ({ page, context }, testInfo) => {
		test.skip(
			testInfo.project.name !== 'chromium',
			'クリップボードの読み取りはデスクトップChromiumだけで確認する',
		);
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.getByLabel('変更前のJSON').fill('{"a":1,"b":2}');
		await page.getByLabel('変更後のJSON').fill('{"a":2,"c":3}');
		await page.getByRole('button', { name: '差分をコピー' }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe('~ $.a: 1 → 2\n- $.b: 2\n+ $.c: 3');
	});

	test('設定値だけを保存し、入力したJSONは保存しない', async ({ page }) => {
		await page
			.getByRole('checkbox', { name: /配列の並び順の違いを無視/ })
			.check();
		await page.getByLabel('変更前のJSON').fill('{"secretKey":"himitsu"}');
		await page.getByLabel('変更後のJSON').fill('{"secretKey":"himitsu2"}');
		await expect(page.getByTestId('json-diff-status')).toContainText(
			'1件の差分',
		);
		const stored = await page.evaluate(() => ({ ...localStorage }));
		expect(JSON.parse(stored['tool_settings_json-diff'])).toEqual({
			ignoreArrayOrder: true,
		});
		expect(JSON.stringify(stored)).not.toContain('himitsu');
		expect(JSON.stringify(stored)).not.toContain('secretKey');

		await page.reload();
		await expect(
			page.getByRole('checkbox', { name: /配列の並び順の違いを無視/ }),
		).toBeChecked();
		await expect(page.getByLabel('変更前のJSON')).toHaveValue('');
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
		await page.getByLabel('変更前のJSON').fill('{"token":"do-not-send"}');
		await page.getByLabel('変更後のJSON').fill('{"token":"do-not-send-2"}');
		await expect(page.getByTestId('json-diff-status')).toContainText(
			'1件の差分',
		);
		expect(external).toEqual([]);
	});

	test('配列の要素の中にある配列も、並び順の違いを無視できる', async ({
		page,
	}) => {
		await page
			.getByLabel('変更前のJSON')
			.fill('{"users":[{"roles":["a","b"]}]}');
		await page
			.getByLabel('変更後のJSON')
			.fill('{"users":[{"roles":["b","a"]}]}');
		const status = page.getByTestId('json-diff-status');
		await expect(status).toContainText('2件の差分');
		await page.getByLabel('配列の並び順の違いを無視する').click();
		await expect(status).toContainText('差分はありません');
	});

	test('差分が多いときは先頭の500件だけを表示し、上限到達を知らせる', async ({
		page,
	}) => {
		const numbers = (count: number, offset: number) =>
			JSON.stringify(Array.from({ length: count }, (_, i) => i + offset));
		await page.getByLabel('変更前のJSON').fill(numbers(501, 0));
		await page.getByLabel('変更後のJSON').fill(numbers(501, 1000));
		const status = page.getByTestId('json-diff-status');
		await expect(status).toContainText('501件の差分');
		await expect(status).not.toContainText('上限に達したため以降は省略');
		await expect(page.getByTestId('json-diff-list').locator('li')).toHaveCount(
			500,
		);
		await expect(
			page.getByText('画面には先頭の500件を表示しています。'),
		).toBeVisible();

		await page.getByLabel('変更前のJSON').fill(numbers(5001, 0));
		await page.getByLabel('変更後のJSON').fill(numbers(5001, 10000));
		await expect(status).toContainText('上限に達したため以降は省略');
		await expect(page.getByTestId('json-diff-list').locator('li')).toHaveCount(
			500,
		);
	});

	test('PC・スマホで操作エリアが横にはみ出さない', async ({ page }) => {
		const long = 'x'.repeat(300);
		await page.getByLabel('変更前のJSON').fill(`{"${long}":"${long}"}`);
		await page.getByLabel('変更後のJSON').fill(`{"${long}":"${long}y"}`);
		await expect(page.getByTestId('json-diff-status')).toContainText(
			'1件の差分',
		);
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			await expect(page.getByTestId('json-diff-list')).toBeVisible();
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
		}
	});
});
