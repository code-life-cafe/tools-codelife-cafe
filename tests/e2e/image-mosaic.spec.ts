import path from 'node:path';
import { stackBlur } from '../../src/lib/tools/image-mosaic';
import { expect, test } from './fixtures/base';
import {
	countDiffFromFixture,
	dragOnCanvas,
	getCanvasPixel,
	imagePointToPage,
} from './helpers/canvas';
import {
	findTabPanelProblems,
	findUnnamedTablists,
} from './helpers/tab-panels';

const FIXTURE = path.join(
	process.cwd(),
	'tests',
	'e2e',
	'fixtures',
	'sample-400x300.png',
);

const WHITE = [255, 255, 255, 255];
const RED = [220, 40, 40, 255];
const BLUE = [0, 0, 255, 255];
const BLUE_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC',
	'base64',
);

// フィクスチャは白地 + (100,80)〜(219,169) の赤矩形。
// 赤/白の境界をまたぐ位置にマスクをかけると、ブロック平均/ぼかしの結果が
// 白とも赤とも異なる値になり「変化した」ことを確実に検証できる。

async function uploadSample(page: import('@playwright/test').Page) {
	await page.locator('input[type="file"]').setInputFiles(FIXTURE);
	await expect(page.getByTestId('editor-canvas')).toBeVisible();
	// レンダーは rAF 経由の非同期のため、描画完了を poll で待つ
	await expect
		.poll(() => getCanvasPixel(page, 'editor-canvas', 150, 100))
		.toEqual(RED);
}

