import fs from 'node:fs';
import path from 'node:path';
import {
	assertOnlyPages,
	destinationPageIndex,
	inspect,
	linksOf,
	makeFixture,
} from '../fixtures/linked-pdf.ts';
import { expect, test } from './fixtures/base';

// 画面から分割・結合して保存した PDF に、選んだページと、そのページが使うものだけが入り、
// 文書の中のリンクがページを指すことを確かめる（#1120）。
// 試験用の PDF は、リンク・共有の Resources・複数ページにまたがるフォームの項目を持つ3ページの文書。

const PDF_3PAGES = path.join(
	process.cwd(),
	'tests',
	'e2e',
	'fixtures',
	'sample-3pages.pdf',
);

async function fixtureFile() {
	return {
		name: 'linked.pdf',
		mimeType: 'application/pdf',
		buffer: Buffer.from(await makeFixture()),
	};
}

test('PDF分割: ページ抽出で保存したPDFには、選んだページの内容だけが入り、リンクは選んだページを指す', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('pdf-split').goto();
	await page.locator('input[type="file"]').setInputFiles(await fixtureFile());
	await expect(page.getByTestId('pdf-page-count')).toContainText('全3ページ');
	await page.getByRole('tab', { name: 'ページ抽出' }).click();
	await page.getByLabel('抽出ページ').fill('1,3');
	const downloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: '抽出してダウンロード' }).click();
	const download = await downloadPromise;
	const { doc, dump, pageObjects } = await inspect(
		new Uint8Array(fs.readFileSync(await download.path())),
	);
	expect(doc.getPageCount()).toBe(2);
	expect(pageObjects).toBe(2);
	assertOnlyPages(dump, [1, 3]);
	// 3ページ目へのリンクは出力の2ページ目を指し、2ページ目へのリンクは外れる
	expect(linksOf(doc, 0).map((l) => destinationPageIndex(doc, l))).toEqual([1]);
});

test('PDF結合: 保存したPDFの文書の中のリンクは、結合したあとのページを指す', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('pdf-merge').goto();
	await page.locator('input[type="file"]').setInputFiles([
		{
			name: 'sample-3pages.pdf',
			mimeType: 'application/pdf',
			buffer: fs.readFileSync(PDF_3PAGES),
		},
		await fixtureFile(),
	]);
	await expect(
		page.getByTestId('merge-file-row').filter({ hasText: /\dページ/ }),
	).toHaveCount(2);
	const downloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: '結合してダウンロード' }).click();
	const download = await downloadPromise;
	const { doc, pageObjects } = await inspect(
		new Uint8Array(fs.readFileSync(await download.path())),
	);
	expect(doc.getPageCount()).toBe(6);
	expect(pageObjects).toBe(6);
	expect(linksOf(doc, 3).map((l) => destinationPageIndex(doc, l))).toEqual([
		5, 4,
	]);
	expect(linksOf(doc, 4).map((l) => destinationPageIndex(doc, l))).toEqual([3]);
});
