// 実行方法: npm run test:unit（Node 22 の型ストリッピングで .ts を直接実行）
// 単体実行: node --test tests/unit/image-to-pdf.test.ts
//
// 画像→PDF変換（形式判定・上限・レイアウト計算・EXIF Orientation の変換行列・
// 生成PDFのページ数とページサイズ・設定の復元検証）を検証する。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import {
	buildImagePdf,
	checkBatch,
	checkImageFile,
	computePageLayout,
	DEFAULT_IMAGE_TO_PDF_SETTINGS,
	detectImageMime,
	HEIC_MESSAGE,
	type ImageToPdfSettings,
	isHeicLike,
	MAX_FILE_SIZE_BYTES,
	MAX_FILES,
	MAX_PAGE_EDGE_PT,
	MAX_TOTAL_INPUT_BYTES,
	mmToPt,
	orientationMatrix,
	orientedSize,
	outputFileName,
	readJpegOrientation,
	sanitizeImageToPdfSettings,
	TOO_LARGE_MESSAGE,
	TOO_MANY_FILES_MESSAGE,
	TOTAL_SIZE_EXCEEDED_MESSAGE,
	UNSUPPORTED_TYPE_MESSAGE,
} from '../../src/lib/tools/image-to-pdf.ts';
import {
	cleanJpeg,
	EXTRA_MARKERS,
	findInPdf,
	fromFrameHeader,
	imageStreams,
	jpegWithExtras,
	jpegWithoutImageData,
	KEPT_MARKERS,
	pageContents,
} from '../fixtures/jpeg-extras.ts';

/**
 * EXIF Orientation 2〜8 を canvas で表示するときの変換（照合用の基準）。
 * orientationMatrix（PDF の変換行列）が同じ見た目になるかを比べるために使う。
 */
const ORIENTATION_TRANSFORMS: Record<
	number,
	(
		ctx: CanvasRenderingContext2D,
		w: number,
		h: number,
	) => { cw: number; ch: number }
> = {
	2: (ctx, w, h) => {
		ctx.transform(-1, 0, 0, 1, w, 0);
		return { cw: w, ch: h };
	},
	3: (ctx, w, h) => {
		ctx.transform(-1, 0, 0, -1, w, h);
		return { cw: w, ch: h };
	},
	4: (ctx, w, h) => {
		ctx.transform(1, 0, 0, -1, 0, h);
		return { cw: w, ch: h };
	},
	5: (ctx, w, h) => {
		ctx.transform(0, 1, 1, 0, 0, 0);
		return { cw: h, ch: w };
	},
	6: (ctx, w, h) => {
		ctx.transform(0, 1, -1, 0, h, 0);
		return { cw: h, ch: w };
	},
	7: (ctx, w, h) => {
		ctx.transform(0, -1, -1, 0, h, w);
		return { cw: h, ch: w };
	},
	8: (ctx, w, h) => {
		ctx.transform(0, -1, 1, 0, 0, w);
		return { cw: h, ch: w };
	},
};

const FIXTURES = path.join(process.cwd(), 'tests', 'e2e', 'fixtures');
const read = (name: string) =>
	new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));

const A4: [number, number] = [mmToPt(210), mmToPt(297)];
const near = (actual: number, expected: number, msg?: string) =>
	assert.ok(
		Math.abs(actual - expected) < 1e-6,
		`${msg ?? ''} expected ${expected}, got ${actual}`,
	);

const settings = (
	patch: Partial<ImageToPdfSettings> = {},
): ImageToPdfSettings => ({ ...DEFAULT_IMAGE_TO_PDF_SETTINGS, ...patch });

// ---------------------------------------------------------------------------
// 形式判定・上限
// ---------------------------------------------------------------------------

