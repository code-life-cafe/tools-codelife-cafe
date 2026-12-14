import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from './fixtures/base';
import { getCanvasPixel } from './helpers/canvas';

const RED = path.join(
	process.cwd(),
	'tests',
	'e2e',
	'fixtures',
	'merge-red-120x80.png',
);
const BLUE = path.join(
	process.cwd(),
	'tests',
	'e2e',
	'fixtures',
	'merge-blue-80x60.png',
);

const INVALID_XLSX = path.join(
	process.cwd(),
	'tests',
	'e2e',
	'fixtures',
	'invalid.xlsx',
);

// Playwright の setInputFiles はパスとバッファを混在できないため、混在ケースはすべてバッファで渡す
const asPayload = (filePath: string, mimeType: string) => ({
	name: path.basename(filePath),
	mimeType,
	buffer: fs.readFileSync(filePath),
});
const RED_PAYLOAD = asPayload(RED, 'image/png');
const BLUE_PAYLOAD = asPayload(BLUE, 'image/png');
const INVALID_XLSX_PAYLOAD = asPayload(
	INVALID_XLSX,
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
);

// PNGのMIME・拡張子だが中身がデコードできない「破損PNG」。input の accept は通るが createImageBitmap が失敗する
const BROKEN_PNG = {
	name: 'broken.png',
	mimeType: 'image/png',
	buffer: Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		Buffer.from('this is not a valid png body'),
	]),
};

const errorAlert = (page: import('@playwright/test').Page) =>
	page.getByRole('alert');

const fileInput = (page: import('@playwright/test').Page) =>
	page.locator('input[type="file"]');

const previewCanvas = (page: import('@playwright/test').Page) =>
	page.getByTestId('merge-preview-canvas');

async function canvasSize(
	page: import('@playwright/test').Page,
): Promise<[number, number]> {
	return previewCanvas(page).evaluate((el) => {
		const c = el as HTMLCanvasElement;
		return [c.width, c.height];
	});
}

async function uploadAndWait(
	page: import('@playwright/test').Page,
	files: string | string[],
) {
	await fileInput(page).setInputFiles(files);
	// プレビューcanvasが描画される（width>0）まで待つ
	await expect.poll(async () => (await canvasSize(page))[0]).toBeGreaterThan(0);
}

async function selectFit(page: import('@playwright/test').Page, name: string) {
	await page.getByRole('combobox', { name: 'セルサイズ方針' }).click();
	await page.getByRole('option', { name }).click();
}

// 左半分と右半分を塗り分けたPNGをブラウザで作る（切り抜き位置の検証用。同じ色なら単色）
async function makeTwoTonePng(
	page: import('@playwright/test').Page,
	size: { width: number; height: number; left: string; right: string },
): Promise<Buffer> {
	const base64 = await page.evaluate(async ({ width, height, left, right }) => {
		const canvas = new OffscreenCanvas(width, height);
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('2d context unavailable');
		ctx.fillStyle = left;
		ctx.fillRect(0, 0, width / 2, height);
		ctx.fillStyle = right;
		ctx.fillRect(width / 2, 0, width / 2, height);
		const blob = await canvas.convertToBlob({ type: 'image/png' });
		const bytes = new Uint8Array(await blob.arrayBuffer());
		let binary = '';
		for (let i = 0; i < bytes.length; i += 0x8000) {
			binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
		}
		return btoa(binary);
	}, size);
	return Buffer.from(base64, 'base64');
}

// ダウンロードしたPNGをブラウザでデコードし、指定座標の画素 [r, g, b, a] を読む
async function pngPixels(
	page: import('@playwright/test').Page,
	png: Buffer,
	points: [number, number][],
): Promise<number[][]> {
	return page.evaluate(
		async ({ base64, points }) => {
			const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			const bitmap = await createImageBitmap(
				new Blob([bytes], { type: 'image/png' }),
			);
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('2d context unavailable');
			ctx.drawImage(bitmap, 0, 0);
			return points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
		},
		{ base64: png.toString('base64'), points },
	);
}

const RED_PX = [255, 0, 0, 255];
const BLUE_PX = [0, 0, 255, 255];
const GREEN_PX = [0, 255, 0, 255];
const WHITE_PX = [255, 255, 255, 255];

