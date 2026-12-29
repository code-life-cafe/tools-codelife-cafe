// 実行方法: npm run test:unit（Node 22 の型ストリッピングで .ts を直接実行）
// 単体実行: node --test tests/unit/pdf.test.ts
//
// pdf-lib を用いた merge / split / 範囲パース / 暗号化検出のロジックを検証する。
// テスト用PDFは pdf-lib でその場生成し、暗号化PDFのみ事前生成フィクスチャ
// （tests/e2e/fixtures/encrypted.pdf、生成方法は tests/e2e/fixtures/README.md）を使う。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import {
	buildImagePdf,
	DEFAULT_IMAGE_TO_PDF_SETTINGS,
} from '../../src/lib/tools/image-to-pdf.ts';
import {
	hasPdfSignature,
	loadPdfInfo,
	MAX_MERGE_FILES,
	mergePdfs,
	parsePageRanges,
	singlePageRanges,
	splitFileName,
	splitPdf,
	validateMergeFileCount,
	validateTotalInputSize,
} from '../../src/lib/tools/pdf.ts';
import {
	cleanJpeg,
	EXTRA_MARKERS,
	findInPdf,
	imageStreams,
	jpegWithExtras,
	jpegWithoutImageData,
	KEPT_MARKERS,
	pageContents,
} from '../fixtures/jpeg-extras.ts';

const ENCRYPTED_PDF = path.join(
	process.cwd(),
	'tests',
	'e2e',
	'fixtures',
	'encrypted.pdf',
);

/** pdf-lib で nPages ページのPDFを生成する */
async function makePdf(nPages: number): Promise<Uint8Array> {
	const { PDFDocument } = await import('pdf-lib');
	const doc = await PDFDocument.create();
	for (let i = 0; i < nPages; i++) {
		const page = doc.addPage([200, 200]);
		page.drawText(`Page ${i + 1}`, { x: 20, y: 100 });
	}
	return doc.save();
}

/** 1x1 赤ピクセルの最小PNG（決定的バイト列） */
const TINY_PNG = Uint8Array.from(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
		'base64',
	),
);

async function pageCountOf(bytes: Uint8Array): Promise<number> {
	const { PDFDocument } = await import('pdf-lib');
	const doc = await PDFDocument.load(bytes);
	return doc.getPageCount();
}

// ---------------------------------------------------------------------------
// mergePdfs
// ---------------------------------------------------------------------------

test('mergePdfs: PDF 2つ + PNG 1つの結合結果のページ数が合計と一致する', async () => {
	const [a, b] = await Promise.all([makePdf(3), makePdf(5)]);
	const merged = await mergePdfs([
		{ kind: 'pdf', name: 'a.pdf', bytes: a },
		{ kind: 'pdf', name: 'b.pdf', bytes: b },
		{ kind: 'image', name: 'c.png', bytes: TINY_PNG, mime: 'image/png' },
	]);
	assert.ok(hasPdfSignature(merged), '%PDF- シグネチャで始まる');
	assert.equal(await pageCountOf(merged), 9);
});

test('mergePdfs: 入力を並べ替えた後も各PDF内のページ順を保って実バイト列へ反映する', async () => {
	const { PDFDocument } = await import('pdf-lib');
	const a = await PDFDocument.create();
	a.addPage([201, 301]);
	a.addPage([202, 302]);
	const b = await PDFDocument.create();
	b.addPage([401, 501]);
	b.addPage([402, 502]);
	const inputs = [
		{ kind: 'pdf' as const, name: 'a.pdf', bytes: await a.save() },
		{ kind: 'pdf' as const, name: 'b.pdf', bytes: await b.save() },
	];
	const original = await mergePdfs(inputs);
	const reordered = await mergePdfs([inputs[1], inputs[0]]);
	const originalDoc = await PDFDocument.load(original);
	const reorderedDoc = await PDFDocument.load(reordered);
	assert.deepEqual(
		originalDoc.getPages().map((page) => page.getSize()),
		[
			{ width: 201, height: 301 },
			{ width: 202, height: 302 },
			{ width: 401, height: 501 },
			{ width: 402, height: 502 },
		],
	);
	assert.deepEqual(
		reorderedDoc.getPages().map((page) => page.getSize()),
		[
			{ width: 401, height: 501 },
			{ width: 402, height: 502 },
			{ width: 201, height: 301 },
			{ width: 202, height: 302 },
		],
	);
});