test('detectImageMime: JPEG / PNG / WebP を先頭バイトで判定する', () => {
	assert.equal(detectImageMime(read('convert-exif.jpg')), 'image/jpeg');
	assert.equal(detectImageMime(read('sample-400x300.png')), 'image/png');
	assert.equal(detectImageMime(read('convert-sample.webp')), 'image/webp');
});

test('detectImageMime: PDF・HEIC・AVIF・短すぎる入力は対象外（null）', () => {
	assert.equal(detectImageMime(read('sample-3pages.pdf')), null);
	assert.equal(detectImageMime(read('convert-sample.heic')), null);
	assert.equal(detectImageMime(read('convert-sample.avif')), null);
	assert.equal(detectImageMime(new Uint8Array([0xff, 0xd8])), null);
	assert.equal(detectImageMime(new Uint8Array([])), null);
	// FF D8 の次が FF でないものは JPEG としない
	assert.equal(detectImageMime(new Uint8Array([0xff, 0xd8, 0x00, 0x00])), null);
});

test('isHeicLike: HEIC は true、AVIF・JPEG は false', () => {
	assert.equal(isHeicLike(read('convert-sample.heic')), true);
	assert.equal(isHeicLike(read('convert-sample.avif')), false);
	assert.equal(isHeicLike(read('convert-exif.jpg')), false);
});

test('checkImageFile: HEIC は専用の案内、その他の対象外は共通メッセージ', () => {
	assert.deepEqual(checkImageFile(100, read('convert-sample.heic')), {
		ok: false,
		message: HEIC_MESSAGE,
	});
	assert.deepEqual(checkImageFile(100, read('sample-3pages.pdf')), {
		ok: false,
		message: UNSUPPORTED_TYPE_MESSAGE,
	});
});

test('checkImageFile: 50MBちょうどは可、1バイト超えは不可', () => {
	const head = read('sample-400x300.png');
	assert.deepEqual(checkImageFile(MAX_FILE_SIZE_BYTES, head), {
		ok: true,
		mime: 'image/png',
	});
	assert.deepEqual(checkImageFile(MAX_FILE_SIZE_BYTES + 1, head), {
		ok: false,
		message: TOO_LARGE_MESSAGE,
	});
	assert.equal(MAX_FILE_SIZE_BYTES, 50 * 1024 * 1024);
});

test('checkBatch: 30枚・300MBちょうどは可、超えると不可', () => {
	assert.equal(MAX_FILES, 30);
	assert.equal(checkBatch(MAX_FILES, MAX_TOTAL_INPUT_BYTES), null);
	assert.equal(checkBatch(MAX_FILES + 1, 0), TOO_MANY_FILES_MESSAGE);
	assert.equal(
		checkBatch(1, MAX_TOTAL_INPUT_BYTES + 1),
		TOTAL_SIZE_EXCEEDED_MESSAGE,
	);
});

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------

test('sanitizeImageToPdfSettings: 不正値・欠落は既定値、正しい値は採用', () => {
	assert.deepEqual(
		sanitizeImageToPdfSettings(null),
		DEFAULT_IMAGE_TO_PDF_SETTINGS,
	);
	assert.deepEqual(
		sanitizeImageToPdfSettings({
			pageSize: 'b5',
			orientation: 'landscape',
			margin: 'normal',
		}),
		{ pageSize: 'b5', orientation: 'landscape', margin: 'normal' },
	);
	assert.deepEqual(
		sanitizeImageToPdfSettings({
			pageSize: 'B5',
			orientation: 1,
			margin: '__proto__',
		}),
		DEFAULT_IMAGE_TO_PDF_SETTINGS,
	);
	assert.deepEqual(
		sanitizeImageToPdfSettings(['a3']),
		DEFAULT_IMAGE_TO_PDF_SETTINGS,
	);
});

// ---------------------------------------------------------------------------
// レイアウト
// ---------------------------------------------------------------------------

