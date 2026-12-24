import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import sharp from 'sharp';
import { expect, test } from './fixtures/base.ts';

// Mermaid・グラフ・ワードクラウドの画像保存（共通処理 src/lib/svg-export.ts、#880 候補2）。
// ボタンを押して保存したファイルの中身で確かめる。

async function save(page: Page, button: string) {
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: button }).click();
	return readFile(await (await download).path());
}

async function savePng(page: Page, button: string) {
	const { data, info } = await sharp(await save(page, button))
		.ensureAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });
	return { width: info.width, height: info.height, rgba: data };
}

/** 保存した SVG を、ファイルとして開いたときと同じく XML として読む */
async function saveAndOpenSvg(page: Page, button: string) {
	const svg = (await save(page, button)).toString('utf-8');
	return page.evaluate((text) => {
		const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
		return {
			broken: doc.querySelector('parsererror') !== null,
			text: doc.documentElement.textContent,
		};
	}, svg);
}

const mermaidPreview = (page: Page) =>
	page.locator('[aria-label^="Mermaidダイアグラムのプレビュー"]');

async function drawMermaid(page: Page, code: string, label: string) {
	await page.locator('textarea').fill(code);
	const svg = mermaidPreview(page).locator('svg');
	await expect(svg).toContainText(label, { timeout: 15_000 });
	return svg;
}

async function drawChart(page: Page, csv: string) {
	await page.getByRole('textbox').first().fill(csv);
	await page.getByRole('button', { name: 'パースして編集へ' }).click();
	await page.getByRole('tab', { name: /グラフ/ }).click();
	const svg = page.getByRole('tabpanel').locator('svg[viewBox]:has(text)');
	await expect(svg).toBeVisible();
	return svg;
}

async function drawWordCloud(page: Page, text: string, word: string) {
	await page.getByLabel('解析対象テキスト').fill(text);
	const svg = page.getByTestId('wordcloud-canvas').locator('svg');
	await expect(svg).toContainText(word);
	return svg;
}

test('Mermaid: 文字入りの図を、拡大率や表示タブに関係なく図の2倍の大きさでPNG保存できる', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	const svg = await drawMermaid(
		page,
		'flowchart LR\n A[RED]\n style A fill:#fff,stroke:#fff,color:#f00',
		'RED',
	);
	// ラベルは foreignObject の中にあり、読み込み方によっては PNG にできない
	await expect(svg.locator('foreignObject')).not.toHaveCount(0);
	const viewBox = (await svg.getAttribute('viewBox'))?.split(' ').map(Number);
	const size = {
		width: Math.round((viewBox?.[2] ?? 0) * 2),
		height: Math.round((viewBox?.[3] ?? 0) * 2),
	};

	// スマホ幅では、プレビューを隠している「コード入力」タブのまま保存する
	const png = await savePng(page, 'PNG保存');
	expect(png).toMatchObject(size);
	const redPixels = png.rgba.filter(
		(_, i, rgba) =>
			i % 4 === 0 && rgba[i] > 200 && rgba[i + 1] < 80 && rgba[i + 2] < 80,
	);
	expect(redPixels.length).toBeGreaterThan(50);

	const previewTab = page.getByRole('tab', { name: 'プレビュー' });
	if (await previewTab.isVisible()) await previewTab.click();
	await page.getByTitle('拡大').click();
	expect(await savePng(page, 'PNG保存')).toMatchObject(size);
});

test('Mermaid: 画像の上限を超える大きな図は、収まる大きさに縮めてPNG保存する', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	const names = Array.from({ length: 50 }, (_, i) => ` participant P${i}`);
	const svg = await drawMermaid(
		page,
		`sequenceDiagram\n${names.join('\n')}\n P0->>P49: LAST`,
		'LAST',
	);
	const viewBox = (await svg.getAttribute('viewBox'))?.split(' ').map(Number);
	const [width, height] = [viewBox?.[2] ?? 0, viewBox?.[3] ?? 0];
	expect(width * 2).toBeGreaterThan(16_384);
	expect(await savePng(page, 'PNG保存')).toMatchObject({
		width: 16_384,
		height: Math.round((height * 16_384) / width),
	});
});

test('Mermaid: viewBoxを持たない図も、既定の大きさ（300×150）の2倍でPNG保存できる', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	const svg = await drawMermaid(page, 'info', 'v');
	await expect(svg).not.toHaveAttribute('viewBox');
	expect(await savePng(page, 'PNG保存')).toMatchObject({
		width: 600,
		height: 300,
	});
});