test.describe('画像モザイク・ぼかし', () => {
	test.beforeEach(async ({ page, createToolPage }) => {
		const toolPage = createToolPage('image-mosaic');
		await toolPage.goto();
		await expect(
			page.getByText('画像をドラッグ＆ドロップ、またはクリックして選択'),
		).toBeVisible({ timeout: 10000 });
	});

	test('ページ表示とSafetyBadge', async ({ page, createToolPage }) => {
		const toolPage = createToolPage('image-mosaic');
		await toolPage.expectTitle('画像モザイク・ぼかし');
		await toolPage.expectSafetyBadge();
		// ページ説明文とドロップゾーン注記の両方に含まれるため first() で確認
		await expect(
			page
				.getByText('画像はサーバーに送信されません', { exact: false })
				.first(),
		).toBeVisible();
	});

	test('アップロードで元解像度のcanvasが表示される', async ({ page }) => {
		await uploadSample(page);
		const size = await page
			.getByTestId('editor-canvas')
			.evaluate((el) => [
				(el as HTMLCanvasElement).width,
				(el as HTMLCanvasElement).height,
			]);
		expect(size).toEqual([400, 300]);
	});

	test('強度スライダーの名前がモードに追従し、キーボード操作できる（#632）', async ({
		page,
	}) => {
		await uploadSample(page);
		const mosaic = page.getByRole('slider', { name: /^粗さ:/ });
		await expect(mosaic).toBeVisible();
		const strength = Number(await mosaic.getAttribute('aria-valuenow'));
		await mosaic.focus();
		await page.keyboard.press('ArrowRight');
		await expect(mosaic).toHaveAttribute('aria-valuenow', String(strength + 1));
		await expect(mosaic).toHaveAccessibleName(`粗さ: ${strength + 1}`);

		await page.getByRole('tab', { name: 'ぼかし', exact: true }).click();
		const blur = page.getByRole('slider', { name: /^強さ:/ });
		await expect(blur).toBeVisible();
		await expect(mosaic).toHaveCount(0);
		const radius = Number(await blur.getAttribute('aria-valuenow'));
		await blur.focus();
		await page.keyboard.press('ArrowRight');
		await expect(blur).toHaveAttribute('aria-valuenow', String(radius + 1));
		await expect(blur).toHaveAccessibleName(`強さ: ${radius + 1}`);
	});

	test('ドラッグ選択でモザイクが領域内のみに適用される', async ({ page }) => {
		await uploadSample(page);
		const canvas = page.getByTestId('editor-canvas');

		// 赤/白の境界(x=100)をまたぐ領域を選択（ブロックサイズ デフォルト12）
		await dragOnCanvas(page, canvas, { x: 80, y: 60 }, { x: 180, y: 140 });

		// 境界をまたぐブロック内の点: 白とも赤とも異なる平均色になる
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 96, 100))
			.not.toEqual(WHITE);
		expect(await getCanvasPixel(page, 'editor-canvas', 96, 100)).not.toEqual(
			RED,
		);

		// 同一ブロック内の2点は同値（ブロック平均化の性質）
		const p1 = await getCanvasPixel(page, 'editor-canvas', 95, 100);
		const p2 = await getCanvasPixel(page, 'editor-canvas', 100, 105);
		expect(p1).toEqual(p2);

		// 領域外は不変
		expect(await getCanvasPixel(page, 'editor-canvas', 300, 200)).toEqual(
			WHITE,
		);
		expect(await getCanvasPixel(page, 'editor-canvas', 150, 160)).toEqual(RED);
	});

	// モード・形のタブはキャンバスをパネルとして指す（#747、axe aria-valid-attr-value）
	test('モード・形のタブがキャンバスのパネルを指し、矢印キーで切り替えられる', async ({
		page,
	}) => {
		await uploadSample(page);
		expect(await findTabPanelProblems(page)).toEqual([]);
		expect(await findUnnamedTablists(page)).toEqual([]);

		await page.getByRole('tab', { name: '四角形' }).focus();
		await page.keyboard.press('ArrowRight');
		await expect(page.getByRole('tab', { name: '円形' })).toHaveAttribute(
			'aria-selected',
			'true',
		);
		expect(await findTabPanelProblems(page)).toEqual([]);

		await page.getByRole('tab', { name: 'モザイク', exact: true }).focus();
		await page.keyboard.press('ArrowRight');
		await expect(
			page.getByRole('tab', { name: 'ぼかし', exact: true }),
		).toHaveAttribute('aria-selected', 'true');
		expect(await findTabPanelProblems(page)).toEqual([]);
		// 絵文字モードでは形のタブがなくなり、キャンバスはモードのパネルだけになる
		await page.getByRole('tab', { name: '絵文字' }).click();
		await expect(page.getByRole('tab', { name: '円形' })).toHaveCount(0);
		expect(await findTabPanelProblems(page)).toEqual([]);
		await expect(
			page
				.getByRole('tabpanel', { name: '絵文字' })
				.getByTestId('editor-canvas'),
		).toBeVisible();
	});

	test('ぼかしモードに切り替えて適用できる', async ({ page }) => {
		await uploadSample(page);
		const canvas = page.getByTestId('editor-canvas');

		await page.getByRole('tab', { name: 'ぼかし' }).click();
		// 赤/白の境界(y=170)をまたぐ領域を選択
		await dragOnCanvas(page, canvas, { x: 60, y: 120 }, { x: 160, y: 200 });

		// 境界近くの赤ピクセルは白が混ざって変化する
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 110, 165))
			.not.toEqual(RED);
		// 領域外は不変
		expect(await getCanvasPixel(page, 'editor-canvas', 300, 200)).toEqual(
			WHITE,
		);
	});

	test('円形範囲のモザイクは円外を変更しない', async ({ page }) => {
		await uploadSample(page);
		const canvas = page.getByTestId('editor-canvas');

		await page.getByRole('tab', { name: '円形' }).click();
		await dragOnCanvas(page, canvas, { x: 90, y: 70 }, { x: 220, y: 190 });

		// 円内かつ赤/白境界をまたぐブロックは平均色になる
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 100, 115))
			.not.toEqual(RED);
		expect(await getCanvasPixel(page, 'editor-canvas', 100, 115)).not.toEqual(
			WHITE,
		);
		// 選択矩形の内側でも円外にある赤ピクセルは元のまま
		expect(await getCanvasPixel(page, 'editor-canvas', 210, 85)).toEqual(RED);
	});

	test('絵文字スタンプと任意画像スタンプを配置できる', async ({ page }) => {
		await uploadSample(page);
		const canvas = page.getByTestId('editor-canvas');

		await page.getByRole('tab', { name: '絵文字' }).click();
		await page.getByLabel('絵文字スタンプ').fill('★');
		await dragOnCanvas(page, canvas, { x: 40, y: 40 }, { x: 90, y: 90 });
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 65, 65))
			.not.toEqual(WHITE);

		await page.getByRole('tab', { name: '画像スタンプ' }).click();
		await page.getByLabel('画像スタンプファイル').setInputFiles({
			name: 'blue.png',
			mimeType: 'image/png',
			buffer: BLUE_PNG,
		});
		await expect(page.getByText('blue.png')).toBeVisible();
		await dragOnCanvas(page, canvas, { x: 140, y: 140 }, { x: 220, y: 220 });
		// rAF経由の非同期描画完了は poll のリトライで待つ
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 180, 180))
			.toEqual(BLUE);
	});

	test('強度スライダーで選択領域の出力が変わる', async ({ page }) => {
		await uploadSample(page);
		const canvas = page.getByTestId('editor-canvas');

		await dragOnCanvas(page, canvas, { x: 80, y: 60 }, { x: 180, y: 140 });
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 96, 100))
			.not.toEqual(WHITE);
		const before = await getCanvasPixel(page, 'editor-canvas', 96, 100);

		// 領域をクリックして選択し、スライダーでブロックサイズを変更
		const center = await imagePointToPage(canvas, 130, 100);
		await page.mouse.click(center.x, center.y);
		const slider = page.getByRole('slider');
		await slider.focus();
		for (let i = 0; i < 10; i++) {
			await slider.press('ArrowRight');
		}

		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 96, 100))
			.not.toEqual(before);

		// スライダー変更は1操作=1履歴: undoを繰り返すと変更前の強度に戻り、
		// さらにundoすると領域追加自体が取り消される
		for (let i = 0; i < 10; i++) {
			await page.getByRole('button', { name: '元に戻す' }).click();
		}
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 96, 100))
			.toEqual(before);

		await page.getByRole('button', { name: '元に戻す' }).click();
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 96, 100))
			.toEqual(WHITE);
	});

	test('undo / redo / リセットでピクセル状態が戻る', async ({ page }) => {
		await uploadSample(page);
		const canvas = page.getByTestId('editor-canvas');

		await dragOnCanvas(page, canvas, { x: 80, y: 60 }, { x: 180, y: 140 });
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 96, 100))
			.not.toEqual(WHITE);

		await page.getByRole('button', { name: '元に戻す' }).click();
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 96, 100))
			.toEqual(WHITE);

		await page.getByRole('button', { name: 'やり直す' }).click();
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 96, 100))
			.not.toEqual(WHITE);

		await page.getByRole('button', { name: 'すべてリセット' }).click();
		await expect
			.poll(() => countDiffFromFixture(page, 'editor-canvas'))
			.toBe(0);
	});

	test('ダウンロードが _edited ファイル名で発火する', async ({ page }) => {
		await uploadSample(page);
		const canvas = page.getByTestId('editor-canvas');
		await dragOnCanvas(page, canvas, { x: 80, y: 60 }, { x: 180, y: 140 });

		// PNG
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: 'ダウンロード' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('sample-400x300_edited.png');

		// JPEG に切り替えると拡張子が .jpg になり品質スライダーが現れる
		await page.locator('#export-format').click();
		await page.getByRole('option', { name: 'JPEG' }).click();
		await expect(page.getByText(/品質: \d+%/)).toBeVisible();

		const jpegPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: 'ダウンロード' }).click();
		const jpeg = await jpegPromise;
		expect(jpeg.suggestedFilename()).toBe('sample-400x300_edited.jpg');
	});

	test('20MB超のファイルは日本語エラーになる', async ({ page }) => {
		await page.locator('input[type="file"]').setInputFiles({
			name: 'big.png',
			mimeType: 'image/png',
			buffer: Buffer.alloc(21 * 1024 * 1024),
		});
		await expect(page.getByRole('alert')).toContainText('20MB');
	});

	test('キーボードだけで範囲を追加・選択・削除できる（#633）', async ({
		page,
	}) => {
		await uploadSample(page);

		const summary = page.locator('summary', {
			hasText: 'キーボードで範囲を指定・選択する',
		});
		await summary.focus();
		await page.keyboard.press('Enter');

		const fill = async (label: string, value: string) => {
			await page.getByLabel(label).focus();
			await page.keyboard.press('ControlOrMeta+A');
			await page.keyboard.type(value);
		};
		// 赤/白の境界(x=100)をまたぐ範囲
		await fill('X（左端）（px）', '80');
		await fill('Y（上端）（px）', '60');
		await fill('幅（px）', '100');
		await fill('高さ（px）', '80');
		await page.keyboard.press('Enter');

		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 96, 100))
			.not.toEqual(WHITE);
		expect(await getCanvasPixel(page, 'editor-canvas', 96, 100)).not.toEqual(
			RED,
		);
		// 範囲外は不変
		expect(await getCanvasPixel(page, 'editor-canvas', 300, 200)).toEqual(
			WHITE,
		);

		// 追加した範囲は一覧に出て、選択状態になる
		const item = page.getByRole('button', {
			name: '範囲1: モザイク・四角形（X 80, Y 60, 100×80px）',
		});
		await expect(item).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByText('粗さ: 12（選択領域）')).toBeVisible();

		// Space で選択解除・再選択
		await item.focus();
		await page.keyboard.press('Space');
		await expect(item).toHaveAttribute('aria-pressed', 'false');
		await page.keyboard.press('Space');
		await expect(item).toHaveAttribute('aria-pressed', 'true');

		// 選択中に Delete キーで削除できる
		await page.keyboard.press('Delete');
		await expect(item).toHaveCount(0);
		await expect(page.getByText('まだ範囲はありません。')).toBeVisible();
		await expect
			.poll(() => countDiffFromFixture(page, 'editor-canvas'))
			.toBe(0);
	});

	test('一覧の削除ボタンをキーボードで押して範囲を削除できる（#633）', async ({
		page,
	}) => {
		await uploadSample(page);
		const summary = page.locator('summary', {
			hasText: 'キーボードで範囲を指定・選択する',
		});
		await summary.focus();
		await page.keyboard.press('Enter');
		// 初期値（画像中央・縦横半分）のまま追加する
		await page.getByRole('button', { name: '範囲を追加' }).focus();
		await page.keyboard.press('Enter');
		await expect
			.poll(() => countDiffFromFixture(page, 'editor-canvas'))
			.toBeGreaterThan(0);

		const remove = page.getByRole('button', { name: '範囲1を削除' });
		await remove.focus();
		await page.keyboard.press('Enter');
		await expect(remove).toHaveCount(0);
		await expect(page.getByText('まだ範囲はありません。')).toBeVisible();
		await expect
			.poll(() => countDiffFromFixture(page, 'editor-canvas'))
			.toBe(0);
	});

	test('キーボード入力の範囲が不正なら日本語エラーで追加しない（#633）', async ({
		page,
	}) => {
		await uploadSample(page);
		await page
			.locator('summary', { hasText: 'キーボードで範囲を指定・選択する' })
			.click();

		await page.getByLabel('幅（px）').fill('2');
		await page.getByRole('button', { name: '範囲を追加' }).click();
		await expect(page.getByRole('alert')).toContainText('3px以上');

		await page.getByLabel('幅（px）').fill('100');
		await page.getByLabel('X（左端）（px）').fill('400');
		await page.getByRole('button', { name: '範囲を追加' }).click();
		await expect(page.getByRole('alert')).toContainText(
			'画像（400×300px）の外',
		);

		await expect(page.getByText('まだ範囲はありません。')).toBeVisible();
		expect(await countDiffFromFixture(page, 'editor-canvas')).toBe(0);
	});

	test('375px / 1440px でレスポンシブ表示される', async ({ page }) => {
		await uploadSample(page);

		await page.setViewportSize({ width: 375, height: 667 });
		const canvas = page.getByTestId('editor-canvas');
		await expect(canvas).toBeVisible();
		// ズームビューポートのフィット再計算は ResizeObserver 経由の非同期のため poll で待つ
		await expect
			.poll(async () => (await canvas.boundingBox())?.width)
			.toBeLessThanOrEqual(375);
		await expect(page.getByRole('tab', { name: 'モザイク' })).toBeVisible();

		await page.setViewportSize({ width: 1440, height: 900 });
		await expect(canvas).toBeVisible();
		await expect(
			page.getByRole('button', { name: 'ダウンロード' }),
		).toBeVisible();
	});
});