test('mergePdfs: 進捗コールバックがファイルごとに呼ばれる', async () => {
	const a = await makePdf(1);
	const calls: Array<[number, number]> = [];
	await mergePdfs(
		[
			{ kind: 'pdf', name: 'a.pdf', bytes: a },
			{ kind: 'image', name: 'b.png', bytes: TINY_PNG, mime: 'image/png' },
		],
		(done, total) => calls.push([done, total]),
	);
	assert.deepEqual(calls, [
		[1, 2],
		[2, 2],
	]);
});

test('mergePdfs: 暗号化PDFを渡すとエラーになる', async () => {
	const bytes = new Uint8Array(fs.readFileSync(ENCRYPTED_PDF));
	await assert.rejects(mergePdfs([{ kind: 'pdf', name: 'enc.pdf', bytes }]));
});

// ---------------------------------------------------------------------------
// loadPdfInfo
// ---------------------------------------------------------------------------

test('loadPdfInfo: 通常PDFはページ数を返し encrypted: false', async () => {
	const bytes = await makePdf(4);
	assert.deepEqual(await loadPdfInfo(bytes), {
		pageCount: 4,
		encrypted: false,
	});
});

test('loadPdfInfo: 暗号化PDFは encrypted: true を返す', async () => {
	const bytes = new Uint8Array(fs.readFileSync(ENCRYPTED_PDF));
	assert.deepEqual(await loadPdfInfo(bytes), { pageCount: 0, encrypted: true });
});

// ---------------------------------------------------------------------------
// parsePageRanges
// ---------------------------------------------------------------------------

test('parsePageRanges: 正常系 1-3,5', () => {
	const result = parsePageRanges('1-3,5', 10);
	assert.ok(result.ok);
	assert.deepEqual(result.ranges, [[1, 2, 3], [5]]);
});

test('parsePageRanges: 開始のみ指定 8- は最終ページまで', () => {
	const result = parsePageRanges('8-', 10);
	assert.ok(result.ok);
	assert.deepEqual(result.ranges, [[8, 9, 10]]);
});

test('parsePageRanges: 全角数字・全角カンマ・空白を正規化する', () => {
	const result = parsePageRanges('１−３， 5　', 10);
	assert.ok(result.ok);
	assert.deepEqual(result.ranges, [[1, 2, 3], [5]]);
	assert.equal(result.normalizedInput, '1-3,5');
});

test('parsePageRanges: 順不同・重複も許容する', () => {
	const result = parsePageRanges('5,1-2,5', 10);
	assert.ok(result.ok);
	assert.deepEqual(result.ranges, [[5], [1, 2], [5]]);
});

test('parsePageRanges: 0 はエラー', () => {
	const result = parsePageRanges('0', 10);
	assert.ok(!result.ok);
	assert.equal(result.errors.length, 1);
	assert.equal(result.errors[0].token, '0');
	assert.match(result.errors[0].message, /1以上/);
});

test('parsePageRanges: ページ数超過はエラー（99-1000, 10ページ）', () => {
	const result = parsePageRanges('99-1000', 10);
	assert.ok(!result.ok);
	assert.match(result.errors[0].message, /全10ページ/);
});

test('parsePageRanges: 空文字はエラー', () => {
	const result = parsePageRanges('', 10);
	assert.ok(!result.ok);
	assert.equal(result.errors[0].index, 0);
});

test('parsePageRanges: 記号のみはエラー（位置つき）', () => {
	const result = parsePageRanges('1-3,abc', 10);
	assert.ok(!result.ok);
	assert.equal(result.errors.length, 1);
	assert.equal(result.errors[0].token, 'abc');
	assert.equal(result.errors[0].index, 4);
});

test('parsePageRanges: 終了 < 開始 はエラー', () => {
	const result = parsePageRanges('5-2', 10);
	assert.ok(!result.ok);
	assert.match(result.errors[0].message, /終了は開始以上/);
});

// ---------------------------------------------------------------------------
// splitPdf / singlePageRanges / splitFileName
// ---------------------------------------------------------------------------

test('splitPdf: 範囲ごとのページ数とファイル名が一致する', async () => {
	const bytes = await makePdf(5);
	const results = await splitPdf(
		bytes,
		[
			[1, 2],
			[4, 5],
		],
		'sample',
	);
	assert.equal(results.length, 2);
	assert.equal(results[0].fileName, 'sample_p1-2.pdf');
	assert.equal(results[1].fileName, 'sample_p4-5.pdf');
	assert.equal(await pageCountOf(results[0].bytes), 2);
	assert.equal(await pageCountOf(results[1].bytes), 2);
	assert.ok(hasPdfSignature(results[0].bytes));
});

