import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseExif } from '../../src/lib/tools/exif';
import { expect, test } from './fixtures/base';

// Synthetic TIFF IFD0 with inline Make=TEST; no personal or image data.
const TIFF = Buffer.from([
	0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x0f, 1, 2, 0, 4, 0, 0, 0, 0x54, 0x45,
	0x53, 0x54, 0, 0, 0, 0,
]);
const WEBP = Buffer.concat([
	Buffer.from('RIFF'),
	Buffer.from([38, 0, 0, 0]),
	Buffer.from('WEBPEXIF'),
	Buffer.from([26, 0, 0, 0]),
	TIFF,
]);
const UNSUPPORTED = [
	{ name: 'dummy.tiff', mimeType: 'image/tiff', buffer: TIFF },
	{ name: 'dummy.webp', mimeType: 'image/webp', buffer: WEBP },
];
const ERROR =
	'この形式ではメタデータのロスレス削除ができないため、再エンコードが必要です。';

test.describe('EXIF cleaned export rejects unsanitized formats', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('exif').goto();
	});

	for (const file of UNSUPPORTED) {
		test(`single ${file.name} never downloads original bytes`, async ({
			page,
		}) => {
			const downloads: string[] = [];
			page.on('download', (download) =>
				downloads.push(download.suggestedFilename()),
			);
			await page.getByTestId('exif-input').setInputFiles(file);
			await page.getByTestId('strip-button').click();
			await expect(page.getByText(ERROR, { exact: true })).toBeVisible();
			await expect(page.getByTestId('strip-button')).toBeEnabled();
			await expect(page.getByTestId('strip-completion')).toHaveText(
				'処理完了: 1件中0件が完了、1件はエラーでした。',
			);
			await expect(
				page.getByRole('button', { name: 'ダウンロード', exact: true }),
			).toHaveCount(0);
			expect(downloads).toEqual([]);
		});

		test(`one JPEG success with ${file.name} failure announces the actual download`, async ({
			page,
		}) => {
			const jpeg = await readFile(
				path.join(process.cwd(), 'tests/e2e/fixtures/convert-exif.jpg'),
			);
			expect(parseExif(jpeg).hasExif).toBe(true);
			await page
				.getByTestId('exif-input')
				.setInputFiles([
					{ name: 'only.jpg', mimeType: 'image/jpeg', buffer: jpeg },
					file,
				]);
			const downloadPromise = page.waitForEvent('download');
			await page.getByTestId('strip-button').click();
			const download = await downloadPromise;
			expect(download.suggestedFilename()).toBe('only_cleaned.jpg');
			await expect(page.getByText(ERROR, { exact: true })).toHaveCount(1);
			const completion = page.getByTestId('strip-completion');
			await expect(completion).toContainText('1件の画像');
			await expect(completion).toContainText(
				'ダウンロードが自動的に開始されます。',
			);
			await expect(completion).not.toContainText('ZIP');
			const stream = await download.createReadStream();
			if (!stream) throw new Error('Downloaded JPEG stream is unavailable');
			const chunks: Buffer[] = [];
			for await (const chunk of stream) chunks.push(Buffer.from(chunk));
			const cleaned = Buffer.concat(chunks);
			expect([...cleaned.subarray(0, 2)]).toEqual([0xff, 0xd8]);
			expect(parseExif(cleaned).hasExif).toBe(false);
		});
	}

	test('single JPEG success keeps its direct download and completion message', async ({
		page,
	}) => {
		await page
			.getByTestId('exif-input')
			.setInputFiles(
				path.join(process.cwd(), 'tests/e2e/fixtures/convert-exif.jpg'),
			);
		const downloadPromise = page.waitForEvent('download');
		await page.getByTestId('strip-button').click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('convert-exif_cleaned.jpg');
		await expect(page.getByTestId('strip-completion')).toContainText(
			'ダウンロードが自動的に開始されます。',
		);
		await expect(page.getByTestId('strip-completion')).not.toContainText('ZIP');
	});

	test('コメントやメーカー独自の領域を足した JPEG から、それらを消して画像のデータはそのまま保存する（#1101）', async ({
		page,
	}) => {
		const original = await readFile(
			path.join(process.cwd(), 'tests/e2e/fixtures/convert-exif.jpg'),
		);
		const segment = (marker: number, text: string) => {
			const payload = Buffer.from(text, 'latin1');
			const head = Buffer.from([0xff, marker, 0, 0]);
			head.writeUInt16BE(payload.length + 2, 2);
			return Buffer.concat([head, payload]);
		};
		const extras = Buffer.concat([
			segment(0xe0, 'JFXX\0SECRET_JFXX'),
			segment(0xfe, 'SECRET_COM Photo by Taro Yamada'),
			segment(0xeb, 'JP\0\0SECRET_C2PA'),
			segment(0xec, 'Ducky\0SECRET_DUCKY'),
			segment(0xe5, 'RMETA\0SECRET_APP5'),
			segment(0xe6, 'GoPro\0SECRET_APP6'),
			segment(0xe1, 'FLIR\0SECRET_FLIR'),
			segment(0xed, 'Adobe_Photoshop2.5:SECRET_PS25'),
		]);
		// SOI の直後に足す
		const input = Buffer.concat([
			original.subarray(0, 2),
			extras,
			original.subarray(2),
		]);

		await page.getByTestId('exif-input').setInputFiles({
			name: 'extras.jpg',
			mimeType: 'image/jpeg',
			buffer: input,
		});
		const downloadPromise = page.waitForEvent('download');
		await page.getByTestId('strip-button').click();
		const download = await downloadPromise;
		const stream = await download.createReadStream();
		const chunks: Buffer[] = [];
		for await (const chunk of stream) chunks.push(Buffer.from(chunk));
		const cleaned = Buffer.concat(chunks);

		expect(cleaned.includes(Buffer.from('SECRET_'))).toBe(false);
		expect(parseExif(cleaned).hasExif).toBe(false);
		// 残るのは、表示に要るセグメントだけ（APP は JFIF・ICC・Adobe に限る）
		const markers: number[] = [];
		let i = 2;
		while (cleaned[i] === 0xff && cleaned[i + 1] !== 0xda) {
			markers.push(cleaned[i + 1]);
			i += 2 + cleaned.readUInt16BE(i + 2);
		}
		for (const marker of markers) {
			const allowed =
				(marker >= 0xc0 && marker <= 0xcf) ||
				(marker >= 0xdb && marker <= 0xdf) ||
				[0xe0, 0xe2, 0xee].includes(marker);
			expect(allowed, `marker 0x${marker.toString(16)}`).toBe(true);
		}
		// 画像のデータ（最初の量子化表から末尾まで）は1バイトも変えない
		const dqt = Buffer.from([0xff, 0xdb]);
		expect(
			cleaned
				.subarray(cleaned.indexOf(dqt))
				.equals(original.subarray(original.indexOf(dqt))),
		).toBe(true);
		await expect(
			page.getByText('EXIF以外の付帯情報', { exact: false }),
		).toBeVisible();
	});

	test('all failed formats report the errors without a download or a download message', async ({
		page,
	}) => {
		const downloads: string[] = [];
		page.on('download', (download) =>
			downloads.push(download.suggestedFilename()),
		);
		await page.getByTestId('exif-input').setInputFiles(UNSUPPORTED);
		await page.getByTestId('strip-button').click();
		await expect(page.getByText(ERROR, { exact: true })).toHaveCount(2);
		await expect(page.getByTestId('strip-button')).toBeEnabled();
		await expect(page.getByTestId('strip-completion')).toHaveText(
			'処理完了: 2件中0件が完了、2件はエラーでした。',
		);
		await expect(
			page.getByRole('button', { name: 'ダウンロード', exact: true }),
		).toHaveCount(0);
		expect(downloads).toEqual([]);
	});

	test('mixed batch ZIP only contains sanitized JPEG results', async ({
		page,
	}) => {
		const jpeg = await readFile(
			path.join(process.cwd(), 'tests/e2e/fixtures/convert-exif.jpg'),
		);
		await page
			.getByTestId('exif-input')
			.setInputFiles([
				{ name: 'first.jpg', mimeType: 'image/jpeg', buffer: jpeg },
				...UNSUPPORTED,
				{ name: 'last.jpg', mimeType: 'image/jpeg', buffer: jpeg },
			]);
		const downloadPromise = page.waitForEvent('download');
		await page.getByTestId('strip-button').click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('cleaned.zip');
		await expect(page.getByText(ERROR, { exact: true })).toHaveCount(2);
		await expect(page.getByTestId('strip-completion')).toContainText(
			'2件の画像',
		);
		await expect(page.getByTestId('strip-completion')).toContainText(
			'ZIPファイルが自動的にダウンロードされます。',
		);
		const stream = await download.createReadStream();
		if (!stream) throw new Error('Downloaded ZIP stream is unavailable');
		const chunks: Buffer[] = [];
		for await (const chunk of stream) chunks.push(Buffer.from(chunk));
		const zip = Buffer.concat(chunks);
		const end = zip.length - 22;
		expect(zip.readUInt32LE(end)).toBe(0x06054b50);
		expect(zip.readUInt16LE(end + 10)).toBe(2);
		let offset = zip.readUInt32LE(end + 16);
		const names: string[] = [];
		for (let i = 0; i < 2; i++) {
			expect(zip.readUInt32LE(offset)).toBe(0x02014b50);
			const length = zip.readUInt16LE(offset + 28);
			names.push(zip.subarray(offset + 46, offset + 46 + length).toString());
			offset +=
				46 +
				length +
				zip.readUInt16LE(offset + 30) +
				zip.readUInt16LE(offset + 32);
		}
		expect(names).toEqual(['first_cleaned.jpg', 'last_cleaned.jpg']);
	});

	test('中身が壊れたJPEGは失敗として行に出し、保存しない（#1025）', async ({
		page,
	}) => {
		const downloads: string[] = [];
		page.on('download', (download) =>
			downloads.push(download.suggestedFilename()),
		);
		// 先頭だけ JPEG で、画像データまでたどれない
		await page.getByTestId('exif-input').setInputFiles({
			name: 'broken.jpg',
			mimeType: 'image/jpeg',
			buffer: Buffer.concat([
				Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
				Buffer.alloc(5000, 7),
			]),
		});
		await page.getByTestId('strip-button').click();
		await expect(page.getByTestId('strip-completion')).toHaveText(
			'処理完了: 1件中0件が完了、1件はエラーでした。',
		);
		await expect(page.getByTestId('exif-results')).toContainText(
			'画像データが見つからないため、処理できません。ファイルが壊れている可能性があります。',
		);
		await expect(
			page.getByRole('button', { name: 'ダウンロード', exact: true }),
		).toHaveCount(0);
		expect(downloads).toEqual([]);
	});
});