test('computePageLayout: A4・自動・余白なしで縦長画像は縦向き、幅いっぱい・上下中央', () => {
	const l = computePageLayout(1000, 1000, settings());
	near(l.pageWidth, A4[0]);
	near(l.pageHeight, A4[1]);
	near(l.box.width, A4[0]);
	near(l.box.height, A4[0]);
	near(l.box.x, 0);
	near(l.box.y, (A4[1] - A4[0]) / 2);
});

test('computePageLayout: 自動は横長画像で横向き、正方形は縦向き', () => {
	const wide = computePageLayout(400, 300, settings());
	near(wide.pageWidth, A4[1]);
	near(wide.pageHeight, A4[0]);
	const square = computePageLayout(500, 500, settings());
	near(square.pageWidth, A4[0]);
});

test('computePageLayout: 縦・横の指定は画像の形に関係なく優先する', () => {
	const p = computePageLayout(400, 300, settings({ orientation: 'portrait' }));
	near(p.pageWidth, A4[0]);
	near(p.pageHeight, A4[1]);
	const l = computePageLayout(300, 400, settings({ orientation: 'landscape' }));
	near(l.pageWidth, A4[1]);
	near(l.pageHeight, A4[0]);
	// 横向きA4に縦長画像 → 高さいっぱい、左右中央
	near(l.box.height, A4[0]);
	near(l.box.width, (A4[0] * 300) / 400);
	near(l.box.x, (A4[1] - l.box.width) / 2);
	near(l.box.y, 0);
});

test('computePageLayout: 余白20mmの内側に収め、小さい画像も拡大して収める', () => {
	const m = mmToPt(20);
	const l = computePageLayout(10, 20, settings({ margin: 'normal' }));
	// 縦長・A4縦。幅基準 (A4w-2m)/10 と高さ基準 (A4h-2m)/20 の小さい方
	const scale = Math.min((A4[0] - 2 * m) / 10, (A4[1] - 2 * m) / 20);
	near(l.box.width, 10 * scale);
	near(l.box.height, 20 * scale);
	assert.ok(l.box.x >= m - 1e-6 && l.box.y >= m - 1e-6);
	assert.ok(l.box.x + l.box.width <= A4[0] - m + 1e-6);
	assert.ok(l.box.y + l.box.height <= A4[1] - m + 1e-6);
});

test('computePageLayout: 用紙サイズ（A3・B5・レター）のpt値', () => {
	const a3 = computePageLayout(1, 2, settings({ pageSize: 'a3' }));
	near(a3.pageWidth, mmToPt(297));
	near(a3.pageHeight, mmToPt(420));
	const b5 = computePageLayout(1, 2, settings({ pageSize: 'b5' }));
	near(b5.pageWidth, mmToPt(182));
	near(b5.pageHeight, mmToPt(257));
	const letter = computePageLayout(1, 2, settings({ pageSize: 'letter' }));
	near(letter.pageWidth, 612);
	near(letter.pageHeight, 792);
});

test('computePageLayout: 画像に合わせる＝96dpi換算＋余白、向き指定は無視', () => {
	const l = computePageLayout(
		400,
		300,
		settings({ pageSize: 'fit', margin: 'small', orientation: 'portrait' }),
	);
	const m = mmToPt(10);
	near(l.pageWidth, 300 + 2 * m);
	near(l.pageHeight, 225 + 2 * m);
	near(l.box.x, m);
	near(l.box.y, m);
	near(l.box.width, 300);
	near(l.box.height, 225);
});

test('computePageLayout: 画像に合わせるでページが14400ptを超える場合は全体を縮小する', () => {
	// 20000px × 0.75 = 15000pt > 14400pt
	const l = computePageLayout(20000, 100, settings({ pageSize: 'fit' }));
	near(l.pageWidth, MAX_PAGE_EDGE_PT);
	near(l.box.width, MAX_PAGE_EDGE_PT);
	near(l.box.height, 75 * (MAX_PAGE_EDGE_PT / 15000));
	// ちょうど上限（19200px）は縮小しない
	const edge = computePageLayout(19200, 100, settings({ pageSize: 'fit' }));
	near(edge.pageWidth, MAX_PAGE_EDGE_PT);
	near(edge.box.height, 75);
});