test('splitPdf: 非連続ページの抽出は1ファイルにまとまる', async () => {
	const bytes = await makePdf(5);
	const results = await splitPdf(bytes, [[2, 4]], 'sample');
	assert.equal(results.length, 1);
	assert.equal(await pageCountOf(results[0].bytes), 2);
	assert.equal(results[0].fileName, 'sample_extract.pdf');
	assert.deepEqual(results[0].pageNumbers, [2, 4]);
});

test('splitPdf: 範囲外ページはエラー', async () => {
	const bytes = await makePdf(3);
	await assert.rejects(splitPdf(bytes, [[1, 4]]), /範囲外/);
});

test('splitPdf: 暗号化PDFはエラー', async () => {
	const bytes = new Uint8Array(fs.readFileSync(ENCRYPTED_PDF));
	await assert.rejects(splitPdf(bytes, [[1]]));
});

test('singlePageRanges: 全ページを1ページずつに展開する', () => {
	assert.deepEqual(singlePageRanges(3), [[1], [2], [3]]);
});

test('splitFileName: 単一ページは p{n}、連続範囲は p{start}-{end}', () => {
	assert.equal(splitFileName('doc', [7]), 'doc_p7.pdf');
	assert.equal(splitFileName('doc', [2, 3, 4]), 'doc_p2-4.pdf');
	assert.equal(splitFileName('doc', [1, 3]), 'doc_extract.pdf');
});

// ---------------------------------------------------------------------------
// バリデーション
// ---------------------------------------------------------------------------

test('validateMergeFileCount: 上限超過はエラー', () => {
	assert.ok(validateMergeFileCount(MAX_MERGE_FILES).ok);
	const result = validateMergeFileCount(MAX_MERGE_FILES + 1);
	assert.ok(!result.ok);
	assert.equal(result.reason, 'too-many-files');
});

test('validateTotalInputSize: 300MB超過はエラー', () => {
	assert.ok(validateTotalInputSize(300 * 1024 * 1024).ok);
	const result = validateTotalInputSize(300 * 1024 * 1024 + 1);
	assert.ok(!result.ok);
	assert.equal(result.reason, 'total-size-exceeded');
});

test('hasPdfSignature: %PDF- で始まらないバイト列は false', () => {
	assert.ok(!hasPdfSignature(new Uint8Array([0x50, 0x4b, 0x03, 0x04])));
	assert.ok(!hasPdfSignature(new Uint8Array([])));
});

test('parsePageRanges: 数字のあいだの空白は区切りとして読む（#1117）', () => {
	// 取り除くと「12」になり、エラーも出ずに別のページを処理してしまう
	const pair = parsePageRanges('1 2', 30);
	assert.ok(pair.ok);
	assert.deepEqual(pair.ranges, [[1], [2]]);
	assert.equal(pair.normalizedInput, '1,2');

	const mixed = parsePageRanges('1-2 4', 30);
	assert.ok(mixed.ok);
	assert.deepEqual(mixed.ranges, [[1, 2], [4]]);

	const three = parsePageRanges('1 3 5', 200);
	assert.ok(three.ok);
	assert.deepEqual(three.ranges, [[1], [3], [5]]);

	// 全角の空白・タブ・改行・全角の数字でも同じ
	for (const input of ['1　2', '1\t2', '1\n2', '１ ２', '1  2']) {
		const result = parsePageRanges(input, 30);
		assert.ok(result.ok, input);
		assert.deepEqual(result.ranges, [[1], [2]], input);
	}

	// 「1 0」は 10ページ目ではなく、1ページ目と 0（エラー）
	const zero = parsePageRanges('1 0', 30);
	assert.equal(zero.ok, false);
});

test('parsePageRanges: 記号の前後の空白は、これまでどおり無視する（#1117）', () => {
	const range = parsePageRanges('2 - 4', 10);
	assert.ok(range.ok);
	assert.deepEqual(range.ranges, [[2, 3, 4]]);

	const list = parsePageRanges(' 1 , 3 ', 10);
	assert.ok(list.ok);
	assert.deepEqual(list.ranges, [[1], [3]]);

	const open = parsePageRanges('8 -', 10);
	assert.ok(open.ok);
	assert.deepEqual(open.ranges, [[8, 9, 10]]);

	const both = parsePageRanges('1 - 2 4 -5', 10);
	assert.ok(both.ok);
	assert.deepEqual(both.ranges, [
		[1, 2],
		[4, 5],
	]);
});

// ---------------------------------------------------------------------------
// 写真（JPEG）のページ（#1123、#1124）
// ---------------------------------------------------------------------------

