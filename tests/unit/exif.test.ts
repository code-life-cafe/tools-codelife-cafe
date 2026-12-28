// 実行方法: npm run test:unit（Node 22 の型ストリッピングで .ts を直接実行）
// 単体実行: node --test tests/unit/exif.test.ts
//
// createImageBitmap/document.createElement('canvas') 依存の実エンコード経路は
// ブラウザ専用のため E2E で検証する。ここでは純粋ロジック（バリデーション・EXIF
// パース・メタデータ除去・Orientation変換行列の選択・エンコード失敗ガード）を対象とする。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	assertEncodedBlob,
	bakeOrientation,
	MAX_BATCH_FILES,
	parseExif,
	stripMetadata,
	validateBatch,
} from '../../src/lib/tools/exif.ts';

// ---------------------------------------------------------------------------
// テスト用バイト列ビルダ
// ---------------------------------------------------------------------------

function u16be(v: number): number[] {
	return [(v >> 8) & 0xff, v & 0xff];
}

function u16le(v: number): number[] {
	return [v & 0xff, (v >> 8) & 0xff];
}

function u32be(v: number): number[] {
	return [(v >> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}

function u32le(v: number): number[] {
	return [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
}

function asciiBytes(s: string): number[] {
	return Array.from(s).map((c) => c.charCodeAt(0));
}

type ByteOrder = 'II' | 'MM';

function u16(v: number, bo: ByteOrder): number[] {
	return bo === 'II' ? u16le(v) : u16be(v);
}

function u32(v: number, bo: ByteOrder): number[] {
	return bo === 'II' ? u32le(v) : u32be(v);
}

// IFD entry: tag(2) + type(2) + count(4) + value/offset(4) = 12 bytes
function ifdEntry(
	bo: ByteOrder,
	tag: number,
	type: number,
	count: number,
	valueOrOffset: number,
): number[] {
	return [
		...u16(tag, bo),
		...u16(type, bo),
		...u32(count, bo),
		...u32(valueOrOffset, bo),
	];
}

// TIFF inline ASCII/BYTE は左詰め（バイトオーダー非依存）
function ifdEntryInlineAscii(
	bo: ByteOrder,
	tag: number,
	count: number,
	chars: string,
): number[] {
	const raw = [0, 0, 0, 0];
	for (let i = 0; i < chars.length && i < 4; i++) {
		raw[i] = chars.charCodeAt(i);
	}
	return [
		...u16(tag, bo),
		...u16(2, bo), // type = ASCII
		...u32(count, bo),
		...raw,
	];
}

// RATIONAL value (8 bytes): numerator(4) + denominator(4)
function rational(bo: ByteOrder, num: number, den: number): number[] {
	return [...u32(num, bo), ...u32(den, bo)];
}

/**
 * 最小の JPEG を組み立てる（APP1 Exif 付き）。
 * tiffPayload は TIFF ヘッダ（II/MM + 002A + IFD0 offset）以降を含む完全な TIFF データ。
 */
// 寸法（SOF）のない JPEG は開けないので、試験用のファイルにも最小の SOF0 を入れる（#1121）
const MINIMAL_SOF = [0xff, 0xc0, 0x00, 0x02];
/** buildJpegWithExif の末尾（SOF・SOS・EOI）のバイト数 */
const TAIL_LENGTH = MINIMAL_SOF.length + 6;

function buildJpegWithExif(tiffPayload: number[]): Uint8Array {
	const exifId = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
	const app1Payload = [...exifId, ...tiffPayload];
	const app1Len = app1Payload.length + 2; // +2 for length field itself
	const app1 = [0xff, 0xe1, ...u16be(app1Len), ...app1Payload];
	// 最小限の JPEG: SOI + APP1 + SOF(dummy) + SOS(dummy) + EOI
	const sos = [0xff, 0xda, 0x00, 0x02]; // minimal SOS
	const eoi = [0xff, 0xd9];
	return new Uint8Array([0xff, 0xd8, ...app1, ...MINIMAL_SOF, ...sos, ...eoi]);
}

/**
 * TIFF ヘッダ + IFD0 を構築するヘルパー。
 * entries: IFD エントリ配列（各12バイト）
 * extraData: IFD 外に配置するデータ（offset で参照される）
 * extraDataOffset: extraData の TIFF ヘッダ基準オフセット
 */
function buildTiff(
	bo: ByteOrder,
	entries: number[][],
	extraData: number[] = [],
): number[] {
	const header =
		bo === 'II'
			? [0x49, 0x49, ...u16le(0x002a), ...u32le(8)]
			: [0x4d, 0x4d, ...u16be(0x002a), ...u32be(8)];
	// IFD0 starts at offset 8
	const ifdCount = u16(entries.length, bo);
	const nextIfd = u32(0, bo); // no next IFD
	const flatEntries = entries.flat();
	return [...header, ...ifdCount, ...flatEntries, ...nextIfd, ...extraData];
}

// 最小 JPEG without EXIF
function buildMinimalJpeg(): Uint8Array {
	return new Uint8Array([
		0xff,
		0xd8,
		...MINIMAL_SOF,
		0xff,
		0xda,
		0x00,
		0x02,
		0xff,
		0xd9,
	]);
}

// ---------------------------------------------------------------------------
// parseExif テスト
// ---------------------------------------------------------------------------

test('EXIF なし JPEG で空の ExifData を返す', () => {
	const jpeg = buildMinimalJpeg();
	const result = parseExif(jpeg);
	assert.equal(result.hasExif, false);
	assert.equal(result.hasGps, false);
	assert.equal(result.tags.length, 0);
});

test('EXIF なしバイト列（非 JPEG）で空の ExifData を返す', () => {
	const result = parseExif(new Uint8Array([0x89, 0x50, 0x4e, 0x47])); // PNG
	assert.equal(result.hasExif, false);
});

test('空バイト列で例外を投げない', () => {
	const result = parseExif(new Uint8Array(0));
	assert.equal(result.hasExif, false);
});

test('II（リトルエンディアン）で IFD0 の Make/Model を読める', () => {
	const bo: ByteOrder = 'II';
	// Make = "TestCam\0" (8 bytes) — offset で配置
	const makeStr = [...asciiBytes('TestCam'), 0];
	// Model = "X100\0" — 5 bytes, 4以下なので inline は不可（5>4）→ offset
	const modelStr = [...asciiBytes('X100'), 0];

	// IFD0 は offset 8 から開始
	// entry count(2) + entries(N*12) + nextIfd(4) の後に extraData を配置
	const numEntries = 2;
	const ifd0Size = 2 + numEntries * 12 + 4; // 30 bytes
	const extraStart = 8 + ifd0Size; // TIFF-relative offset

	const entries = [
		ifdEntry(bo, 0x010f, 2, makeStr.length, extraStart), // Make → offset
		ifdEntry(bo, 0x0110, 2, modelStr.length, extraStart + makeStr.length), // Model → offset
	];
	const extraData = [...makeStr, ...modelStr];
	const tiff = buildTiff(bo, entries, extraData);
	const jpeg = buildJpegWithExif(tiff);
	const result = parseExif(jpeg);

	assert.equal(result.hasExif, true);
	const makeTag = result.tags.find((t) => t.tagId === 0x010f);
	assert.ok(makeTag, 'Make タグが見つかるべき');
	assert.equal(makeTag.value, 'TestCam');
	assert.equal(makeTag.label, 'メーカー');
	assert.equal(makeTag.group, 'camera');

	const modelTag = result.tags.find((t) => t.tagId === 0x0110);
	assert.ok(modelTag, 'Model タグが見つかるべき');
	assert.equal(modelTag.value, 'X100');
});

test('MM（ビッグエンディアン）で IFD0 の Make を読める', () => {
	const bo: ByteOrder = 'MM';
	const makeStr = [...asciiBytes('Nikon'), 0];

	const numEntries = 1;
	const ifd0Size = 2 + numEntries * 12 + 4;
	const extraStart = 8 + ifd0Size;

	const entries = [ifdEntry(bo, 0x010f, 2, makeStr.length, extraStart)];
	const tiff = buildTiff(bo, entries, makeStr);
	const jpeg = buildJpegWithExif(tiff);
	const result = parseExif(jpeg);

	assert.equal(result.hasExif, true);
	const makeTag = result.tags.find((t) => t.tagId === 0x010f);
	assert.ok(makeTag);
	assert.equal(makeTag.value, 'Nikon');
});

test('Orientation タグを読み取れる', () => {
	const bo: ByteOrder = 'II';
	// Orientation = SHORT(3), count=1, value=6 (90° CW) — inline
	const entries = [ifdEntry(bo, 0x0112, 3, 1, 6)];
	const tiff = buildTiff(bo, entries);
	const jpeg = buildJpegWithExif(tiff);
	const result = parseExif(jpeg);

	assert.equal(result.orientation, 6);
	const tag = result.tags.find((t) => t.tagId === 0x0112);
	assert.ok(tag);
	assert.equal(tag.label, '回転情報');
});

test('ExifIFD サブ IFD の DateTimeOriginal を読める', () => {
	const bo: ByteOrder = 'II';
	const dtStr = [...asciiBytes('2024:06:15 10:30:00'), 0]; // 20 bytes

	// IFD0: ExifIFD pointer のみ
	const numIfd0Entries = 1;
	const ifd0Size = 2 + numIfd0Entries * 12 + 4; // 18
	const exifIfdStart = 8 + ifd0Size; // TIFF offset of ExifIFD

	// ExifIFD: DateTimeOriginal のみ
	const numExifEntries = 1;
	const exifIfdSize = 2 + numExifEntries * 12 + 4; // 18
	const dtOffset = exifIfdStart + exifIfdSize; // TIFF offset of DateTime string

	const ifd0Entries = [ifdEntry(bo, 0x8769, 4, 1, exifIfdStart)];
	const exifEntries = [ifdEntry(bo, 0x9003, 2, dtStr.length, dtOffset)];

	const tiff = buildTiff(bo, ifd0Entries, [
		// ExifIFD
		...u16(numExifEntries, bo),
		...exifEntries.flat(),
		...u32(0, bo), // next IFD
		// DateTime string data
		...dtStr,
	]);

	const jpeg = buildJpegWithExif(tiff);
	const result = parseExif(jpeg);

	assert.equal(result.hasExif, true);
	const dt = result.tags.find((t) => t.tagId === 0x9003);
	assert.ok(dt, 'DateTimeOriginal タグが見つかるべき');
	assert.equal(dt.value, '2024:06:15 10:30:00');
	assert.equal(dt.group, 'datetime');
});

test('ExifIFD の RATIONAL タグ（FNumber）を読める', () => {
	const bo: ByteOrder = 'II';

	const numIfd0Entries = 1;
	const ifd0Size = 2 + numIfd0Entries * 12 + 4;
	const exifIfdStart = 8 + ifd0Size;

	const numExifEntries = 1;
	const exifIfdSize = 2 + numExifEntries * 12 + 4;
	const fnumOffset = exifIfdStart + exifIfdSize;

	const ifd0Entries = [ifdEntry(bo, 0x8769, 4, 1, exifIfdStart)];
	const exifEntries = [
		ifdEntry(bo, 0x829d, 5, 1, fnumOffset), // FNumber RATIONAL
	];

	const tiff = buildTiff(bo, ifd0Entries, [
		...u16(numExifEntries, bo),
		...exifEntries.flat(),
		...u32(0, bo),
		...rational(bo, 28, 10), // f/2.8
	]);

	const jpeg = buildJpegWithExif(tiff);
	const result = parseExif(jpeg);

	const fnum = result.tags.find((t) => t.tagId === 0x829d);
	assert.ok(fnum, 'FNumber タグが見つかるべき');
	assert.equal(fnum.value, 'f/28/10');
	assert.equal(fnum.group, 'camera');
});

test('GPS 付き JPEG で緯度経度が十進数に変換される (N/E)', () => {
	const bo: ByteOrder = 'II';

	const numIfd0Entries = 1;
	const ifd0Size = 2 + numIfd0Entries * 12 + 4;
	const gpsIfdStart = 8 + ifd0Size;

	// GPS IFD: LatRef, Lat, LngRef, Lng の 4 エントリ
	const numGpsEntries = 4;
	const gpsIfdSize = 2 + numGpsEntries * 12 + 4;
	const dataStart = gpsIfdStart + gpsIfdSize;

	const gpsEntries = [
		ifdEntryInlineAscii(bo, 0x0001, 2, 'N\0'), // LatRef = "N"
		ifdEntry(bo, 0x0002, 5, 3, dataStart), // Lat = 3 RATIONALs
		ifdEntryInlineAscii(bo, 0x0003, 2, 'E\0'), // LngRef = "E"
		ifdEntry(bo, 0x0004, 5, 3, dataStart + 24), // Lng = 3 RATIONALs
	];

	// 35° 40' 52.08" N → 35.681133...
	const latRationals = [
		...rational(bo, 35, 1),
		...rational(bo, 40, 1),
		...rational(bo, 5208, 100),
	];
	// 139° 46' 1.56" E → 139.767100...
	const lngRationals = [
		...rational(bo, 139, 1),
		...rational(bo, 46, 1),
		...rational(bo, 156, 100),
	];

	const ifd0Entries = [ifdEntry(bo, 0x8825, 4, 1, gpsIfdStart)];

	const tiff = buildTiff(bo, ifd0Entries, [
		...u16(numGpsEntries, bo),
		...gpsEntries.flat(),
		...u32(0, bo),
		...latRationals,
		...lngRationals,
	]);

	const jpeg = buildJpegWithExif(tiff);
	const result = parseExif(jpeg);

	assert.equal(result.hasExif, true);
	assert.equal(result.hasGps, true);
	assert.ok(result.gps);
	// 35 + 40/60 + 52.08/3600 = 35.681133...
	assert.ok(
		Math.abs(result.gps.lat - 35.6811) < 0.001,
		`lat=${result.gps.lat}`,
	);
	// 139 + 46/60 + 1.56/3600 = 139.76710...
	assert.ok(
		Math.abs(result.gps.lng - 139.7671) < 0.001,
		`lng=${result.gps.lng}`,
	);
});

test('GPS: S/W で負の座標になる', () => {
	const bo: ByteOrder = 'MM';

	const numIfd0Entries = 1;
	const ifd0Size = 2 + numIfd0Entries * 12 + 4;
	const gpsIfdStart = 8 + ifd0Size;

	const numGpsEntries = 4;
	const gpsIfdSize = 2 + numGpsEntries * 12 + 4;
	const dataStart = gpsIfdStart + gpsIfdSize;

	const gpsEntries = [
		ifdEntryInlineAscii(bo, 0x0001, 2, 'S\0'),
		ifdEntry(bo, 0x0002, 5, 3, dataStart),
		ifdEntryInlineAscii(bo, 0x0003, 2, 'W\0'),
		ifdEntry(bo, 0x0004, 5, 3, dataStart + 24),
	];

	// 33° 51' 54" S
	const latRationals = [
		...rational(bo, 33, 1),
		...rational(bo, 51, 1),
		...rational(bo, 54, 1),
	];
	// 151° 12' 36" W
	const lngRationals = [
		...rational(bo, 151, 1),
		...rational(bo, 12, 1),
		...rational(bo, 36, 1),
	];

	const ifd0Entries = [ifdEntry(bo, 0x8825, 4, 1, gpsIfdStart)];

	const tiff = buildTiff(bo, ifd0Entries, [
		...u16(numGpsEntries, bo),
		...gpsEntries.flat(),
		...u32(0, bo),
		...latRationals,
		...lngRationals,
	]);

	const jpeg = buildJpegWithExif(tiff);
	const result = parseExif(jpeg);

	assert.ok(result.gps);
	assert.ok(result.gps.lat < 0, `S should be negative: ${result.gps.lat}`);
	assert.ok(result.gps.lng < 0, `W should be negative: ${result.gps.lng}`);
});

test('RATIONAL の denominator=0 で例外を投げない', () => {
	const bo: ByteOrder = 'II';

	const numIfd0Entries = 1;
	const ifd0Size = 2 + numIfd0Entries * 12 + 4;
	const exifIfdStart = 8 + ifd0Size;

	const numExifEntries = 1;
	const exifIfdSize = 2 + numExifEntries * 12 + 4;
	const fnumOffset = exifIfdStart + exifIfdSize;

	const ifd0Entries = [ifdEntry(bo, 0x8769, 4, 1, exifIfdStart)];
	const exifEntries = [ifdEntry(bo, 0x829d, 5, 1, fnumOffset)];

	const tiff = buildTiff(bo, ifd0Entries, [
		...u16(numExifEntries, bo),
		...exifEntries.flat(),
		...u32(0, bo),
		...rational(bo, 28, 0), // denominator=0
	]);

	const jpeg = buildJpegWithExif(tiff);
	const result = parseExif(jpeg);
	assert.equal(result.hasExif, true);
	const fnum = result.tags.find((t) => t.tagId === 0x829d);
	assert.ok(fnum);
	assert.equal(fnum.value, 'f/0');
});

test('truncated APP1 でクラッシュしない', () => {
	// APP1 の length が実際のデータより大きい
	const truncated = new Uint8Array([
		0xff,
		0xd8, // SOI
		0xff,
		0xe1, // APP1
		0x00,
		0xff, // length = 255 (実際はデータ不足)
		0x45,
		0x78,
		0x69,
		0x66,
		0x00,
		0x00, // "Exif\0\0"
		0x49,
		0x49, // II
		// 切り詰められたデータ
	]);
	const result = parseExif(truncated);
	assert.equal(result.hasExif, false);
});

test('offset 範囲外の IFD ポインタでクラッシュしない', () => {
	const bo: ByteOrder = 'II';
	// ExifIFD ポインタが巨大な offset を指す
	const entries = [ifdEntry(bo, 0x8769, 4, 1, 999999)];
	const tiff = buildTiff(bo, entries);
	const jpeg = buildJpegWithExif(tiff);
	const result = parseExif(jpeg);
	assert.equal(result.hasExif, true);
	assert.equal(result.tags.length, 0);
});

// ---------------------------------------------------------------------------
// stripMetadata テスト
// ---------------------------------------------------------------------------

test('stripMetadata: Exif APP1 を除去し JFIF APP0 を保持する', () => {
	// JFIF APP0 (dummy)
	const jfifPayload = [...asciiBytes('JFIF'), 0x00, 0x01, 0x01, 0x00];
	const jfifLen = jfifPayload.length + 2;
	const app0 = [0xff, 0xe0, ...u16be(jfifLen), ...jfifPayload];

	// Exif APP1 (dummy)
	const exifPayload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x49, 0x49];
	const exifLen = exifPayload.length + 2;
	const app1 = [0xff, 0xe1, ...u16be(exifLen), ...exifPayload];

	const sos = [...MINIMAL_SOF, 0xff, 0xda, 0x00, 0x02];
	const imageData = [0x01, 0x02, 0x03];
	const eoi = [0xff, 0xd9];

	const jpeg = new Uint8Array([
		0xff,
		0xd8,
		...app0,
		...app1,
		...sos,
		...imageData,
		...eoi,
	]);

	const result = stripMetadata(jpeg, 'jpeg');
	assert.equal(result.warnings.length, 0);

	// JFIF APP0 が残っているか
	let foundApp0 = false;
	let foundApp1Exif = false;
	let i = 2;
	while (i + 4 <= result.data.length) {
		if (result.data[i] !== 0xff) break;
		const marker = result.data[i + 1];
		if (marker === 0xda) break;
		if (marker === 0xe0) foundApp0 = true;
		if (marker === 0xe1) {
			// Check if it's Exif
			const payloadStart = i + 4;
			if (
				result.data[payloadStart] === 0x45 &&
				result.data[payloadStart + 1] === 0x78
			) {
				foundApp1Exif = true;
			}
		}
		const segLen = (result.data[i + 2] << 8) | result.data[i + 3];
		i += 2 + segLen;
	}

	assert.equal(foundApp0, true, 'JFIF APP0 は保持されるべき');
	assert.equal(foundApp1Exif, false, 'Exif APP1 は除去されるべき');
});

test('stripMetadata 後に parseExif で hasExif === false', () => {
	const bo: ByteOrder = 'II';
	const makeStr = [...asciiBytes('Test'), 0];
	const numEntries = 1;
	const ifd0Size = 2 + numEntries * 12 + 4;
	const extraStart = 8 + ifd0Size;

	const entries = [ifdEntry(bo, 0x010f, 2, makeStr.length, extraStart)];
	const tiff = buildTiff(bo, entries, makeStr);
	const jpeg = buildJpegWithExif(tiff);

	// パース前: EXIF あり
	const before = parseExif(jpeg);
	assert.equal(before.hasExif, true);

	// 除去
	const stripped = stripMetadata(jpeg, 'jpeg');

	// パース後: EXIF なし
	const after = parseExif(stripped.data);
	assert.equal(after.hasExif, false);
});

// #1084: 回転情報まで消すと、スマホの縦写真が横倒しで保存される。
// 向きを保つため、Orientation だけの最小の EXIF を書き戻す。

/** Orientation・Make・GPS を持つ JPEG（JFIF APP0 つき） */
function buildJpegWithOrientationAndGps(orientation: number): Uint8Array {
	const bo: ByteOrder = 'II';
	const makeStr = [...asciiBytes('TestCam'), 0];
	const ifd0Size = 2 + 3 * 12 + 4;
	const makeOffset = 8 + ifd0Size;
	const gpsIfdOffset = makeOffset + makeStr.length;
	const gpsIfd = [
		...u16(1, bo),
		...ifdEntryInlineAscii(bo, 0x0001, 2, 'N'),
		...u32(0, bo),
	];
	const tiff = buildTiff(
		bo,
		[
			ifdEntry(bo, 0x010f, 2, makeStr.length, makeOffset),
			ifdEntry(bo, 0x0112, 3, 1, orientation),
			ifdEntry(bo, 0x8825, 4, 1, gpsIfdOffset),
		],
		[...makeStr, ...gpsIfd],
	);
	const withExif = buildJpegWithExif(tiff);
	const jfifPayload = [...asciiBytes('JFIF'), 0x00, 0x01, 0x01, 0x00];
	const app0 = [0xff, 0xe0, ...u16be(jfifPayload.length + 2), ...jfifPayload];
	return new Uint8Array([0xff, 0xd8, ...app0, ...withExif.subarray(2)]);
}

for (const orientation of [2, 3, 4, 5, 6, 7, 8]) {
	test(`stripMetadata: keepOrientation=${orientation} は、向きだけを残してほかのメタデータを消す`, () => {
		const jpeg = buildJpegWithOrientationAndGps(orientation);
		const before = parseExif(jpeg);
		assert.equal(before.orientation, orientation);
		assert.ok(before.tags.some((t) => t.tagId === 0x010f));

		const result = stripMetadata(jpeg, 'jpeg', {
			keepOrientation: orientation,
		});
		const after = parseExif(result.data);

		assert.equal(after.orientation, orientation, '向きが残る');
		assert.equal(after.hasGps, false, 'GPS は消える');
		assert.deepEqual(
			after.tags.map((t) => t.tagId),
			[0x0112],
			'残るタグは Orientation だけ',
		);
		// メーカー名の文字列が、どこにも残っていない
		assert.equal(
			Buffer.from(result.data).includes(Buffer.from('TestCam')),
			false,
		);
		// JFIF APP0 は SOI の直後のまま、その次に EXIF が来る
		assert.deepEqual([...result.data.subarray(0, 4)], [0xff, 0xd8, 0xff, 0xe0]);
		const app0Len = (result.data[4] << 8) | result.data[5];
		assert.deepEqual(
			[...result.data.subarray(4 + app0Len, 4 + app0Len + 2)],
			[0xff, 0xe1],
		);
	});
}

for (const keepOrientation of [undefined, null, 0, 1, 9, 6.5, Number.NaN]) {
	test(`stripMetadata: keepOrientation=${String(keepOrientation)} のときは EXIF を残さない`, () => {
		const jpeg = buildJpegWithOrientationAndGps(6);
		const result = stripMetadata(jpeg, 'jpeg', { keepOrientation });
		assert.equal(parseExif(result.data).hasExif, false);
	});
}

test('stripMetadata: keepOrientation を付けても、もう一度かけると同じ結果になる', () => {
	const jpeg = buildJpegWithOrientationAndGps(6);
	const once = stripMetadata(jpeg, 'jpeg', { keepOrientation: 6 });
	const twice = stripMetadata(once.data, 'jpeg', { keepOrientation: 6 });
	assert.deepEqual([...twice.data], [...once.data]);
	// 向きを残さない指定なら、書き戻した EXIF も消える
	const cleared = stripMetadata(once.data, 'jpeg');
	assert.equal(parseExif(cleared.data).hasExif, false);
});

test('stripMetadata: JFIF のない JPEG では、SOI の直後に向きの EXIF を置く', () => {
	const bo: ByteOrder = 'MM';
	const jpeg = buildJpegWithExif(
		buildTiff(bo, [ifdEntry(bo, 0x0112, 3, 1, 8 << 16)]),
	);
	assert.equal(parseExif(jpeg).orientation, 8);
	const result = stripMetadata(jpeg, 'jpeg', { keepOrientation: 8 });
	assert.deepEqual([...result.data.subarray(0, 4)], [0xff, 0xd8, 0xff, 0xe1]);
	assert.equal(parseExif(result.data).orientation, 8);
});

test('stripMetadata: XMP APP1 も除去する', () => {
	const xmpId = asciiBytes('http://ns.adobe.com/xap/1.0/\0');
	const xmpPayload = [...xmpId, ...asciiBytes('<x:xmpmeta/>')];
	const xmpLen = xmpPayload.length + 2;
	const xmpApp1 = [0xff, 0xe1, ...u16be(xmpLen), ...xmpPayload];

	const sos = [...MINIMAL_SOF, 0xff, 0xda, 0x00, 0x02];
	const eoi = [0xff, 0xd9];

	const jpeg = new Uint8Array([0xff, 0xd8, ...xmpApp1, ...sos, ...eoi]);

	const result = stripMetadata(jpeg, 'jpeg');

	let foundXmp = false;
	let i = 2;
	while (i + 4 <= result.data.length) {
		if (result.data[i] !== 0xff) break;
		const marker = result.data[i + 1];
		if (marker === 0xda) break;
		if (marker === 0xe1) foundXmp = true;
		const segLen = (result.data[i + 2] << 8) | result.data[i + 3];
		i += 2 + segLen;
	}
	assert.equal(foundXmp, false, 'XMP APP1 は除去されるべき');
});

for (const includeStandardXmp of [false, true]) {
	test(`stripMetadata: Extended XMPの全チャンクを除去する (標準XMP併存=${includeStandardXmp})`, () => {
		const appSegment = (marker: number, payload: number[]) => [
			0xff,
			marker,
			...u16be(payload.length + 2),
			...payload,
		];
		const guid = '0123456789ABCDEF0123456789ABCDEF';
		const personalData = asciiBytes('DEMO_PRIVATE_NAME;DEMO_PRIVATE_LOCATION');
		const split = 18;
		const extendedChunk = (offset: number, data: number[]) =>
			appSegment(0xe1, [
				...asciiBytes('http://ns.adobe.com/xmp/extension/\0'),
				...asciiBytes(guid),
				...u32be(personalData.length),
				...u32be(offset),
				...data,
			]);
		const standard = includeStandardXmp
			? appSegment(0xe1, [
					...asciiBytes('http://ns.adobe.com/xap/1.0/\0'),
					...asciiBytes(`<x:xmpmeta xmpNote:HasExtendedXMP="${guid}"/>`),
				])
			: [];
		const app0 = appSegment(0xe0, asciiBytes('JFIF\0'));
		const icc = appSegment(0xe2, asciiBytes('ICC_PROFILE\0test'));
		const unknownApp1 = appSegment(0xe1, asciiBytes('OTHER\0drop'));
		const imageData = [
			...MINIMAL_SOF,
			0xff,
			0xda,
			0,
			2,
			0x12,
			0x34,
			0xff,
			0xd9,
		];
		const jpeg = new Uint8Array([
			0xff,
			0xd8,
			...app0,
			// チャンク順が逆でも、間に別セグメントがあっても全件除去する。
			...extendedChunk(split, personalData.slice(split)),
			...icc,
			...standard,
			...extendedChunk(0, personalData.slice(0, split)),
			...unknownApp1,
			...imageData,
		]);
		const original = jpeg.slice();
		const result = stripMetadata(jpeg, 'jpeg');
		assert.deepEqual(
			result.data,
			new Uint8Array([0xff, 0xd8, ...app0, ...icc, ...imageData]),
		);
		// EXIF・XMP でない APP1 は、表示に要らないので消し、消したことを知らせる（#1101）
		assert.equal(result.warnings.length, 1);
		assert.match(result.warnings[0], /EXIF以外の付帯情報/);
		assert.deepEqual(jpeg, original, '入力バイト列を変更しない');
	});
}

test('stripMetadata: IPTC APP13 を除去する', () => {
	const iptcId = asciiBytes('Photoshop 3.0\0');
	const iptcPayload = [...iptcId, 0x00, 0x01, 0x02];
	const iptcLen = iptcPayload.length + 2;
	const app13 = [0xff, 0xed, ...u16be(iptcLen), ...iptcPayload];

	const sos = [...MINIMAL_SOF, 0xff, 0xda, 0x00, 0x02];
	const eoi = [0xff, 0xd9];

	const jpeg = new Uint8Array([0xff, 0xd8, ...app13, ...sos, ...eoi]);

	const result = stripMetadata(jpeg, 'jpeg');

	let foundApp13 = false;
	let i = 2;
	while (i + 4 <= result.data.length) {
		if (result.data[i] !== 0xff) break;
		const marker = result.data[i + 1];
		if (marker === 0xda) break;
		if (marker === 0xed) foundApp13 = true;
		const segLen = (result.data[i + 2] << 8) | result.data[i + 3];
		i += 2 + segLen;
	}
	assert.equal(foundApp13, false, 'IPTC APP13 は除去されるべき');
});

test('stripMetadata: ICC APP2 は保持する', () => {
	const iccId = asciiBytes('ICC_PROFILE\0');
	const iccPayload = [...iccId, 0x01, 0x01, 0x00, 0x00];
	const iccLen = iccPayload.length + 2;
	const app2 = [0xff, 0xe2, ...u16be(iccLen), ...iccPayload];

	const sos = [...MINIMAL_SOF, 0xff, 0xda, 0x00, 0x02];
	const eoi = [0xff, 0xd9];

	const jpeg = new Uint8Array([0xff, 0xd8, ...app2, ...sos, ...eoi]);

	const result = stripMetadata(jpeg, 'jpeg');

	let foundApp2 = false;
	let i = 2;
	while (i + 4 <= result.data.length) {
		if (result.data[i] !== 0xff) break;
		const marker = result.data[i + 1];
		if (marker === 0xda) break;
		if (marker === 0xe2) foundApp2 = true;
		const segLen = (result.data[i + 2] << 8) | result.data[i + 3];
		i += 2 + segLen;
	}
	assert.equal(foundApp2, true, 'ICC APP2 は保持されるべき');
});

for (const format of ['tiff', 'webp'] as const) {
	test(`stripMetadata: ${format} metadata cannot be returned as cleaned bytes`, () => {
		const tiff = buildTiff('II', [
			ifdEntryInlineAscii('II', 0x010f, 4, 'TEST'),
		]);
		const bytes = new Uint8Array(
			format === 'tiff'
				? tiff
				: [
						...asciiBytes('RIFF'),
						...u32le(12 + tiff.length),
						...asciiBytes('WEBPEXIF'),
						...u32le(tiff.length),
						...tiff,
					],
		);
		assert.equal(parseExif(buildJpegWithExif(tiff)).hasExif, true);
		assert.throws(() => stripMetadata(bytes, format), /再エンコード/);
	});

	// 回転情報を残す指定は JPEG だけのもの。ほかの形式で、指定があるからと中身を返さない（#1089）
	test(`stripMetadata: ${format} は、回転情報を残す指定（keepOrientation）があっても形式エラーにする`, () => {
		const tiff = buildTiff('II', [ifdEntry('II', 0x0112, 3, 1, 6)]);
		const bytes = new Uint8Array(
			format === 'tiff'
				? tiff
				: [
						...asciiBytes('RIFF'),
						...u32le(12 + tiff.length),
						...asciiBytes('WEBPEXIF'),
						...u32le(tiff.length),
						...tiff,
					],
		);
		assert.equal(parseExif(bytes).orientation, 6);
		for (const keepOrientation of [6, 1, null, undefined]) {
			assert.throws(
				() => stripMetadata(bytes, format, { keepOrientation }),
				/再エンコード/,
			);
		}
	});
}

// ---------------------------------------------------------------------------
// bakeOrientation / assertEncodedBlob テスト
//
// canvas.toBlob が null を返す実エンコード失敗経路は Canvas API 依存のため
// E2E で検証する。向きの反映はブラウザのデコードに任せるため、これも E2E で
// 検証する（#1084）。ここでは、反映が要らない値の扱いと、失敗時に0バイトを
// 無音で返さないためのガード関数を対象とする。
// ---------------------------------------------------------------------------

test('bakeOrientation: Orientation=1（無変換）は元のバイト列をそのまま返す', async () => {
	const bytes = new Uint8Array([1, 2, 3, 4]);
	const result = await bakeOrientation(bytes, 1);
	assert.deepEqual(Array.from(result), Array.from(bytes));
});

test('bakeOrientation: 未定義のOrientation値（0等）は元のバイト列をそのまま返す', async () => {
	const bytes = new Uint8Array([9, 9, 9]);
	const result = await bakeOrientation(bytes, 0);
	assert.deepEqual(Array.from(result), Array.from(bytes));
});

test('assertEncodedBlob: null は例外を投げる（toBlob失敗時に無音で0バイトを返さない）', () => {
	assert.throws(() => assertEncodedBlob(null), /エンコード/);
});

test('assertEncodedBlob: 0バイトのBlobは例外を投げる', () => {
	assert.throws(() => assertEncodedBlob(new Blob([])), /エンコード/);
});

test('assertEncodedBlob: 有効なBlobはそのまま返す', () => {
	const blob = new Blob([new Uint8Array([1, 2, 3])]);
	const result = assertEncodedBlob(blob);
	assert.equal(result, blob);
});

// ---------------------------------------------------------------------------
// validateBatch テスト
// ---------------------------------------------------------------------------

test('validateBatch: ファイル数超過でエラー', () => {
	const files = Array.from(
		{ length: MAX_BATCH_FILES + 1 },
		(_, i) => new File(['x'], `file${i}.jpg`),
	);
	const result = validateBatch(files);
	assert.equal(result.ok, false);
	if (!result.ok) {
		assert.equal(result.reason, 'too-many-files');
		assert.ok(result.message.includes(`${MAX_BATCH_FILES}枚`));
	}
});

test('validateBatch: 正常なファイル数で ok', () => {
	const files = [new File(['x'], 'a.jpg'), new File(['y'], 'b.jpg')];
	const result = validateBatch(files);
	assert.equal(result.ok, true);
});

// ---------------------------------------------------------------------------
// 位置情報が残る・見落とされる経路（TIFF / WebP / 詰め物バイト / EOI 後のデータ）
// ---------------------------------------------------------------------------

/** GPS（北緯35度・東経139度）だけを持つ TIFF */
function buildGpsTiff(bo: ByteOrder): number[] {
	const gpsIfdStart = 8 + 2 + 12 + 4;
	const dataStart = gpsIfdStart + 2 + 4 * 12 + 4;
	return buildTiff(
		bo,
		[ifdEntry(bo, 0x8825, 4, 1, gpsIfdStart)],
		[
			...u16(4, bo),
			...ifdEntryInlineAscii(bo, 0x0001, 2, 'N\0'),
			...ifdEntry(bo, 0x0002, 5, 3, dataStart),
			...ifdEntryInlineAscii(bo, 0x0003, 2, 'E\0'),
			...ifdEntry(bo, 0x0004, 5, 3, dataStart + 24),
			...u32(0, bo),
			...rational(bo, 35, 1),
			...rational(bo, 0, 1),
			...rational(bo, 0, 1),
			...rational(bo, 139, 1),
			...rational(bo, 0, 1),
			...rational(bo, 0, 1),
		],
	);
}

function webpChunk(fourcc: string, data: number[]): number[] {
	const pad = data.length % 2 === 1 ? [0] : [];
	return [...asciiBytes(fourcc), ...u32le(data.length), ...data, ...pad];
}

function buildWebp(chunks: number[][]): Uint8Array {
	const body = [...asciiBytes('WEBP'), ...chunks.flat()];
	return new Uint8Array([
		...asciiBytes('RIFF'),
		...u32le(body.length),
		...body,
	]);
}

const VP8X = webpChunk('VP8X', [0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

test('TIFF ファイルの GPS を検出する', () => {
	for (const bo of ['II', 'MM'] as const) {
		const result = parseExif(new Uint8Array(buildGpsTiff(bo)));
		assert.equal(result.hasExif, true, bo);
		assert.equal(result.hasGps, true, bo);
		assert.equal(result.gps?.lat, 35);
	}
});

test('WebP の EXIF チャンクの GPS を検出する（"Exif\\0\\0" の前置あり・なし）', () => {
	const tiff = buildGpsTiff('II');
	for (const data of [tiff, [...asciiBytes('Exif'), 0, 0, ...tiff]]) {
		// 奇数長のチャンクを前に置き、偶数境界へのそろえも確かめる
		const webp = buildWebp([
			VP8X,
			webpChunk('ICCP', [1, 2, 3]),
			webpChunk('EXIF', data),
		]);
		const result = parseExif(webp);
		assert.equal(result.hasGps, true);
		assert.equal(result.gps?.lng, 139);
	}
	assert.equal(parseExif(buildWebp([VP8X])).hasExif, false);
});

test('マーカー前に 0xFF の詰め物がある JPEG でも GPS を検出し、削除できる', () => {
	const withExif = buildJpegWithExif(buildGpsTiff('II'));
	const padded = new Uint8Array([
		0xff,
		0xd8,
		0xff,
		0xff,
		...withExif.subarray(2),
	]);
	assert.equal(parseExif(padded).hasGps, true);

	const stripped = stripMetadata(padded, 'jpeg');
	assert.equal(parseExif(stripped.data).hasExif, false);
	assert.equal(Buffer.from(stripped.data).includes(Buffer.from('Exif')), false);
});

test('EOI の後ろに連結された副画像（独自の EXIF を含む）と MPF の索引を出力しない', () => {
	const mpfPayload = [...asciiBytes('MPF'), 0, 0x49, 0x49, 0x2a, 0];
	const app2Mpf = [0xff, 0xe2, ...u16be(mpfPayload.length + 2), ...mpfPayload];
	const main = [
		0xff,
		0xd8,
		...app2Mpf,
		...MINIMAL_SOF,
		0xff,
		0xda,
		0x00,
		0x02,
		// 0xFF00 のスタッフィングと RST0 は画像データの一部
		0x11,
		0xff,
		0x00,
		0x22,
		0xff,
		0xd0,
		0x33,
		0xff,
		0xd9,
	];
	const second = buildJpegWithExif(buildGpsTiff('II'));
	const input = new Uint8Array([...main, ...second]);

	const result = stripMetadata(input, 'jpeg');
	assert.deepEqual(Array.from(result.data), [
		0xff,
		0xd8,
		...main.slice(2 + app2Mpf.length),
	]);
	assert.equal(result.warnings.length, 1);
	assert.match(result.warnings[0], /追加データ/);
});

test('複数スキャンの JPEG（プログレッシブ）は2つ目以降のスキャンも残す', () => {
	const exifApp1 = buildJpegWithExif(buildGpsTiff('II')).subarray(
		2,
		-TAIL_LENGTH,
	);
	const scans = [
		...MINIMAL_SOF,
		0xff,
		0xda,
		0x00,
		0x02,
		0x01,
		0x02,
		0xff,
		0xc4,
		0x00,
		0x03,
		0x09,
		0xff,
		0xda,
		0x00,
		0x02,
		0x03,
		0x04,
		0xff,
		0xd9,
	];
	const input = new Uint8Array([0xff, 0xd8, ...exifApp1, ...scans]);
	const result = stripMetadata(input, 'jpeg');
	assert.deepEqual(Array.from(result.data), [0xff, 0xd8, ...scans]);
	assert.equal(result.warnings.length, 0);
});

test('表示対象のタグがない TIFF は EXIF なしとする', () => {
	const plain = buildTiff('II', [ifdEntry('II', 0x0100, 3, 1, 16)]);
	assert.equal(parseExif(new Uint8Array(plain)).hasExif, false);
});

test('EOI が欠けたまま次の画像（独自の EXIF を含む）が続いても、その EXIF を出力しない', () => {
	const main = [0xff, 0xd8, ...MINIMAL_SOF, 0xff, 0xda, 0x00, 0x02, 0x11, 0x22];
	const second = buildJpegWithExif(buildGpsTiff('II'));
	const result = stripMetadata(new Uint8Array([...main, ...second]), 'jpeg');
	assert.deepEqual(Array.from(result.data), main);
	assert.equal(Buffer.from(result.data).includes(Buffer.from('Exif')), false);
	assert.match(result.warnings[0], /追加データ/);
});

test('画像データ（SOS）までたどれない JPEG は、成功扱いにせずエラーにする（#1025）', () => {
	const exifOnly = buildJpegWithExif(buildGpsTiff('II')).subarray(
		0,
		-TAIL_LENGTH,
	);
	const cases: [string, number[]][] = [
		['マーカーの同期が外れる', [0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 7, 7, 7]],
		['EXIF の途中で終わる', [...exifOnly.subarray(0, -3)]],
		['EXIF の直後で終わる', [...exifOnly]],
		['セグメントの長さが不正', [0xff, 0xd8, 0xff, 0xe0, 0, 1, 7, 7]],
		['SOS なしで EOI が来る', [...exifOnly, 0xff, 0xd9]],
		['SOS の途中で終わる', [0xff, 0xd8, 0xff, 0xda, 0, 12, 1, 2]],
		[
			'余分なバイトがあり、寸法（SOF）がない',
			[0xff, 0xd8, 0, 0, 0xff, 0xda, 0, 2, 0x11, 0xff, 0xd9],
		],
		['SOI だけ', [0xff, 0xd8, 0xff, 0xe0]],
	];
	for (const [name, bytes] of cases) {
		assert.throws(
			() => stripMetadata(new Uint8Array(bytes), 'jpeg'),
			/画像データが見つからない/,
			name,
		);
	}
});

test('壊れた部分がなくても、寸法（SOF）を1つも写せない JPEG 系のファイルはエラーにする（#1121）', () => {
	const scan = [0xff, 0xda, 0, 2, 0x11, 0xff, 0xd9];
	const cases: [string, number[]][] = [
		['フレームがない', [0xff, 0xd8, ...scan]],
		[
			'フレームのマーカーが残す対象の外（JPEG-LS の 0xF7）',
			[0xff, 0xd8, 0xff, 0xf7, 0, 4, 1, 2, ...scan],
		],
		['表（DHT）だけがある', [0xff, 0xd8, 0xff, 0xc4, 0, 4, 1, 2, ...scan]],
	];
	for (const [name, bytes] of cases) {
		assert.throws(
			() => stripMetadata(new Uint8Array(bytes), 'jpeg'),
			/画像データが見つからない/,
			name,
		);
	}
	// フレームがあれば、これまでどおり処理する
	const ok = stripMetadata(
		new Uint8Array([0xff, 0xd8, 0xff, 0xc2, 0, 4, 1, 2, ...scan]),
		'jpeg',
	);
	assert.deepEqual(listMarkers(ok.data), [0xc2, 0xda]);
});

/** 画像データのあとに、GPS 入りの EXIF を持つ2枚目が付いた JPEG */
const withTrailingGpsImage = (main: number[]) =>
	new Uint8Array([...main, ...buildJpegWithExif(buildGpsTiff('II'))]);
const hasExifHeader = (data: Uint8Array) =>
	Buffer.from(data).includes(Buffer.from('Exif\0\0'));

test('画像データの後で構造が崩れた JPEG でも、後ろの画像の EXIF・GPS を出力しない（#1025）', () => {
	const scan = [0xff, 0xd8, 0xff, 0xc0, 0, 2, 0xff, 0xda, 0, 2, 0x11];
	const cases: [string, number[]][] = [
		['予約済みのマーカー', [...scan, 0xff, 0x10, 0, 2, 0x22, 0xff, 0xd9]],
		[
			'セグメントの後の余分なバイト',
			[...scan, 0xff, 0xc4, 0, 2, 0x22, 0xff, 0xd9],
		],
		['長さが不正', [...scan, 0xff, 0xc4, 0, 1, 0x22, 0xff, 0xd9]],
		['長さが末尾を越える', [...scan, 0xff, 0xc4, 0xff, 0xff, 0xff, 0xd9]],
		['長さが後ろの画像まで届く', [...scan, 0xff, 0xfe, 0, 60, 0xff, 0xd9]],
	];
	for (const [name, main] of cases) {
		const input = withTrailingGpsImage(main);
		assert.equal(hasExifHeader(input), true, name);
		const result = stripMetadata(input, 'jpeg');
		assert.equal(hasExifHeader(result.data), false, name);
		assert.deepEqual([...result.data.subarray(0, scan.length)], scan, name);
	}
});

test('どの1バイトが壊れても、EXIF を残したまま成功しない（#1025）', () => {
	const main = [
		...buildJpegWithExif(buildGpsTiff('MM')).subarray(0, -TAIL_LENGTH),
		...[0xff, 0xc0, 0, 2, 0xff, 0xdb, 0, 5, 1, 2, 3],
		...[0xff, 0xda, 0, 4, 1, 2, 0x11, 0xff, 0],
		...[0x22, 0xff, 0xc4, 0, 4, 9, 9, 0xff, 0xda, 0, 2, 0x33, 0xff, 0xd9],
	];
	const original = withTrailingGpsImage(main);
	const exifHeaders = [6, main.length + 6];
	let succeeded = 0;
	for (let at = 3; at < main.length; at++) {
		// EXIF の識別子そのものが壊れたものは、EXIF として読めないので対象外
		if (exifHeaders.some((start) => at >= start && at < start + 10)) continue;
		for (const value of [
			0x00, 0x01, 0x10, 0x7f, 0xd8, 0xd9, 0xda, 0xe1, 0xff,
		]) {
			const input = original.slice();
			input[at] = value;
			let data: Uint8Array;
			try {
				data = stripMetadata(input, 'jpeg').data;
			} catch {
				continue;
			}
			succeeded++;
			assert.equal(hasExifHeader(data), false, `${at} バイト目が ${value}`);
		}
	}
	assert.ok(succeeded > 0);
});

test('余分なバイトがあっても開ける JPEG は、余分なバイトを除いて処理し、警告する（#1025）', () => {
	const exif = [
		...buildJpegWithExif(buildGpsTiff('II')).subarray(2, -TAIL_LENGTH),
	];
	const image = [0xff, 0xc0, 0, 2, 0xff, 0xda, 0, 2, 0x11, 0xff, 0xd9];
	const input = [0xff, 0xd8, ...exif, 0x12, 0x34, 0xff, 0x00, ...image];
	const result = stripMetadata(new Uint8Array(input), 'jpeg');
	assert.deepEqual([...result.data], [0xff, 0xd8, ...image]);
	assert.equal(result.warnings.length, 1);
	assert.match(result.warnings[0], /壊れている部分を取り除きました/);
});

// ---------------------------------------------------------------------------
// 残すものを名指しする削除（#1101）
// ---------------------------------------------------------------------------

function jpegSegment(marker: number, payload: number[]): number[] {
	return [0xff, marker, ...u16be(payload.length + 2), ...payload];
}

/** 出力に含まれるセグメントのマーカーを、SOS の手前まで順に返す */
function listMarkers(data: Uint8Array): number[] {
	const markers: number[] = [];
	let i = 2;
	while (i + 4 <= data.length && data[i] === 0xff) {
		const marker = data[i + 1];
		markers.push(marker);
		if (marker === 0xda) break;
		i += 2 + ((data[i + 2] << 8) | data[i + 3]);
	}
	return markers;
}

function includesAscii(data: Uint8Array, text: string): boolean {
	return Buffer.from(data).includes(Buffer.from(text, 'latin1'));
}

const JFIF_APP0 = jpegSegment(0xe0, [
	...asciiBytes('JFIF\0'),
	1,
	2,
	1,
	0,
	72,
	0,
	72,
	0,
	0,
]);
const DQT = jpegSegment(0xdb, [0, ...new Array(64).fill(1)]);
const SOF0 = jpegSegment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]);
const DHT = jpegSegment(0xc4, [0, ...new Array(16).fill(0)]);
const DRI = jpegSegment(0xdd, [0, 4]);
const SCAN = [
	...jpegSegment(0xda, [1, 1, 0, 0, 63, 0]),
	0x12,
	0x34,
	0xff,
	0xd9,
];
const DISPLAY_TABLES = [...DQT, ...SOF0, ...DHT, ...DRI];

const REMOVED_SEGMENTS: [string, number[]][] = [
	['COM（コメント）', jpegSegment(0xfe, asciiBytes('SECRET_COM by Taro'))],
	[
		'APP0 の JFXX（サムネイル）',
		jpegSegment(0xe0, asciiBytes('JFXX\0SECRET_JFXX')),
	],
	[
		'APP1 の EXIF・XMP 以外',
		jpegSegment(0xe1, asciiBytes('FLIR\0SECRET_FLIR')),
	],
	...[0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xef].map(
		(marker): [string, number[]] => [
			`APP${marker - 0xe0}（メーカー独自）`,
			jpegSegment(marker, asciiBytes(`SECRET_APP${marker - 0xe0}`)),
		],
	),
	['APP11（JUMBF・C2PA）', jpegSegment(0xeb, asciiBytes('JP\0\0SECRET_C2PA'))],
	[
		'APP12（Picture Info・Ducky）',
		jpegSegment(0xec, asciiBytes('Ducky\0SECRET_DUCKY')),
	],
	[
		'APP13 の Photoshop 3.0 以外',
		jpegSegment(0xed, asciiBytes('Adobe_Photoshop2.5:SECRET_PS25')),
	],
	['APP2 の ICC 以外', jpegSegment(0xe2, asciiBytes('FPXR\0SECRET_FPXR'))],
	['APP14 の Adobe 以外', jpegSegment(0xee, asciiBytes('OTHER\0SECRET_APP14'))],
	['JPG 拡張（0xF0）', jpegSegment(0xf0, asciiBytes('SECRET_JPG0'))],
];

for (const [label, segment] of REMOVED_SEGMENTS) {
	test(`stripMetadata: ${label} を残さず、画像のデータは1バイトも変えない（#1101）`, () => {
		const input = new Uint8Array([
			0xff,
			0xd8,
			...JFIF_APP0,
			...segment,
			...DISPLAY_TABLES,
			...SCAN,
		]);
		const result = stripMetadata(input, 'jpeg');
		assert.deepEqual(
			result.data,
			new Uint8Array([0xff, 0xd8, ...JFIF_APP0, ...DISPLAY_TABLES, ...SCAN]),
		);
		assert.equal(includesAscii(result.data, 'SECRET_'), false);
		assert.equal(result.warnings.length, 1);
		assert.match(result.warnings[0], /EXIF以外の付帯情報/);
	});
}

test('stripMetadata: ICC（APP2）・Adobe（APP14）・表・フレームは残し、知らせも出さない（#1101）', () => {
	const icc = jpegSegment(0xe2, [...asciiBytes('ICC_PROFILE\0'), 1, 1, 9, 9]);
	const adobe = jpegSegment(0xee, [
		...asciiBytes('Adobe'),
		0,
		100,
		0,
		0,
		0,
		0,
		2,
	]);
	const input = new Uint8Array([
		0xff,
		0xd8,
		...JFIF_APP0,
		...icc,
		...adobe,
		...DISPLAY_TABLES,
		...SCAN,
	]);
	const result = stripMetadata(input, 'jpeg');
	assert.deepEqual(result.data, input);
	assert.deepEqual(result.warnings, []);
	assert.deepEqual(
		listMarkers(result.data),
		[0xe0, 0xe2, 0xee, 0xdb, 0xc0, 0xc4, 0xdd, 0xda],
	);
});

test('stripMetadata: EXIF・XMP・IPTC・MPF だけを消したときは、追加の知らせを出さない（#1101）', () => {
	const input = new Uint8Array([
		0xff,
		0xd8,
		...JFIF_APP0,
		...jpegSegment(0xe1, [...asciiBytes('Exif\0\0'), 0x49, 0x49]),
		...jpegSegment(0xe1, asciiBytes('http://ns.adobe.com/xap/1.0/\0<x/>')),
		...jpegSegment(0xed, asciiBytes('Photoshop 3.0\x008BIM')),
		...jpegSegment(0xe2, [...asciiBytes('MPF\0'), 0x49, 0x49, 0x2a, 0]),
		...DISPLAY_TABLES,
		...SCAN,
	]);
	const result = stripMetadata(input, 'jpeg');
	assert.deepEqual(
		result.data,
		new Uint8Array([0xff, 0xd8, ...JFIF_APP0, ...DISPLAY_TABLES, ...SCAN]),
	);
	assert.deepEqual(result.warnings, []);
});

test('stripMetadata: JFIF の APP0 に付いたサムネイルを落とし、ヘッダーだけを残す（#1101）', () => {
	const thumbnail = asciiBytes('SECRET_THUMBNAIL_RGB'); // 幅2×高さ… の画素のつもりの20バイト
	const withThumbnail = jpegSegment(0xe0, [
		...asciiBytes('JFIF\0'),
		1,
		2,
		1,
		0,
		72,
		0,
		72,
		2,
		3,
		...thumbnail,
	]);
	const input = new Uint8Array([
		0xff,
		0xd8,
		...withThumbnail,
		...DISPLAY_TABLES,
		...SCAN,
	]);
	const result = stripMetadata(input, 'jpeg', { keepOrientation: 6 });
	assert.equal(includesAscii(result.data, 'SECRET_'), false);
	// 版・単位・密度はそのまま、サムネイルの寸法は 0×0
	assert.deepEqual(
		[...result.data.subarray(2, 20)],
		[...JFIF_APP0.slice(0, 16), 0, 0],
	);
	// 向きの EXIF は、短くした APP0 の直後に入る
	assert.deepEqual(listMarkers(result.data).slice(0, 2), [0xe0, 0xe1]);
	assert.equal(parseExif(result.data).orientation, 6);
	assert.match(result.warnings.join(), /EXIF以外の付帯情報/);
});

test('stripMetadata: いろいろな領域を足した JPEG でも、もう一度かけると同じ結果になる（#1101）', () => {
	const input = new Uint8Array([
		0xff,
		0xd8,
		...JFIF_APP0,
		...REMOVED_SEGMENTS.flatMap(([, segment]) => segment),
		...DISPLAY_TABLES,
		...SCAN,
	]);
	const once = stripMetadata(input, 'jpeg', { keepOrientation: 8 });
	const twice = stripMetadata(once.data, 'jpeg', { keepOrientation: 8 });
	assert.deepEqual(twice.data, once.data);
	assert.deepEqual(twice.warnings, []);
	assert.equal(includesAscii(once.data, 'SECRET_'), false);
});