test.describe('画像連結・コンタクトシート', () => {
	test.beforeEach(async ({ createToolPage }) => {
		const toolPage = createToolPage('image-merge');
		await toolPage.goto();
	});

	test('ページ表示とSafetyBadge・プライバシー注記', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('image-merge');
		await toolPage.expectTitle('画像結合ツール');
		await toolPage.expectSafetyBadge();
		await expect(
			page
				.getByText('画像はサーバーに送信されません', { exact: false })
				.first(),
		).toBeVisible();
	});

	test('2枚投入→縦結合→ダウンロード（出力サイズ検証）', async ({ page }) => {
		await uploadAndWait(page, [RED, BLUE]);

		// デフォルト（縦・幅をそろえる・余白0）: 赤120x80 + 青を幅120へ拡大(120x90) = 120x170
		await expect.poll(async () => canvasSize(page)).toEqual([120, 170]);
		await expect(page.getByText('出力サイズ: 120×170px')).toBeVisible();

		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '結合画像をダウンロード' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('merged.png');

		const buf = fs.readFileSync(await download.path());
		// PNGシグネチャ
		expect(buf[0]).toBe(0x89);
		expect(buf[1]).toBe(0x50);
		// IHDR の幅・高さ（offset 16 / 20）
		expect(buf.readUInt32BE(16)).toBe(120);
		expect(buf.readUInt32BE(20)).toBe(170);
	});

	test('横結合・グリッド（列数2）が反映される', async ({ page }) => {
		await uploadAndWait(page, [RED, BLUE]);

		// 横に連結: 高さを最大(80)にそろえる。赤120x80 + 青(80x60→107x80) = 227x80
		await page.getByRole('combobox', { name: '結合モード' }).click();
		await page.getByRole('option', { name: '横に連結' }).click();
		await expect.poll(async () => canvasSize(page)).toEqual([227, 80]);

		// グリッド（列数2）: 統一幅120のセル2列1行。行の高さは、幅120へ拡大した青（120x90）に合わせる = 240x90
		// （#855 で 240x80 から変更。以前は青を 120x80 に縦へつぶして描いていた）
		await page.getByRole('combobox', { name: '結合モード' }).click();
		await page.getByRole('option', { name: 'グリッド' }).click();
		await expect(
			page.getByRole('spinbutton', { name: 'グリッド列数' }),
		).toHaveValue('2');
		await expect.poll(async () => canvasSize(page)).toEqual([240, 90]);
		// 赤（120x80）は行の中央（y=5〜84）に置かれ、上下5pxは背景。青は行いっぱい
		await expect
			.poll(async () => getCanvasPixel(page, 'merge-preview-canvas', 60, 2))
			.toEqual(WHITE_PX);
		expect(await getCanvasPixel(page, 'merge-preview-canvas', 60, 45)).toEqual(
			RED_PX,
		);
		expect(await getCanvasPixel(page, 'merge-preview-canvas', 180, 2)).toEqual(
			BLUE_PX,
		);
		expect(await getCanvasPixel(page, 'merge-preview-canvas', 180, 88)).toEqual(
			BLUE_PX,
		);
	});

	test('小さい画像にそろえる: 縦は最小幅・横は最小高さへ縮小し、ダウンロードも同じ大きさ（#855）', async ({
		page,
	}) => {
		await uploadAndWait(page, [RED, BLUE]);
		await selectFit(page, '小さい画像にそろえる（縮小）');

		// 縦: 赤120x80 → 80x53、青80x60はそのまま = 80x113
		await expect.poll(async () => canvasSize(page)).toEqual([80, 113]);
		await expect(page.getByText('出力サイズ: 80×113px')).toBeVisible();
		expect(await getCanvasPixel(page, 'merge-preview-canvas', 40, 20)).toEqual(
			RED_PX,
		);
		expect(await getCanvasPixel(page, 'merge-preview-canvas', 40, 80)).toEqual(
			BLUE_PX,
		);

		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '結合画像をダウンロード' }).click();
		const buf = fs.readFileSync(await (await downloadPromise).path());
		expect(buf.readUInt32BE(16)).toBe(80);
		expect(buf.readUInt32BE(20)).toBe(113);

		// 横: 赤120x80 → 90x60、青80x60はそのまま = 170x60
		await page.getByRole('combobox', { name: '結合モード' }).click();
		await page.getByRole('option', { name: '横に連結' }).click();
		await expect.poll(async () => canvasSize(page)).toEqual([170, 60]);

		// グリッド（列数2）: 列幅80、行の高さは青の60 = 160x60
		await page.getByRole('combobox', { name: '結合モード' }).click();
		await page.getByRole('option', { name: 'グリッド' }).click();
		await expect.poll(async () => canvasSize(page)).toEqual([160, 60]);
	});

	test('切り抜いてそろえる: 全画像が同じ大きさになり、切り抜く位置は揃えに従う。ダウンロードも同じ（#855）', async ({
		page,
	}) => {
		// 左が赤・右が青の 200x100 と、緑の 100x100。セルは最小幅×最小高さ = 100x100
		const twoTone = await makeTwoTonePng(page, {
			width: 200,
			height: 100,
			left: '#ff0000',
			right: '#0000ff',
		});
		const green = await makeTwoTonePng(page, {
			width: 100,
			height: 100,
			left: '#00ff00',
			right: '#00ff00',
		});
		await fileInput(page).setInputFiles([
			{ name: 'two-tone.png', mimeType: 'image/png', buffer: twoTone },
			{ name: 'green.png', mimeType: 'image/png', buffer: green },
		]);
		// 既定（大きい画像にそろえる）: 幅200にそろえ、緑は 200x200 に拡大 = 200x300
		await expect(page.getByText('出力サイズ: 200×300px')).toBeVisible();

		await selectFit(page, '切り抜いてそろえる（余白なし）');
		await expect.poll(async () => canvasSize(page)).toEqual([100, 200]);
		await expect(page.getByText('出力サイズ: 100×200px')).toBeVisible();

		const pixels = async () => [
			await getCanvasPixel(page, 'merge-preview-canvas', 25, 50),
			await getCanvasPixel(page, 'merge-preview-canvas', 75, 50),
			await getCanvasPixel(page, 'merge-preview-canvas', 50, 150),
		];
		// 中央ぞろえ（既定）: 中央の100pxを残すので、左が赤・右が青。2枚目は緑のまま
		await expect.poll(pixels).toEqual([RED_PX, BLUE_PX, GREEN_PX]);

		// 先頭ぞろえ: 左側（赤）だけが残る
		await page.getByRole('combobox', { name: '揃え' }).click();
		await page.getByRole('option', { name: '先頭ぞろえ' }).click();
		await expect.poll(pixels).toEqual([RED_PX, RED_PX, GREEN_PX]);

		// 末尾ぞろえ: 右側（青）だけが残る
		await page.getByRole('combobox', { name: '揃え' }).click();
		await page.getByRole('option', { name: '末尾ぞろえ' }).click();
		await expect.poll(pixels).toEqual([BLUE_PX, BLUE_PX, GREEN_PX]);

		// ダウンロードした画像も、プレビューと同じ大きさ・同じ切り抜き
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '結合画像をダウンロード' }).click();
		const buf = fs.readFileSync(await (await downloadPromise).path());
		expect(buf.readUInt32BE(16)).toBe(100);
		expect(buf.readUInt32BE(20)).toBe(200);
		expect(
			await pngPixels(page, buf, [
				[25, 50],
				[75, 50],
				[50, 150],
			]),
		).toEqual([BLUE_PX, BLUE_PX, GREEN_PX]);

		// 横・グリッドでも同じ大きさのセルが余白なく並ぶ
		await page.getByRole('combobox', { name: '結合モード' }).click();
		await page.getByRole('option', { name: '横に連結' }).click();
		await expect.poll(async () => canvasSize(page)).toEqual([200, 100]);
	});

	test('切り抜いてそろえる: 大きい画像（縮小版から描くプレビュー）でも切り抜き位置がずれない（#855）', async ({
		page,
	}) => {
		// 3000x2000（600万画素）はプレビュー用の縮小版から描かれる。セルは 1000x1000
		const large = await makeTwoTonePng(page, {
			width: 3000,
			height: 2000,
			left: '#ff0000',
			right: '#0000ff',
		});
		const green = await makeTwoTonePng(page, {
			width: 1000,
			height: 1000,
			left: '#00ff00',
			right: '#00ff00',
		});
		await fileInput(page).setInputFiles([
			{ name: 'large.png', mimeType: 'image/png', buffer: large },
			{ name: 'green.png', mimeType: 'image/png', buffer: green },
		]);
		await expect(page.getByText(/出力サイズ: \d+×\d+px/)).toBeVisible();
		await selectFit(page, '切り抜いてそろえる（余白なし）');
		await expect(page.getByText('出力サイズ: 1000×2000px')).toBeVisible();
		await expect.poll(async () => canvasSize(page)).toEqual([1000, 2000]);

		// 3000x2000 を 0.5倍（1500x1000）にして中央の1000pxを残す: 左半分が赤・右半分が青
		await expect
			.poll(async () => [
				await getCanvasPixel(page, 'merge-preview-canvas', 250, 500),
				await getCanvasPixel(page, 'merge-preview-canvas', 750, 500),
				await getCanvasPixel(page, 'merge-preview-canvas', 500, 1500),
			])
			.toEqual([RED_PX, BLUE_PX, GREEN_PX]);

		// 末尾ぞろえ: 右側の1000px（元画像の x=1000〜3000）を残す。色の境目は x=250 へ動く
		// （中央ぞろえでは x=400 は赤だった）
		await page.getByRole('combobox', { name: '揃え' }).click();
		await page.getByRole('option', { name: '末尾ぞろえ' }).click();
		await expect
			.poll(async () => [
				await getCanvasPixel(page, 'merge-preview-canvas', 100, 500),
				await getCanvasPixel(page, 'merge-preview-canvas', 400, 500),
				await getCanvasPixel(page, 'merge-preview-canvas', 900, 500),
			])
			.toEqual([RED_PX, BLUE_PX, BLUE_PX]);
	});

	test('375px でもセルサイズ方針の選択欄が横にはみ出さない（#855）', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 375, height: 667 });
		await selectFit(page, '切り抜いてそろえる（余白なし）');
		const trigger = page.getByRole('combobox', { name: 'セルサイズ方針' });
		await expect(trigger).toContainText('切り抜いてそろえる');
		const box = await trigger.boundingBox();
		expect(box).not.toBeNull();
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375);
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			),
		).toBe(true);
	});

	test('グリッド列数をBackspaceで消して打ち直すと、打った値になる（#801）', async ({
		page,
	}) => {
		await uploadAndWait(page, [RED, BLUE, RED]);
		await page.getByRole('combobox', { name: '結合モード' }).click();
		await page.getByRole('option', { name: 'グリッド' }).click();
		const columns = page.getByRole('spinbutton', { name: 'グリッド列数' });
		await columns.click();
		await columns.press('End');
		await columns.press('Backspace');
		await expect(columns).toHaveValue('');
		await columns.pressSequentially('3');
		await expect(columns).toHaveValue('3');
		// 統一幅120のセル3列1行。行の高さは幅120へ拡大した青（120x90）に合わせる = 360x90
		// （#855 で 360x80 から変更。以前は青を縦へつぶして描いていた）
		await expect.poll(async () => canvasSize(page)).toEqual([360, 90]);
		await columns.fill('');
		await columns.blur();
		await expect(columns).toHaveValue('3');
	});

	test('並び替えが結果に反映される', async ({ page }) => {
		await uploadAndWait(page, [RED, BLUE]);

		// 初期: 縦結合で上が赤
		await expect
			.poll(async () => getCanvasPixel(page, 'merge-preview-canvas', 60, 20))
			.toEqual([255, 0, 0, 255]);

		// 2枚目（青）を前へ移動 → 上が青になる
		await page.getByRole('button', { name: '2枚目を前へ移動' }).click();
		await expect
			.poll(async () => getCanvasPixel(page, 'merge-preview-canvas', 40, 20))
			.toEqual([0, 0, 255, 255]);
	});

	test('375px / 1440px でレスポンシブ表示される', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 667 });
		await expect(page.getByText('画像をドラッグ＆ドロップ')).toBeVisible();

		await page.setViewportSize({ width: 1440, height: 900 });
		await uploadAndWait(page, [RED, BLUE]);
		await expect(previewCanvas(page)).toBeVisible();
	});
	test.describe('不正ファイル混在時のエラー表示（#608）', () => {
		test('正常PNGと非対応形式を同時投入: エラーが残り、正常分のプレビューも作られる', async ({
			page,
		}) => {
			await fileInput(page).setInputFiles([RED_PAYLOAD, INVALID_XLSX_PAYLOAD]);

			// 正常分（赤120x80）だけでプレビューが完成する
			await expect.poll(async () => canvasSize(page)).toEqual([120, 80]);
			await expect(page.getByText('出力サイズ: 120×80px')).toBeVisible();
			// プレビュー完成後も、拒否したファイルのエラーは消えない
			await expect(errorAlert(page)).toBeVisible();
			await expect(errorAlert(page)).toContainText('invalid.xlsx');
		});

		test('正常PNGと破損PNG（acceptは通るがデコード失敗）を同時投入: 読み込み失敗のエラーが残る', async ({
			page,
		}) => {
			await fileInput(page).setInputFiles([RED_PAYLOAD, BROKEN_PNG]);

			await expect.poll(async () => canvasSize(page)).toEqual([120, 80]);
			await expect(errorAlert(page)).toBeVisible();
			await expect(errorAlert(page)).toContainText(
				'broken.png: 画像の読み込みに失敗しました。',
			);

			// 続けて正常画像だけを追加すると、エラーは消えて2枚で結合される
			await fileInput(page).setInputFiles([BLUE_PAYLOAD]);
			await expect.poll(async () => canvasSize(page)).toEqual([120, 170]);
			await expect(errorAlert(page)).toHaveCount(0);
		});

		test('全ファイルが不正: エラーのみ表示され、プレビューは作られない', async ({
			page,
		}) => {
			await fileInput(page).setInputFiles([INVALID_XLSX_PAYLOAD, BROKEN_PNG]);

			await expect(errorAlert(page)).toContainText('invalid.xlsx');
			await expect(errorAlert(page)).toContainText('broken.png');
			await expect(page.getByText(/出力サイズ:/)).toHaveCount(0);
		});

		test('すべてクリアでエラーも消える', async ({ page }) => {
			await fileInput(page).setInputFiles([RED_PAYLOAD, INVALID_XLSX_PAYLOAD]);
			await expect.poll(async () => canvasSize(page)).toEqual([120, 80]);
			await expect(errorAlert(page)).toContainText('invalid.xlsx');

			await page.getByRole('button', { name: 'すべてクリア' }).click();
			await expect(errorAlert(page)).toHaveCount(0);
			await expect(page.getByText(/出力サイズ:/)).toHaveCount(0);
		});
	});
});

