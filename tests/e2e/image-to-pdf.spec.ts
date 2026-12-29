import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { PDFDocument } from 'pdf-lib';
import {
	EXTRA_MARKERS,
	findInPdf,
	jpegWithExtras,
} from '../fixtures/jpeg-extras.ts';
import { expect, test } from './fixtures/base';

const FIXTURES = path.join(process.cwd(), 'tests', 'e2e', 'fixtures');
const BLUE_80x60 = path.join(FIXTURES, 'merge-blue-80x60.png');
const RED_120x80 = path.join(FIXTURES, 'merge-red-120x80.png');
const ORIENT6_JPG = path.join(FIXTURES, 'image-to-pdf-orient6.jpg');
const WEBP_64x48 = path.join(FIXTURES, 'convert-sample.webp');
const HEIC = path.join(FIXTURES, 'convert-sample.heic');
const PDF = path.join(FIXTURES, 'sample-3pages.pdf');

// A4（210×297mm）のpt
const A4_W = (210 * 72) / 25.4;
const A4_H = (297 * 72) / 25.4;

type Page = import('@playwright/test').Page;

const fileInput = (page: Page) => page.locator('input[type="file"]');
const list = (page: Page) =>
	page.getByRole('list', { name: 'PDFにする画像の一覧（順序を変更できます）' });
const convertButton = (page: Page) =>
	page.getByRole('button', { name: 'PDFに変換してダウンロード' });

/** ダウンロードしたPDFの各ページのサイズ（pt、小数1桁に丸め） */
async function downloadedPageSizes(
	download: import('@playwright/test').Download,
) {
	const pdf = await PDFDocument.load(
		new Uint8Array(fs.readFileSync(await download.path())),
	);
	return pdf.getPages().map((p) => {
		const { width, height } = p.getSize();
		return [Math.round(width * 10) / 10, Math.round(height * 10) / 10];
	});
}

async function convert(page: Page) {
	const downloadPromise = page.waitForEvent('download');
	await convertButton(page).click();
	return downloadPromise;
}

type GateWindow = typeof window & {
	gateNextRead?: boolean;
	releaseRead?: () => void;
};

/**
 * File.prototype.arrayBuffer を差し替え、gateNextRead を立てた後の最初の読み込みを
 * releaseRead() まで止める（追加時の先頭バイト確認は file.slice() の Blob なので止めない）。
 */
async function installReadGate(page: Page) {
	await page.addInitScript(() => {
		const w = window as GateWindow;
		const read = File.prototype.arrayBuffer;
		File.prototype.arrayBuffer = async function (this: File) {
			if (w.gateNextRead) {
				w.gateNextRead = false;
				await new Promise<void>((resolve) => {
					w.releaseRead = resolve;
				});
			}
			return read.call(this);
		};
	});
}

