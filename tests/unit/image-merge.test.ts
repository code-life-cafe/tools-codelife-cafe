// 実行方法: npm run test:unit（Node 22 の型ストリッピングで .ts を直接実行）
// 単体実行: node --test tests/unit/image-merge.test.ts
//
// Canvas 依存（mergeImages / exportCanvas）はブラウザ専用のため E2E で検証する。
// ここではレイアウト計算・バリデーションなどの純粋ロジックを対象とする。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	assertCanvasWithinLimit,
	buildMergedFilename,
	computeCoverCrop,
	computeLayout,
	computePreviewScale,
	computePreviewSourceSize,
	DEFAULT_MERGE_OPTIONS,
	extractPastedImages,
	hasPastedText,
	type ImageSize,
	isTextEntryTarget,
	MAX_CANVAS_DIMENSION,
	MAX_FILE_COUNT,
	MAX_FILE_SIZE,
	MAX_TOTAL_SIZE,
	type MergeOptions,
	mimeForFormat,
	PREVIEW_MAX_PIXELS,
	scaleLayout,
	shouldLeavePasteToTarget,
	validateBatch,
	validateImageFile,
} from '../../src/lib/tools/image-merge.ts';

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------

function opts(overrides: Partial<MergeOptions> = {}): MergeOptions {
	return { ...DEFAULT_MERGE_OPTIONS, ...overrides };
}

// ---------------------------------------------------------------------------
// validateImageFile
// ---------------------------------------------------------------------------

test('validateImageFile: 対応形式は ok: true を返す', () => {
	for (const type of ['image/png', 'image/jpeg', 'image/webp', 'image/gif']) {
		const result = validateImageFile({ type, size: 1000 });
		assert.equal(result.ok, true, `${type} は対応形式`);
	}
});

test('validateImageFile: 非対応形式は ok: false (unsupported-type)', () => {
	const result = validateImageFile({ type: 'image/svg+xml', size: 1000 });
	assert.equal(result.ok, false);
	if (!result.ok) {
		assert.equal(result.reason, 'unsupported-type');
	}
});

test('validateImageFile: 50MB超は ok: false (too-large)', () => {
	const result = validateImageFile({
		type: 'image/png',
		size: MAX_FILE_SIZE + 1,
	});
	assert.equal(result.ok, false);
	if (!result.ok) {
		assert.equal(result.reason, 'too-large');
	}
});

// ---------------------------------------------------------------------------
// validateBatch
// ---------------------------------------------------------------------------

test('validateBatch: 30ファイル以内・300MB以内は OK', () => {
	assert.equal(validateBatch(MAX_FILE_COUNT, 100 * 1024 * 1024).ok, true);
});

test('validateBatch: 31ファイルは拒否', () => {
	const result = validateBatch(MAX_FILE_COUNT + 1, 0);
	assert.equal(result.ok, false);
	if (!result.ok) {
		assert.equal(result.reason, 'too-many-files');
	}
});

test('validateBatch: 合計300MB超は拒否', () => {
	const result = validateBatch(1, MAX_TOTAL_SIZE + 1);
	assert.equal(result.ok, false);
	if (!result.ok) {
		assert.equal(result.reason, 'total-size-exceeded');
	}
});

// ---------------------------------------------------------------------------
// mimeForFormat / buildMergedFilename
// ---------------------------------------------------------------------------

test('mimeForFormat: 各形式の MIME を返す', () => {
	assert.equal(mimeForFormat('png'), 'image/png');
	assert.equal(mimeForFormat('jpeg'), 'image/jpeg');
	assert.equal(mimeForFormat('webp'), 'image/webp');
});

test('buildMergedFilename: 拡張子が正しい', () => {
	assert.equal(buildMergedFilename('png'), 'merged.png');
	assert.equal(buildMergedFilename('jpeg'), 'merged.jpg');
	assert.equal(buildMergedFilename('webp'), 'merged.webp');
});

// ---------------------------------------------------------------------------
// computeLayout: 空入力
// ---------------------------------------------------------------------------

test('computeLayout: 空配列は { width: 0, height: 0, cells: [] }', () => {
	const layout = computeLayout([], opts());
	assert.deepEqual(layout, { width: 0, height: 0, cells: [] });
});

// ---------------------------------------------------------------------------
// computeLayout: 縦結合 (vertical)
// ---------------------------------------------------------------------------

