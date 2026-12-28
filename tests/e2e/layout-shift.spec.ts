import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';
import { serveUpscaleOrtFromNodeModules } from './helpers/upscale-ort.ts';

declare global {
	interface Window {
		layoutShiftValues: number[];
	}
}

async function observeLayoutShifts(page: Page) {
	await page.addInitScript(() => {
		const shifts: number[] = [];
		Object.assign(window, { layoutShiftValues: shifts });
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) {
				const shift = entry as PerformanceEntry & {
					value: number;
					hadRecentInput: boolean;
				};
				if (!shift.hadRecentInput) shifts.push(shift.value);
			}
		}).observe({ type: 'layout-shift', buffered: true });
	});
}

async function expectStableLayout(page: Page) {
	await page.evaluate(async () => {
		await document.fonts.ready;
		await Promise.all(
			Array.from(document.images, (img) => img.decode().catch(() => {})),
		);
	});
	// 描画完了後のフレームと300msの幅アニメーションを観測する。
	await page.waitForTimeout(750);
	const cls = await page.evaluate(() =>
		window.layoutShiftValues.reduce((sum, value) => sum + value, 0),
	);
	console.log(`CLS ${new URL(page.url()).pathname}: ${cls}`);
	expect(cls).toBeLessThanOrEqual(0.1);
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
}

test('Mermaidのデスクトップ初期表示でCLSが0.1以下', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await observeLayoutShifts(page);
	await page.goto('/mermaid/');
	await expect(page.getByRole('button', { name: 'SVG保存' })).toBeEnabled();
	await expectStableLayout(page);
});

for (const { width, height } of [
	{ width: 375, height: 900 },
	{ width: 393, height: 851 },
	{ width: 1440, height: 900 },
]) {
	test(`upscaleの画像選択から結果表示までCLSが0.1以下 (${width}px)`, async ({
		page,
	}) => {
		test.setTimeout(180_000);
		await page.setViewportSize({ width, height });
		await observeLayoutShifts(page);
		await serveUpscaleOrtFromNodeModules(page.context());
		await page.goto('/upscale/');
		const png = await page.evaluate(() => {
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = 64;
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('Canvas unavailable');
			ctx.fillStyle = '#3060ff';
			ctx.fillRect(0, 0, 64, 64);
			return canvas.toDataURL('image/png').split(',')[1];
		});
		const frame = page.getByTestId('upscale-preview-frame');
		const preview = page.getByTestId('upscale-result');
		const run = page.getByTestId('upscale-run');
		await expect(run).toBeDisabled();
		await expect(
			page.getByRole('button', { name: '高速（全端末）' }),
		).toBeDisabled();
		await page.evaluate(() => document.fonts.ready);
		const emptyFrame = await frame.boundingBox();
		const emptyPreview = await preview.boundingBox();
		await page.getByTestId('upscale-file-input').setInputFiles({
			name: 'tiny.png',
			mimeType: 'image/png',
			buffer: Buffer.from(png, 'base64'),
		});
		await expect(preview.getByAltText('処理前の元画像')).toBeVisible();
		await expect(preview).toContainText('処理前プレビュー');
		const before = await frame.boundingBox();
		expect(before).not.toBeNull();
		expect(before).toEqual(emptyFrame);
		const selectedPreview = await preview.boundingBox();
		expect(selectedPreview).toEqual(emptyPreview);
		await expect(run).toBeEnabled();
		expect(before?.height).toBeLessThanOrEqual(320);
		// ファイル選択時のシフトも計測し、実行クリックの直近入力扱いに隠さない。
		await page.waitForTimeout(1500);
		await page.getByTestId('upscale-run').click();
		await expect(page.getByTestId('upscale-download')).toBeVisible({
			timeout: 120_000,
		});
		await expect(preview.getByAltText('アップスケール結果')).toBeVisible();
		const result = preview.locator('img').first();
		await expect
			.poll(() => result.evaluate((img: HTMLImageElement) => img.naturalWidth))
			.toBe(256);
		const after = await frame.boundingBox();
		expect(after?.width).toBe(before?.width);
		expect(after?.height).toBe(before?.height);
		const completedPreview = await preview.boundingBox();
		expect(completedPreview?.width).toBe(selectedPreview?.width);
		expect(completedPreview?.height).toBe(selectedPreview?.height);
		await expectStableLayout(page);

		// クリア後も同じ領域を保ち、再選択できる。
		await page.getByRole('button', { name: '別の画像', exact: true }).click();
		await expect(run).toBeDisabled();
		await expect(page.getByTestId('upscale-file-input')).toBeAttached();
		const clearedFrame = await frame.boundingBox();
		const clearedPreview = await preview.boundingBox();
		expect(clearedFrame?.width).toBe(emptyFrame?.width);
		expect(clearedFrame?.height).toBe(emptyFrame?.height);
		expect(clearedPreview?.width).toBe(emptyPreview?.width);
		expect(clearedPreview?.height).toBe(emptyPreview?.height);
	});
}