test('Mermaid: PNGの背景は、プレビューと同じ色になる', async ({
	page,
	createToolPage,
}) => {
	await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
	await createToolPage('mermaid').goto();
	const previewColor = () =>
		mermaidPreview(page).evaluate((el) => {
			const ctx = document.createElement('canvas').getContext('2d');
			if (!ctx) throw new Error('Canvasを作成できません');
			ctx.fillStyle = getComputedStyle(el).backgroundColor;
			ctx.fillRect(0, 0, 1, 1);
			return [...ctx.getImageData(0, 0, 1, 1).data];
		});
	const pngCorner = async () => [
		...(await savePng(page, 'PNG保存')).rgba.subarray(0, 4),
	];

	await drawMermaid(page, 'flowchart LR\n A[DARK]', 'DARK');
	const dark = await previewColor();
	expect(dark[0]).toBeLessThan(50);
	expect(await pngCorner()).toEqual(dark);

	// 「標準」テーマのプレビューは、ダークモードでも白背景
	await page.getByRole('combobox', { name: 'テーマ' }).click();
	await page.getByRole('option', { name: '標準' }).click();
	await expect.poll(previewColor).toEqual([255, 255, 255, 255]);
	expect(await pngCorner()).toEqual([255, 255, 255, 255]);
});

test('Mermaid: 改行入りのラベルでも、保存したSVGをファイルとして開ける', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	await drawMermaid(page, 'flowchart TD\n A["1行目<br>2行目"]', '2行目');
	const svg = await saveAndOpenSvg(page, 'SVG保存');
	expect(svg.broken).toBe(false);
	expect(svg.text).toContain('2行目');
});

test('グラフ: 制御文字を含むCSVでも、PNGとSVGを保存できる', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('csv-editor').goto();
	const chart = await drawChart(
		page,
		'品名,数量\nりんご\u000b青森,10\nみかん,20',
	);
	const png = await savePng(page, 'PNG ダウンロード');
	expect(png).toMatchObject({
		width: Number(await chart.getAttribute('width')) * 2,
		height: Number(await chart.getAttribute('height')) * 2,
	});
	const svg = await saveAndOpenSvg(page, 'SVG ダウンロード');
	expect(svg.broken).toBe(false);
	expect(svg.text).toContain('りんご青森');
});

test('ワードクラウド: 制御文字を含む文章でも、PNGとSVGを保存できる', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('wordcloud').goto();
	const cloud = await drawWordCloud(
		page,
		'研究の関連\u0002付けを行う。研究の関連\u0002付けを行う。研究の結果。',
		'研究',
	);
	await expect(cloud).toContainText('\u0002');
	const png = await savePng(page, 'PNG ダウンロード');
	expect(png).toMatchObject({ width: 800, height: 450 });
	const svg = await saveAndOpenSvg(page, 'SVG ダウンロード');
	expect(svg.broken).toBe(false);
	expect(svg.text).toContain('研究');
});

for (const { theme, corner } of [
	{ theme: 'light', corner: [0, 0, 0, 0] },
	{ theme: 'dark', corner: [15, 23, 42, 255] },
]) {
	test(`グラフ: PNGの背景は${theme === 'dark' ? 'ダークモードでは濃紺' : 'ライトモードでは透過'}になる`, async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(
			(value) => localStorage.setItem('theme', value),
			theme,
		);
		await createToolPage('csv-editor').goto();
		await drawChart(page, '品名,数量\nりんご,10\nみかん,20');
		const png = await savePng(page, 'PNG ダウンロード');
		expect([...png.rgba.subarray(0, 4)]).toEqual(corner);
	});
}

for (const { name, path, button, draw, redraw } of [
	{
		name: 'Mermaid',
		path: 'mermaid',
		button: 'PNG保存',
		draw: (page: Page) => drawMermaid(page, 'flowchart LR\n A[ONE]', 'ONE'),
		redraw: (page: Page) => drawMermaid(page, 'flowchart LR\n A[TWO]', 'TWO'),
	},
	{
		name: 'グラフ',
		path: 'csv-editor',
		button: 'PNG ダウンロード',
		draw: (page: Page) => drawChart(page, '品名,数量\nりんご,10\nみかん,20'),
		redraw: async (page: Page) => {
			await page.getByRole('tabpanel').getByRole('combobox').first().click();
			await page.getByRole('option', { name: '円グラフ', exact: true }).click();
		},
	},
	{
		name: 'ワードクラウド',
		path: 'wordcloud',
		button: 'PNG ダウンロード',
		draw: (page: Page) => drawWordCloud(page, '猫と猫の話。', '猫'),
		redraw: (page: Page) => drawWordCloud(page, '犬と犬の話。', '犬'),
	},
]) {
	test(`${name}: PNGにできないときは画面内で知らせ、保存し直すか図を変えると消える`, async ({
		page,
		createToolPage,
	}) => {
		const failNextPng = () =>
			page.evaluate(() => {
				const proto = HTMLCanvasElement.prototype;
				const original = proto.toBlob;
				proto.toBlob = (callback) => {
					proto.toBlob = original;
					callback(null);
				};
			});
		const error = page.getByRole('alert').filter({
			hasText:
				'PNG画像の書き出しに失敗しました。SVG形式での保存をお試しください。',
		});
		await createToolPage(path).goto();
		await draw(page);

		await failNextPng();
		await page.getByRole('button', { name: button }).click();
		await expect(error).toBeVisible();
		await savePng(page, button);
		await expect(error).toHaveCount(0);

		await failNextPng();
		await page.getByRole('button', { name: button }).click();
		await expect(error).toBeVisible();
		await redraw(page);
		await expect(error).toHaveCount(0);
	});
}
