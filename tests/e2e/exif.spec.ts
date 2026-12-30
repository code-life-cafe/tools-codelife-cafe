import path from 'node:path';
import type { Download, Page } from '@playwright/test';
import sharp from 'sharp';
import { parseExif } from '../../src/lib/tools/exif';
import { expect, test } from './fixtures/base';

const FIX = (name: string) =>
	path.join(process.cwd(), 'tests', 'e2e', 'fixtures', name);

const EXIF_JPG = FIX('convert-exif.jpg');
// Orientation=6（表示は縦長）。画素は横長で記録されている
const ORIENT6_JPG = FIX('image-to-pdf-orient6.jpg');

async function readDownload(download: Download): Promise<Buffer> {
	const stream = await download.createReadStream();
	if (!stream) throw new Error('ダウンロードした JPEG を読めません');
	const chunks: Buffer[] = [];
	for await (const chunk of stream) chunks.push(Buffer.from(chunk));
	return Buffer.concat(chunks);
}

/** ブラウザが画像を開いたときの幅と高さ（回転情報を反映した見た目の寸法） */
function displayedSize(
	page: Page,
	bytes: Buffer,
): Promise<{ width: number; height: number }> {
	return page.evaluate(async (base64) => {
		const binary = atob(base64);
		const data = Uint8Array.from(binary, (c) => c.charCodeAt(0));
		const bitmap = await createImageBitmap(
			new Blob([data], { type: 'image/jpeg' }),
		);
		const size = { width: bitmap.width, height: bitmap.height };
		bitmap.close();
		return size;
	}, bytes.toString('base64'));
}

/**
 * 4隅の色が違う横長の JPEG（80×48）に、回転情報だけを付けたもの。
 * 左上=赤、右上=緑、左下=青、右下=黄。向きを取り違えると色の並びが変わる。
 */
async function buildQuadrantJpeg(orientation: number): Promise<Buffer> {
	const width = 80;
	const height = 48;
	const colors = [
		[255, 0, 0],
		[0, 255, 0],
		[0, 0, 255],
		[255, 255, 0],
	];
	const raw = Buffer.alloc(width * height * 3);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const quadrant = (y < height / 2 ? 0 : 2) + (x < width / 2 ? 0 : 1);
			raw.set(colors[quadrant], (y * width + x) * 3);
		}
	}
	return sharp(raw, { raw: { width, height, channels: 3 } })
		.withMetadata({ orientation })
		.jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
		.toBuffer();
}

/** ブラウザが画像を開いたときの寸法と、4隅（左上・右上・左下・右下）の色 */
function displayedLook(
	page: Page,
	bytes: Buffer,
): Promise<{ width: number; height: number; corners: string[] }> {
	return page.evaluate(async (base64) => {
		const binary = atob(base64);
		const data = Uint8Array.from(binary, (c) => c.charCodeAt(0));
		const bitmap = await createImageBitmap(
			new Blob([data], { type: 'image/jpeg' }),
		);
		const { width, height } = bitmap;
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('canvas を使えません');
		ctx.drawImage(bitmap, 0, 0);
		bitmap.close();
		const name = (x: number, y: number) => {
			const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
			return `${r > 128 ? 'R' : '-'}${g > 128 ? 'G' : '-'}${b > 128 ? 'B' : '-'}`;
		};
		const qx = Math.floor(width / 4);
		const qy = Math.floor(height / 4);
		return {
			width,
			height,
			corners: [
				name(qx, qy),
				name(width - qx, qy),
				name(qx, height - qy),
				name(width - qx, height - qy),
			],
		};
	}, bytes.toString('base64'));
}

/** GPS（北緯35度・東経139度）の EXIF チャンクだけを持つ WebP */
function buildGpsWebp(): Buffer {
	const u16 = (v: number) => [v & 0xff, v >> 8];
	const u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)];
	const entry = (tag: number, type: number, count: number, value: number[]) => [
		...u16(tag),
		...u16(type),
		...u32(count),
		...value,
	];
	const gpsIfd = 8 + 2 + 12 + 4;
	const data = gpsIfd + 2 + 4 * 12 + 4;
	const rational = (deg: number) => [
		...u32(deg),
		...u32(1),
		...u32(0),
		...u32(1),
		...u32(0),
		...u32(1),
	];
	const tiff = [
		0x49,
		0x49,
		0x2a,
		0x00,
		...u32(8),
		...u16(1),
		...entry(0x8825, 4, 1, u32(gpsIfd)),
		...u32(0),
		...u16(4),
		...entry(1, 2, 2, [0x4e, 0, 0, 0]),
		...entry(2, 5, 3, u32(data)),
		...entry(3, 2, 2, [0x45, 0, 0, 0]),
		...entry(4, 5, 3, u32(data + 24)),
		...u32(0),
		...rational(35),
		...rational(139),
	];
	return webpWithExif(tiff);
}