for (const width of [375, 1440]) {
	test(`Mermaidの保存幅・URL優先・幅切替を維持する (${width}px)`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await page.addInitScript(() => {
			localStorage.setItem(
				'tool_settings_mermaid',
				JSON.stringify({ isExpanded: false }),
			);
		});
		await observeLayoutShifts(page);
		await page.goto('/mermaid/');
		const container = page.locator('#tool-layout-container');
		await expect(container).toHaveClass(/max-w-\[800px\]/);
		await expect(page.getByRole('button', { name: 'SVG保存' })).toBeEnabled();
		await expectStableLayout(page);

		// URL設定は保存設定より優先される。
		const settings = Buffer.from(JSON.stringify({ isExpanded: true })).toString(
			'base64',
		);
		await page.goto(`/mermaid/?settings=${encodeURIComponent(settings)}`);
		await expect(container).toHaveClass(/max-w-full/);
		await expectStableLayout(page);
		await page.getByRole('button', { name: '標準幅', exact: true }).click();
		await expect(container).toHaveClass(/max-w-\[800px\]/);
		await expect(container).toHaveClass(/transition-all/);
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						JSON.parse(localStorage.getItem('tool_settings_mermaid') || '{}')
							.isExpanded,
				),
			)
			.toBe(false);
		await page.getByRole('button', { name: 'フルサイズ', exact: true }).click();
		await expect(container).toHaveClass(/max-w-full/);
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						JSON.parse(localStorage.getItem('tool_settings_mermaid') || '{}')
							.isExpanded,
				),
			)
			.toBe(true);
	});
}

for (const { path, input, result, shown = result, widths } of [
	{
		path: '/mermaid/',
		input: 'textarea',
		result: '[aria-label^="Mermaidダイアグラムのプレビュー"]',
		widths: [1024, 1280, 1536],
	},
	{
		path: '/ogp/',
		input: '#ogp-title',
		result: '[data-testid="ogp-preview"]',
		// 結果は画像で、中の文字を読めない
		shown: '#ogp-title',
		widths: [390, 1280],
	},
	{
		path: '/markdown/',
		input: '[aria-label="Markdown入力"]',
		result: '[data-testid="markdown-preview"]',
		widths: [390],
	},
	{
		path: '/ai-spreadsheet-prompt/',
		input: '#spreadsheetInput',
		result: '#promptOutput',
		widths: [390],
	},
	{
		path: '/business-days/',
		input: 'textarea',
		// 日付として読めない行を、そのまま載せるエラーの文
		result: '[role="alert"]',
		widths: [390, 1280],
	},
]) {
	for (const width of widths) {
		test(`空白のない長い1行を入れても、入力欄・結果・ページの幅が変わらない（${path} ${width}px、#1030）`, async ({
			page,
		}) => {
			await page.setViewportSize({ width, height: 900 });
			await page.goto(path);
			const editor = page.locator(input);
			const measure = () =>
				page.evaluate(
					(selectors) => ({
						widths: selectors.map(
							(selector) =>
								document.querySelector(selector)?.getBoundingClientRect().width,
						),
						overflow:
							document.documentElement.scrollWidth -
							document.documentElement.clientWidth,
					}),
					[input, result],
				);
			const enter = async (label: string) => {
				await editor.fill(`flowchart LR\n  A["${label}"] --> B`);
				// 入力が結果に反映されてから測る
				await expect(page.locator(shown)).toContainText(label);
			};

			await enter('短い文字');
			const before = await measure();
			expect(before.widths[0]).toBeGreaterThan(0);
			// 結果の要素が見つからないまま、比べて通ることがないようにする
			expect(before.widths[1]).toBeDefined();
			expect(before.overflow).toBe(0);

			await enter('a'.repeat(300));
			expect(await measure()).toEqual(before);
			// 長い1行は、入力欄の中で折り返して読める
			expect(
				await editor.evaluate((el) => el.scrollWidth - el.clientWidth),
			).toBe(0);
		});
	}
}

