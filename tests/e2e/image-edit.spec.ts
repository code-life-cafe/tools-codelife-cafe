import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { expect, test } from './fixtures/base';

const FIX = (name: string) =>
	path.join(process.cwd(), 'tests', 'e2e', 'fixtures', name);

const PNG = FIX('sample-400x300.png');
const WEBP = FIX('convert-sample.webp');

const input = (page: Page) => page.getByTestId('image-edit-input');
const downloadBtn = (page: Page) =>
	page.getByRole('button', { name: 'ダウンロード', exact: true });

/** ダウンロードボタンを押して結果ファイルを読み取る */
async function readDownload(
	page: Page,
): Promise<{ name: string; buf: Buffer }> {
	const downloadPromise = page.waitForEvent('download');
	await downloadBtn(page).click();
	const download = await downloadPromise;
	const buf = fs.readFileSync(await download.path());
	return { name: download.suggestedFilename(), buf };
}

/** PNG の IHDR から幅・高さを読み取る */
function pngSize(buf: Buffer): { width: number; height: number } {
	return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test.describe('画像クロップ・回転・反転', () => {
	test.beforeEach(async ({ createToolPage }) => {
		const toolPage = createToolPage('image-edit');
		await toolPage.goto();
	});

	test('ページ表示とSafetyBadge・プライバシー注記', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('image-edit');
		await toolPage.expectTitle('画像トリミング・回転・反転ツール');
		await toolPage.expectSafetyBadge();
		await expect(
			page
				.getByText('画像はサーバーに送信されません', { exact: false })
				.first(),
		).toBeVisible();
	});

	test('単一PNGを編集なしでダウンロードできる', async ({ page }) => {
		await input(page).setInputFiles(PNG);
		await expect(downloadBtn(page)).toBeVisible();

		const { name, buf } = await readDownload(page);
		expect(name).toBe('sample-400x300_edited.png');
		// PNG マジックナンバー
		expect(buf[0]).toBe(0x89);
		expect(buf.toString('latin1', 1, 4)).toBe('PNG');
		expect(pngSize(buf)).toEqual({ width: 400, height: 300 });

		await expect(page.getByTestId('edit-completion')).toContainText(
			'処理完了: 1件',
		);
	});

	test('右90°回転で縦横が入れ替わる', async ({ page }) => {
		await input(page).setInputFiles(PNG);
		await page.getByRole('button', { name: '右に90°回転' }).click();
		await expect(page.getByText('90°', { exact: true })).toBeVisible();

		const { buf } = await readDownload(page);
		expect(pngSize(buf)).toEqual({ width: 300, height: 400 });
	});

	test('180°回転で元の寸法を維持する（1px膨らみの回帰テスト）', async ({
		page,
	}) => {
		await input(page).setInputFiles(PNG);
		const rotate = page.getByRole('button', { name: '右に90°回転' });
		await rotate.click();
		await rotate.click();
		await expect(page.getByText('180°', { exact: true })).toBeVisible();

		// cos(π) の浮動小数点誤差により 401×301 になっていた回帰を検証する
		const { buf } = await readDownload(page);
		expect(pngSize(buf)).toEqual({ width: 400, height: 300 });
	});

	// #775: 画像の高さが max-h(60vh) で頭打ちになると img 要素の箱は横幅いっぱいのまま
	// 画像本体だけが縮小表示される。クロップ枠は表示画像と同じ範囲を基準にしないと横に伸びる。
	for (const { preset, label, ratio } of [
		{ preset: '1:1', label: '1:1（正方形）', ratio: 1 },
		{ preset: '16:9', label: '16:9（横）', ratio: 16 / 9 },
	]) {
		test(`${preset} 選択時、表示上のクロップ枠が選択比率どおり（高さ制限時の回帰 #775）`, async ({
			page,
		}) => {
			// 横幅に対して高さが足りず、画像が 60vh で頭打ちになるビューポート
			await page.setViewportSize({ width: 1280, height: 600 });
			await input(page).setInputFiles(PNG);
			await page.getByRole('combobox', { name: 'アスペクト比' }).click();
			await page.getByRole('option', { name: label }).click();

			const img = page.getByRole('img', { name: '編集対象' });
			const cropArea = page.locator('[data-crop-area]');
			await expect(cropArea).toBeVisible();

			const imgBox = await img.boundingBox();
			const cropBox = await cropArea.boundingBox();
			if (!imgBox || !cropBox) throw new Error('要素の位置を取得できません');

			// 表示画像の箱そのものが画像の縦横比（400:300）と一致する
			expect(Math.abs(imgBox.width / imgBox.height - 400 / 300)).toBeLessThan(
				0.01,
			);
			// 枠の縦横比が選択比率どおり（border 込みのため 2px の誤差を許容）
			expect(
				Math.abs(cropBox.width - cropBox.height * ratio),
			).toBeLessThanOrEqual(2 * ratio);
			// 枠が表示画像の内側に収まる
			expect(cropBox.x).toBeGreaterThanOrEqual(imgBox.x - 1);
			expect(cropBox.y).toBeGreaterThanOrEqual(imgBox.y - 1);
			expect(cropBox.x + cropBox.width).toBeLessThanOrEqual(
				imgBox.x + imgBox.width + 1,
			);
			expect(cropBox.y + cropBox.height).toBeLessThanOrEqual(
				imgBox.y + imgBox.height + 1,
			);
			// 表示上の枠と出力の範囲が同じ比率で対応する（中央の最大切り抜き）
			const expectedW = ratio >= 400 / 300 ? 400 : Math.round(300 * ratio);
			expect(
				Math.abs(cropBox.width / imgBox.width - expectedW / 400),
			).toBeLessThan(0.01);

			const { buf } = await readDownload(page);
			const out = pngSize(buf);
			expect(Math.abs(out.width / out.height - ratio)).toBeLessThan(0.01);
		});
	}

	// #775: 反転は回転後の見た目を基準にする。
	// 左上だけ赤い 40×20 の画像を右90°回転すると赤は右上へ。そこで水平反転すると左上、垂直反転すると右下になる。
	for (const { flip, expected } of [
		{ flip: '水平反転', expected: 'topLeft' },
		{ flip: '垂直反転', expected: 'bottomRight' },
	] as const) {
		test(`右90°回転後の${flip}は回転後の見た目を基準にする（#775）`, async ({
			page,
		}) => {
			const source = await page.evaluate(async () => {
				const c = document.createElement('canvas');
				c.width = 40;
				c.height = 20;
				const ctx = c.getContext('2d');
				if (!ctx) throw new Error('no ctx');
				ctx.fillStyle = '#ffffff';
				ctx.fillRect(0, 0, 40, 20);
				ctx.fillStyle = '#ff0000';
				ctx.fillRect(0, 0, 10, 10);
				return c.toDataURL('image/png').split(',')[1];
			});
			await input(page).setInputFiles({
				name: 'corner.png',
				mimeType: 'image/png',
				buffer: Buffer.from(source, 'base64'),
			});
			await page.getByRole('button', { name: '右に90°回転' }).click();
			await page.getByRole('button', { name: flip }).click();

			const { buf } = await readDownload(page);
			expect(pngSize(buf)).toEqual({ width: 20, height: 40 });
			const corners = await page.evaluate(async (b64) => {
				const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
				const bmp = await createImageBitmap(blob);
				const c = document.createElement('canvas');
				c.width = bmp.width;
				c.height = bmp.height;
				const ctx = c.getContext('2d');
				if (!ctx) throw new Error('no ctx');
				ctx.drawImage(bmp, 0, 0);
				const red = (x: number, y: number) => {
					const [r, g] = ctx.getImageData(x, y, 1, 1).data;
					return r > 200 && g < 50;
				};
				return {
					topLeft: red(4, 4),
					topRight: red(15, 4),
					bottomLeft: red(4, 35),
					bottomRight: red(15, 35),
				};
			}, buf.toString('base64'));
			expect(corners).toEqual({
				topLeft: expected === 'topLeft',
				topRight: false,
				bottomLeft: false,
				bottomRight: expected === 'bottomRight',
			});
		});
	}

	// #1102: 透過のある PNG・WebP を PNG・WebP で保存しても、透明・半透明の画素を白く塗らない。
	// 元の画像は 40×20。左半分は透明（アルファ 0）、右半分は半透明の赤（アルファ 128 前後）。
	const makeAlphaSource = (page: Page, mime: 'image/png' | 'image/webp') =>
		page.evaluate(async (type) => {
			const c = document.createElement('canvas');
			c.width = 40;
			c.height = 20;
			const ctx = c.getContext('2d');
			if (!ctx) throw new Error('no ctx');
			ctx.fillStyle = 'rgba(255, 0, 0, 0.5)';
			ctx.fillRect(20, 0, 20, 20);
			// WebP は可逆（品質 1）で作り、アルファ値を保つ
			return c.toDataURL(type, 1).split(',')[1];
		}, mime);

	/** 保存した画像を読み、指定した位置の RGBA と寸法を返す */
	const readPixels = (
		page: Page,
		buf: Buffer,
		mime: string,
		points: Record<string, [number, number]>,
	) =>
		page.evaluate(
			async ({ b64, type, at }) => {
				const blob = await (await fetch(`data:${type};base64,${b64}`)).blob();
				const bmp = await createImageBitmap(blob, {
					premultiplyAlpha: 'none',
				});
				const c = document.createElement('canvas');
				c.width = bmp.width;
				c.height = bmp.height;
				const ctx = c.getContext('2d');
				if (!ctx) throw new Error('no ctx');
				ctx.drawImage(bmp, 0, 0);
				const pixels: Record<string, number[]> = {};
				for (const [name, [x, y]] of Object.entries(at)) {
					pixels[name] = [
						...ctx.getImageData(
							x < 0 ? bmp.width + x : x,
							y < 0 ? bmp.height + y : y,
							1,
							1,
						).data,
					];
				}
				return { width: bmp.width, height: bmp.height, pixels };
			},
			{ b64: buf.toString('base64'), type: mime, at: points },
		);

	const expectTransparent = (rgba: number[]) => expect(rgba[3]).toBe(0);
	const expectHalfRed = (rgba: number[]) => {
		expect(rgba[3]).toBeGreaterThan(110);
		expect(rgba[3]).toBeLessThan(145);
		expect(rgba[0]).toBeGreaterThan(200);
		expect(rgba[1]).toBeLessThan(40);
	};
	const selectOutput = async (page: Page, label: 'PNG' | 'JPEG' | 'WebP') => {
		await page.getByRole('combobox', { name: '出力形式' }).click();
		await page.getByRole('option', { name: label, exact: true }).click();
	};

	for (const sourceMime of ['image/png', 'image/webp'] as const) {
		for (const output of ['PNG', 'WebP'] as const) {
			test(`透過のある ${sourceMime} を編集なしで ${output} に保存しても、透明・半透明のままになる（#1102）`, async ({
				page,
			}) => {
				const source = await makeAlphaSource(page, sourceMime);
				await input(page).setInputFiles({
					name: `alpha.${sourceMime.split('/')[1]}`,
					mimeType: sourceMime,
					buffer: Buffer.from(source, 'base64'),
				});
				await selectOutput(page, output);
				await expect(page.getByTestId('alpha-note')).toBeVisible();
				await expect(page.getByLabel('背景色')).toHaveCount(0);

				const { name, buf } = await readDownload(page);
				expect(name).toBe(`alpha_edited.${output.toLowerCase()}`);
				const result = await readPixels(
					page,
					buf,
					`image/${output.toLowerCase()}`,
					{ left: [5, 10], right: [30, 10] },
				);
				expect([result.width, result.height]).toEqual([40, 20]);
				expectTransparent(result.pixels.left);
				expectHalfRed(result.pixels.right);
			});
		}
	}

	const alphaPng = async (page: Page) => ({
		name: 'alpha.png',
		mimeType: 'image/png',
		buffer: Buffer.from(await makeAlphaSource(page, 'image/png'), 'base64'),
	});

	for (const output of ['PNG', 'WebP'] as const) {
		test(`透過PNGを右90°回転・反転して ${output} に保存しても、透明・半透明のままになる（#1102）`, async ({
			page,
		}) => {
			await input(page).setInputFiles(await alphaPng(page));
			await selectOutput(page, output);
			await page.getByRole('button', { name: '右に90°回転' }).click();
			await page.getByRole('button', { name: '垂直反転' }).click();

			// 右90°回転で、透明な左半分は上半分へ。垂直反転で下半分へ移る
			const { buf } = await readDownload(page);
			const result = await readPixels(
				page,
				buf,
				`image/${output.toLowerCase()}`,
				{ top: [10, 5], bottom: [10, 30] },
			);
			expect([result.width, result.height]).toEqual([20, 40]);
			expectHalfRed(result.pixels.top);
			expectTransparent(result.pixels.bottom);
		});

		test(`透過PNGを 1:1 でクロップして ${output} に保存しても、透明・半透明のままになる（#1102）`, async ({
			page,
		}) => {
			await input(page).setInputFiles(await alphaPng(page));
			await selectOutput(page, output);
			await page.getByRole('combobox', { name: 'アスペクト比' }).click();
			await page.getByRole('option', { name: '1:1（正方形）' }).click();

			const { buf } = await readDownload(page);
			const result = await readPixels(
				page,
				buf,
				`image/${output.toLowerCase()}`,
				{ left: [1, 1], right: [-2, -2] },
			);
			expect(result.width).toBe(result.height);
			expectTransparent(result.pixels.left);
			expectHalfRed(result.pixels.right);
		});
	}

	for (const [sourceMime, output] of [
		['image/png', 'PNG'],
		['image/png', 'WebP'],
		['image/webp', 'WebP'],
		['image/webp', 'PNG'],
	] as const) {
		test(`透過のある ${sourceMime} を任意の角度で回して ${output} に保存しても、余白と透明な部分は透明のままになる（#1102）`, async ({
			page,
		}) => {
			await input(page).setInputFiles({
				name: `alpha.${sourceMime.split('/')[1]}`,
				mimeType: sourceMime,
				buffer: Buffer.from(await makeAlphaSource(page, sourceMime), 'base64'),
			});
			await selectOutput(page, output);
			const slider = page.getByRole('slider', { name: '回転角度' });
			await slider.focus();
			for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
			await expect(page.getByText('30°', { exact: true })).toBeVisible();
			await expect(page.getByTestId('alpha-note')).toBeVisible();

			const { buf } = await readDownload(page);
			const result = await readPixels(
				page,
				buf,
				`image/${output.toLowerCase()}`,
				{
					topLeft: [0, 0],
					topRight: [-1, 0],
					bottomLeft: [0, -1],
					bottomRight: [-1, -1],
					// 元の画像の (30, 10)（半透明の赤）と (10, 10)（透明）が、30°回したあとに来る位置
					halfRed: [31, 24],
					clear: [14, 14],
				},
			);
			// 30°回した 40×20 の外接矩形
			expect([result.width, result.height]).toEqual([45, 38]);
			const { halfRed, clear, ...corners } = result.pixels;
			for (const corner of Object.values(corners)) expectTransparent(corner);
			expectHalfRed(halfRed);
			expectTransparent(clear);
		});
	}

	test('JPEG に保存するときは、これまでどおり背景色で合成する（#1102）', async ({
		page,
	}) => {
		await input(page).setInputFiles(await alphaPng(page));
		await selectOutput(page, 'JPEG');
		await expect(page.getByLabel('背景色')).toBeVisible();
		await expect(page.getByTestId('alpha-note')).toHaveCount(0);
		await page.getByLabel('背景色').fill('#0000ff');

		const { name, buf } = await readDownload(page);
		expect(name).toBe('alpha_edited.jpg');
		const result = await readPixels(page, buf, 'image/jpeg', {
			left: [5, 10],
		});
		const [r, g, b, a] = result.pixels.left;
		expect(a).toBe(255);
		expect(r).toBeLessThan(30);
		expect(g).toBeLessThan(30);
		expect(b).toBeGreaterThan(225);
	});

	test('複数枚の一括 ZIP でも、透過PNGは透明のままになる（#1102）', async ({
		page,
	}) => {
		const alpha = await alphaPng(page);
		await input(page).setInputFiles([alpha, { ...alpha, name: 'second.png' }]);
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '2枚をZIPでダウンロード' }).click();
		const download = await downloadPromise;
		const zip = unzipSync(fs.readFileSync(await download.path()));
		expect(Object.keys(zip).sort()).toEqual([
			'alpha_edited.png',
			'second_edited.png',
		]);
		for (const data of Object.values(zip)) {
			const result = await readPixels(page, Buffer.from(data), 'image/png', {
				left: [5, 10],
				right: [30, 10],
			});
			expectTransparent(result.pixels.left);
			expectHalfRed(result.pixels.right);
		}
	});

	test('複数画像 → edited.zip（PK署名＋エントリ数）', async ({ page }) => {
		await input(page).setInputFiles([PNG, WEBP]);
		const zipButton = page.getByRole('button', {
			name: '2枚をZIPでダウンロード',
		});
		await expect(zipButton).toBeVisible();

		const downloadPromise = page.waitForEvent('download');
		await zipButton.click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('edited.zip');

		const buf = fs.readFileSync(await download.path());
		expect(buf[0]).toBe(0x50);
		expect(buf[1]).toBe(0x4b); // PK
		// EOCD（末尾22バイト・コメント無し）の総エントリ数 = 2
		const eocd = buf.length - 22;
		expect(buf.readUInt32LE(eocd)).toBe(0x06054b50);
		expect(buf.readUInt16LE(eocd + 10)).toBe(2);
	});

	test('上限超過（枚数）で日本語エラー', async ({ page }) => {
		const files = Array.from({ length: 31 }, (_, i) => ({
			name: `a${i}.png`,
			mimeType: 'image/png',
			buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
		}));
		await input(page).setInputFiles(files);
		await expect(page.getByRole('alert')).toContainText(
			'一度に処理できるのは30ファイルまで',
		);
	});

	test('クリアで初期状態に戻る', async ({ page }) => {
		await input(page).setInputFiles(PNG);
		await expect(downloadBtn(page)).toBeVisible();
		await page.getByRole('button', { name: 'クリア' }).click();
		await expect(downloadBtn(page)).toBeHidden();
	});
});