test('vertical/original: 合計高さ＝各画像高さの合計、幅＝最大幅', () => {
	const sizes: ImageSize[] = [
		{ width: 200, height: 100 },
		{ width: 300, height: 150 },
	];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'vertical', fit: 'original', gap: 0, padding: 0 }),
	);
	assert.equal(layout.width, 300, '幅 = max(200,300)');
	assert.equal(layout.height, 250, '高さ = 100+150');
	assert.equal(layout.cells.length, 2);
	// 1枚目は原寸維持（center寄せ）
	assert.equal(layout.cells[0].w, 200);
	assert.equal(layout.cells[0].h, 100);
	// 2枚目は原寸維持
	assert.equal(layout.cells[1].w, 300);
	assert.equal(layout.cells[1].h, 150);
});

test('vertical/original + gap: 余白が反映される', () => {
	const sizes: ImageSize[] = [
		{ width: 100, height: 50 },
		{ width: 100, height: 50 },
		{ width: 100, height: 50 },
	];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'vertical', fit: 'original', gap: 10, padding: 0 }),
	);
	assert.equal(layout.height, 170, '50*3 + 10*2 = 170');
});

test('vertical/original + padding: 外周パディングが反映される', () => {
	const sizes: ImageSize[] = [{ width: 100, height: 50 }];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'vertical', fit: 'original', gap: 0, padding: 20 }),
	);
	assert.equal(layout.width, 140, '100 + 20*2');
	assert.equal(layout.height, 90, '50 + 20*2');
	assert.equal(layout.cells[0].x, 20, 'x offset = padding');
	assert.equal(layout.cells[0].y, 20, 'y offset = padding');
});

test('vertical/fit-width: 全画像が最大幅に拡大/縮小される', () => {
	const sizes: ImageSize[] = [
		{ width: 200, height: 100 },
		{ width: 400, height: 200 },
	];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'vertical', fit: 'fit-width', gap: 0, padding: 0 }),
	);
	assert.equal(layout.width, 400, '幅 = max(200,400)');
	// 1枚目: 200→400 で高さ 100→200
	assert.equal(layout.cells[0].w, 400);
	assert.equal(layout.cells[0].h, 200);
	// 2枚目: そのまま
	assert.equal(layout.cells[1].w, 400);
	assert.equal(layout.cells[1].h, 200);
	assert.equal(layout.height, 400, '200+200');
});

test('vertical/uniform-cell: 統一セルサイズに収まる', () => {
	const sizes: ImageSize[] = [
		{ width: 200, height: 100 },
		{ width: 100, height: 200 },
	];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'vertical', fit: 'uniform-cell', gap: 0, padding: 0 }),
	);
	// セル: max(200,100)=200 x max(100,200)=200
	assert.equal(layout.width, 200);
	assert.equal(layout.height, 400, '200*2');
	// 各画像がセル内に収まること
	for (const cell of layout.cells) {
		assert.ok(cell.w <= 200, `w=${cell.w} <= 200`);
		assert.ok(cell.h <= 200, `h=${cell.h} <= 200`);
	}
});

test('vertical/original + align: start/center/end が反映される', () => {
	const sizes: ImageSize[] = [
		{ width: 100, height: 50 },
		{ width: 200, height: 50 },
	];
	const layoutStart = computeLayout(
		sizes,
		opts({ mode: 'vertical', fit: 'original', align: 'start', padding: 0 }),
	);
	assert.equal(layoutStart.cells[0].x, 0, 'start: x=0');

	const layoutCenter = computeLayout(
		sizes,
		opts({ mode: 'vertical', fit: 'original', align: 'center', padding: 0 }),
	);
	assert.equal(layoutCenter.cells[0].x, 50, 'center: x=50');

	const layoutEnd = computeLayout(
		sizes,
		opts({ mode: 'vertical', fit: 'original', align: 'end', padding: 0 }),
	);
	assert.equal(layoutEnd.cells[0].x, 100, 'end: x=100');
});

// ---------------------------------------------------------------------------
// computeLayout: 横結合 (horizontal)
// ---------------------------------------------------------------------------

test('horizontal/original: 合計幅＝各画像幅の合計、高さ＝最大高さ', () => {
	const sizes: ImageSize[] = [
		{ width: 100, height: 200 },
		{ width: 150, height: 300 },
	];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'horizontal', fit: 'original', gap: 0, padding: 0 }),
	);
	assert.equal(layout.width, 250, '100+150');
	assert.equal(layout.height, 300, 'max(200,300)');
});

test('horizontal/original + gap: 余白が反映される', () => {
	const sizes: ImageSize[] = [
		{ width: 100, height: 100 },
		{ width: 100, height: 100 },
	];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'horizontal', fit: 'original', gap: 20, padding: 0 }),
	);
	assert.equal(layout.width, 220, '100+100+20');
});