// #790: 貼り付け（Ctrl+V）での追加と、結合結果のクリップボードへのコピー
test.describe('貼り付けとクリップボードへのコピー（#790）', () => {
	type PastePayload = { name: string; type: string; base64: string };
	const toPaste = (payload: {
		name: string;
		mimeType: string;
		buffer: Buffer;
	}): PastePayload => ({
		name: payload.name,
		type: payload.mimeType,
		base64: payload.buffer.toString('base64'),
	});

	// 実際の貼り付けと同じ paste イベントを合成して送る。戻り値は「既定の動作が止められたか」
	async function dispatchPaste(
		page: import('@playwright/test').Page,
		data: { files?: PastePayload[]; text?: string; selector?: string },
	): Promise<boolean> {
		return page.evaluate(({ files, text, selector }) => {
			const transfer = new DataTransfer();
			for (const file of files ?? []) {
				const bytes = Uint8Array.from(atob(file.base64), (c) =>
					c.charCodeAt(0),
				);
				transfer.items.add(new File([bytes], file.name, { type: file.type }));
			}
			if (text !== undefined) transfer.setData('text/plain', text);
			const target = selector
				? document.querySelector(selector)
				: document.body;
			if (!target) throw new Error(`貼り付け先が見つかりません: ${selector}`);
			const event = new ClipboardEvent('paste', {
				clipboardData: transfer,
				bubbles: true,
				cancelable: true,
			});
			return !target.dispatchEvent(event);
		}, data);
	}

	const copyButton = (page: import('@playwright/test').Page) =>
		page.getByRole('button', { name: '結合画像をコピー' });
	const copyStatus = (page: import('@playwright/test').Page) =>
		page.getByTestId('merge-copy-status');

	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('image-merge').goto();
	});

	test('画像2枚を貼り付けると一覧の末尾に追加され、結合される', async ({
		page,
	}) => {
		await expect(
			page.getByText('貼り付け（Ctrl+V）', { exact: false }),
		).toBeVisible();

		const prevented = await dispatchPaste(page, {
			files: [toPaste(RED_PAYLOAD), toPaste(BLUE_PAYLOAD)],
		});
		expect(prevented).toBe(true);
		await expect.poll(async () => canvasSize(page)).toEqual([120, 170]);
		await expect(
			page.getByText('画像一覧（2枚', { exact: false }),
		).toBeVisible();

		// 既存の画像の後ろに追加される（先頭は赤のまま、3枚で 80+90+80 = 250）
		await dispatchPaste(page, { files: [toPaste(RED_PAYLOAD)] });
		await expect.poll(async () => canvasSize(page)).toEqual([120, 250]);
		await expect
			.poll(async () => getCanvasPixel(page, 'merge-preview-canvas', 60, 20))
			.toEqual([255, 0, 0, 255]);
		await expect
			.poll(async () => getCanvasPixel(page, 'merge-preview-canvas', 60, 120))
			.toEqual([0, 0, 255, 255]);
	});

	test('貼り付けもファイル選択と同じ検証を通る（非対応形式・破損画像はエラー表示）', async ({
		page,
	}) => {
		await dispatchPaste(page, {
			files: [
				toPaste(RED_PAYLOAD),
				toPaste(BROKEN_PNG),
				{ name: 'photo.bmp', type: 'image/bmp', base64: 'Qk0=' },
			],
		});
		await expect.poll(async () => canvasSize(page)).toEqual([120, 80]);
		await expect(errorAlert(page)).toContainText(
			'photo.bmp: 対応していない形式です',
		);
		await expect(errorAlert(page)).toContainText(
			'broken.png: 画像の読み込みに失敗しました。',
		);
	});

	test('画像を含まない貼り付けと、文字入力欄への貼り付けは横取りしない', async ({
		page,
	}) => {
		// 文字だけの貼り付け: 既定の動作のまま
		expect(await dispatchPaste(page, { text: 'こんにちは' })).toBe(false);
		// 非画像ファイルだけの貼り付け: 既定の動作のまま
		expect(
			await dispatchPaste(page, { files: [toPaste(INVALID_XLSX_PAYLOAD)] }),
		).toBe(false);
		// 文字入力欄へ文字を含む貼り付けをしたときは、画像が含まれていても横取りしない
		await page.evaluate(() => {
			const input = document.createElement('input');
			input.type = 'text';
			input.id = 'paste-probe';
			document.body.appendChild(input);
		});
		expect(
			await dispatchPaste(page, {
				files: [toPaste(RED_PAYLOAD)],
				text: 'A1',
				selector: '#paste-probe',
			}),
		).toBe(false);

		await expect(
			page.getByText('画像一覧（0枚', { exact: false }),
		).toBeVisible();
		await expect(errorAlert(page)).toHaveCount(0);
		await expect(page.getByText(/出力サイズ:/)).toHaveCount(0);
	});

	test('数値欄にフォーカスがあっても、画像だけの貼り付けは画像として受ける（#855）', async ({
		page,
	}) => {
		const gap = page.getByRole('spinbutton', { name: '画像間の余白(px)' });
		await gap.focus();

		// 画像だけ（文字なし）: 既定の動作を止めて、画像として追加する
		expect(
			await dispatchPaste(page, {
				files: [toPaste(RED_PAYLOAD)],
				selector: '#gap-input',
			}),
		).toBe(true);
		await expect.poll(async () => canvasSize(page)).toEqual([120, 80]);
		await expect(
			page.getByText('画像一覧（1枚', { exact: false }),
		).toBeVisible();
		await expect(gap).toHaveValue('0');

		// 文字を含む貼り付け（表計算ソフトのセルなど）: 入力欄に任せ、画像は追加しない
		expect(
			await dispatchPaste(page, {
				files: [toPaste(BLUE_PAYLOAD)],
				text: '12',
				selector: '#gap-input',
			}),
		).toBe(false);
		// 続けて画像だけを貼ると2枚目として入る（上の青は追加されていない）
		expect(
			await dispatchPaste(page, {
				files: [toPaste(RED_PAYLOAD)],
				selector: '#gap-input',
			}),
		).toBe(true);
		await expect.poll(async () => canvasSize(page)).toEqual([120, 160]);
		await expect(
			page.getByText('画像一覧（2枚', { exact: false }),
		).toBeVisible();
	});

	test('読み込み中の貼り付けは受け付けず、完了後の一覧にも入らない（#855）', async ({
		page,
		createToolPage,
	}) => {
		// 画像のデコードを止めて「読み込み中」を保つ。呼ばれた回数も数える
		await page.addInitScript(() => {
			const original = window.createImageBitmap.bind(window);
			const state = { calls: 0, release: () => {} };
			const gate = new Promise<void>((resolve) => {
				state.release = resolve;
			});
			(window as unknown as { __decodeGate: typeof state }).__decodeGate =
				state;
			window.createImageBitmap = (async (...args: unknown[]) => {
				state.calls += 1;
				await gate;
				return (original as (...a: unknown[]) => Promise<ImageBitmap>)(...args);
			}) as typeof window.createImageBitmap;
		});
		await createToolPage('image-merge').goto();
		const decodeCalls = () =>
			page.evaluate(
				() =>
					(window as unknown as { __decodeGate: { calls: number } })
						.__decodeGate.calls,
			);

		const dropzoneButton = page.getByRole('button', {
			name: /画像をドラッグ＆ドロップ/,
		});

		// 1枚目（赤）を貼り付ける → 読み込み中になり、ドロップ枠も無効になる
		expect(await dispatchPaste(page, { files: [toPaste(RED_PAYLOAD)] })).toBe(
			true,
		);
		await expect(dropzoneButton).toBeDisabled();
		await expect.poll(decodeCalls).toBe(1);

		// 読み込み中に2枚目（青）を貼り付ける → 既定の動作は止めるが、読み込みは始めない
		expect(await dispatchPaste(page, { files: [toPaste(BLUE_PAYLOAD)] })).toBe(
			true,
		);
		expect(await decodeCalls()).toBe(1);

		// 読み込みを再開する → 一覧は赤の1枚だけ
		await page.evaluate(() =>
			(
				window as unknown as { __decodeGate: { release: () => void } }
			).__decodeGate.release(),
		);
		await expect(dropzoneButton).toBeEnabled();
		await expect.poll(async () => canvasSize(page)).toEqual([120, 80]);
		await expect(
			page.getByText('画像一覧（1枚', { exact: false }),
		).toBeVisible();
		expect(await decodeCalls()).toBe(1);

		// 完了後の貼り付けは今までどおり追加される
		await dispatchPaste(page, { files: [toPaste(BLUE_PAYLOAD)] });
		await expect.poll(async () => canvasSize(page)).toEqual([120, 170]);
	});

	test('コピーボタンは画像がない間は押せず、コピーするとPNGがクリップボードに入る', async ({
		page,
		context,
	}) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await expect(copyButton(page)).toBeDisabled();
		await expect(
			page.getByText('コピーは出力形式の設定にかかわらずPNGになります。', {
				exact: true,
			}),
		).toBeVisible();

		await uploadAndWait(page, [RED, BLUE]);
		// 出力形式をJPEGにしても、コピーはPNG
		await page.getByRole('combobox', { name: '出力形式' }).click();
		await page.getByRole('option', { name: 'JPEG' }).click();
		await expect(copyButton(page)).toBeEnabled();
		await page.bringToFront();
		await copyButton(page).click();

		await expect(copyStatus(page)).toHaveText(
			'結合画像をPNGでコピーしました（120×170px）。',
		);
		const copied = await page.evaluate(async () => {
			const items = await navigator.clipboard.read();
			const types = items.flatMap((item) => [...item.types]);
			const blob = await items[0].getType('image/png');
			const bitmap = await createImageBitmap(blob);
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('2d context unavailable');
			ctx.drawImage(bitmap, 0, 0);
			return {
				types,
				width: bitmap.width,
				height: bitmap.height,
				top: [...ctx.getImageData(60, 20, 1, 1).data],
				bottom: [...ctx.getImageData(60, 120, 1, 1).data],
			};
		});
		expect(copied.types).toEqual(['image/png']);
		// プレビューではなくフル解像度の結合結果（赤120x80 + 青120x90）
		expect([copied.width, copied.height]).toEqual([120, 170]);
		expect(copied.top).toEqual([255, 0, 0, 255]);
		expect(copied.bottom).toEqual([0, 0, 255, 255]);

		// 設定を変えると、前の結果に対する通知は消える
		await page.getByRole('combobox', { name: '結合モード' }).click();
		await page.getByRole('option', { name: '横に連結' }).click();
		await expect(copyStatus(page)).toHaveText('');
	});

	test('画像のコピーに対応しないブラウザではダウンロードを案内する', async ({
		page,
	}) => {
		await page.evaluate(() => {
			Object.defineProperty(window, 'ClipboardItem', {
				value: undefined,
				configurable: true,
			});
		});
		await uploadAndWait(page, [RED, BLUE]);
		await copyButton(page).click();
		await expect(copyStatus(page)).toHaveText(
			'このブラウザは画像のコピーに対応していません。ダウンロードを使ってください。',
		);
	});

	test('クリップボードへの書き込みが拒否されたら失敗を伝える', async ({
		page,
	}) => {
		await page.evaluate(() => {
			navigator.clipboard.write = () =>
				Promise.reject(new DOMException('denied', 'NotAllowedError'));
		});
		await uploadAndWait(page, [RED, BLUE]);
		await copyButton(page).click();
		await expect(copyStatus(page)).toHaveText(
			'クリップボードへのコピーに失敗しました。ダウンロードを使ってください。',
		);
		// 失敗後も続けて操作できる
		await expect(copyButton(page)).toBeEnabled();
	});
});

