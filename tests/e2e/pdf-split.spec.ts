import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { expect, test } from './fixtures/base';
import { findUnnamedTablists } from './helpers/tab-panels';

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

/** ZIPバイナリの PK シグネチャと EOCD のエントリ数を検証する */
function expectZipEntries(buf: Buffer, expected: number) {
	expect(buf[0]).toBe(0x50); // P
	expect(buf[1]).toBe(0x4b); // K
	const eocd = buf.length - 22;
	expect(buf.readUInt32LE(eocd)).toBe(0x06054b50);
	expect(buf.readUInt16LE(eocd + 10)).toBe(expected);
}

test.describe('PDF分割・ページ抽出', () => {
	test.beforeEach(async ({ createToolPage }) => {
		const toolPage = createToolPage('pdf-split');
		await toolPage.goto();
	});

	test('ページ表示とSafetyBadge・プライバシー注記', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('pdf-split');
		await toolPage.expectTitle('PDF分割');
		await toolPage.expectSafetyBadge();
		await expect(
			page.getByText('PDFはサーバーに送信されません', { exact: false }).first(),
		).toBeVisible();
	});

	test('分割方法の切替に名前がある（#983）', async ({ page }) => {
		await uploadPdf(page);
		await expect(page.getByRole('tablist')).toHaveAttribute(
			'aria-label',
			'分割の方法',
		);
		expect(await findUnnamedTablists(page)).toEqual([]);
	});

	test('範囲で分割: 1-2,4-5 で2ファイルのZIPがダウンロードされる', async ({
		page,
	}) => {
		await uploadPdf(page);
		await page.getByLabel('分割範囲').fill('1-2,4-5');
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '分割してダウンロード' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('sample-5pages_split.zip');
		const buf = fs.readFileSync(await download.path());
		expectZipEntries(buf, 2);

		// 個別ダウンロードリンクも一覧表示され、ページ数が範囲と一致する
		await expect(page.getByTestId('split-results')).toBeVisible();
		const itemDownload = page.waitForEvent('download');
		await page
			.getByRole('button', { name: 'sample-5pages_p1-2.pdf をダウンロード' })
			.click();
		const item = await itemDownload;
		const pdf = await PDFDocument.load(
			new Uint8Array(fs.readFileSync(await item.path())),
		);
		expect(pdf.getPageCount()).toBe(2);
	});

	test('ページ抽出: 2,4 で2ページの単一PDFがダウンロードされる', async ({
		page,
	}) => {
		await uploadPdf(page);
		await page.getByRole('tab', { name: 'ページ抽出' }).click();
		await page.getByLabel('抽出ページ').fill('2,4');
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '抽出してダウンロード' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('sample-5pages_extract.pdf');
		const pdf = await PDFDocument.load(
			new Uint8Array(fs.readFileSync(await download.path())),
		);
		expect(pdf.getPageCount()).toBe(2);
	});

	test('1ページずつ分割: 5ファイルのZIPがダウンロードされる', async ({
		page,
	}) => {
		await uploadPdf(page);
		await page.getByRole('tab', { name: '1ページずつ分割' }).click();
		const downloadPromise = page.waitForEvent('download');
		await page
			.getByRole('button', { name: '1ページずつ分割してダウンロード' })
			.click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('sample-5pages_split.zip');
		const buf = fs.readFileSync(await download.path());
		expectZipEntries(buf, 5);
	});

	test('不正範囲（0-2）で日本語エラーが表示され実行ボタンが無効になる', async ({
		page,
	}) => {
		await uploadPdf(page);
		await page.getByLabel('分割範囲').fill('0-2');
		await expect(page.getByTestId('range-errors')).toContainText(
			'1以上で指定してください',
		);
		await expect(
			page.getByRole('button', { name: '分割してダウンロード' }),
		).toBeDisabled();
	});

	test('不正範囲（9-、5ページPDF）で日本語エラーが表示される', async ({
		page,
	}) => {
		await uploadPdf(page);
		await page.getByLabel('分割範囲').fill('9-');
		await expect(page.getByTestId('range-errors')).toContainText(
			'このPDFは全5ページです',
		);
		await expect(
			page.getByRole('button', { name: '分割してダウンロード' }),
		).toBeDisabled();
	});

	test('暗号化PDFで日本語エラーが表示される', async ({ page }) => {
		await fileInput(page).setInputFiles(ENCRYPTED);
		await expect(
			page.getByText('パスワード付きPDFには対応していません', {
				exact: false,
			}),
		).toBeVisible();
	});

	test('375px / 1440px でレスポンシブ表示される', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 667 });
		await expect(page.getByText('PDFをドラッグ＆ドロップ')).toBeVisible();

		await page.setViewportSize({ width: 1440, height: 900 });
		await uploadPdf(page);
		await expect(page.getByRole('tab', { name: '範囲で分割' })).toBeVisible();
	});
});

test.describe('PDF分割: 読み込み・処理中の選び直しとクリア（#869）', () => {
	test.beforeEach(async ({ page, createToolPage }) => {
		await installReadGate(page);
		await createToolPage('pdf-split').goto();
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

	test('範囲・抽出の入力欄のアクセシブルネームが見えているラベルと一致する', async ({
		page,
	}) => {
		await uploadPdf(page);
		for (const [tab, id, expected, hint] of [
			['範囲で分割', 'range-input', '分割範囲', /各範囲が個別のPDFになります/],
			['ページ抽出', 'extract-input', '抽出ページ', /1つのPDFにまとまります/],
		] as const) {
			await page.getByRole('tab', { name: tab }).click();
			await expect(page.locator(`label[for="${id}"]`)).toHaveText(expected);
			const input = page.getByRole('textbox', { name: expected, exact: true });
			await expect(input).toBeVisible();
			await expect(input).toHaveAccessibleDescription(hint);
		}
	});

	test('処理中に「選択をクリア」すると、自動ダウンロードされない', async ({
		page,
	}) => {
		const downloads: string[] = [];
		page.on('download', (d) => downloads.push(d.suggestedFilename()));
		await uploadPdf(page);
		await page.getByRole('tab', { name: 'ページ抽出' }).click();
		await page.getByLabel('抽出ページ').fill('2,4');
		await page.evaluate(() => {
			(window as GateWindow).gateNextRead = true;
		});
		await page.getByRole('button', { name: '抽出してダウンロード' }).click();
		await waitForGate(page);
		await expect(page.getByText('処理中…')).toBeVisible();
		await page.getByRole('button', { name: '選択をクリア' }).click();
		await releaseGate(page);
		await expect(page.getByText('処理中…')).toHaveCount(0);
		await expect(page.getByTestId('split-results')).toHaveCount(0);

		// 中断した処理より後に始めた処理のダウンロードだけが届く
		await fileInput(page).setInputFiles({
			name: 'second.pdf',
			mimeType: 'application/pdf',
			buffer: fs.readFileSync(PDF_5PAGES),
		});
		await expect(page.getByTestId('pdf-page-count')).toContainText('全5ページ');
		await page.getByRole('tab', { name: 'ページ抽出' }).click();
		await page.getByLabel('抽出ページ').fill('2,4');
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '抽出してダウンロード' }).click();
		await downloadPromise;
		expect(downloads).toEqual(['second_extract.pdf']);
		await expect(page.getByTestId('split-results')).toBeVisible();
	});
});

test.describe('pdf-split: 非対応ファイルの通知（#880）', () => {
	test('PDF以外のファイルを選ぶと日本語エラーが表示され、PDFを選び直すと消える', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('pdf-split').goto();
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
