import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import {
	EXTRA_MARKERS,
	findInPdf,
	jpegWithExtras,
	pageContents,
} from '../fixtures/jpeg-extras.ts';
import { expect, test } from './fixtures/base.ts';

const FIXTURES = path.join(process.cwd(), 'tests', 'e2e', 'fixtures');
const PDF_3PAGES = path.join(FIXTURES, 'sample-3pages.pdf'); // 300x200pt
const PDF_5PAGES = path.join(FIXTURES, 'sample-5pages.pdf'); // 400x300pt
const PNG_SAMPLE = path.join(FIXTURES, 'sample-400x300.png');
const ORIENT6_JPG = path.join(FIXTURES, 'image-to-pdf-orient6.jpg');
const ENCRYPTED = path.join(FIXTURES, 'encrypted.pdf');
const TXT_SAMPLE = path.join(FIXTURES, 'hash-sample.txt');

const fileInput = (page: import('@playwright/test').Page) =>
	page.locator('input[type="file"]');

const mergeButton = (page: import('@playwright/test').Page) =>
	page.getByRole('button', { name: '結合してダウンロード' });

/** ファイル投入後、PDFのページ数表示（読み込み完了）を待つ */
async function uploadAndWait(
	page: import('@playwright/test').Page,
	files: string[],
	expectedReadyRows: number,
) {
	await fileInput(page).setInputFiles(files);
	await expect(page.getByTestId('merge-file-row')).toHaveCount(files.length);
	// ページ数（例: 3ページ）が出る = loadPdfInfo 完了
	await expect(
		page.getByTestId('merge-file-row').filter({ hasText: /\dページ/ }),
	).toHaveCount(expectedReadyRows);
}

/** ダウンロードされた merged.pdf を pdf-lib で開いて返す */
async function downloadMerged(page: import('@playwright/test').Page) {
	const downloadPromise = page.waitForEvent('download');
	await mergeButton(page).click();
	const download = await downloadPromise;
	expect(download.suggestedFilename()).toBe('merged.pdf');
	const buf = fs.readFileSync(await download.path());
	return PDFDocument.load(new Uint8Array(buf));
}