// #517: ファイル選択ダイアログやドロップの後は「直前の操作」と見なされず、
// 初回の画像追加で作業領域が挿入されると下の本文が押し下げられてCLSになっていた。
for (const { width, height } of [
	{ width: 375, height: 812 },
	{ width: 1440, height: 900 },
]) {
	test(`画像を初めて追加してもCLSが0.1以下で、作業領域の高さが変わらない (${width}px)`, async ({
		page,
		createToolPage,
	}) => {
		await page.setViewportSize({ width, height });
		await page.addInitScript(() => {
			const shifts: number[] = [];
			Object.assign(window, { __mergeShifts: shifts });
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
		await createToolPage('image-merge').goto();
		await page.evaluate(() => document.fonts.ready);
		await expect(page.getByText('画像をドラッグ＆ドロップ')).toBeVisible();
		const listArea = page.getByTestId('merge-image-list-area');
		const emptyListBox =
			(await listArea.count()) > 0 ? await listArea.boundingBox() : null;
		// 初期表示のシフトは対象外にし、画像追加で起きるシフトだけを測る
		await page.evaluate(() => {
			(window as unknown as { __mergeShifts: number[] }).__mergeShifts.length =
				0;
		});

		await fileInput(page).setInputFiles([RED_PAYLOAD, BLUE_PAYLOAD]);
		await expect.poll(async () => canvasSize(page)).toEqual([120, 170]);
		await expect(page.getByText('出力サイズ: 120×170px')).toBeVisible();
		await page.waitForTimeout(750);

		const cls = await page.evaluate(() =>
			(window as unknown as { __mergeShifts: number[] }).__mergeShifts.reduce(
				(sum, value) => sum + value,
				0,
			),
		);
		expect(cls).toBeLessThanOrEqual(0.1);
		// 一覧の領域は空の状態から確保されており、画像追加の前後で位置も高さも変わらない
		expect(emptyListBox).not.toBeNull();
		expect(await listArea.boundingBox()).toEqual(emptyListBox);
	});
}

// #738: スマホ写真のような大きい画像では、操作のたびにフル解像度で描き直すと
// 次の描画まで1〜2秒かかっていた。プレビューだけ縮小し、出力はフル解像度のまま。
test.describe('大きい画像のプレビュー縮小（#738）', () => {
	// 単色の 2000×1500 PNG をブラウザで作る（縦結合で 2000×3000 = 600万画素）
	async function makeLargePng(
		page: import('@playwright/test').Page,
		color: string,
	): Promise<Buffer> {
		const base64 = await page.evaluate(async (fill) => {
			const canvas = new OffscreenCanvas(2000, 1500);
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('2d context unavailable');
			ctx.fillStyle = fill;
			ctx.fillRect(0, 0, 2000, 1500);
			const blob = await canvas.convertToBlob({ type: 'image/png' });
			const bytes = new Uint8Array(await blob.arrayBuffer());
			let binary = '';
			for (let i = 0; i < bytes.length; i += 0x8000) {
				binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
			}
			return btoa(binary);
		}, color);
		return Buffer.from(base64, 'base64');
	}

	test('プレビューは200万画素以下に縮小され、出力サイズ表示とダウンロードはフル解像度', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('image-merge').goto();
		const red = await makeLargePng(page, '#ff0000');
		const blue = await makeLargePng(page, '#0000ff');
		await fileInput(page).setInputFiles([
			{ name: 'red-large.png', mimeType: 'image/png', buffer: red },
			{ name: 'blue-large.png', mimeType: 'image/png', buffer: blue },
		]);

		await expect(page.getByText('出力サイズ: 2000×3000px')).toBeVisible();
		await expect
			.poll(async () => (await canvasSize(page))[0])
			.toBeGreaterThan(0);
		const [w, h] = await canvasSize(page);
		expect(w * h).toBeLessThanOrEqual(2_000_000);
		expect(w).toBeLessThan(2000);
		// 縦横比（2:3）は保たれる
		expect(Math.abs(w / h - 2000 / 3000)).toBeLessThan(0.01);

		// 縮小プレビューでも上半分が赤・下半分が青
		await expect
			.poll(async () =>
				getCanvasPixel(
					page,
					'merge-preview-canvas',
					Math.floor(w / 2),
					Math.floor(h / 4),
				),
			)
			.toEqual([255, 0, 0, 255]);
		await expect
			.poll(async () =>
				getCanvasPixel(
					page,
					'merge-preview-canvas',
					Math.floor(w / 2),
					Math.floor((h * 3) / 4),
				),
			)
			.toEqual([0, 0, 255, 255]);

		// 並び替えも縮小プレビューに反映される（上が青になる）
		await page.getByRole('button', { name: '2枚目を前へ移動' }).click();
		await expect
			.poll(async () =>
				getCanvasPixel(
					page,
					'merge-preview-canvas',
					Math.floor(w / 2),
					Math.floor(h / 4),
				),
			)
			.toEqual([0, 0, 255, 255]);

		// ダウンロードはフル解像度（IHDR の幅・高さ）
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '結合画像をダウンロード' }).click();
		const download = await downloadPromise;
		const buf = fs.readFileSync(await download.path());
		expect(buf.readUInt32BE(16)).toBe(2000);
		expect(buf.readUInt32BE(20)).toBe(3000);
	});
});