// 入力した文字やファイル名を、そのまま載せる所。載せる所を書いていない行は、エラーの文を見る
const LONG_WORD = 'a'.repeat(200);
const choosePdf = (page: Page) =>
	page.locator('input[type="file"]').setInputFiles({
		name: `${LONG_WORD}.pdf`,
		mimeType: 'application/pdf',
		buffer: fs.readFileSync('tests/e2e/fixtures/sample-5pages.pdf'),
	});
const chooseImage = (page: Page) =>
	page.locator('input[type="file"]').setInputFiles({
		name: `${LONG_WORD}.png`,
		mimeType: 'image/png',
		buffer: fs.readFileSync('tests/e2e/fixtures/sample-400x300.png'),
	});
const openTab = (page: Page, name: string) =>
	page.getByRole('tab', { name }).click();
// 長い名前のレシピを作り、抽出のタブで選ぶ
const chooseLongRecipe = async (page: Page) => {
	await openTab(page, 'レシピ');
	await page.getByRole('button', { name: '新しいレシピを作る' }).click();
	const editor = page.getByRole('dialog');
	await editor.getByLabel('レシピ名').fill(LONG_WORD);
	await editor.getByLabel('挽き目').fill(LONG_WORD);
	for (const label of await editor.getByLabel('ラベル').all()) {
		await label.fill(LONG_WORD);
	}
	await editor.getByRole('button', { name: '保存する' }).click();
	await openTab(page, '抽出');
	await page.getByRole('button', { name: LONG_WORD }).click();
};
const startLongGuide = async (page: Page) => {
	await chooseLongRecipe(page);
	await page.getByRole('button', { name: 'ガイド開始' }).click();
	await page.getByRole('button', { name: '今すぐ開始' }).first().click();
};
// 長い名前の豆とレシピで記録を残し、履歴のタブを開く
const recordLongBrew = async (page: Page) => {
	await chooseLongRecipe(page);
	await page.getByRole('button', { name: 'ガイドなしで記録' }).click();
	const form = page.getByRole('dialog');
	for (const [label, value] of [
		['豆名', LONG_WORD],
		['豆量', '20'],
		['抽出量', '280'],
		['抽出時間', '180'],
		['挽き目', LONG_WORD],
		['メモ', LONG_WORD],
	]) {
		await form.getByLabel(label, { exact: true }).fill(value);
	}
	await form.getByRole('button', { name: '保存する' }).click();
	await openTab(page, '履歴');
};
const openLongChart = async (page: Page) => {
	await page
		.locator('textarea')
		.fill(`${LONG_WORD}1,${LONG_WORD}2\nりんご,120\nみかん,80`);
	await page.getByRole('button', { name: 'パースして編集へ' }).click();
	await openTab(page, 'グラフ');
};
for (const {
	path,
	place = '',
	enter,
	shown = '[role="alert"]',
	text = LONG_WORD,
	frame = '[role="dialog"]',
} of [
	{
		// 共通の Alert（grid の中）
		path: '/cron-checker/',
		enter: (page: Page) =>
			page.getByLabel('cron式', { exact: true }).fill(`${LONG_WORD} * * * *`),
	},
	{
		// 入力欄の下の段落
		path: '/xml-formatter/',
		enter: (page: Page) =>
			page.locator('textarea').first().fill(`<a><${LONG_WORD}></b></a>`),
	},
	{
		// ファイル名
		path: '/pdf-merge/',
		enter: (page: Page) =>
			page.locator('input[type="file"]').setInputFiles({
				name: `${LONG_WORD}.txt`,
				mimeType: 'text/plain',
				buffer: Buffer.from('x'),
			}),
	},
	{
		// 横に並ばない幅では、結果をタブで出す
		path: '/markdown/',
		enter: async (page: Page) => {
			await page.getByLabel('Markdown入力').fill(LONG_WORD);
			const tab = page.getByRole('tab', { name: 'プレビュー' });
			if (await tab.isVisible()) await tab.click();
		},
		shown: '[data-testid="markdown-preview"]',
	},
	// 読み込めたファイルの名前
	{
		path: '/pdf-split/',
		enter: choosePdf,
		shown: '[data-testid="pdf-page-count"]',
	},
	{
		path: '/pdf-rotate/',
		enter: choosePdf,
		shown: '[data-testid="pdf-page-count"]',
	},
	{
		// 抽出した後は、保存するファイルの名前も載る
		path: '/pdf-to-text/',
		enter: async (page: Page) => {
			await choosePdf(page);
			await page.getByRole('button', { name: 'テキストを抽出' }).click();
		},
		shown: 'p:has-text("_text.txt")',
	},
	{
		path: '/pdf-compress/',
		enter: choosePdf,
		shown: '[data-testid="pdf-compress-info"]',
	},
	{
		path: '/pdf-to-image/',
		enter: choosePdf,
		shown: '[data-testid="pdf-to-image-info"]',
	},
	{
		path: '/image-ocr/',
		enter: chooseImage,
		shown: '[data-testid="image-ocr-info"]',
	},
	{
		// 1列の grid の中で、名前を「…」で切る
		path: '/image-metadata/',
		enter: chooseImage,
		shown: 'p.truncate',
	},
	{
		// 1列の grid の中の、横にスクロールする枠
		path: '/jwt-decoder/',
		enter: (page: Page) =>
			page
				.locator('textarea')
				.fill(
					['{"alg":"HS256"}', `{"iss":"${LONG_WORD}"}`, 'x']
						.map((part) => Buffer.from(part).toString('base64url'))
						.join('.'),
				),
		shown: 'pre',
	},
	{
		path: '/qr-reader/',
		enter: async (page: Page) => {
			await page.getByRole('tab', { name: '画像から読み取り' }).click();
			await page.getByLabel('QRコード画像を選択').setInputFiles({
				name: `${LONG_WORD}.png`,
				mimeType: 'image/png',
				buffer: fs.readFileSync('tests/e2e/fixtures/qr-reader/single-qr.png'),
			});
		},
		shown: '[aria-label="QRコード読み取り結果一覧"]',
	},
	{
		path: '/phone-formatter/',
		enter: async (page: Page) => {
			await page.getByRole('tab', { name: '一括入力' }).click();
			await page.getByRole('button', { name: 'CSVアップロード' }).click();
			await page.locator('input[type="file"]').setInputFiles({
				name: `${LONG_WORD}.csv`,
				mimeType: 'text/csv',
				buffer: fs.readFileSync('tests/e2e/fixtures/phone-numbers.csv'),
			});
		},
		shown: 'button',
	},
	{
		// 入力した型名（64文字まで）
		path: '/json-to-types/',
		enter: (page: Page) => page.getByLabel('ルートの型名').fill(LONG_WORD),
		shown: 'code',
		text: 'a'.repeat(64),
	},
	// レシピ・豆の名前とメモ、列の名前（#1034）
	{
		path: '/drip-coffee-guide/',
		place: 'レシピの選択',
		enter: chooseLongRecipe,
		// 選択中のレシピ名（#1089 で、h1 の直後の見出しとして h3 から h2 にした）
		shown: 'h2',
	},
	{
		path: '/drip-coffee-guide/',
		place: '抽出中',
		enter: async (page: Page) => {
			await startLongGuide(page);
			// 名前の隣のボタンが、画面の外へ押し出されない
			await expect(page.getByRole('button', { name: '中断' })).toBeInViewport({
				ratio: 1,
			});
		},
		// 抽出中の画面の上の帯にあるレシピ名（#1089 で、後ろに残る選択中のレシピ名も h2 にしたので、場所を絞る）
		shown: 'header h2',
		frame: 'main, main section',
	},
	{
		path: '/drip-coffee-guide/',
		place: 'ステップの移動の確認',
		enter: async (page: Page) => {
			await startLongGuide(page);
			await page
				.getByRole('region', { name: 'ステップ一覧' })
				.getByRole('button')
				.last()
				.click();
		},
		shown: '[role="dialog"] h2',
	},
	{
		path: '/drip-coffee-guide/',
		place: '再開の確認',
		enter: async (page: Page) => {
			await startLongGuide(page);
			await expect(
				page.getByRole('button', { name: '一時停止' }),
			).toBeVisible();
			await page.reload();
		},
		shown: '[role="dialog"] p',
	},
	{
		path: '/drip-coffee-guide/',
		place: '履歴の一覧',
		enter: recordLongBrew,
		shown: 'li > button',
		frame: 'li > button',
	},
	{
		// 前に記録した豆の名前の候補
		path: '/drip-coffee-guide/',
		place: '豆名の候補',
		enter: async (page: Page) => {
			await recordLongBrew(page);
			await openTab(page, '抽出');
			await page.getByRole('button', { name: 'ガイドなしで記録' }).click();
			await page
				.getByLabel('豆名', { exact: true })
				.fill(LONG_WORD.slice(0, 5));
		},
		shown: '[data-radix-popper-content-wrapper] button',
		frame: '[data-radix-popper-content-wrapper] button',
	},
	{
		path: '/drip-coffee-guide/',
		place: '履歴の詳しい表示',
		enter: async (page: Page) => {
			await recordLongBrew(page);
			await page.getByRole('button', { name: LONG_WORD }).click();
		},
		shown: '[role="dialog"] h2',
	},
	{
		path: '/csv-editor/',
		place: 'グラフの設定',
		enter: openLongChart,
		shown: 'label',
		text: `${LONG_WORD}2`,
	},
	{
		path: '/csv-editor/',
		place: '散布図の設定',
		enter: async (page: Page) => {
			await openLongChart(page);
			await page.getByRole('combobox').filter({ hasText: '棒グラフ' }).click();
			await page.getByRole('option', { name: '散布図' }).click();
		},
		shown: '[role="combobox"]',
		text: `${LONG_WORD}2`,
	},
]) {
	for (const width of [390, 1280]) {
		test(`空白のない長い文字をそのまま載せても、ページが横にはみ出さない（${path}${place && ` ${place}`} ${width}px、#1030）`, async ({
			page,
		}) => {
			await page.setViewportSize({ width, height: 900 });
			await page.goto(path);
			await enter(page);
			await expect(page.locator(shown).filter({ hasText: text })).toBeVisible();
			// ページの上に重ねて出す画面（frame）は、中がはみ出してもページが広がらずに横へ動くので、別に測る
			expect(
				await page.evaluate(
					(selector) =>
						Math.max(
							...[
								document.documentElement,
								...document.querySelectorAll(selector),
							].map((el) => el.scrollWidth - el.clientWidth),
						),
					frame,
				),
			).toBe(0);
		});
	}
}