test.describe('ズーム＆パン・フルサイズ表示', () => {
	test.beforeEach(async ({ page, createToolPage }) => {
		const toolPage = createToolPage('image-mosaic');
		await toolPage.goto();
		await expect(
			page.getByText('画像をドラッグ＆ドロップ、またはクリックして選択'),
		).toBeVisible({ timeout: 10000 });
	});

	test('アップロード直後はフィット表示で、ズームコントロールが揃っている', async ({
		page,
	}) => {
		await uploadSample(page);
		await expect(page.getByText(/^フィット（\d+%）$/)).toBeVisible();
		await expect(page.getByRole('button', { name: 'フィット' })).toBeVisible();
		await expect(page.getByRole('button', { name: '100%' })).toBeVisible();
		await expect(page.getByRole('button', { name: '縮小' })).toBeVisible();
		await expect(page.getByRole('button', { name: '拡大' })).toBeVisible();
	});

	test('100%ボタンで等倍表示になり、canvas内部解像度は変わらない', async ({
		page,
	}) => {
		await uploadSample(page);
		const canvas = page.getByTestId('editor-canvas');
		await page.getByRole('button', { name: '100%' }).click();
		await expect(page.getByTestId('zoom-percent-label')).toHaveText('100%');
		const size = await canvas.evaluate((el) => [
			(el as HTMLCanvasElement).width,
			(el as HTMLCanvasElement).height,
		]);
		expect(size).toEqual([400, 300]);
	});

	test('＋ボタンで拡大した後もドラッグ選択が正しい画像座標に適用される', async ({
		page,
	}) => {
		await uploadSample(page);
		const canvas = page.getByTestId('editor-canvas');
		const percentLabel = page.getByTestId('zoom-percent-label');
		const before = await percentLabel.textContent();
		// 表示領域内に収まる範囲でズームする（拡大しすぎるとスクロールで対象領域が
		// 見切れるため、可視範囲を保ったまま座標変換の正しさを検証する）
		await page.getByRole('button', { name: '拡大' }).click();
		await expect(percentLabel).not.toHaveText(before ?? '');

		// 拡大後も画像座標ベースのドラッグ選択が正しく機能する（境界をまたぐ領域）
		await dragOnCanvas(page, canvas, { x: 80, y: 60 }, { x: 180, y: 140 });
		await expect
			.poll(() => getCanvasPixel(page, 'editor-canvas', 96, 100))
			.not.toEqual(WHITE);
		expect(await getCanvasPixel(page, 'editor-canvas', 96, 100)).not.toEqual(
			RED,
		);
		// 領域外は不変（ズームしてもエクスポート対象のピクセルは影響を受けない）
		expect(await getCanvasPixel(page, 'editor-canvas', 300, 200)).toEqual(
			WHITE,
		);
	});

	test('Ctrl+ホイールでカーソル位置基準にズームできる', async ({ page }) => {
		await uploadSample(page);
		const canvas = page.getByTestId('editor-canvas');
		await canvas.scrollIntoViewIfNeeded();
		const box = await canvas.boundingBox();
		if (!box) throw new Error('canvas が表示されていません');

		const percentLabel = page.getByTestId('zoom-percent-label');
		const before = await percentLabel.textContent();
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.keyboard.down('Control');
		await page.mouse.wheel(0, -200);
		await page.keyboard.up('Control');

		await expect.poll(() => percentLabel.textContent()).not.toBe(before);
	});

	test('フルサイズ切替でページ幅上限が解除され、ズーム状態は維持される', async ({
		page,
	}) => {
		await uploadSample(page);
		await page.getByRole('button', { name: '100%' }).click();
		await expect(page.getByTestId('zoom-percent-label')).toHaveText('100%');

		const container = page.locator('#tool-layout-container');
		await expect(container).toHaveClass(/max-w-\[800px\]/);

		await page.getByRole('button', { name: 'フルサイズ' }).click();
		await expect(container).toHaveClass(/max-w-full/);
		// フルサイズ切替でズーム倍率は再初期化されない
		await expect(page.getByTestId('zoom-percent-label')).toHaveText('100%');

		await page.getByRole('button', { name: '標準幅' }).click();
		await expect(container).toHaveClass(/max-w-\[800px\]/);
	});

	test('別の画像を選び直すとフィット表示に戻る', async ({ page }) => {
		await uploadSample(page);
		await page.getByRole('button', { name: '100%' }).click();
		await expect(page.getByTestId('zoom-percent-label')).toHaveText('100%');

		await page.getByRole('button', { name: '別の画像を選ぶ' }).click();
		await uploadSample(page);
		await expect(page.getByText(/^フィット（\d+%）$/)).toBeVisible();
	});

	test('ズームビューポート外ではページの縦スクロールが阻害されない', async ({
		page,
	}) => {
		await uploadSample(page);
		const scrollYBefore = await page.evaluate(() => window.scrollY);
		// パンくずリスト付近（ズームビューポートより確実に上）にカーソルを置く
		await page.mouse.move(10, 5);
		await page.mouse.wheel(0, 400);
		await expect
			.poll(() => page.evaluate(() => window.scrollY))
			.toBeGreaterThan(scrollYBefore);
	});
});