test('horizontal/fit-width: 高さが揃う', () => {
	const sizes: ImageSize[] = [
		{ width: 100, height: 100 },
		{ width: 200, height: 400 },
	];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'horizontal', fit: 'fit-width', gap: 0, padding: 0 }),
	);
	assert.equal(layout.height, 400 + 0, '高さ = max(100,400) + padding*2');
	// 1枚目: height 100→400, width 100→400
	assert.equal(layout.cells[0].h, 400);
	assert.equal(layout.cells[0].w, 400);
});

test('horizontal/uniform-cell: 統一セルサイズ', () => {
	const sizes: ImageSize[] = [
		{ width: 100, height: 100 },
		{ width: 200, height: 200 },
	];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'horizontal', fit: 'uniform-cell', gap: 0, padding: 0 }),
	);
	assert.equal(layout.width, 400, '200*2');
	assert.equal(layout.height, 200);
});

// ---------------------------------------------------------------------------
// computeLayout: グリッド (grid)
// ---------------------------------------------------------------------------

test('grid: 列数に応じた行数・セル配置', () => {
	const sizes: ImageSize[] = [
		{ width: 100, height: 100 },
		{ width: 100, height: 100 },
		{ width: 100, height: 100 },
		{ width: 100, height: 100 },
		{ width: 100, height: 100 },
	];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'grid', columns: 2, fit: 'uniform-cell', gap: 0, padding: 0 }),
	);
	assert.equal(layout.cells.length, 5);
	// 2列 × 3行
	assert.equal(layout.width, 200, '100*2');
	assert.equal(layout.height, 300, '100*3');
});

test('grid: gap と padding が反映される', () => {
	const sizes: ImageSize[] = [
		{ width: 100, height: 100 },
		{ width: 100, height: 100 },
		{ width: 100, height: 100 },
		{ width: 100, height: 100 },
	];
	const layout = computeLayout(
		sizes,
		opts({
			mode: 'grid',
			columns: 2,
			fit: 'uniform-cell',
			gap: 10,
			padding: 20,
		}),
	);
	// 2列2行: width = 2*100 + 1*10 + 2*20 = 250
	assert.equal(layout.width, 250);
	// height = 2*100 + 1*10 + 2*20 = 250
	assert.equal(layout.height, 250);
});

test('grid/original: 異なるサイズの画像を原寸配置', () => {
	const sizes: ImageSize[] = [
		{ width: 100, height: 50 },
		{ width: 200, height: 100 },
		{ width: 150, height: 75 },
		{ width: 50, height: 150 },
	];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'grid', columns: 2, fit: 'original', gap: 0, padding: 0 }),
	);
	assert.equal(layout.cells.length, 4);
	// 各セルの画像サイズは原寸維持
	assert.equal(layout.cells[0].w, 100);
	assert.equal(layout.cells[0].h, 50);
	assert.equal(layout.cells[1].w, 200);
	assert.equal(layout.cells[1].h, 100);
});

test('grid: 列数 > 画像数 の場合は画像数に制限される', () => {
	const sizes: ImageSize[] = [
		{ width: 100, height: 100 },
		{ width: 100, height: 100 },
	];
	const layout = computeLayout(
		sizes,
		opts({ mode: 'grid', columns: 5, fit: 'uniform-cell', gap: 0, padding: 0 }),
	);
	// 2画像しかないので2列×1行
	assert.equal(layout.width, 200);
	assert.equal(layout.height, 100);
});

// ---------------------------------------------------------------------------
// computeLayout: 1枚のみ
// ---------------------------------------------------------------------------

test('1枚のみでも正しくレイアウトされる', () => {
	const sizes: ImageSize[] = [{ width: 300, height: 200 }];
	for (const mode of ['vertical', 'horizontal', 'grid'] as const) {
		const layout = computeLayout(
			sizes,
			opts({ mode, gap: 0, padding: 0, fit: 'original' }),
		);
		assert.equal(layout.cells.length, 1, `${mode}: 1セル`);
		assert.equal(layout.cells[0].w, 300, `${mode}: 幅`);
		assert.equal(layout.cells[0].h, 200, `${mode}: 高さ`);
	}
});

// ---------------------------------------------------------------------------
// プレビュー縮小（#738）
// ---------------------------------------------------------------------------

test('computePreviewScale: 上限以下は等倍、上限ちょうども等倍', () => {
	assert.equal(computePreviewScale(120, 170), 1);
	assert.equal(computePreviewScale(2000, 1000, 2_000_000), 1);
});

test('computePreviewScale: 上限を超えると画素数が上限になる倍率を返す', () => {
	// スマホ写真4枚の縦結合（4000×12000 = 4800万画素）
	const scale = computePreviewScale(4000, 12000, 2_000_000);
	assert.ok(scale > 0 && scale < 1);
	const pixels = Math.floor(4000 * scale) * Math.floor(12000 * scale);
	assert.ok(pixels <= 2_000_000, `縮小後 ${pixels} 画素`);
	assert.ok(pixels >= 2_000_000 * 0.99, `縮小しすぎない ${pixels} 画素`);
});