test.describe('ボタン操作後のフォーカス（#813）', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('image-merge').goto();
	});

	test('削除・端への移動・すべてクリアの後もフォーカスが操作の続きに残る', async ({
		page,
	}) => {
		await uploadAndWait(page, [RED, BLUE, RED]);

		// 2枚目を削除 → 同じ位置に来た次の画像（新しい2枚目）の削除ボタンへ
		await page.getByRole('button', { name: '2枚目を削除' }).focus();
		await page.keyboard.press('Enter');
		await expect(
			page.getByTestId('merge-image-list').locator('li'),
		).toHaveCount(2);
		await expect(
			page.getByRole('button', { name: '2枚目を削除' }),
		).toBeFocused();

		// 末尾を削除 → 直前の画像の削除ボタンへ
		await page.keyboard.press('Enter');
		await expect(
			page.getByTestId('merge-image-list').locator('li'),
		).toHaveCount(1);
		await expect(
			page.getByRole('button', { name: '1枚目を削除' }),
		).toBeFocused();

		// 端への移動: 押したボタンが無効になったら反対向きのボタンへ
		await fileInput(page).setInputFiles([BLUE]);
		await expect(
			page.getByTestId('merge-image-list').locator('li'),
		).toHaveCount(2);
		await page.getByRole('button', { name: '1枚目を後ろへ移動' }).focus();
		await page.keyboard.press('Enter');
		await expect(
			page.getByRole('button', { name: '2枚目を後ろへ移動' }),
		).toBeDisabled();
		await expect(
			page.getByRole('button', { name: '2枚目を前へ移動' }),
		).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(
			page.getByRole('button', { name: '1枚目を後ろへ移動' }),
		).toBeFocused();

		// すべてクリア → 画像を追加するドロップゾーンへ
		await page.getByRole('button', { name: 'すべてクリア' }).focus();
		await page.keyboard.press('Enter');
		await expect(page.getByTestId('merge-image-list')).toHaveCount(0);
		await expect(
			page.getByRole('button', { name: /画像をドラッグ＆ドロップ/ }),
		).toBeFocused();

		// 最後の1枚の削除でもドロップゾーンへ
		await uploadAndWait(page, [RED]);
		await page.getByRole('button', { name: '1枚目を削除' }).focus();
		await page.keyboard.press('Enter');
		await expect(
			page.getByRole('button', { name: /画像をドラッグ＆ドロップ/ }),
		).toBeFocused();
	});
});