test('computePageLayout: 0・負・非有限の寸法はエラー', () => {
	for (const [w, h] of [
		[0, 10],
		[10, -1],
		[Number.NaN, 10],
		[10, Number.POSITIVE_INFINITY],
	]) {
		assert.throws(() => computePageLayout(w, h, settings()), /幅・高さ/);
	}
});

// ---------------------------------------------------------------------------
// EXIF Orientation
// ---------------------------------------------------------------------------

test('orientedSize: 5〜8 は縦横を入れ替える', () => {
	for (const o of [1, 2, 3, 4]) {
		assert.deepEqual(orientedSize(64, 48, o), { width: 64, height: 48 });
	}
	for (const o of [5, 6, 7, 8]) {
		assert.deepEqual(orientedSize(64, 48, o), { width: 48, height: 64 });
	}
});

/** 変換行列で単位正方形上の点 (u, v) を写す */
function apply(m: number[], u: number, v: number): [number, number] {
	return [m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]];
}

test('orientationMatrix: 保存画像の左上の画素が、各Orientationで見た目の正しい角に来る', () => {
	const box = { x: 10, y: 20, width: 100, height: 200 };
	// 保存画像の左上 = 単位正方形の (u, v) = (0, 1)
	const left = box.x;
	const right = box.x + box.width;
	const bottom = box.y;
	const top = box.y + box.height;
	const expected: Record<number, [number, number]> = {
		1: [left, top], // そのまま
		2: [right, top], // 左右反転
		3: [right, bottom], // 180°
		4: [left, bottom], // 上下反転
		5: [left, top], // 転置
		6: [right, top], // 右に90°
		7: [right, bottom], // 逆転置
		8: [left, bottom], // 左に90°
	};
	for (const [o, corner] of Object.entries(expected)) {
		const [x, y] = apply(orientationMatrix(Number(o), box), 0, 1);
		near(x, corner[0], `orientation ${o} x`);
		near(y, corner[1], `orientation ${o} y`);
	}
});

test('orientationMatrix: Orientation 6 は保存画像の上辺が見た目の右辺になり、box全体を覆う', () => {
	const box = { x: 0, y: 0, width: 48, height: 64 };
	const m = orientationMatrix(6, box);
	// 保存画像の右上 (1,1) → 見た目の右下
	assert.deepEqual(
		apply(m, 1, 1).map((n) => Math.round(n)),
		[48, 0],
	);
	// 保存画像の左下 (0,0) → 見た目の左上
	assert.deepEqual(
		apply(m, 0, 0).map((n) => Math.round(n)),
		[0, 64],
	);
	// 面積（行列式の絶対値）が box と一致
	near(Math.abs(m[0] * m[3] - m[1] * m[2]), 48 * 64);
});

test('orientationMatrix: 回転情報を画像に反映する既存の処理（exif.ts の canvas 変換）と同じ向きになる', () => {
	// canvas の transform(a,b,c,d,e,f) を記録する最小のスタブ
	const w = 64;
	const h = 48;
	for (let o = 2; o <= 8; o++) {
		let t = [1, 0, 0, 1, 0, 0];
		const ctx = {
			transform: (...args: number[]) => {
				t = args;
			},
		} as unknown as CanvasRenderingContext2D;
		const { cw, ch } = ORIENTATION_TRANSFORMS[o](ctx, w, h);
		const m = orientationMatrix(o, { x: 0, y: 0, width: 1, height: 1 });
		for (const [x, y] of [
			[0, 0],
			[w, 0],
			[0, h],
			[w, h],
			[16, 8],
		]) {
			// canvas（左上原点・y下向き）で表示位置を求めて正規化する
			const dx = (t[0] * x + t[2] * y + t[4]) / cw;
			const dy = (t[1] * x + t[3] * y + t[5]) / ch;
			// PDF（左下原点・y上向き）の単位正方形上の同じ画素
			const [px, py] = apply(m, x / w, 1 - y / h);
			near(px, dx, `orientation ${o} (${x},${y}) x`);
			near(py, 1 - dy, `orientation ${o} (${x},${y}) y`);
		}
	}
});

