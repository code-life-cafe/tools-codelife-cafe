import path from 'node:path';
import { expect, test } from './fixtures/base';

const FIX = (name: string) =>
	path.join(process.cwd(), 'tests', 'e2e', 'fixtures', name);

const EXIF_JPG = FIX('convert-exif.jpg');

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
});
