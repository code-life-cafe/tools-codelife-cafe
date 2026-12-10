import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, PDFNumber } from 'pdf-lib';
import { expect, test } from './fixtures/base';

const FIXTURES = path.join(process.cwd(), 'tests', 'e2e', 'fixtures');
const PDF_5PAGES = path.join(FIXTURES, 'sample-5pages.pdf');
const ENCRYPTED = path.join(FIXTURES, 'encrypted.pdf');

type Page = import('@playwright/test').Page;

const fileInput = (page: Page) => page.locator('input[type="file"]');

/** PDFを投入してページ数表示（読み込み完了）を待つ */
async function uploadPdf(page: Page) {
	await fileInput(page).setInputFiles(PDF_5PAGES);
	await expect(page.getByTestId('pdf-page-count')).toContainText('全5ページ');
}

/** ダウンロードしたPDFの各ページの /Rotate 値を返す */
async function downloadedRotations(
	download: import('@playwright/test').Download,
): Promise<number[]> {
	const pdf = await PDFDocument.load(
		new Uint8Array(fs.readFileSync(await download.path())),
	);
	return pdf.getPages().map((p) => p.getRotation().angle);
}

test.describe('PDF回転', () => {
	test.beforeEach(async ({ createToolPage }) => {
		const toolPage = createToolPage('pdf-rotate');
		await toolPage.goto();
	});

	test('ページ表示とSafetyBadge・プライバシー注記', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('pdf-rotate');
		await toolPage.expectTitle('PDF回転');
		await toolPage.expectSafetyBadge();
		await expect(
			page.getByText('PDFはサーバーに送信されません', { exact: false }).first(),
		).toBeVisible();
	});

	test('全ページを右に90°回転したPDFがダウンロードされる', async ({ page }) => {
		await uploadPdf(page);
		// 既定は「右に90°」「全ページ」
		await expect(page.getByRole('radio', { name: '右に90°' })).toHaveAttribute(
			'aria-checked',
			'true',
		);
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '回転してダウンロード' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('sample-5pages_rotated.pdf');
		expect(await downloadedRotations(download)).toEqual([90, 90, 90, 90, 90]);
		await expect(page.getByTestId('rotate-result')).toContainText(
			'5ページを右に90°回転しました',
		);
	});

	test('指定ページだけを左に90°回転し、他のページは変わらない', async ({
		page,
	}) => {
		await uploadPdf(page);
		await page.getByRole('radio', { name: '左に90°' }).click();
		await page.getByRole('radio', { name: '指定ページ' }).click();
		// 全角数字・全角カンマも受け付ける
		await page.getByLabel('回転するページ番号').fill('２，４-');
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '回転してダウンロード' }).click();
		const download = await downloadPromise;
		expect(await downloadedRotations(download)).toEqual([0, 270, 0, 270, 270]);
		await expect(page.getByTestId('rotate-result')).toContainText(
			'3ページを左に90°回転しました',
		);
	});

	test('元から回転しているページは、その向きに加算される', async ({ page }) => {
		const doc = await PDFDocument.create();
		for (let i = 0; i < 2; i++) doc.addPage([200, 300]);
		doc.getPage(0).node.set(PDFName.of('Rotate'), PDFNumber.of(90));
		doc.getPage(1).node.set(PDFName.of('Rotate'), PDFNumber.of(270));
		await fileInput(page).setInputFiles({
			name: 'pre-rotated.pdf',
			mimeType: 'application/pdf',
			buffer: Buffer.from(await doc.save()),
		});
		await expect(page.getByTestId('pdf-page-count')).toContainText('全2ページ');
		await page.getByRole('radio', { name: '180°' }).click();
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '回転してダウンロード' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('pre-rotated_rotated.pdf');
		expect(await downloadedRotations(download)).toEqual([270, 90]);
	});

	test('指定ページが不正・未入力のときは実行できない', async ({ page }) => {
		await uploadPdf(page);
		await page.getByRole('radio', { name: '指定ページ' }).click();
		const runButton = page.getByRole('button', {
			name: '回転してダウンロード',
		});
		// 未入力はエラー表示なしで無効
		await expect(runButton).toBeDisabled();
		await expect(page.getByTestId('rotate-page-errors')).toHaveCount(0);

		await page.getByLabel('回転するページ番号').fill('6');
		await expect(page.getByTestId('rotate-page-errors')).toContainText(
			'このPDFは全5ページです',
		);
		await expect(page.getByLabel('回転するページ番号')).toHaveAttribute(
			'aria-invalid',
			'true',
		);
		await expect(runButton).toBeDisabled();

		// 全ページに戻すと実行できる
		await page.getByRole('radio', { name: '全ページ' }).click();
		await expect(runButton).toBeEnabled();
	});

	test('暗号化PDFで日本語エラーが表示される', async ({ page }) => {
		await fileInput(page).setInputFiles(ENCRYPTED);
		await expect(
			page.getByText('パスワード付きPDFには対応していません', {
				exact: false,
			}),
		).toBeVisible();
		await expect(page.getByTestId('pdf-page-count')).toHaveCount(0);
	});

	test('PDFでないファイルは日本語エラーになる', async ({ page }) => {
		await fileInput(page).setInputFiles({
			name: 'fake.pdf',
			mimeType: 'application/pdf',
			buffer: Buffer.from('これはPDFではありません'),
		});
		await expect(
			page.getByText('PDFファイルとして読み込めません', { exact: false }),
		).toBeVisible();
	});

	test('375px / 1440px でレスポンシブ表示される', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 667 });
		await uploadPdf(page);
		await page.getByRole('radio', { name: '指定ページ' }).click();
		for (const name of ['右に90°', '180°', '左に90°']) {
			await expect(page.getByRole('radio', { name })).toBeVisible();
		}
		await expect(page.getByLabel('回転するページ番号')).toBeVisible();
		await expect(
			page.getByRole('button', { name: '回転してダウンロード' }),
		).toBeVisible();
		// 横スクロールが発生しない
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		);
		expect(overflow).toBe(false);

		await page.setViewportSize({ width: 1440, height: 900 });
		await expect(page.getByRole('radio', { name: '全ページ' })).toBeVisible();
	});
});