test('orientationMatrix: 範囲外の値は 1 と同じ', () => {
	const box = { x: 1, y: 2, width: 3, height: 4 };
	assert.deepEqual(orientationMatrix(9, box), orientationMatrix(1, box));
	assert.deepEqual(orientationMatrix(0, box), [3, 0, 0, 4, 1, 2]);
});

test('readJpegOrientation: EXIFのOrientationを返し、無い場合は1', () => {
	assert.equal(readJpegOrientation(read('image-to-pdf-orient6.jpg')), 6);
	assert.equal(readJpegOrientation(read('convert-exif.jpg')), 1);
	assert.equal(readJpegOrientation(new Uint8Array([0xff, 0xd8, 0xff])), 1);
});

// ---------------------------------------------------------------------------
// ファイル名
// ---------------------------------------------------------------------------

test('outputFileName: 1枚は元の名前.pdf、複数は images.pdf', () => {
	assert.equal(outputFileName(['領収書.jpg']), '領収書.pdf');
	assert.equal(outputFileName(['scan.v2.PNG']), 'scan.v2.pdf');
	assert.equal(outputFileName(['noext']), 'noext.pdf');
	assert.equal(outputFileName(['.jpg']), 'image.pdf');
	assert.equal(outputFileName(['a.jpg', 'b.png']), 'images.pdf');
	assert.equal(outputFileName([]), 'images.pdf');
});

// ---------------------------------------------------------------------------
// PDF生成
// ---------------------------------------------------------------------------

async function readPdfPages(bytes: Uint8Array) {
	const { PDFDocument } = await import('pdf-lib');
	const doc = await PDFDocument.load(bytes);
	return doc.getPages().map((p) => p.getSize());
}

test('buildImagePdf: 1画像1ページ、入力順、指定の用紙サイズで出力する', async () => {
	const progress: Array<[number, number]> = [];
	const bytes = await buildImagePdf(
		[
			{ name: 'a.png', bytes: read('sample-400x300.png'), mime: 'image/png' },
			{
				name: 'b.jpg',
				bytes: read('convert-exif.jpg'),
				mime: 'image/jpeg',
			},
			{
				name: 'c.png',
				bytes: read('merge-blue-80x60.png'),
				mime: 'image/png',
			},
		],
		settings({ pageSize: 'a4', orientation: 'portrait' }),
		(d, t) => progress.push([d, t]),
	);
	const pages = await readPdfPages(bytes);
	assert.equal(pages.length, 3);
	for (const p of pages) {
		near(p.width, A4[0]);
		near(p.height, A4[1]);
	}
	assert.deepEqual(progress, [
		[1, 3],
		[2, 3],
		[3, 3],
	]);
});

test('buildImagePdf: 画像に合わせると画像ごとにページサイズが変わる（入力順を保つ）', async () => {
	const bytes = await buildImagePdf(
		[
			{
				name: 'blue.png',
				bytes: read('merge-blue-80x60.png'),
				mime: 'image/png',
			},
			{
				name: 'red.png',
				bytes: read('merge-red-120x80.png'),
				mime: 'image/png',
			},
		],
		settings({ pageSize: 'fit', margin: 'none' }),
	);
	const pages = await readPdfPages(bytes);
	near(pages[0].width, 60);
	near(pages[0].height, 45);
	near(pages[1].width, 90);
	near(pages[1].height, 60);
});