test('computePreviewScale: 幅・高さ・上限が0以下なら等倍（縮小しない）', () => {
	assert.equal(computePreviewScale(0, 100), 1);
	assert.equal(computePreviewScale(100, 0), 1);
	assert.equal(computePreviewScale(-1, 100), 1);
	assert.equal(computePreviewScale(5000, 5000, 0), 1);
});

test('PREVIEW_MAX_PIXELS は既定値として使われる', () => {
	assert.equal(
		computePreviewScale(4000, 3000),
		Math.sqrt(PREVIEW_MAX_PIXELS / (4000 * 3000)),
	);
});

test('scaleLayout: 倍率1以上・不正な倍率は元のレイアウトをそのまま返す', () => {
	const layout = computeLayout(
		[
			{ width: 120, height: 80 },
			{ width: 80, height: 60 },
		],
		opts(),
	);
	assert.equal(scaleLayout(layout, 1), layout);
	assert.equal(scaleLayout(layout, 2), layout);
	assert.equal(scaleLayout(layout, 0), layout);
	assert.equal(scaleLayout(layout, Number.NaN), layout);
});

test('scaleLayout: キャンバスとセルを同じ倍率で縮め、隣接セルに隙間・重なりを作らない', () => {
	// 縦結合・余白0・間隔0: セルは上下に隙間なく接する
	const layout = computeLayout(
		[
			{ width: 4000, height: 3000 },
			{ width: 4000, height: 3000 },
			{ width: 4000, height: 3000 },
		],
		opts({ gap: 0, padding: 0 }),
	);
	const scale = computePreviewScale(layout.width, layout.height, 2_000_000);
	const scaled = scaleLayout(layout, scale);
	assert.equal(scaled.width, Math.floor(4000 * scale));
	assert.equal(scaled.height, Math.floor(9000 * scale));
	assert.ok(
		scaled.width * scaled.height <= 2_000_000,
		'画素数の上限を超えない',
	);
	assert.equal(scaled.cells.length, 3);
	assert.equal(scaled.cells[0].y, 0);
	for (let i = 1; i < scaled.cells.length; i++) {
		const prev = scaled.cells[i - 1];
		assert.equal(scaled.cells[i].y, prev.y + prev.h, `${i}枚目は直前と接する`);
	}
	const last = scaled.cells[2];
	assert.equal(last.y + last.h, scaled.height, '最後のセルは下端まで届く');
	for (const c of scaled.cells) {
		assert.equal(c.x, 0);
		assert.equal(c.w, scaled.width);
	}
});

test('scaleLayout: 丸めで上限を超えやすいサイズ（2000×3000）でも画素数の上限を超えない', () => {
	// 縦結合 2000×1500 ×2。切り上げ方向の丸めだと 2000460 画素になっていた
	const layout = computeLayout(
		[
			{ width: 2000, height: 1500 },
			{ width: 2000, height: 1500 },
		],
		opts({ gap: 0, padding: 0 }),
	);
	const scaled = scaleLayout(
		layout,
		computePreviewScale(layout.width, layout.height, 2_000_000),
	);
	assert.ok(scaled.width * scaled.height <= 2_000_000);
	for (const c of scaled.cells) {
		assert.ok(c.x + c.w <= scaled.width, 'セルはキャンバスの右端を超えない');
		assert.ok(c.y + c.h <= scaled.height, 'セルはキャンバスの下端を超えない');
	}
	assert.equal(scaled.cells[1].y + scaled.cells[1].h, scaled.height);
});

test('scaleLayout: 極端に小さくなるセルも幅・高さ1px以上を保つ', () => {
	const layout = {
		width: 10000,
		height: 10000,
		cells: [{ x: 0, y: 0, w: 1, h: 1 }],
	};
	const scaled = scaleLayout(layout, 0.01);
	assert.equal(scaled.width, 100);
	assert.equal(scaled.height, 100);
	assert.deepEqual(scaled.cells[0], { x: 0, y: 0, w: 1, h: 1 });
});

test('computePreviewSourceSize: 小さい画像は縮小不要（null）', () => {
	assert.equal(computePreviewSourceSize(1200, 900), null);
	assert.equal(computePreviewSourceSize(2000, 1000, 2_000_000), null);
});

test('computePreviewSourceSize: 大きい画像は縦横比を保って上限以下に縮める', () => {
	const size = computePreviewSourceSize(4000, 3000, 2_000_000);
	assert.ok(size);
	assert.ok(size.width * size.height <= 2_000_000);
	assert.ok(Math.abs(size.width / size.height - 4 / 3) < 0.01);
	assert.ok(size.width >= 1600, `幅 ${size.width}`);
});