test.describe('stackBlur フォールバック実装', () => {
	// ctx.filter 非対応ブラウザ用の純TS実装をNode側で直接検証する
	// （E2E実行ブラウザは filter 対応のためUI経由では通らないパス）

	function makeImage(width: number, height: number, fill: number) {
		return {
			data: new Uint8ClampedArray(width * height * 4).fill(fill),
			width,
			height,
		} as unknown as ImageData;
	}

	test('定数入力は不変', () => {
		const image = makeImage(16, 16, 128);
		stackBlur(image, 5);
		for (const value of image.data) {
			expect(value).toBe(128);
		}
	});

	test('中央インパルスが対称に拡散する', () => {
		const size = 9;
		const image = makeImage(size, size, 0);
		const center = (4 * size + 4) * 4;
		image.data[center] = 255; // 中央ピクセルのRのみ
		stackBlur(image, 2);

		const r = (x: number, y: number) => image.data[(y * size + x) * 4];
		// 中央が最大、左右・上下対称
		expect(r(4, 4)).toBeGreaterThan(0);
		expect(r(3, 4)).toBe(r(5, 4));
		expect(r(2, 4)).toBe(r(6, 4));
		expect(r(4, 3)).toBe(r(4, 5));
		expect(r(3, 4)).toBeLessThanOrEqual(r(4, 4));
	});
});