test('buildImagePdf: EXIF Orientation=6 のJPEGは縦横を入れ替えたページになる', async () => {
	const bytes = await buildImagePdf(
		[
			{
				name: 'photo.jpg',
				bytes: read('image-to-pdf-orient6.jpg'),
				mime: 'image/jpeg',
			},
		],
		settings({ pageSize: 'fit' }),
	);
	const [page] = await readPdfPages(bytes);
	// 保存画素64×48 → 見た目48×64 → 36×48pt
	near(page.width, 36);
	near(page.height, 48);

	// 自動向きのA4でも、見た目が縦長なので縦向きになる
	const a4 = await buildImagePdf(
		[
			{
				name: 'photo.jpg',
				bytes: read('image-to-pdf-orient6.jpg'),
				mime: 'image/jpeg',
			},
		],
		settings({ pageSize: 'a4', orientation: 'auto' }),
	);
	const [a4Page] = await readPdfPages(a4);
	near(a4Page.width, A4[0]);
	near(a4Page.height, A4[1]);
});

test('buildImagePdf: JPEGは再圧縮せず、画像のデータをそのまま埋め込む', async () => {
	const base = read('image-to-pdf-orient6.jpg');
	const jpeg = jpegWithExtras(base, { colorSegments: true });
	const bytes = await buildImagePdf(
		[{ name: 'photo.jpg', bytes: jpeg, mime: 'image/jpeg' }],
		settings(),
	);
	const images = await imageStreams(bytes);
	assert.equal(images.length, 1);
	// 付帯情報を除いた JPEG と同じバイト列（画像のデータは入力のまま）に、
	// 色の再現に要る2つのセグメントだけが足されている
	const clean = cleanJpeg(base);
	assert.equal(images[0].length > clean.length, true);
	assert.deepEqual(images[0].subarray(0, 2), clean.subarray(0, 2));
	const tail = clean.subarray(2);
	assert.deepEqual(images[0].subarray(images[0].length - tail.length), tail);
	assert.deepEqual(await findInPdf(bytes, Object.values(KEPT_MARKERS)), [
		KEPT_MARKERS.icc,
	]);
	// フレーム情報から後ろは、元のファイルの同じ範囲と1バイトも違わない
	// （付帯情報を除く処理を通さずに、元のファイルと直接比べる）
	assert.deepEqual(
		Buffer.from(fromFrameHeader(images[0])),
		Buffer.from(fromFrameHeader(base)),
	);
});

test('buildImagePdf: 画像のデータまでたどれない JPEG は、ファイル名つきのエラーにして PDF を作らない', async () => {
	await assert.rejects(
		buildImagePdf(
			[
				{
					name: 'empty.jpg',
					bytes: jpegWithoutImageData(),
					mime: 'image/jpeg',
				},
			],
			settings(),
		),
		/empty\.jpg: 画像を読み込めませんでした/,
	);
});

test('buildImagePdf: 写真の付帯情報（EXIF・XMP・IPTC・コメント・画像の後ろのデータ）は、出力のどこにも入らない', async () => {
	const base = read('image-to-pdf-orient6.jpg');
	for (const pageSize of ['fit', 'a4'] as const) {
		const bytes = await buildImagePdf(
			[
				{
					name: 'photo.jpg',
					bytes: jpegWithExtras(base),
					mime: 'image/jpeg',
				},
			],
			settings({ pageSize }),
		);
		assert.deepEqual(await findInPdf(bytes, Object.values(EXTRA_MARKERS)), []);
		assert.deepEqual(await findInPdf(bytes, ['Exif', 'ns.adobe.com']), []);
		// 付帯情報のない JPEG を入れたときと、画像のストリームが同じ
		assert.deepEqual(await imageStreams(bytes), [cleanJpeg(base)]);
	}
});