test('assertCanvasWithinLimit: 上限ちょうどは通り、超えると日本語メッセージで例外', () => {
	assert.doesNotThrow(() =>
		assertCanvasWithinLimit({
			width: MAX_CANVAS_DIMENSION,
			height: MAX_CANVAS_DIMENSION,
			cells: [],
		}),
	);
	assert.throws(
		() =>
			assertCanvasWithinLimit({
				width: MAX_CANVAS_DIMENSION + 1,
				height: 10,
				cells: [],
			}),
		/上限（16384px）を超えています/,
	);
	assert.throws(
		() =>
			assertCanvasWithinLimit({
				width: 10,
				height: MAX_CANVAS_DIMENSION + 1,
				cells: [],
			}),
		/上限/,
	);
});

// ---------------------------------------------------------------------------
// extractPastedImages / isTextEntryTarget（#790）
// ---------------------------------------------------------------------------

function fakeFile(name: string, type: string): File {
	return new File(['x'], name, { type });
}

function fakeItem(kind: string, type: string, file: File | null) {
	return { kind, type, getAsFile: () => file };
}

test('extractPastedImages: データがなければ空配列', () => {
	assert.deepEqual(extractPastedImages(null), []);
	assert.deepEqual(extractPastedImages(undefined), []);
	assert.deepEqual(extractPastedImages({}), []);
	assert.deepEqual(extractPastedImages({ files: [], items: [] }), []);
});

test('extractPastedImages: files の画像を順序どおりすべて返し、非画像は除く', () => {
	const a = fakeFile('a.png', 'image/png');
	const doc = fakeFile('memo.txt', 'text/plain');
	const b = fakeFile('b.jpg', 'image/jpeg');
	assert.deepEqual(extractPastedImages({ files: [a, doc, b] }), [a, b]);
});

test('extractPastedImages: files に画像があるときは items を重ねて数えない', () => {
	const a = fakeFile('image.png', 'image/png');
	const result = extractPastedImages({
		files: [a],
		items: [fakeItem('file', 'image/png', a)],
	});
	assert.deepEqual(result, [a]);
});

test('extractPastedImages: files が空なら items の画像ファイルを使う', () => {
	const a = fakeFile('image.png', 'image/png');
	const result = extractPastedImages({
		files: [],
		items: [
			fakeItem('string', 'text/plain', null),
			fakeItem('string', 'image/png', null),
			fakeItem('file', 'application/pdf', fakeFile('x.pdf', 'application/pdf')),
			fakeItem('file', 'image/png', a),
			fakeItem('file', 'image/png', null),
		],
	});
	assert.deepEqual(result, [a]);
});

test('extractPastedImages: 文字だけの貼り付けは空配列（既定の貼り付けを邪魔しない）', () => {
	const result = extractPastedImages({
		files: [],
		items: [fakeItem('string', 'text/plain', null)],
	});
	assert.deepEqual(result, []);
});

test('extractPastedImages: 非対応の画像形式も返す（検証は呼び出し側で行いエラー表示する）', () => {
	const bmp = fakeFile('a.bmp', 'image/bmp');
	assert.deepEqual(extractPastedImages({ files: [bmp] }), [bmp]);
	assert.equal(validateImageFile(bmp).ok, false);
});

test('isTextEntryTarget: 文字入力欄だけ true', () => {
	assert.equal(isTextEntryTarget({ tagName: 'TEXTAREA' }), true);
	assert.equal(isTextEntryTarget({ tagName: 'INPUT', type: 'text' }), true);
	assert.equal(isTextEntryTarget({ tagName: 'input', type: 'NUMBER' }), true);
	assert.equal(isTextEntryTarget({ tagName: 'INPUT' }), true);
	assert.equal(
		isTextEntryTarget({ tagName: 'DIV', isContentEditable: true }),
		true,
	);
});

test('isTextEntryTarget: ボタン・スライダー・色・ファイル選択などは false', () => {
	assert.equal(isTextEntryTarget(null), false);
	assert.equal(isTextEntryTarget(undefined), false);
	assert.equal(isTextEntryTarget({}), false);
	assert.equal(isTextEntryTarget({ tagName: 'BUTTON' }), false);
	assert.equal(isTextEntryTarget({ tagName: 'BODY' }), false);
	for (const type of ['range', 'color', 'file', 'checkbox', 'radio']) {
		assert.equal(isTextEntryTarget({ tagName: 'INPUT', type }), false);
	}
});

