import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// 動く画像（APNG・アニメーション WebP）と、画像を扱うページのエラー文（#1117）。
// 黙って1コマ目だけの静止画にしないこと、英語のままの文や原因の違う文を出さないことを確かめる。

const fixture = (name: string) =>
	path.join(process.cwd(), 'tests', 'e2e', 'fixtures', name);

const ANIMATED_WEBP = fixture('animated-4frames.webp');
const ANIMATED_PNG = fixture('animated-2frames.png');
const STILL_PNG = fixture('sample-400x300.png');

const fileInput = (page: Page) => page.locator('input[type="file"]');

test.describe('動く画像の扱い', () => {
	test('画像圧縮: 動く WebP は、1コマ目だけを保存したと知らせる。動かない画像では出さない', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('image-compress').goto();
		await fileInput(page).setInputFiles([ANIMATED_WEBP, STILL_PNG]);
		await expect(page.getByTestId('compress-completion')).toContainText('2件');
		const notice = page.getByTestId('compress-animated-notice');
		await expect(notice).toHaveCount(1);
		await expect(notice).toContainText(
			'動く画像のため、最初の1コマだけを静止画として保存しました。',
		);
	});

	test('画像圧縮: 動く PNG（APNG）でも知らせる', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('image-compress').goto();
		await fileInput(page).setInputFiles(ANIMATED_PNG);
		await expect(page.getByTestId('compress-animated-notice')).toBeVisible();
	});

	for (const [label, file] of [
		['動く WebP', ANIMATED_WEBP],
		['動く PNG', ANIMATED_PNG],
	] as const) {
		test(`メタデータ削除: ${label}は、静止画にせず、理由を出して止める`, async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('image-metadata').goto();
			await fileInput(page).setInputFiles(file);
			await page.getByRole('button', { name: 'メタデータを削除' }).click();
			await expect(
				page.getByText(
					'動く画像（APNG・アニメーション WebP）には対応していません。処理すると最初の1コマだけの静止画になるため、中止しました。',
				),
			).toBeVisible();
			await expect(page.getByText(/メタデータを削除しました/)).toHaveCount(0);
		});
	}

	test('メタデータ削除: 中身が画像でないファイルは、日本語の文で知らせる', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('image-metadata').goto();
		await fileInput(page).setInputFiles({
			name: 'not-image.png',
			mimeType: 'image/png',
			buffer: Buffer.from('これは画像ではありません'),
		});
		await page.getByRole('button', { name: 'メタデータを削除' }).click();
		await expect(
			page.getByText(
				'画像を読み込めませんでした。ファイルが破損しているか、ブラウザが対応していない形式です。',
			),
		).toBeVisible();
		await expect(page.getByText(/could not be decoded/i)).toHaveCount(0);
	});

	test('画像編集: 動く画像を入れた時点で、1コマ目だけを保存すると知らせる', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('image-edit').goto();
		const input = page.getByTestId('image-edit-input');
		await input.setInputFiles(ANIMATED_WEBP);
		const notice = page.getByTestId('edit-animated-notice');
		await expect(notice).toContainText(
			'animated-4frames.webp: 動く画像のため、最初の1コマだけを静止画として保存します。',
		);
		// 動かない画像に入れ替えると消える
		await input.setInputFiles(STILL_PNG);
		await expect(page.getByRole('img', { name: '編集対象' })).toHaveAttribute(
			'src',
			/^blob:/,
		);
		await expect(notice).toHaveCount(0);
	});

	test('画像編集: 書き出しに失敗したとき、件数だけでなく理由を出す', async ({
		page,
		createToolPage,
	}) => {
		// 大きすぎる画像で起きる「書き出しの失敗」を、小さな画像で再現する
		await page.addInitScript(() => {
			HTMLCanvasElement.prototype.toBlob = (callback) => callback(null);
		});
		await createToolPage('image-edit').goto();
		await page.getByTestId('image-edit-input').setInputFiles(STILL_PNG);
		await page
			.getByRole('button', { name: 'ダウンロード', exact: true })
			.click();
		await expect(page.getByTestId('edit-completion')).toContainText(
			'1件はエラーでした',
		);
		await expect(page.getByTestId('edit-failure-reasons')).toContainText(
			'sample-400x300.png: 画像の書き出しに失敗しました',
		);
	});

	test('PDF結合: 動く PNG は、英語のエラーではなく日本語の理由を出す', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('pdf-merge').goto();
		await fileInput(page).setInputFiles([ANIMATED_PNG, STILL_PNG]);
		await expect(page.getByTestId('merge-file-row')).toHaveCount(2);
		await page.getByRole('button', { name: '結合してダウンロード' }).click();
		await expect(
			page.getByText(
				'結合に失敗しました: animated-2frames.png: 動く PNG（APNG）には対応していません。静止画の PNG か JPEG に変換してからお試しください。',
			),
		).toBeVisible();
		await expect(page.getByText(/Animated PNGs/)).toHaveCount(0);
	});

	test('画像→PDF: 動く PNG は「破損」ではなく、対応していないと伝える', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('image-to-pdf').goto();
		await fileInput(page).setInputFiles(ANIMATED_PNG);
		await page
			.getByRole('button', { name: 'PDFに変換してダウンロード' })
			.click();
		await expect(
			page.getByText(
				'animated-2frames.png: 動く PNG（APNG）には対応していません。静止画の PNG か JPEG に変換してからお試しください。',
			),
		).toBeVisible();
		await expect(page.getByText(/破損している可能性/)).toHaveCount(0);
	});
});
