import { expect, test } from './fixtures/base';
import { findUnnamedControls } from './helpers/unnamed-controls';

// 選択欄・スイッチ・色入力・数値入力に、スクリーンリーダーが読める名前があること（Issue #746）。
// 名前のない部品は「コンボボックス」「スイッチ」とだけ読まれ、何の設定か分からない。
type Control = {
	role: 'combobox' | 'switch' | 'spinbutton' | 'textbox' | 'button';
	name: string | RegExp;
};

const CASES: { slug: string; controls: Control[]; colorInputs?: string[] }[] = [
	{ slug: 'csv-editor', controls: [{ role: 'combobox', name: '区切り文字' }] },
	{
		slug: 'dummy-data',
		controls: [
			{ role: 'combobox', name: 'フィールドのプリセットを選ぶ' },
			{ role: 'spinbutton', name: '生成件数 (1〜1000)' },
		],
	},
	{
		slug: 'image-metadata',
		controls: [{ role: 'combobox', name: '出力形式' }],
		colorInputs: ['JPEG背景色'],
	},
	{
		slug: 'masking',
		controls: [
			{ role: 'combobox', name: 'マスク文字' },
			{ role: 'combobox', name: '強度' },
			{ role: 'textbox', name: '元のテキスト' },
			{ role: 'textbox', name: /^マスキング後/ },
		],
	},
	{
		slug: 'mermaid',
		controls: [
			{ role: 'combobox', name: 'サンプル' },
			{ role: 'combobox', name: 'テーマ' },
		],
	},
	{
		slug: 'ogp',
		controls: [],
		colorInputs: ['背景色（色を選ぶ）', '文字色（色を選ぶ）'],
	},
	{
		slug: 'qr-generator',
		controls: [
			{ role: 'textbox', name: 'URLまたはテキスト' },
			{ role: 'combobox', name: 'サイズ' },
			{ role: 'combobox', name: 'エラー訂正レベル' },
			{ role: 'textbox', name: '前景色' },
			{ role: 'textbox', name: '背景色' },
		],
		colorInputs: ['前景色（色を選ぶ）', '背景色（色を選ぶ）'],
	},
	{
		slug: 'regex-tester',
		controls: [{ role: 'combobox', name: 'よく使うパターンから選ぶ' }],
	},
	{
		slug: 'sql-formatter',
		controls: [
			{ role: 'combobox', name: 'SQL方言' },
			{ role: 'combobox', name: 'インデント' },
		],
	},
	{
		slug: 'url-encoder',
		controls: [
			{ role: 'switch', name: 'デコードに切り替える（オフでエンコード）' },
		],
	},
	{
		slug: 'wareki-converter',
		controls: [
			{
				role: 'switch',
				name: '和暦から西暦への変換に切り替える（オフで西暦から和暦）',
			},
			{ role: 'spinbutton', name: '西暦（年）' },
		],
	},
	{
		slug: 'char-count',
		controls: [{ role: 'button', name: '入力テキストをクリア' }],
	},
];

test.describe('Accessibility: 操作部品のアクセシブルな名前', () => {
	for (const { slug, controls, colorInputs = [] } of CASES) {
		test(`/${slug}/ の選択欄・スイッチ・入力欄を名前で取得できる`, async ({
			page,
		}) => {
			await page.goto(`/${slug}/`);
			for (const { role, name } of controls) {
				await expect(
					page.getByRole(role, { name, exact: typeof name === 'string' }),
				).toBeVisible();
			}
			// input[type=color] はARIAロールを持たないため、ラベルで取得する
			for (const label of colorInputs) {
				const input = page.getByLabel(label, { exact: true });
				await expect(input).toBeVisible();
				await expect(input).toHaveAttribute('type', 'color');
			}
		});
	}

	test('名前のない選択欄・スイッチ・フォーム部品が対象ページに残っていない', async ({
		page,
	}) => {
		for (const { slug } of CASES) {
			await page.goto(`/${slug}/`);
			await expect(
				page.locator('astro-island[ssr][client="load"]'),
			).toHaveCount(0);
			const unnamed = await findUnnamedControls(page);
			expect(unnamed, `/${slug}/ に名前のない部品があります`).toEqual([]);
		}
	});
	// 検出ロジック自体の回帰（#808）。隠し部品の除外で、実際に名前のない部品を見逃さないこと
	test('名前のない部品の検出: 支援技術から隠れた操作不能な部品だけを除外する', async ({
		page,
	}) => {
		await page.setContent(`<!doctype html><html lang="ja"><body><main>
			<label for="named">名前あり</label><input id="named" type="text">
			<input id="unnamed-text" type="text">
			<div role="combobox" id="unnamed-combobox" tabindex="0" style="width:40px;height:20px"></div>
			<input id="radix-bubble" type="checkbox" aria-hidden="true" tabindex="-1" style="position:absolute;pointer-events:none;opacity:0;margin:0;width:16px;height:16px">
			<input id="hidden-but-focusable" type="checkbox" aria-hidden="true">
			<div aria-hidden="true"><input id="ancestor-hidden-focusable" type="text"></div>
			<div aria-hidden="true"><input id="ancestor-hidden-unfocusable" type="text" tabindex="-1"></div>
		</main></body></html>`);
		const ids = (await findUnnamedControls(page)).map(
			(html) => html.match(/id="([^"]+)"/)?.[1],
		);
		expect(ids).toEqual([
			'unnamed-text',
			'unnamed-combobox',
			'hidden-but-focusable',
			'ancestor-hidden-focusable',
		]);
	});

	test('/wareki-converter/ は和暦→西暦に切り替えた後の部品も名前で取得できる（#747）', async ({
		page,
	}) => {
		await page.goto('/wareki-converter/');
		await expect(page.locator('astro-island[ssr][client="load"]')).toHaveCount(
			0,
		);
		await page
			.getByRole('switch', {
				name: '和暦から西暦への変換に切り替える（オフで西暦から和暦）',
			})
			.click();
		for (const [role, name] of [
			['textbox', '和暦（例: 昭和45年 / S45 / 令和元年）'],
			['combobox', '月（任意）'],
			['combobox', '日（任意）'],
		] as const) {
			await expect(page.getByRole(role, { name, exact: true })).toBeVisible();
		}
	});

	// 横スクロールする領域に、Tabで入って矢印キーでスクロールできること（#747、axe scrollable-region-focusable）
	test('/cron-checker/ の次回実行日時の表にTabで入り、矢印キーで横スクロールできる', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 360, height: 800 });
		await page.goto('/cron-checker/');
		const region = page.getByRole('region', { name: '次回実行日時の一覧' });
		await expect(region).toBeVisible();
		await expect(region).toHaveAttribute('tabindex', '0');
		await expect
			.poll(() => region.evaluate((el) => el.scrollWidth > el.clientWidth))
			.toBe(true);
		await region.focus();
		await expect(region).toBeFocused();
		await page.keyboard.press('ArrowRight');
		await expect
			.poll(() => region.evaluate((el) => el.scrollLeft))
			.toBeGreaterThan(0);
	});

	test('/dummy-data/ の生成データのプレビューにTabで入れる', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 360, height: 800 });
		await page.goto('/dummy-data/');
		const preview = page.getByRole('region', {
			name: '生成データのプレビュー',
		});
		await expect(preview).toBeVisible();
		await expect(preview).toHaveAttribute('tabindex', '0');
		await preview.focus();
		await expect(preview).toBeFocused();
	});
});