// ---------------------------------------------------------------------------
// 数値欄での貼り付け（#855）
// ---------------------------------------------------------------------------

function pasteData(text: string | null) {
	return {
		files: [fakeFile('shot.png', 'image/png')],
		getData: (format: string) =>
			format === 'text/plain' && text !== null ? text : '',
	};
}

test('hasPastedText: text/plain が空でなければ true', () => {
	assert.equal(hasPastedText(pasteData('A1')), true);
	assert.equal(hasPastedText(pasteData('')), false);
	assert.equal(hasPastedText(pasteData(null)), false);
	assert.equal(hasPastedText(null), false);
	assert.equal(hasPastedText({}), false);
	assert.equal(
		hasPastedText({
			getData: () => {
				throw new Error('読めない');
			},
		}),
		false,
	);
});

test('shouldLeavePasteToTarget: 入力欄でも、文字のない貼り付けは画像として受ける', () => {
	const number = { tagName: 'INPUT', type: 'number' };
	assert.equal(shouldLeavePasteToTarget(number, pasteData(null)), false);
	assert.equal(shouldLeavePasteToTarget(number, pasteData('')), false);
	assert.equal(
		shouldLeavePasteToTarget({ tagName: 'TEXTAREA' }, pasteData(null)),
		false,
	);
});

test('shouldLeavePasteToTarget: 入力欄への文字を含む貼り付けと contenteditable は既定の動作に任せる', () => {
	assert.equal(
		shouldLeavePasteToTarget(
			{ tagName: 'INPUT', type: 'number' },
			pasteData('12'),
		),
		true,
	);
	assert.equal(
		shouldLeavePasteToTarget({ tagName: 'TEXTAREA' }, pasteData('A1')),
		true,
	);
	assert.equal(
		shouldLeavePasteToTarget(
			{ tagName: 'DIV', isContentEditable: true },
			pasteData(null),
		),
		true,
	);
});

test('shouldLeavePasteToTarget: 入力欄以外は文字があっても任せない（画像として受ける）', () => {
	assert.equal(
		shouldLeavePasteToTarget({ tagName: 'BODY' }, pasteData('A1')),
		false,
	);
	assert.equal(
		shouldLeavePasteToTarget({ tagName: 'BUTTON' }, pasteData('A1')),
		false,
	);
	assert.equal(shouldLeavePasteToTarget(null, pasteData('A1')), false);
});

// ---------------------------------------------------------------------------
// サイズ方針: 小さい画像にそろえる（fit-min）・切り抜いてそろえる（cover）・グリッドのゆがみ（#855）
// ---------------------------------------------------------------------------

const RED_SIZE: ImageSize = { width: 120, height: 80 };
const BLUE_SIZE: ImageSize = { width: 80, height: 60 };

/** セルの縦横比が元画像（切り抜き後）の縦横比と同じ（丸めの1px以内）= ゆがんでいない */
function assertNotDistorted(
	size: ImageSize,
	cell: { w: number; h: number; crop?: { w: number; h: number } },
	label: string,
) {
	const srcW = size.width * (cell.crop?.w ?? 1);
	const srcH = size.height * (cell.crop?.h ?? 1);
	const expectedH = (cell.w / srcW) * srcH;
	const expectedW = (cell.h / srcH) * srcW;
	assert.ok(
		Math.abs(cell.h - expectedH) <= 1 || Math.abs(cell.w - expectedW) <= 1,
		`${label}: ${srcW}x${srcH} を ${cell.w}x${cell.h} に描いていてゆがんでいる`,
	);
}

test('vertical/fit-min: 全画像が最小幅に縮小され、拡大される画像はない', () => {
	const layout = computeLayout(
		[RED_SIZE, BLUE_SIZE],
		opts({ mode: 'vertical', fit: 'fit-min', gap: 10, padding: 5 }),
	);
	// 赤 120x80 → 80x53、青は 80x60 のまま
	assert.deepEqual(layout.cells, [
		{ x: 5, y: 5, w: 80, h: 53 },
		{ x: 5, y: 68, w: 80, h: 60 },
	]);
	assert.equal(layout.width, 90);
	assert.equal(layout.height, 5 + 53 + 10 + 60 + 5);
});

test('horizontal/fit-min: 全画像が最小高さに縮小される', () => {
	const layout = computeLayout(
		[RED_SIZE, BLUE_SIZE],
		opts({ mode: 'horizontal', fit: 'fit-min', gap: 0, padding: 0 }),
	);
	// 赤 120x80 → 90x60、青は 80x60 のまま
	assert.deepEqual(layout.cells, [
		{ x: 0, y: 0, w: 90, h: 60 },
		{ x: 90, y: 0, w: 80, h: 60 },
	]);
	assert.equal(layout.width, 170);
	assert.equal(layout.height, 60);
});