for (const { width, height } of [
	{ width: 375, height: 900 },
	{ width: 1440, height: 900 },
]) {
	test(`wordcloudの再解析で結果カードの高さが変わらずCLSが増えない (${width}px)`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height });
		await observeLayoutShifts(page);
		// 解析が速いと生成中表示が一瞬で消えるため、Workerの応答をテスト側で保留・解放できるようにする
		await page.addInitScript(() => {
			const NativeWorker = window.Worker;
			const held: Array<() => void> = [];
			const control = {
				holdWorkerMessages: false,
				releaseWorkerMessages: () => {
					control.holdWorkerMessages = false;
					for (const deliver of held.splice(0)) deliver();
				},
			};
			Object.assign(window, { workerControl: control });
			window.Worker = class extends NativeWorker {
				get onmessage() {
					return super.onmessage;
				}
				set onmessage(handler: Worker['onmessage']) {
					super.onmessage = handler
						? (event: MessageEvent) => {
								if (control.holdWorkerMessages) {
									held.push(() => handler.call(this, event));
								} else {
									handler.call(this, event);
								}
							}
						: null;
				}
			};
		});
		await page.goto('/wordcloud/');
		const setText = (text: string) =>
			page.evaluate((value) => {
				const textarea = document.querySelector('textarea');
				if (!textarea) throw new Error('textarea not found');
				const setter = Object.getOwnPropertyDescriptor(
					HTMLTextAreaElement.prototype,
					'value',
				)?.set;
				setter?.call(textarea, value);
				textarea.dispatchEvent(new Event('input', { bubbles: true }));
			}, text);
		const card = page.getByTestId('wordcloud-canvas');
		const heightOf = async () => (await card.boundingBox())?.height ?? 0;

		await page.evaluate(() => document.fonts.ready);
		const emptyHeight = await heightOf();
		await setText(
			'吾輩は猫である。名前はまだ無い。名前は猫である。猫と犬と鳥。',
		);
		await expect(page.getByRole('table')).toContainText('猫');
		await expect(card.locator('svg')).toBeVisible();
		// 空・生成中・結果の全状態で同じ高さを確保する
		expect(await heightOf()).toBe(emptyHeight);

		// 結果カードを画面内に置き、再解析（生成中表示→再描画）の高さ推移とCLSを観測する
		await card.scrollIntoViewIfNeeded();
		await page.evaluate(() => {
			const heights: number[] = [];
			Object.assign(window, { cardHeights: heights });
			const tick = () => {
				const el = document.querySelector('[data-testid="wordcloud-canvas"]');
				if (el) heights.push(Math.round(el.getBoundingClientRect().height));
				requestAnimationFrame(tick);
			};
			requestAnimationFrame(tick);
			window.layoutShiftValues.length = 0;
			(
				window as unknown as { workerControl: { holdWorkerMessages: boolean } }
			).workerControl.holdWorkerMessages = true;
		});
		await setText(
			'猫と犬と鳥と魚。猫と犬と鳥と魚。名前は猫である。名前はまだ無い。',
		);
		await expect(card.getByText('生成中')).toBeVisible();
		expect(await heightOf()).toBe(emptyHeight);
		await page.evaluate(() =>
			(
				window as unknown as {
					workerControl: { releaseWorkerMessages: () => void };
				}
			).workerControl.releaseWorkerMessages(),
		);
		await expect(card.locator('svg')).toBeVisible();
		await page.waitForTimeout(500);
		const heights = await page.evaluate(
			() => (window as unknown as { cardHeights: number[] }).cardHeights,
		);
		expect(new Set(heights)).toEqual(new Set([emptyHeight]));
		await expectStableLayout(page);
		expect(
			await page.evaluate(() =>
				window.layoutShiftValues.reduce((sum, value) => sum + value, 0),
			),
		).toBeLessThanOrEqual(0.005);
	});
}