test('buildImagePdf: 付帯情報を入れなくても、Orientation 1〜8 の向きは変わらない', async () => {
	const base = read('image-to-pdf-orient6.jpg');
	for (let orientation = 1; orientation <= 8; orientation++) {
		const bytes = await buildImagePdf(
			[
				{
					name: 'photo.jpg',
					bytes: jpegWithExtras(base, { orientation }),
					mime: 'image/jpeg',
				},
			],
			settings({ pageSize: 'fit', margin: 'none' }),
		);
		const [page] = await readPdfPages(bytes);
		// 保存画素は 64×48
		const size = orientedSize(64, 48, orientation);
		near(page.width, size.width * 0.75);
		near(page.height, size.height * 0.75);
		const matrix = orientationMatrix(orientation, {
			x: 0,
			y: 0,
			width: page.width,
			height: page.height,
		});
		assert.match(
			(await pageContents(bytes))[0],
			new RegExp(`^q\\n${matrix.join(' ')} cm\\n`),
			`orientation ${orientation}`,
		);
	}
});

/** 8bit RGB の PNG を組み立てる（フィルタ0・IDAT 1つ）。画素値が既知の入力を作るため */
function makeRgbPng(
	width: number,
	height: number,
	pixel: (x: number, y: number) => [number, number, number],
): Uint8Array {
	const raw = Buffer.alloc((width * 3 + 1) * height);
	for (let y = 0; y < height; y++) {
		const row = y * (width * 3 + 1);
		raw[row] = 0; // filter: None
		for (let x = 0; x < width; x++) {
			raw.set(pixel(x, y), row + 1 + x * 3);
		}
	}
	const chunk = (type: string, data: Buffer) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(zlib.crc32(body));
		return Buffer.concat([len, body, crc]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 2; // color type: RGB
	return new Uint8Array(
		Buffer.concat([
			Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
			chunk('IHDR', ihdr),
			chunk('IDAT', zlib.deflateSync(raw)),
			chunk('IEND', Buffer.alloc(0)),
		]),
	);
}

test('buildImagePdf: 8bitのPNGは画素値を変えずに（可逆圧縮で）埋め込む', async () => {
	const width = 7;
	const height = 5;
	const pixel = (x: number, y: number): [number, number, number] => [
		(x * 37 + y) % 256,
		(y * 53 + 1) % 256,
		(x * y * 11 + 200) % 256,
	];
	const bytes = await buildImagePdf(
		[
			{
				name: 'p.png',
				bytes: makeRgbPng(width, height, pixel),
				mime: 'image/png',
			},
		],
		settings(),
	);
	const { PDFDocument, PDFRawStream, PDFName } = await import('pdf-lib');
	const doc = await PDFDocument.load(bytes);
	const images = doc.context
		.enumerateIndirectObjects()
		.map(([, obj]) => obj)
		.filter(
			(obj) =>
				obj instanceof PDFRawStream &&
				obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'),
		) as import('pdf-lib').PDFRawStream[];
	assert.equal(images.length, 1);
	const dict = images[0].dict;
	assert.equal(dict.get(PDFName.of('Filter')), PDFName.of('FlateDecode'));
	assert.equal(
		(
			dict.get(PDFName.of('BitsPerComponent')) as import('pdf-lib').PDFNumber
		).asNumber(),
		8,
	);
	const decoded = zlib.inflateSync(images[0].contents);
	const expected = Buffer.alloc(width * height * 3);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			expected.set(pixel(x, y), (y * width + x) * 3);
		}
	}
	assert.deepEqual(new Uint8Array(decoded), new Uint8Array(expected));
});

test('buildImagePdf: 壊れた画像はファイル名付きの日本語エラー、空の入力もエラー', async () => {
	await assert.rejects(
		buildImagePdf(
			[
				{
					name: 'broken.png',
					bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
					mime: 'image/png',
				},
			],
			settings(),
		),
		/broken\.png: 画像を読み込めませんでした/,
	);
	await assert.rejects(buildImagePdf([], settings()), /画像を追加してください/);
});