test('grid/fit-min: 列幅は最小幅、行の高さはその行で最も高い画像', () => {
	const tall: ImageSize = { width: 80, height: 200 };
	const layout = computeLayout(
		[RED_SIZE, BLUE_SIZE, tall],
		opts({
			mode: 'grid',
			columns: 2,
			fit: 'fit-min',
			gap: 4,
			padding: 0,
			align: 'start',
		}),
	);
	assert.deepEqual(layout.cells, [
		{ x: 0, y: 0, w: 80, h: 53 },
		{ x: 84, y: 0, w: 80, h: 60 },
		{ x: 0, y: 64, w: 80, h: 200 },
	]);
	assert.equal(layout.width, 164);
	assert.equal(layout.height, 60 + 4 + 200);
});

test('fit-min: どのモードでも元より大きく描かれる画像はない', () => {
	const sizes: ImageSize[] = [
		{ width: 300, height: 100 },
		{ width: 90, height: 400 },
		{ width: 200, height: 200 },
	];
	for (const mode of ['vertical', 'horizontal', 'grid'] as const) {
		const layout = computeLayout(
			sizes,
			opts({ mode, columns: 2, fit: 'fit-min' }),
		);
		layout.cells.forEach((cell, i) => {
			assert.ok(cell.w <= sizes[i].width, `${mode} ${i}: 幅が拡大された`);
			assert.ok(cell.h <= sizes[i].height, `${mode} ${i}: 高さが拡大された`);
			assertNotDistorted(sizes[i], cell, `${mode} ${i}`);
		});
	}
});

test('grid/fit-width: 縦横比の違う画像が混ざってもゆがまない（#855 回帰）', () => {
	// 修正前は青(80x60)を幅120へ拡大した 120x90 が、セル高さ80に切り詰められ 120x80 で描かれていた
	const layout = computeLayout(
		[RED_SIZE, BLUE_SIZE],
		opts({
			mode: 'grid',
			columns: 2,
			fit: 'fit-width',
			gap: 0,
			padding: 0,
			align: 'center',
		}),
	);
	assert.deepEqual(layout.cells, [
		{ x: 0, y: 5, w: 120, h: 80 },
		{ x: 120, y: 0, w: 120, h: 90 },
	]);
	assert.equal(layout.width, 240);
	assert.equal(layout.height, 90);
	assertNotDistorted(RED_SIZE, layout.cells[0], '赤');
	assertNotDistorted(BLUE_SIZE, layout.cells[1], '青');
});

test('grid/fit-width: 同じ大きさの画像だけなら出力サイズは従来どおり（行×セル）', () => {
	const sizes: ImageSize[] = new Array(5).fill({ width: 100, height: 60 });
	const layout = computeLayout(
		sizes,
		opts({ mode: 'grid', columns: 2, fit: 'fit-width', gap: 10, padding: 20 }),
	);
	assert.equal(layout.width, 2 * 100 + 10 + 40);
	assert.equal(layout.height, 3 * 60 + 2 * 10 + 40);
	assert.deepEqual(layout.cells[4], { x: 20, y: 160, w: 100, h: 60 });
});

test('grid/fit-width: 行ごとの高さが違っても、次の行は前の行の高さの分だけ下がる', () => {
	const sizes: ImageSize[] = [
		{ width: 100, height: 50 },
		{ width: 100, height: 150 },
		{ width: 100, height: 30 },
	];
	const layout = computeLayout(
		sizes,
		opts({
			mode: 'grid',
			columns: 2,
			fit: 'fit-width',
			gap: 0,
			padding: 0,
			align: 'end',
		}),
	);
	assert.deepEqual(layout.cells, [
		{ x: 0, y: 100, w: 100, h: 50 },
		{ x: 100, y: 0, w: 100, h: 150 },
		{ x: 0, y: 150, w: 100, h: 30 },
	]);
	assert.equal(layout.height, 180);
});

test('computeCoverCrop: はみ出す側だけを切り、位置は align に従う', () => {
	// 120x80 を 80x60 のセルへ: 0.75倍で 90x60 → 横を 80/90 だけ残す
	const center = computeCoverCrop(RED_SIZE, 80, 60, 'center');
	assert.ok(Math.abs(center.w - 80 / 90) < 1e-9);
	assert.equal(center.h, 1);
	assert.ok(Math.abs(center.x - (1 - 80 / 90) / 2) < 1e-9);
	assert.equal(center.y, 0);

	assert.equal(computeCoverCrop(RED_SIZE, 80, 60, 'start').x, 0);
	const end = computeCoverCrop(RED_SIZE, 80, 60, 'end');
	assert.ok(Math.abs(end.x + end.w - 1) < 1e-9);

	// 縦長を横長のセルへ: 縦を切る
	const tall = computeCoverCrop({ width: 100, height: 400 }, 100, 100, 'end');
	assert.equal(tall.w, 1);
	assert.equal(tall.h, 0.25);
	assert.equal(tall.y, 0.75);
});