test.describe('PDF結合', () => {
	test.beforeEach(async ({ createToolPage }) => {
		const toolPage = createToolPage('pdf-merge');
		await toolPage.goto();
	});

	test('ページ表示とSafetyBadge・プライバシー注記', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('pdf-merge');
		await toolPage.expectTitle('PDF結合');
		await toolPage.expectSafetyBadge();
		await expect(
			page
				.getByText('PDFや画像はサーバーに送信されません', { exact: false })
				.first(),
		).toBeVisible();
	});

	test('PDF 2つを結合するとページ数が合計と一致する', async ({ page }) => {
		await uploadAndWait(page, [PDF_3PAGES, PDF_5PAGES], 2);
		const merged = await downloadMerged(page);
		expect(merged.getPageCount()).toBe(8);
		// 既定順: 3ページPDF（300x200）が先頭
		const first = merged.getPage(0).getSize();
		expect(Math.round(first.width)).toBe(300);
		expect(Math.round(first.height)).toBe(200);
		// 結果パネルにページ数・サイズが表示される
		await expect(page.getByTestId('merge-result')).toContainText('8ページ');
	});

	test('並べ替え（2番目を先頭へ）が結合順に反映される', async ({ page }) => {
		await uploadAndWait(page, [PDF_3PAGES, PDF_5PAGES], 2);
		await page
			.getByRole('button', { name: 'sample-5pages.pdf を上へ移動' })
			.click();
		const merged = await downloadMerged(page);
		expect(merged.getPageCount()).toBe(8);
		// 並べ替え後: 5ページPDF（400x300）が先頭
		const first = merged.getPage(0).getSize();
		expect(Math.round(first.width)).toBe(400);
		expect(Math.round(first.height)).toBe(300);
	});

	for (const method of ['矢印', 'ドラッグ']) {
		test(`結合後の${method}による並べ替えで旧結果を無効にし、再結合した実PDFの全ページが新順序になる`, async ({
			page,
		}) => {
			await uploadAndWait(page, [PDF_3PAGES, PDF_5PAGES], 2);
			await downloadMerged(page);
			await expect(page.getByTestId('merge-result')).toBeVisible();
			if (method === '矢印') {
				await page
					.getByRole('button', { name: 'sample-5pages.pdf を上へ移動' })
					.click();
			} else {
				await page
					.getByTestId('merge-file-row')
					.nth(1)
					.dragTo(page.getByTestId('merge-file-row').nth(0));
			}
			await expect(page.getByTestId('merge-result')).toHaveCount(0);
			await expect(mergeButton(page)).toBeEnabled();
			await expect(page.getByTestId('merge-file-row').first()).toContainText(
				'sample-5pages.pdf',
			);
			// 連続操作で元の順序に戻しても、旧結果を再利用しない。
			await page
				.getByRole('button', { name: 'sample-5pages.pdf を下へ移動' })
				.click();
			await expect(page.getByTestId('merge-result')).toHaveCount(0);
			await page
				.getByRole('button', { name: 'sample-5pages.pdf を上へ移動' })
				.click();
			await expect(page.getByTestId('merge-result')).toHaveCount(0);
			const merged = await downloadMerged(page);
			expect(merged.getPages().map((p) => p.getSize())).toEqual([
				...Array.from({ length: 5 }, () => ({ width: 400, height: 300 })),
				...Array.from({ length: 3 }, () => ({ width: 300, height: 200 })),
			]);
		});
	}

	test('結合後のファイル追加・削除でも旧結果を無効にする', async ({ page }) => {
		await uploadAndWait(page, [PDF_3PAGES, PDF_5PAGES], 2);
		await downloadMerged(page);
		await expect(page.getByTestId('merge-result')).toBeVisible();
		await fileInput(page).setInputFiles(PNG_SAMPLE);
		await expect(page.getByTestId('merge-result')).toHaveCount(0);
		await expect(page.getByTestId('merge-file-row')).toHaveCount(3);
		const withImage = await downloadMerged(page);
		expect(withImage.getPageCount()).toBe(9);
		await expect(page.getByTestId('merge-result')).toBeVisible();
		await page
			.getByRole('button', { name: 'sample-3pages.pdf を削除' })
			.click();
		await expect(page.getByTestId('merge-result')).toHaveCount(0);
		const removed = await downloadMerged(page);
		expect(removed.getPageCount()).toBe(6);
		expect(removed.getPage(0).getSize()).toEqual({ width: 400, height: 300 });
	});

	test('結合処理中は追加・削除・並べ替えを止め、処理前に開始したドラッグも反映しない', async ({
		page,
	}) => {
		await uploadAndWait(page, [PDF_3PAGES, PDF_5PAGES], 2);
		// 結合開始前から継続しているドラッグを再現する。
		await page.getByTestId('merge-file-row').nth(0).dispatchEvent('dragstart');
		await page.evaluate(() => {
			const read = File.prototype.arrayBuffer;
			File.prototype.arrayBuffer = async function () {
				File.prototype.arrayBuffer = read;
				await new Promise<void>((resolve) => {
					window.addEventListener('resume-pdf-read', () => resolve(), {
						once: true,
					});
					document.documentElement.dataset.pdfReadPaused = 'true';
				});
				return read.call(this);
			};
		});
		const downloadPromise = page.waitForEvent('download');
		await mergeButton(page).click();
		await expect(page.locator('html')).toHaveAttribute(
			'data-pdf-read-paused',
			'true',
		);
		await expect(mergeButton(page)).toBeDisabled();
		await expect(
			page.getByRole('button', { name: 'クリア', exact: true }),
		).toBeDisabled();
		await expect(
			page.getByRole('button', { name: /PDF・画像をドラッグ＆ドロップ/ }),
		).toBeDisabled();
		await expect(
			page.getByRole('button', { name: 'sample-5pages.pdf を上へ移動' }),
		).toBeDisabled();
		await expect(
			page.getByRole('button', { name: 'sample-3pages.pdf を削除' }),
		).toBeDisabled();
		await expect(page.getByTestId('merge-file-row').first()).toHaveAttribute(
			'draggable',
			'false',
		);
		await page.getByTestId('merge-file-row').nth(1).dispatchEvent('drop');
		await expect(page.getByTestId('merge-file-row').first()).toContainText(
			'sample-3pages.pdf',
		);
		await page.evaluate(() =>
			window.dispatchEvent(new Event('resume-pdf-read')),
		);
		const download = await downloadPromise;
		const merged = await PDFDocument.load(
			fs.readFileSync(await download.path()),
		);
		expect(merged.getPages().map((p) => p.getSize())).toEqual([
			...Array.from({ length: 3 }, () => ({ width: 300, height: 200 })),
			...Array.from({ length: 5 }, () => ({ width: 400, height: 300 })),
		]);
		await expect(page.getByTestId('merge-result')).toBeVisible();
	});

	test('PDF + PNG の混在結合で画像が1ページとして挿入される', async ({
		page,
	}) => {
		await uploadAndWait(page, [PDF_3PAGES, PNG_SAMPLE], 1);
		const merged = await downloadMerged(page);
		expect(merged.getPageCount()).toBe(4);
		// 画像ページは 96dpi 換算: 400px → 300pt, 300px → 225pt
		const imagePage = merged.getPage(3).getSize();
		expect(Math.round(imagePage.width)).toBe(300);
		expect(Math.round(imagePage.height)).toBe(225);
	});

	test('縦向きに撮った写真（JPEG）は見たままの向きのページになり、写真の付帯情報は PDF に入らない', async ({
		page,
	}) => {
		// 保存画素は 64×48、Orientation 6（表示のときに時計回りに90度回す）
		const photo = Buffer.from(
			jpegWithExtras(new Uint8Array(fs.readFileSync(ORIENT6_JPG))),
		);
		await fileInput(page).setInputFiles([
			{ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: photo },
			{
				name: 'sample-3pages.pdf',
				mimeType: 'application/pdf',
				buffer: fs.readFileSync(PDF_3PAGES),
			},
		]);
		await expect(
			page.getByTestId('merge-file-row').filter({ hasText: /\dページ/ }),
		).toHaveCount(1);
		const downloadPromise = page.waitForEvent('download');
		await mergeButton(page).click();
		const bytes = new Uint8Array(
			fs.readFileSync(await (await downloadPromise).path()),
		);
		const merged = await PDFDocument.load(bytes);
		expect(merged.getPageCount()).toBe(4);
		// 見た目は 48×64px（96dpi 換算で 36×48pt）の縦長
		expect(merged.getPage(0).getSize()).toEqual({ width: 36, height: 48 });
		expect((await pageContents(bytes))[0]).toContain('0 -48 36 0 0 48 cm');
		expect(await findInPdf(bytes, Object.values(EXTRA_MARKERS))).toEqual([]);
	});

	test('暗号化PDFは行内エラーで除外され、他ファイルの結合は継続する', async ({
		page,
	}) => {
		await uploadAndWait(page, [PDF_3PAGES, PDF_5PAGES, ENCRYPTED], 2);
		// 行内に日本語エラーが表示される
		await expect(
			page.getByText('パスワード付きPDFには対応していません', {
				exact: false,
			}),
		).toBeVisible();
		// 残り2ファイルで結合できる
		const merged = await downloadMerged(page);
		expect(merged.getPageCount()).toBe(8);
	});

	test('非対応ファイル（.txt）で日本語エラーが表示される', async ({ page }) => {
		await fileInput(page).setInputFiles([TXT_SAMPLE]);
		await expect(
			page.getByText('対応していない形式です', { exact: false }),
		).toBeVisible();
		await expect(page.getByTestId('merge-file-row')).toHaveCount(0);
	});

	test('1ファイル（PDFのみ）では結合ボタンが無効になる', async ({ page }) => {
		await uploadAndWait(page, [PDF_3PAGES], 1);
		await expect(mergeButton(page)).toBeDisabled();
	});

	test('削除ボタンでファイルを個別に取り除ける', async ({ page }) => {
		await uploadAndWait(page, [PDF_3PAGES, PDF_5PAGES], 2);
		await page
			.getByRole('button', { name: 'sample-3pages.pdf を削除' })
			.click();
		await expect(page.getByTestId('merge-file-row')).toHaveCount(1);
	});

	test('375px / 1440px でレスポンシブ表示される', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 667 });
		await expect(page.getByText('PDF・画像をドラッグ＆ドロップ')).toBeVisible();

		await page.setViewportSize({ width: 1440, height: 900 });
		await uploadAndWait(page, [PDF_3PAGES, PDF_5PAGES], 2);
		await expect(page.getByTestId('merge-file-list')).toBeVisible();
	});
});
