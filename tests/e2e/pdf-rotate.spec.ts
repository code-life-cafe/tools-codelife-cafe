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

type GateWindow = typeof window & {
	gateNextRead?: boolean;
	releaseRead?: () => void;
};

/**
 * File.prototype.arrayBuffer を差し替え、slow.pdf の読み込み、または
 * gateNextRead を立てた後の最初の読み込みを releaseRead() まで止める
 * （file.slice() は Blob なので先頭5バイトの検証は止めない）。
 */
async function installReadGate(page: Page) {
	await page.addInitScript(() => {
		const w = window as GateWindow;
		const read = File.prototype.arrayBuffer;
		File.prototype.arrayBuffer = async function (this: File) {
			if (this.name === 'slow.pdf' || w.gateNextRead) {
				w.gateNextRead = false;
				await new Promise<void>((resolve) => {
					w.releaseRead = resolve;
				});
			}
			return read.call(this);
		};
	});
}

const waitForGate = (page: Page) =>
	page.waitForFunction(() => !!(window as GateWindow).releaseRead);

const releaseGate = (page: Page) =>
	page.evaluate(() => (window as GateWindow).releaseRead?.());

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
		await toolPage.expectTitle('PDF回転・保存ツール');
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

test.describe('PDF回転: 読み込み・処理中の選び直しとクリア（#869）', () => {
	test.beforeEach(async ({ page, createToolPage }) => {
		await installReadGate(page);
		await createToolPage('pdf-rotate').goto();
	});

	test('読み込み中に検証で落ちるファイルを選び直すと、読み込み中表示が消える', async ({
		page,
	}) => {
		await fileInput(page).setInputFiles({
			name: 'slow.pdf',
			mimeType: 'application/pdf',
			buffer: fs.readFileSync(PDF_5PAGES),
		});
		await waitForGate(page);
		const loadingText = page.getByText('PDFを読み込み中…', { exact: true });
		await expect(loadingText).toBeVisible();
		await fileInput(page).setInputFiles({
			name: 'fake.pdf',
			mimeType: 'application/pdf',
			buffer: Buffer.from('これはPDFではありません'),
		});
		await expect(page.getByRole('alert')).toContainText(
			'PDFファイルとして読み込めません',
		);
		await expect(loadingText).toHaveCount(0);
		await releaseGate(page);
		await expect(page.getByTestId('pdf-page-count')).toHaveCount(0);
	});

	test('ページ指定欄のアクセシブルネームが見えているラベルと一致する', async ({
		page,
	}) => {
		await uploadPdf(page);
		await page.getByRole('radio', { name: '指定ページ' }).click();
		const labelText = '回転するページ番号';
		await expect(page.locator('label[for="pdf-rotate-pages"]')).toHaveText(
			labelText,
		);
		const input = page.getByRole('textbox', { name: labelText, exact: true });
		await expect(input).toBeVisible();
		await expect(input).toHaveAccessibleDescription(/カンマ区切りで指定します/);
	});

	test('処理中に「選択をクリア」すると、自動ダウンロードされない', async ({
		page,
	}) => {
		const downloads: string[] = [];
		page.on('download', (d) => downloads.push(d.suggestedFilename()));
		await uploadPdf(page);
		await page.evaluate(() => {
			(window as GateWindow).gateNextRead = true;
		});
		await page.getByRole('button', { name: '回転してダウンロード' }).click();
		await waitForGate(page);
		await expect(page.getByText('処理中…')).toBeVisible();
		await page.getByRole('button', { name: '選択をクリア' }).click();
		await releaseGate(page);
		await expect(page.getByText('処理中…')).toHaveCount(0);
		await expect(page.getByTestId('rotate-result')).toHaveCount(0);

		// 中断した処理より後に始めた処理のダウンロードだけが届く
		await fileInput(page).setInputFiles({
			name: 'second.pdf',
			mimeType: 'application/pdf',
			buffer: fs.readFileSync(PDF_5PAGES),
		});
		await expect(page.getByTestId('pdf-page-count')).toContainText('全5ページ');
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '回転してダウンロード' }).click();
		await downloadPromise;
		expect(downloads).toEqual(['second_rotated.pdf']);
		await expect(page.getByTestId('rotate-result')).toBeVisible();
	});
});

test.describe('pdf-rotate: 非対応ファイルの通知（#880）', () => {
	test('PDF以外のファイルを選ぶと日本語エラーが表示され、PDFを選び直すと消える', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('pdf-rotate').goto();
		await fileInput(page).setInputFiles({
			name: 'memo.txt',
			mimeType: 'text/plain',
			buffer: Buffer.from('PDFではないテキスト'),
		});
		const alert = page
			.getByRole('alert')
			.filter({ hasText: '対応していないファイル形式です' });
		await expect(alert).toBeVisible();
		await expect(page.getByTestId('pdf-page-count')).toHaveCount(0);

		await uploadPdf(page);
		await expect(alert).toHaveCount(0);
	});
});