test('computeCoverCrop: 同じ縦横比・不正なサイズは切り抜きなし（全体）', () => {
	const full = { x: 0, y: 0, w: 1, h: 1 };
	assert.deepEqual(computeCoverCrop(BLUE_SIZE, 80, 60, 'center'), full);
	assert.deepEqual(computeCoverCrop(BLUE_SIZE, 40, 30, 'end'), full);
	assert.deepEqual(
		computeCoverCrop({ width: 0, height: 10 }, 10, 10, 'center'),
		full,
	);
	assert.deepEqual(computeCoverCrop(BLUE_SIZE, 0, 10, 'center'), full);
});

test('cover: 全セルが最小幅×最小高さで、余白なく並び、ゆがまない', () => {
	const sizes: ImageSize[] = [RED_SIZE, BLUE_SIZE, { width: 100, height: 300 }];
	const cases = [
		{ mode: 'vertical', width: 80, height: 180 },
		{ mode: 'horizontal', width: 240, height: 60 },
		{ mode: 'grid', width: 160, height: 120 },
	] as const;
	for (const c of cases) {
		const layout = computeLayout(
			sizes,
			opts({ mode: c.mode, columns: 2, fit: 'cover', gap: 0, padding: 0 }),
		);
		assert.equal(layout.width, c.width, `${c.mode} 幅`);
		assert.equal(layout.height, c.height, `${c.mode} 高さ`);
		layout.cells.forEach((cell, i) => {
			assert.equal(cell.w, 80, `${c.mode} ${i} セル幅`);
			assert.equal(cell.h, 60, `${c.mode} ${i} セル高さ`);
			assert.ok(cell.crop, `${c.mode} ${i} 切り抜きあり`);
			assertNotDistorted(sizes[i], cell, `${c.mode} ${i}`);
		});
	}
});

test('cover: gap と padding が反映され、グリッドのセル位置が正しい', () => {
	const layout = computeLayout(
		[RED_SIZE, BLUE_SIZE, RED_SIZE],
		opts({ mode: 'grid', columns: 2, fit: 'cover', gap: 10, padding: 20 }),
	);
	assert.equal(layout.width, 2 * 80 + 10 + 40);
	assert.equal(layout.height, 2 * 60 + 10 + 40);
	assert.deepEqual(
		layout.cells.map((c) => [c.x, c.y]),
		[
			[20, 20],
			[110, 20],
			[20, 90],
		],
	);
});

test('cover 以外の方針のセルには切り抜きが付かない', () => {
	for (const fit of [
		'original',
		'fit-width',
		'fit-min',
		'uniform-cell',
	] as const) {
		for (const mode of ['vertical', 'horizontal', 'grid'] as const) {
			const layout = computeLayout([RED_SIZE, BLUE_SIZE], opts({ mode, fit }));
			for (const cell of layout.cells) {
				assert.equal(cell.crop, undefined, `${mode}/${fit}`);
			}
		}
	}
});

test('scaleLayout: 切り抜き（割合）は縮小しても同じ値を引き継ぐ', () => {
	const layout = computeLayout(
		[
			{ width: 4000, height: 3000 },
			{ width: 3000, height: 3000 },
		],
		opts({ mode: 'vertical', fit: 'cover', gap: 0, padding: 0 }),
	);
	const scaled = scaleLayout(layout, 0.25);
	assert.equal(scaled.width, 750);
	assert.deepEqual(scaled.cells[0].crop, layout.cells[0].crop);
	assert.deepEqual(scaled.cells[1].crop, layout.cells[1].crop);
	assert.equal(scaled.cells[0].crop?.w, 0.75);
});

test('1枚だけなら fit-min・cover とも原寸で切り抜きなし', () => {
	for (const fit of ['fit-min', 'cover'] as const) {
		for (const mode of ['vertical', 'horizontal', 'grid'] as const) {
			const layout = computeLayout([RED_SIZE], opts({ mode, fit }));
			assert.equal(layout.width, 120, `${mode}/${fit}`);
			assert.equal(layout.height, 80, `${mode}/${fit}`);
			const { crop, ...box } = layout.cells[0];
			assert.deepEqual(box, { x: 0, y: 0, w: 120, h: 80 });
			if (crop) assert.deepEqual(crop, { x: 0, y: 0, w: 1, h: 1 });
		}
	}
});
