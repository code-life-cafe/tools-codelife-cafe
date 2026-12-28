import { JSON_SYNTAX_ERROR_CASES } from '../fixtures/json-syntax-errors';
import { expect, test } from './fixtures/base';

test.describe('YAML ⇔ JSON ⇔ TOML 変換ツール', () => {
	test('ページが正しく表示されること', async ({ createToolPage }) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();
		await toolPage.expectTitle('YAML ⇔ JSON ⇔ TOML 変換ツール');
		await toolPage.expectSafetyBadge();
	});

	test('サンプル読込: k8s ConfigMap風YAML → JSON', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		await page.getByRole('combobox', { name: 'サンプルを読み込み' }).click();
		await page
			.getByRole('option', { name: 'k8s ConfigMap風 YAML → JSON' })
			.click();

		await expect(page.getByLabel('YAML入力')).toHaveValue(/apiVersion: v1/);
		await expect(page.getByLabel('JSON出力')).toHaveValue(
			/"MAX_CONNECTIONS": "100"/,
		);
	});

	test('Swapボタンで From/To と入力/出力の内容が入れ替わる', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		await page.getByLabel('YAML入力').fill('name: 太郎\nage: 30\n');
		await expect(page.getByLabel('JSON出力')).toHaveValue(
			'{\n  "name": "太郎",\n  "age": 30\n}',
		);

		await page
			.getByRole('button', { name: 'From/Toと入力/出力を入れ替え' })
			.click();

		await expect(page.getByLabel('JSON入力')).toHaveValue(
			'{\n  "name": "太郎",\n  "age": 30\n}',
		);
		await expect(page.getByLabel('YAML出力')).toHaveValue(
			'name: 太郎\nage: 30\n',
		);
	});

	test('不正なJSONでL{row}:C{col}付きエラーが表示されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		await page.getByRole('combobox', { name: '変換元の形式' }).click();
		await page.getByRole('option', { name: 'JSON', exact: true }).click();

		await page.getByLabel('JSON入力').fill('{"a": 1,}');
		const error = page.getByTestId('yaml-json-toml-error');
		await expect(error).toContainText('L1:C9');
		await expect(error).toContainText('JSON');
	});

	test('JSONの書き間違いの種類によらず、位置（行・列）を表示する（#1133）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('yaml-json-toml').goto();
		await page.getByRole('combobox', { name: '変換元の形式' }).click();
		await page.getByRole('option', { name: 'JSON', exact: true }).click();
		const error = page.getByTestId('yaml-json-toml-error');
		for (const item of JSON_SYNTAX_ERROR_CASES) {
			await page.getByLabel('JSON入力').fill(item.input);
			await expect(error, item.name).toContainText(
				`L${item.line}:C${item.column} — JSONの構文エラーです。`,
			);
		}
	});

	test('不正なYAMLで行番号付きエラーが表示されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		await page.getByLabel('YAML入力').fill('a: [1, 2\nb: 3');
		const error = page.getByTestId('yaml-json-toml-error');
		await expect(error).toContainText('L2:C1');
		await expect(error).toContainText('YAML');
	});

	test('安全整数を超える整数はエラーにし、古いJSONを残さない（#567）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		const input = page.getByLabel('YAML入力');
		const output = page.getByLabel('JSON出力');
		await input.fill('id: 1\n');
		await expect(output).toHaveValue('{\n  "id": 1\n}');

		await input.fill('id: 9007199254740993\n');
		const error = page.getByTestId('yaml-json-toml-error');
		await expect(error).toContainText('id');
		// 古いJSONは表示されず、コピーもできない
		await expect(output).toHaveCount(0);
		await expect(page.getByRole('button', { name: /コピー/ })).toHaveCount(0);

		await input.fill('id: "9007199254740993"\n');
		await expect(output).toHaveValue('{\n  "id": "9007199254740993"\n}');
	});

	test('不正なTOMLで行番号付きエラーが表示されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		await page.getByRole('combobox', { name: '変換元の形式' }).click();
		await page.getByRole('option', { name: 'TOML', exact: true }).click();

		await page.getByLabel('TOML入力').fill('a = [1, 2\nb = 3');
		const error = page.getByTestId('yaml-json-toml-error');
		// smol-toml 1.9以降は閉じ括弧が無い配列を、不正トークンのある2行目先頭に報告する
		await expect(error).toContainText('L2:C1');
		await expect(error).toContainText('TOML');
	});

	for (const format of ['JSON', 'YAML', 'TOML']) {
		for (const sortKeys of [false, true]) {
			test(`循環エイリアスで古い${format}とコピーを消し、正常アンカーで復帰する（ソート${sortKeys ? 'ON' : 'OFF'}、#577）`, async ({
				page,
				createToolPage,
			}) => {
				await createToolPage('yaml-json-toml').goto();
				await page.getByRole('combobox', { name: '変換先の形式' }).click();
				await page.getByRole('option', { name: format, exact: true }).click();
				if (sortKeys) {
					await page.getByRole('switch', { name: 'キーソート' }).click();
				}

				const input = page.getByLabel('YAML入力');
				const output = page.getByLabel(`${format}出力`);
				const copy = page.getByRole('button', { name: 'コピー', exact: true });
				const error = page.getByTestId('yaml-json-toml-error');
				await input.fill('base: &base {name: 変更前}\ncopy: *base');
				await expect(output).toHaveValue(/変更前/);
				await expect(copy).toBeEnabled();

				await input.fill('root: &root {self: *root}');
				await expect(error).toContainText('循環参照');
				await expect(output).toHaveCount(0);
				await expect(copy).toHaveCount(0);

				await input.fill('base: &base {name: 復帰後}\ncopy: *base');
				await expect(error).toHaveCount(0);
				await expect(output).toHaveValue(/復帰後/);
				await expect(output).not.toHaveValue(/変更前/);
				await expect(copy).toBeEnabled();
			});
		}
	}

	test('非有限数をJSONのnullへ変換すると警告を表示し、変換とコピーは継続する（#575）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('yaml-json-toml').goto();
		const input = page.getByLabel('YAML入力');
		const output = page.getByLabel('JSON出力');
		const warning = page.getByText(/^警告: JSONでは非有限数/);
		await input.fill('value: .inf\nother: .nan');
		await expect(output).toHaveValue('{\n  "value": null,\n  "other": null\n}');
		await expect(warning).toBeVisible();
		await expect(
			page.getByRole('button', { name: 'コピー', exact: true }),
		).toBeEnabled();
		await input.fill('value: 1');
		await expect(output).toHaveValue('{\n  "value": 1\n}');
		await expect(warning).toHaveCount(0);
	});

	test('JSONルート配列 → TOML は専用エラーになること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		await page.getByRole('combobox', { name: '変換元の形式' }).click();
		await page.getByRole('option', { name: 'JSON', exact: true }).click();
		await page.getByRole('combobox', { name: '変換先の形式' }).click();
		await page.getByRole('option', { name: 'TOML', exact: true }).click();

		await page.getByLabel('JSON入力').fill('[1, 2, 3]');
		const error = page.getByTestId('yaml-json-toml-error');
		await expect(error).toContainText('TOML');
		await expect(error).toContainText('配列');
	});

	test('null含有 → TOML はキー単位パス付きの専用エラーになること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		await page.getByRole('combobox', { name: '変換元の形式' }).click();
		await page.getByRole('option', { name: 'JSON', exact: true }).click();
		await page.getByRole('combobox', { name: '変換先の形式' }).click();
		await page.getByRole('option', { name: 'TOML', exact: true }).click();

		await page.getByLabel('JSON入力').fill('{"settings":{"apiKey":null}}');
		const error = page.getByTestId('yaml-json-toml-error');
		await expect(error).toContainText('null');
		await expect(error).toContainText('settings.apiKey');
	});

	test('キーソートON/OFFとインデント幅切替が出力に反映されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		await page.getByRole('combobox', { name: '変換元の形式' }).click();
		await page.getByRole('option', { name: 'JSON', exact: true }).click();

		await page.getByLabel('JSON入力').fill('{"b":2,"a":1}');
		const output = page.getByLabel('JSON出力');
		await expect(output).toHaveValue('{\n  "b": 2,\n  "a": 1\n}');

		// キーソートON
		await page.getByRole('switch', { name: 'キーソート' }).click();
		await expect(output).toHaveValue('{\n  "a": 1,\n  "b": 2\n}');

		// インデント幅4
		await page.getByRole('combobox', { name: 'インデント幅' }).click();
		await page.getByRole('option', { name: '4スペース' }).click();
		await expect(output).toHaveValue('{\n    "a": 1,\n    "b": 2\n}');
	});

	test('TOMLはコンパクト表示非対応の注記が表示されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		await page.getByRole('combobox', { name: '変換元の形式' }).click();
		await page.getByRole('option', { name: 'JSON', exact: true }).click();
		await page.getByRole('combobox', { name: '変換先の形式' }).click();
		await page.getByRole('option', { name: 'TOML', exact: true }).click();

		await page.getByLabel('JSON入力').fill('{"a":1}');
		await page.getByRole('combobox', { name: 'インデント幅' }).click();
		await page.getByRole('option', { name: 'コンパクト' }).click();

		await expect(page.getByLabel('TOML出力')).toHaveValue('a = 1\n');
		await expect(page.getByText(/コンパクト表示/)).toBeVisible();
	});

	test('コピーが動作すること', async ({ page, createToolPage }) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		await page.getByLabel('YAML入力').fill('name: 太郎\n');
		await expect(page.getByLabel('JSON出力')).toHaveValue(
			'{\n  "name": "太郎"\n}',
		);
		await page.getByRole('button', { name: 'コピー', exact: true }).click();
		await expect(
			page.getByRole('button', { name: 'コピーしました' }),
		).toBeVisible();
	});

	test('レスポンシブ表示（375px / 1440px）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('yaml-json-toml');
		await toolPage.goto();

		await page.setViewportSize({ width: 375, height: 667 });
		await expect(page.getByLabel('YAML入力')).toBeVisible();
		await expect(page.getByLabel('JSON出力')).toBeVisible();

		await page.setViewportSize({ width: 1440, height: 900 });
		await expect(page.getByLabel('YAML入力')).toBeVisible();
		await expect(page.getByLabel('JSON出力')).toBeVisible();
	});
});