/** 回転情報（Orientation）だけを持つ TIFF（画像データなし） */
function buildOrientationTiff(orientation: number): number[] {
	const u16 = (v: number) => [v & 0xff, v >> 8];
	const u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)];
	return [
		0x49,
		0x49,
		0x2a,
		0x00,
		...u32(8),
		...u16(1),
		...u16(0x0112),
		...u16(3),
		...u32(1),
		...u16(orientation),
		...u16(0),
		...u32(0),
	];
}

/** 回転情報（Orientation）の EXIF チャンクだけを持つ WebP */
function buildOrientationWebp(orientation: number): Buffer {
	return webpWithExif(buildOrientationTiff(orientation));
}

/** EXIF チャンクだけを持つ WebP（画像データなし）を組み立てる */
function webpWithExif(tiff: number[]): Buffer {
	const u16 = (v: number) => [v & 0xff, v >> 8];
	const u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)];
	const chunk = (id: string, body: number[]) => [
		...Buffer.from(id),
		...u32(body.length),
		...body,
		...(body.length % 2 ? [0] : []),
	];
	const webp = [
		...Buffer.from('WEBP'),
		...chunk('VP8X', [0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
		...chunk('EXIF', tiff),
	];
	return Buffer.from([...Buffer.from('RIFF'), ...u32(webp.length), ...webp]);
}

test.describe('EXIF メタデータ閲覧・削除 (/exif)', () => {
	test.beforeEach(async ({ createToolPage }) => {
		const toolPage = createToolPage('exif');
		await toolPage.goto();
	});

	test('ページ表示とSafetyBadge', async ({ createToolPage }) => {
		const toolPage = createToolPage('exif');
		await toolPage.expectTitle('EXIF確認・削除');
		await toolPage.expectSafetyBadge();
	});

	test('WebP の位置情報を検出して表示する', async ({ page }) => {
		await page.getByTestId('exif-input').setInputFiles({
			name: 'gps.webp',
			mimeType: 'image/webp',
			buffer: buildGpsWebp(),
		});
		await expect(page.getByTestId('gps-badge')).toBeVisible({
			timeout: 10_000,
		});
		await expect(page.getByText('EXIF あり')).toBeVisible();
	});

	test('画像アップロード → EXIF表示 → 削除ボタン有効化', async ({ page }) => {
		const fileInput = page.getByTestId('exif-input');
		await fileInput.setInputFiles(EXIF_JPG);

		// ストリップボタンが表示されること
		const stripBtn = page.getByTestId('strip-button');
		await expect(stripBtn).toBeVisible({ timeout: 10_000 });
		await expect(stripBtn).toBeEnabled();

		// クリアボタンが機能すること
		await page.getByRole('button', { name: 'クリア' }).click();
		await expect(stripBtn).not.toBeVisible();
	});

	test('回転情報つきの写真は、初期設定のまま削除しても見た目の向きが変わらない（#1084）', async ({
		page,
	}) => {
		const { readFile } = await import('node:fs/promises');
		const original = await readFile(ORIENT6_JPG);
		expect(parseExif(original).orientation).toBe(6);
		const before = await displayedSize(page, original);
		expect(before.height).toBeGreaterThan(before.width);

		await page.getByTestId('exif-input').setInputFiles(ORIENT6_JPG);
		await expect(page.getByTestId('orientation-kept-note')).toBeVisible();
		await expect(
			page.getByRole('checkbox', { name: /回転情報も消す/ }),
		).not.toBeChecked();

		const downloadPromise = page.waitForEvent('download');
		await page.getByTestId('strip-button').click();
		const cleaned = await readDownload(await downloadPromise);

		expect(await displayedSize(page, cleaned)).toEqual(before);
		const exif = parseExif(cleaned);
		expect(exif.orientation).toBe(6);
		expect(exif.tags.map((t) => t.tagId)).toEqual([0x0112]);
		expect(exif.hasGps).toBe(false);
	});

	test('「回転情報も消す」を選ぶと、向きを画素に写してから EXIF をすべて消す（#1084）', async ({
		page,
	}) => {
		const { readFile } = await import('node:fs/promises');
		const original = await readFile(ORIENT6_JPG);
		const before = await displayedSize(page, original);

		await page.getByTestId('exif-input').setInputFiles(ORIENT6_JPG);
		await page.getByRole('checkbox', { name: /回転情報も消す/ }).check();
		await expect(page.getByTestId('orientation-kept-note')).toHaveCount(0);

		const downloadPromise = page.waitForEvent('download');
		await page.getByTestId('strip-button').click();
		const cleaned = await readDownload(await downloadPromise);

		expect(parseExif(cleaned).hasExif).toBe(false);
		expect(await displayedSize(page, cleaned)).toEqual(before);
	});

	test('JPEG 以外だけを読み込んだときは、回転情報の注記とチェックボックスを出さない（#1089）', async ({
		page,
	}) => {
		// WebP・TIFF は削除そのものができないので、「回転情報だけは残します」は当てはまらない
		const webp = buildOrientationWebp(6);
		expect(parseExif(webp).orientation).toBe(6);

		await page.getByTestId('exif-input').setInputFiles({
			name: 'rotated.webp',
			mimeType: 'image/webp',
			buffer: webp,
		});
		await expect(page.getByTestId('strip-button')).toBeVisible({
			timeout: 10_000,
		});
		await expect(page.getByTestId('orientation-kept-note')).toHaveCount(0);
		await expect(
			page.getByRole('checkbox', { name: /回転情報も消す/ }),
		).toHaveCount(0);
	});

	for (const { ext, build } of [
		{ ext: 'webp', build: () => buildOrientationWebp(6) },
		{ ext: 'tiff', build: () => Buffer.from(buildOrientationTiff(6)) },
	]) {
		test(`「回転情報も消す」に印を付けたあと ${ext} だけを読み込み直しても、向きの反映を試さず、形式の案内を出す（#1137）`, async ({
			page,
		}) => {
			const input = page.getByTestId('exif-input');
			const checkbox = page.getByRole('checkbox', { name: /回転情報も消す/ });
			await input.setInputFiles(ORIENT6_JPG);
			await checkbox.check();

			await input.setInputFiles({
				name: `rotated.${ext}`,
				mimeType: `image/${ext}`,
				buffer: build(),
			});
			const results = page.getByTestId('exif-results');
			await expect(results).toContainText(`rotated.${ext}`);
			await expect(checkbox).toHaveCount(0);

			// 向きの反映（bakeOrientation）は createImageBitmap で画像を読む
			await page.evaluate(() => {
				const original = window.createImageBitmap;
				document.documentElement.dataset.bitmapCalls = '0';
				window.createImageBitmap = ((...args: [ImageBitmapSource]) => {
					const { dataset } = document.documentElement;
					dataset.bitmapCalls = String(Number(dataset.bitmapCalls) + 1);
					return original(...args);
				}) as typeof window.createImageBitmap;
			});
			await page.getByTestId('strip-button').click();
			await expect(results).toContainText(
				'この形式ではメタデータのロスレス削除ができないため、再エンコードが必要です。',
			);
			await expect(page.locator('html')).toHaveAttribute(
				'data-bitmap-calls',
				'0',
			);
		});
	}

	test('回転情報つきの JPEG と WebP を一緒に読み込むと、注記とチェックボックスを出す（#1089）', async ({
		page,
	}) => {
		const { readFile } = await import('node:fs/promises');
		await page.getByTestId('exif-input').setInputFiles([
			{
				name: 'rotated.webp',
				mimeType: 'image/webp',
				buffer: buildOrientationWebp(6),
			},
			{
				name: 'rotated.jpg',
				mimeType: 'image/jpeg',
				buffer: await readFile(ORIENT6_JPG),
			},
		]);
		await expect(page.getByTestId('orientation-kept-note')).toBeVisible({
			timeout: 10_000,
		});
		await expect(
			page.getByRole('checkbox', { name: /回転情報も消す/ }),
		).not.toBeChecked();
	});

	test('「回転情報も消す」を選ぶと、「再圧縮しない」の注記を、再圧縮する説明に替える（#1089）', async ({
		page,
	}) => {
		const lossless = page.getByText(
			'削除は再圧縮せずメタデータ領域のみを除去するため画質は劣化しません',
		);
		const recompress = page.getByText(
			'回転情報のある写真は、向きを画像そのものに反映するために再圧縮します',
		);
		await page.getByTestId('exif-input').setInputFiles(ORIENT6_JPG);
		await expect(lossless).toBeVisible({ timeout: 10_000 });
		await expect(recompress).toHaveCount(0);

		const checkbox = page.getByRole('checkbox', { name: /回転情報も消す/ });
		await checkbox.check();
		await expect(recompress).toBeVisible();
		await expect(lossless).toHaveCount(0);

		await checkbox.uncheck();
		await expect(lossless).toBeVisible();
		await expect(recompress).toHaveCount(0);
	});

	for (const orientation of [2, 3, 4, 5, 6, 7, 8]) {
		for (const removeOrientation of [false, true]) {
			const mode = removeOrientation ? '「回転情報も消す」' : '初期設定';
			test(`回転情報 ${orientation} の写真は、${mode}で削除しても4隅の色の並びが変わらない（#1084）`, async ({
				page,
			}) => {
				const original = await buildQuadrantJpeg(orientation);
				expect(parseExif(original).orientation).toBe(orientation);
				const before = await displayedLook(page, original);
				// 作った画像の4隅が区別できている（すべて違う色）
				expect(new Set(before.corners).size).toBe(4);

				await page.getByTestId('exif-input').setInputFiles({
					name: `orientation-${orientation}.jpg`,
					mimeType: 'image/jpeg',
					buffer: original,
				});
				if (removeOrientation) {
					await page.getByRole('checkbox', { name: /回転情報も消す/ }).check();
				}

				const downloadPromise = page.waitForEvent('download');
				await page.getByTestId('strip-button').click();
				const cleaned = await readDownload(await downloadPromise);

				expect(await displayedLook(page, cleaned)).toEqual(before);
				const exif = parseExif(cleaned);
				if (removeOrientation) {
					expect(exif.hasExif).toBe(false);
				} else {
					expect(exif.orientation).toBe(orientation);
					expect(exif.tags.map((t) => t.tagId)).toEqual([0x0112]);
				}
			});
		}
	}
});