// #816: スマホのINP対策。フル解像度の結合は、押したボタンの処理中表示を描いた後に始め、
// 書き出し後は結合用canvasの画素メモリをすぐ手放す（出力の中身は既存テストで検証）。
test.describe('ダウンロード・コピーの応答（#816）', () => {
	type MergeProbe = {
		// 画面外のcanvasへの描画（= フル解像度の結合）の時点で、ダウンロード・コピーのボタンが無効だったか
		drawsWhileBusy: boolean[];
		offscreenSizes: () => number[][];
	};

	test.beforeEach(async ({ page, createToolPage }) => {
		await page.addInitScript(() => {
			const canvases: HTMLCanvasElement[] = [];
			const probe = {
				drawsWhileBusy: [] as boolean[],
				offscreenSizes: () =>
					canvases
						.filter((c) => !c.isConnected)
						.map((c) => [c.width, c.height]),
			};
			(window as unknown as { __mergeProbe: typeof probe }).__mergeProbe =
				probe;
			const create = Document.prototype.createElement;
			Document.prototype.createElement = function (
				this: Document,
				tag: string,
				options?: ElementCreationOptions,
			) {
				const el = create.call(this, tag, options);
				if (tag.toLowerCase() === 'canvas') {
					canvases.push(el as HTMLCanvasElement);
				}
				return el;
			} as typeof Document.prototype.createElement;
			const draw = CanvasRenderingContext2D.prototype.drawImage;
			CanvasRenderingContext2D.prototype.drawImage = function (
				this: CanvasRenderingContext2D,
				...args: unknown[]
			) {
				if (!this.canvas.isConnected) {
					const buttons = [...document.querySelectorAll('button')].filter((b) =>
						/結合画像を(ダウンロード|コピー)/.test(b.textContent ?? ''),
					);
					// 処理中はフォーカスを保つため aria-disabled で無効を伝える（#884）
					probe.drawsWhileBusy.push(
						buttons.length === 2 &&
							buttons.every((b) => b.getAttribute('aria-disabled') === 'true'),
					);
				}
				return (draw as (...a: unknown[]) => void).apply(this, args);
			} as typeof CanvasRenderingContext2D.prototype.drawImage;
		});
		await createToolPage('image-merge').goto();
	});

	const drawsWhileBusy = (page: import('@playwright/test').Page) =>
		page.evaluate(
			() =>
				(window as unknown as { __mergeProbe: MergeProbe }).__mergeProbe
					.drawsWhileBusy,
		);
	const offscreenSizes = (page: import('@playwright/test').Page) =>
		page.evaluate(() =>
			(
				window as unknown as { __mergeProbe: MergeProbe }
			).__mergeProbe.offscreenSizes(),
		);

	test('ダウンロード: 処理中の表示の後に結合し、書き出し後に結合用canvasを解放する', async ({
		page,
	}) => {
		await uploadAndWait(page, [RED, BLUE]);
		await page.getByRole('combobox', { name: '出力形式' }).click();
		await page.getByRole('option', { name: 'JPEG' }).click();
		expect(await drawsWhileBusy(page)).toEqual([]);

		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '結合画像をダウンロード' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toMatch(/\.jpg$/);

		// 2枚とも、ボタンが処理中（無効）になってから描かれた
		await expect.poll(() => drawsWhileBusy(page)).toEqual([true, true]);
		await expect.poll(() => offscreenSizes(page)).toEqual([[0, 0]]);
		await expect(
			page.getByRole('button', { name: '結合画像をダウンロード' }),
		).toBeEnabled();
	});

	test('ファイル選択枠にフォーカスしたまま画像を読み込んでも、フォーカスが枠に残る（#884）', async ({
		page,
	}) => {
		const dropzoneButton = page.getByRole('button', {
			name: /画像をドラッグ＆ドロップ/,
		});
		await dropzoneButton.focus();
		await uploadAndWait(page, [RED, BLUE]);
		await expect(dropzoneButton).toBeEnabled();
		await expect(dropzoneButton).toBeFocused();
	});

	test('キーボードでダウンロードしても、フォーカスがダウンロードボタンに残る（#884）', async ({
		page,
	}) => {
		await uploadAndWait(page, [RED, BLUE]);
		const button = page.getByRole('button', { name: '結合画像をダウンロード' });
		await button.focus();
		const downloadPromise = page.waitForEvent('download');
		await page.keyboard.press('Enter');
		await downloadPromise;
		await expect(button).toBeEnabled();
		await expect(button).toBeFocused();
	});

	test('コピー: 処理中の表示の後に結合し、書き出し後に結合用canvasを解放する', async ({
		page,
		context,
	}) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await uploadAndWait(page, [RED, BLUE]);
		await page.bringToFront();
		await page.getByRole('button', { name: '結合画像をコピー' }).click();
		await expect(page.getByTestId('merge-copy-status')).toHaveText(
			'結合画像をPNGでコピーしました（120×170px）。',
		);
		expect(await drawsWhileBusy(page)).toEqual([true, true]);
		expect(await offscreenSizes(page)).toEqual([[0, 0]]);
	});
});