test.describe('画像→PDF変換', () => {
	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('image-to-pdf').goto();
	});

	test('ページ表示とSafetyBadge・プライバシー注記', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('image-to-pdf');
		await toolPage.expectTitle('画像→PDF変換');
		await toolPage.expectSafetyBadge();
		await expect(
			page
				.getByText('画像はサーバーに送信されません', { exact: false })
				.first(),
		).toBeVisible();
	});

	test('既定（A4・自動・余白なし）で、横長の画像2枚が横向きA4の2ページになる', async ({
		page,
	}) => {
		await fileInput(page).setInputFiles([BLUE_80x60, RED_120x80]);
		await expect(list(page).getByRole('listitem')).toHaveCount(2);
		await expect(page.getByRole('radio', { name: 'A4' })).toHaveAttribute(
			'aria-checked',
			'true',
		);
		const download = await convert(page);
		expect(download.suggestedFilename()).toBe('images.pdf');
		const landscape = [Math.round(A4_H * 10) / 10, Math.round(A4_W * 10) / 10];
		expect(await downloadedPageSizes(download)).toEqual([landscape, landscape]);
		await expect(page.getByTestId('image-to-pdf-result')).toContainText(
			'2ページのPDFを作成しました',
		);
	});

	test('並べ替えた順で、画像に合わせたサイズのページになり、設定は再読み込み後も残る', async ({
		page,
		createToolPage,
	}) => {
		await fileInput(page).setInputFiles([BLUE_80x60, RED_120x80]);
		await page.getByRole('button', { name: '2枚目を前へ移動' }).click();
		await expect(
			list(page).getByRole('img', { name: '1枚目: merge-red-120x80.png' }),
		).toBeVisible();
		await page.getByRole('radio', { name: '画像に合わせる' }).click();
		// 画像に合わせる場合は向きを選べない
		await expect(page.getByRole('radio', { name: '縦' })).toBeDisabled();
		const download = await convert(page);
		// 96dpi換算（px × 0.75）
		expect(await downloadedPageSizes(download)).toEqual([
			[90, 60],
			[60, 45],
		]);

		// 開き直す（goto はクライアント側の初期化完了まで待つ）
		await createToolPage('image-to-pdf').goto();
		await fileInput(page).setInputFiles(BLUE_80x60);
		await expect(
			page.getByRole('radio', { name: '画像に合わせる' }),
		).toHaveAttribute('aria-checked', 'true');
	});

	test('写真の回転情報（EXIF Orientation）を反映し、WebPもPDFにできる', async ({
		page,
	}) => {
		await fileInput(page).setInputFiles([ORIENT6_JPG, WEBP_64x48]);
		await expect(list(page).getByRole('listitem')).toHaveCount(2);
		await page.getByRole('radio', { name: '画像に合わせる' }).click();
		const download = await convert(page);
		// 保存画素64×48・Orientation 6 → 見た目48×64 → 36×48pt。WebPは64×48 → 48×36pt
		expect(await downloadedPageSizes(download)).toEqual([
			[36, 48],
			[48, 36],
		]);
	});

	test('写真の付帯情報は PDF に入らず、向きは見たままになる', async ({
		page,
	}) => {
		await fileInput(page).setInputFiles({
			name: 'photo.jpg',
			mimeType: 'image/jpeg',
			buffer: Buffer.from(
				jpegWithExtras(new Uint8Array(fs.readFileSync(ORIENT6_JPG))),
			),
		});
		await expect(list(page).getByRole('listitem')).toHaveCount(1);
		const download = await convert(page);
		const bytes = new Uint8Array(fs.readFileSync(await download.path()));
		expect(await findInPdf(bytes, Object.values(EXTRA_MARKERS))).toEqual([]);
		// 既定は A4・自動。見た目が縦長なので縦向きのページ
		const [size] = await downloadedPageSizes(download);
		expect(size[0]).toBeLessThan(size[1]);
	});

	test('1枚だけなら元のファイル名.pdf、余白20mmでA4縦の内側に収まる', async ({
		page,
	}) => {
		await fileInput(page).setInputFiles(ORIENT6_JPG);
		await page.getByRole('radio', { name: '標準（20mm）' }).click();
		const download = await convert(page);
		expect(download.suggestedFilename()).toBe('image-to-pdf-orient6.pdf');
		expect(await downloadedPageSizes(download)).toEqual([
			[Math.round(A4_W * 10) / 10, Math.round(A4_H * 10) / 10],
		]);
	});

	test('HEIC・PDFは理由付きで除外し、対応形式だけ追加する', async ({
		page,
	}) => {
		await fileInput(page).setInputFiles([HEIC, PDF, BLUE_80x60]);
		const error = page.getByTestId('image-to-pdf-file-error');
		await expect(error).toContainText(
			'convert-sample.heic: HEIC/HEIF形式には対応していません',
		);
		await expect(error).toContainText(
			'sample-3pages.pdf: 対応していない形式です',
		);
		await expect(list(page).getByRole('listitem')).toHaveCount(1);
	});

	test('31枚以上は追加しない', async ({ page }) => {
		const png = fs.readFileSync(BLUE_80x60);
		await fileInput(page).setInputFiles(
			Array.from({ length: 31 }, (_, i) => ({
				name: `p${i}.png`,
				mimeType: 'image/png',
				buffer: png,
			})),
		);
		await expect(page.getByTestId('image-to-pdf-file-error')).toContainText(
			'一度に変換できるのは30枚までです。',
		);
		await expect(list(page)).toHaveCount(0);
	});

	test('削除とすべてクリア。空になったら画像の追加へフォーカスが戻る', async ({
		page,
	}) => {
		await fileInput(page).setInputFiles([BLUE_80x60, RED_120x80]);
		await page.getByRole('button', { name: '1枚目を削除' }).click();
		await expect(list(page).getByRole('listitem')).toHaveCount(1);
		await page.getByRole('button', { name: 'すべてクリア' }).click();
		await expect(list(page)).toHaveCount(0);
		await expect(convertButton(page)).toHaveCount(0);
		await expect(
			page.getByRole('button', { name: /画像をドラッグ＆ドロップ/ }),
		).toBeFocused();
	});

	test('変換中に「すべてクリア」すると、ダウンロードも結果表示もしない', async ({
		page,
		createToolPage,
	}) => {
		await installReadGate(page);
		await createToolPage('image-to-pdf').goto();
		await fileInput(page).setInputFiles(BLUE_80x60);
		await expect(list(page).getByRole('listitem')).toHaveCount(1);
		await page.evaluate(() => {
			(window as GateWindow).gateNextRead = true;
		});
		let downloaded = false;
		page.on('download', () => {
			downloaded = true;
		});
		await convertButton(page).click();
		await page.waitForFunction(() => !!(window as GateWindow).releaseRead);
		await expect(page.getByText('PDFを作成中…')).toBeVisible();
		await page.getByRole('button', { name: 'すべてクリア' }).click();
		await page.evaluate(() => (window as GateWindow).releaseRead?.());
		await expect(page.getByText('PDFを作成中…')).toHaveCount(0);
		// 中断した処理の完了を待ってから確認する
		await page.evaluate(
			() => new Promise((resolve) => setTimeout(resolve, 300)),
		);
		expect(downloaded).toBe(false);
		await expect(page.getByTestId('image-to-pdf-result')).toHaveCount(0);
	});

	test('画像追加後の画面に axe（WCAG A/AA）違反がない（PC・スマホ幅）', async ({
		page,
	}) => {
		await fileInput(page).setInputFiles([BLUE_80x60, RED_120x80]);
		await expect(list(page).getByRole('listitem')).toHaveCount(2);
		for (const width of [1280, 375]) {
			await page.setViewportSize({ width, height: 900 });
			// 色の遷移の途中だとコントラストを中間色で誤判定するため、終わるまで待つ（a11y-axe.spec と同じ）
			await page.evaluate(() =>
				Promise.all(
					document
						.getAnimations()
						.filter((a) => a.effect?.getTiming().iterations !== Infinity)
						.map((a) => a.finished.catch(() => undefined)),
				),
			);
			const { violations } = await new AxeBuilder({ page })
				.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
				.analyze();
			const remaining = violations.map((v) => ({
				id: v.id,
				targets: v.nodes.map((n) => n.target.join(' ')),
			}));
			expect(remaining, `${width}px`).toEqual([]);
			const overflow = await page.evaluate(
				() =>
					document.documentElement.scrollWidth >
					document.documentElement.clientWidth,
			);
			expect(overflow, `${width}px で横スクロールが出ない`).toBe(false);
		}
	});

	// #874: 選択中の切り替えボタン（共通の ToggleGroupItem）と、outline のホバー時の
	// 文字色コントラストが、ライト・ダークとも4.5:1以上（axe color-contrast 違反0）
	for (const colorScheme of ['light', 'dark'] as const) {
		test.describe(colorScheme, () => {
			test.use({ colorScheme });
			test(`選択中・ホバー中の切り替えボタンの文字が読める濃さ（${colorScheme}）`, async ({
				page,
			}) => {
				await fileInput(page).setInputFiles([BLUE_80x60]);
				await expect(list(page).getByRole('listitem')).toHaveCount(1);
				await expect(page.locator('html')).toHaveClass(
					colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
				);
				const selected = page.locator(
					'[data-slot="toggle-group-item"][data-state="on"]',
				);
				await expect(selected.first()).toBeVisible();
				// 選択中であることは色以外（aria-checked）でも伝わる
				await expect(page.getByRole('radio', { name: 'A4' })).toHaveAttribute(
					'aria-checked',
					'true',
				);
				const unselected = page
					.locator('[data-slot="toggle-group-item"][data-state="off"]')
					.first();
				await unselected.hover();
				await page.evaluate(() =>
					Promise.all(
						document
							.getAnimations()
							.filter((a) => a.effect?.getTiming().iterations !== Infinity)
							.map((a) => a.finished.catch(() => undefined)),
					),
				);
				const { violations } = await new AxeBuilder({ page })
					.include('[data-slot="toggle-group-item"]')
					.withRules(['color-contrast'])
					.analyze();
				expect(
					violations.flatMap((v) => v.nodes.map((n) => n.target.join(' '))),
				).toEqual([]);
			});
		});
	}
});
