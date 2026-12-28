import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { expect, test } from './fixtures/base';
import {
	disableWebpExport,
	isPng,
	isWebp,
	WEBP_FALLBACK_TEXT,
} from './helpers/webp-unsupported';

// #1134: WebP を書き出せないブラウザでは、拡張子と中身が食い違うファイルを保存せず、
// PNG に切り替えて知らせる。書き出せるブラウザでは、これまでどおり WebP を保存する。
// /upscale/ は準備が別なので、tests/e2e/upscale.spec.ts に置く。

const FIX = (name: string) =>
	path.join(process.cwd(), 'tests', 'e2e', 'fixtures', name);
const PNG = FIX('sample-400x300.png');
const WEBP = FIX('convert-sample.webp');
const RED = FIX('merge-red-120x80.png');
const BLUE = FIX('merge-blue-80x60.png');

const selectOutput = async (page: Page, label: string) => {
	await page.getByRole('combobox', { name: '出力形式' }).click();
	await page.getByRole('option', { name: label, exact: true }).click();
};

const saved = async (page: Page, click: () => Promise<void>) => {
	const downloadPromise = page.waitForEvent('download');
	await click();
	const download = await downloadPromise;
	return {
		name: download.suggestedFilename(),
		data: new Uint8Array(fs.readFileSync(await download.path())),
	};
};

for (const supported of [false, true]) {
	const label = supported
		? 'WebP を書き出せるブラウザ'
		: 'WebP を書き出せないブラウザ';
	const ext = supported ? 'webp' : 'png';
	const expectContent = (data: Uint8Array) => {
		expect(isPng(data)).toBe(!supported);
		expect(isWebp(data)).toBe(supported);
	};
	const expectNotice = async (page: Page, testId: string) => {
		const notice = page.getByTestId(testId);
		await expect(notice).toHaveAttribute('role', 'status');
		await expect(notice).toHaveText(supported ? '' : WEBP_FALLBACK_TEXT);
	};

	test.describe(`${label}（#1134）`, () => {
		test.beforeEach(async ({ page }) => {
			if (!supported) await disableWebpExport(page);
		});

		test(`/image-edit/: WebP を選んで保存すると、名前も中身も ${ext} になる`, async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('image-edit').goto();
			await page.getByTestId('image-edit-input').setInputFiles(PNG);
			await selectOutput(page, 'WebP');
			const file = await saved(page, () =>
				page.getByRole('button', { name: 'ダウンロード', exact: true }).click(),
			);
			expect(file.name).toBe(`sample-400x300_edited.${ext}`);
			expectContent(file.data);
			await expectNotice(page, 'edit-format-fallback');

			// 設定を変えたら、前の回の保存についての知らせは消える
			await selectOutput(page, 'PNG');
			await expect(page.getByTestId('edit-format-fallback')).toHaveText('');
			// 保存し直すと出て、選び直すと消える
			await selectOutput(page, 'WebP');
			await saved(page, () =>
				page.getByRole('button', { name: 'ダウンロード', exact: true }).click(),
			);
			await expectNotice(page, 'edit-format-fallback');
			await page.getByTestId('image-edit-input').setInputFiles(WEBP);
			await expect(page.getByTestId('edit-format-fallback')).toHaveText('');
		});

		test(`/image-edit/: 複数枚の ZIP の中の名前も中身も ${ext} になる`, async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('image-edit').goto();
			await page.getByTestId('image-edit-input').setInputFiles([PNG, WEBP]);
			await selectOutput(page, 'WebP');
			const file = await saved(page, () =>
				page.getByRole('button', { name: '2枚をZIPでダウンロード' }).click(),
			);
			const zip = unzipSync(file.data);
			expect(Object.keys(zip).sort()).toEqual([
				`convert-sample_edited.${ext}`,
				`sample-400x300_edited.${ext}`,
			]);
			for (const data of Object.values(zip)) expectContent(data);
			await expectNotice(page, 'edit-format-fallback');

			// クリアで消える
			await page.getByRole('button', { name: 'クリア' }).click();
			await expect(page.getByTestId('edit-format-fallback')).toHaveText('');
		});

		test(`/image-merge/: WebP を選んで保存すると、名前も中身も ${ext} になる`, async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('image-merge').goto();
			await page.locator('input[type="file"]').setInputFiles([RED, BLUE]);
			await expect(page.getByText('出力サイズ: 120×170px')).toBeVisible();
			await selectOutput(page, 'WebP');
			const file = await saved(page, () =>
				page.getByRole('button', { name: '結合画像をダウンロード' }).click(),
			);
			expect(file.name).toBe(`merged.${ext}`);
			expectContent(file.data);
			await expectNotice(page, 'merge-format-fallback');

			// 設定を変えたら、前の回の保存についての知らせは消える
			await selectOutput(page, 'PNG');
			await expect(page.getByTestId('merge-format-fallback')).toHaveText('');
			const png = await saved(page, () =>
				page.getByRole('button', { name: '結合画像をダウンロード' }).click(),
			);
			expect(png.name).toBe('merged.png');
			await expect(page.getByTestId('merge-format-fallback')).toHaveText('');
		});

		test(`/image-metadata/: WebP の画像を「元の形式を維持」で処理すると、名前も中身も ${ext} になる`, async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('image-metadata').goto();
			await page.locator('input[type="file"]').setInputFiles(WEBP);
			await page.getByRole('button', { name: 'メタデータを削除' }).click();
			await expect(page.getByText('出力:', { exact: false })).toBeVisible();
			await expect(page.getByText(`/ image/${ext}`)).toBeVisible();
			const file = await saved(page, () =>
				page.getByRole('link', { name: '個別ダウンロード' }).click(),
			);
			expect(file.name).toBe(`convert-sample-metadata-removed.${ext}`);
			expectContent(file.data);
			await expectNotice(page, 'metadata-format-fallback');
		});

		test(`/image-metadata/: WebP を選んだ複数枚の ZIP の中の名前も中身も ${ext} になる`, async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('image-metadata').goto();
			await page.locator('input[type="file"]').setInputFiles([PNG, WEBP]);
			await selectOutput(page, 'WebP');
			await page.getByRole('button', { name: 'メタデータを削除' }).click();
			await expect(page.getByText('出力:', { exact: false })).toHaveCount(2);
			const file = await saved(page, () =>
				page.getByRole('button', { name: '結果をダウンロード（ZIP）' }).click(),
			);
			const zip = unzipSync(file.data);
			expect(Object.keys(zip).sort()).toEqual([
				`convert-sample-metadata-removed.${ext}`,
				`sample-400x300-metadata-removed.${ext}`,
			]);
			for (const data of Object.values(zip)) expectContent(data);
			await expectNotice(page, 'metadata-format-fallback');
		});
	});
}