const ORIENT_JPEG = new Uint8Array(
	fs.readFileSync(
		path.join(process.cwd(), 'tests/e2e/fixtures/image-to-pdf-orient6.jpg'),
	),
);

test('mergePdfs: Orientation 1〜8 の JPEG は、/image-to-pdf/ と同じページの大きさ・向きで入る', async () => {
	for (let orientation = 1; orientation <= 8; orientation++) {
		const jpeg = jpegWithExtras(ORIENT_JPEG, { orientation });
		const merged = await mergePdfs([
			{ kind: 'image', name: 'photo.jpg', bytes: jpeg, mime: 'image/jpeg' },
		]);
		const reference = await buildImagePdf(
			[{ name: 'photo.jpg', bytes: jpeg, mime: 'image/jpeg' }],
			{ ...DEFAULT_IMAGE_TO_PDF_SETTINGS, pageSize: 'fit', margin: 'none' },
		);
		const page = (await PDFDocument.load(merged)).getPage(0).getSize();
		// 保存画素は 64×48（96dpi 換算で 48×36pt）。5〜8 は縦横が入れ替わる
		assert.deepEqual(
			page,
			orientation >= 5 ? { width: 36, height: 48 } : { width: 48, height: 36 },
			`orientation ${orientation}`,
		);
		assert.deepEqual(
			page,
			(await PDFDocument.load(reference)).getPage(0).getSize(),
		);
		assert.deepEqual(
			await pageContents(merged),
			await pageContents(reference),
			`orientation ${orientation}`,
		);
	}
});

test('mergePdfs: Orientation がない JPEG と PNG のページは、画素の大きさ・向きのまま', async () => {
	const merged = await mergePdfs([
		{
			kind: 'image',
			name: 'plain.jpg',
			bytes: jpegWithExtras(ORIENT_JPEG, { orientation: null }),
			mime: 'image/jpeg',
		},
		{ kind: 'image', name: 'tiny.png', bytes: TINY_PNG, mime: 'image/png' },
	]);
	const doc = await PDFDocument.load(merged);
	assert.deepEqual(doc.getPage(0).getSize(), { width: 48, height: 36 });
	assert.deepEqual(doc.getPage(1).getSize(), { width: 0.75, height: 0.75 });
	const contents = await pageContents(merged);
	assert.match(contents[0], /^q\n48 0 0 36 0 0 cm\n/);
	assert.match(contents[1], /^q\n0\.75 0 0 0\.75 0 0 cm\n/);
});

test('mergePdfs: JPEG は再圧縮せず、写真の付帯情報（EXIF・XMP・IPTC・コメント・画像の後ろのデータ）は出力のどこにも入らない', async () => {
	const merged = await mergePdfs([
		{ kind: 'pdf', name: 'a.pdf', bytes: await makePdf(2) },
		{
			kind: 'image',
			name: 'photo.jpg',
			bytes: jpegWithExtras(ORIENT_JPEG, { colorSegments: true }),
			mime: 'image/jpeg',
		},
	]);
	assert.deepEqual(await findInPdf(merged, Object.values(EXTRA_MARKERS)), []);
	assert.deepEqual(await findInPdf(merged, ['Exif', 'ns.adobe.com']), []);
	// 色の再現に要る情報は残り、画像のデータは入力のまま
	assert.deepEqual(await findInPdf(merged, Object.values(KEPT_MARKERS)), [
		KEPT_MARKERS.icc,
	]);
	const images = await imageStreams(merged);
	const tail = cleanJpeg(ORIENT_JPEG).subarray(2);
	assert.equal(
		images.filter((image) =>
			Buffer.from(image.subarray(image.length - tail.length)).equals(
				Buffer.from(tail),
			),
		).length,
		1,
	);
});

test('mergePdfs: 画像として読めない JPEG は、ファイル名つきの日本語のエラーになる', async () => {
	await assert.rejects(
		mergePdfs([
			{
				kind: 'image',
				name: 'broken.jpg',
				bytes: Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02),
				mime: 'image/jpeg',
			},
		]),
		/broken\.jpg: 画像を読み込めませんでした/,
	);
});

test('mergePdfs: 画像のデータまでたどれない JPEG は、ファイル名つきのエラーにして PDF を作らない', async () => {
	await assert.rejects(
		mergePdfs([
			{ kind: 'pdf', name: 'a.pdf', bytes: await makePdf(1) },
			{
				kind: 'image',
				name: 'empty.jpg',
				bytes: jpegWithoutImageData(),
				mime: 'image/jpeg',
			},
		]),
		/empty\.jpg: 画像を読み込めませんでした/,
	);
});
