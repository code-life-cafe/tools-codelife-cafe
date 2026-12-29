// exif.ts — EXIF 表示・削除のコアロジック（純粋関数中心）
// 処理はすべてブラウザ内で完結し、画像はサーバーへ送信しない。
//
// TIFF IFD パースは DataView でゼロ依存実装。
// EXIF の表示は JPEG・TIFF・WebP に対応する。
// メタデータ除去は JPEG のセグメント除去（ピクセル非改変）だけで、
// WebP/TIFF の除去は未対応（stripMetadata が理由を示すエラーを返す）。

import {
	BATCH_MAX_FILE_COUNT,
	BATCH_TOTAL_SIZE_LIMIT_BYTES,
	BYTES_PER_MB,
	FILE_SIZE_LIMITS_MB,
} from '../constants.ts';

// ---------------------------------------------------------------------------
// 型定義
// ---------------------------------------------------------------------------

export type GpsCoord = { lat: number; lng: number; altitude?: number };

export type ExifTag = {
	tagId: number;
	label: string;
	value: string;
	group: 'camera' | 'datetime' | 'gps' | 'other';
};

export type ExifData = {
	hasExif: boolean;
	hasGps: boolean;
	gps?: GpsCoord;
	tags: ExifTag[];
	orientation?: number;
};

export type ImageInputValidation =
	| { ok: true; format: 'jpeg' | 'tiff' | 'webp' }
	| {
			ok: false;
			reason:
				| 'unsupported-type'
				| 'too-large'
				| 'too-many-files'
				| 'total-size-exceeded'
				| 'invalid-signature';
			message: string;
	  };

export type BatchValidation =
	| { ok: true }
	| {
			ok: false;
			reason: 'too-many-files' | 'total-size-exceeded';
			message: string;
	  };

export type StripResult = { data: Uint8Array; warnings: string[] };

// ---------------------------------------------------------------------------
// 上限値
// ---------------------------------------------------------------------------

export const MAX_FILE_SIZE_BYTES = FILE_SIZE_LIMITS_MB.EXIF * BYTES_PER_MB;
export const MAX_BATCH_FILES = BATCH_MAX_FILE_COUNT;
export const MAX_TOTAL_INPUT_BYTES = BATCH_TOTAL_SIZE_LIMIT_BYTES;

// ---------------------------------------------------------------------------
// TIFF 型サイズ
// ---------------------------------------------------------------------------

const TIFF_TYPE_SIZE: Record<number, number> = {
	1: 1, // BYTE
	2: 1, // ASCII
	3: 2, // SHORT
	4: 4, // LONG
	5: 8, // RATIONAL (2×LONG)
	7: 1, // UNDEFINED
	9: 4, // SLONG
	10: 8, // SRATIONAL
};

const MAX_IFD_DEPTH = 4;

// ---------------------------------------------------------------------------
// タグ定義
// ---------------------------------------------------------------------------

type TagDef = {
	label: string;
	group: ExifTag['group'];
	format?: (v: string) => string;
};

const IFD0_TAGS: Record<number, TagDef> = {
	271: { label: 'メーカー', group: 'camera' },
	272: { label: 'モデル', group: 'camera' },
	274: { label: '回転情報', group: 'other' },
	305: { label: 'ソフトウェア', group: 'other' },
};

const EXIF_IFD_TAGS: Record<number, TagDef> = {
	36867: { label: '撮影日時', group: 'datetime' },
	33434: {
		label: 'シャッター速度',
		group: 'camera',
		format: (v) => `${v}秒`,
	},
	33437: { label: '絞り値', group: 'camera', format: (v) => `f/${v}` },
	34855: { label: 'ISO感度', group: 'camera', format: (v) => `ISO ${v}` },
	37386: {
		label: '焦点距離',
		group: 'camera',
		format: (v) => `${v}mm`,
	},
	42036: { label: 'レンズ', group: 'camera' },
};

const GPS_TAGS: Record<number, TagDef> = {
	1: { label: '緯度基準', group: 'gps' },
	2: { label: '緯度', group: 'gps' },
	3: { label: '経度基準', group: 'gps' },
	4: { label: '経度', group: 'gps' },
	5: { label: '高度基準', group: 'gps' },
	6: { label: '高度', group: 'gps' },
};

// ---------------------------------------------------------------------------
// APP1/APP13 識別子
// ---------------------------------------------------------------------------

const EXIF_ID = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
const XMP_ID_STR = 'http://ns.adobe.com/xap/1.0/\0';
const EXTENDED_XMP_ID_STR = 'http://ns.adobe.com/xmp/extension/\0';
const IPTC_ID_STR = 'Photoshop 3.0\0';
const MPF_ID_STR = 'MPF\0';

function matchBytes(
	data: Uint8Array,
	offset: number,
	pattern: number[],
): boolean {
	if (offset + pattern.length > data.length) return false;
	for (let i = 0; i < pattern.length; i++) {
		if (data[offset + i] !== pattern[i]) return false;
	}
	return true;
}

function matchAscii(data: Uint8Array, offset: number, str: string): boolean {
	if (offset + str.length > data.length) return false;
	for (let i = 0; i < str.length; i++) {
		if (data[offset + i] !== str.charCodeAt(i)) return false;
	}
	return true;
}

// ---------------------------------------------------------------------------
// バリデーション
// ---------------------------------------------------------------------------

function detectFormat(bytes: Uint8Array): 'jpeg' | 'tiff' | 'webp' | null {
	if (bytes.length < 4) return null;
	// JPEG: FF D8 FF
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return 'jpeg';
	}
	// TIFF: "II" 2A 00 or "MM" 00 2A
	if (
		(bytes[0] === 0x49 &&
			bytes[1] === 0x49 &&
			bytes[2] === 0x2a &&
			bytes[3] === 0x00) ||
		(bytes[0] === 0x4d &&
			bytes[1] === 0x4d &&
			bytes[2] === 0x00 &&
			bytes[3] === 0x2a)
	) {
		return 'tiff';
	}
	// WebP: "RIFF" .... "WEBP"
	if (bytes.length >= 12) {
		const riff =
			bytes[0] === 0x52 &&
			bytes[1] === 0x49 &&
			bytes[2] === 0x46 &&
			bytes[3] === 0x46;
		const webp =
			bytes[8] === 0x57 &&
			bytes[9] === 0x45 &&
			bytes[10] === 0x42 &&
			bytes[11] === 0x50;
		if (riff && webp) return 'webp';
	}
	return null;
}

export async function validateImageFile(
	file: File,
): Promise<ImageInputValidation> {
	if (file.size > MAX_FILE_SIZE_BYTES) {
		return {
			ok: false,
			reason: 'too-large',
			message: `ファイルサイズが上限（50MB）を超えています: ${file.name}`,
		};
	}
	const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
	const format = detectFormat(head);
	if (!format) {
		return {
			ok: false,
			reason: 'invalid-signature',
			message: `対応していない画像形式です: ${file.name}`,
		};
	}
	return { ok: true, format };
}

export function validateBatch(files: FileList | File[]): BatchValidation {
	const list = Array.from(files);
	if (list.length > MAX_BATCH_FILES) {
		return {
			ok: false,
			reason: 'too-many-files',
			message: `一度に処理できるファイルは${MAX_BATCH_FILES}枚までです（${list.length}枚選択されています）`,
		};
	}
	const total = list.reduce((sum, f) => sum + f.size, 0);
	if (total > MAX_TOTAL_INPUT_BYTES) {
		return {
			ok: false,
			reason: 'total-size-exceeded',
			message: `合計ファイルサイズが上限（300MB）を超えています`,
		};
	}
	return { ok: true };
}

// ---------------------------------------------------------------------------
// TIFF IFD パーサ（内部）
// ---------------------------------------------------------------------------

type IfdContext = {
	view: DataView;
	tiffStart: number;
	tiffLength: number;
	little: boolean;
	visited: Set<number>;
};

function readU16(ctx: IfdContext, abs: number): number {
	return ctx.view.getUint16(abs, ctx.little);
}

function readU32(ctx: IfdContext, abs: number): number {
	return ctx.view.getUint32(abs, ctx.little);
}

function readS32(ctx: IfdContext, abs: number): number {
	return ctx.view.getInt32(abs, ctx.little);
}

function inBounds(ctx: IfdContext, abs: number, size: number): boolean {
	return abs >= ctx.tiffStart && abs + size <= ctx.tiffStart + ctx.tiffLength;
}

function readRational(ctx: IfdContext, abs: number): number {
	if (!inBounds(ctx, abs, 8)) return 0;
	const num = readU32(ctx, abs);
	const den = readU32(ctx, abs + 4);
	return den === 0 ? 0 : num / den;
}

function readSRational(ctx: IfdContext, abs: number): number {
	if (!inBounds(ctx, abs, 8)) return 0;
	const num = readS32(ctx, abs);
	const den = readS32(ctx, abs + 4);
	return den === 0 ? 0 : num / den;
}

function readAscii(data: Uint8Array, offset: number, count: number): string {
	let s = '';
	const end = Math.min(offset + count, data.length);
	for (let i = offset; i < end; i++) {
		const c = data[i];
		if (c === 0) break;
		s += String.fromCharCode(c);
	}
	return s;
}

function readTagValue(
	ctx: IfdContext,
	data: Uint8Array,
	entryAbs: number,
): { type: number; count: number; strVal: string; ratVal: number } {
	const type = readU16(ctx, entryAbs + 2);
	const count = readU32(ctx, entryAbs + 4);
	const typeSize = TIFF_TYPE_SIZE[type] ?? 1;

	if (count > 1_000_000 || typeSize === 0) {
		return { type, count, strVal: '', ratVal: 0 };
	}

	const totalSize = count * typeSize;
	let valAbs: number;
	if (totalSize <= 4) {
		valAbs = entryAbs + 8;
	} else {
		const offset = readU32(ctx, entryAbs + 8);
		valAbs = ctx.tiffStart + offset;
	}

	if (!inBounds(ctx, valAbs, Math.min(totalSize, 4096))) {
		return { type, count, strVal: '', ratVal: 0 };
	}

	if (type === 2) {
		// ASCII
		return {
			type,
			count,
			strVal: readAscii(data, valAbs, count),
			ratVal: 0,
		};
	}
	if (type === 3) {
		// SHORT
		return {
			type,
			count,
			strVal: String(readU16(ctx, valAbs)),
			ratVal: readU16(ctx, valAbs),
		};
	}
	if (type === 4) {
		// LONG
		return {
			type,
			count,
			strVal: String(readU32(ctx, valAbs)),
			ratVal: readU32(ctx, valAbs),
		};
	}
	if (type === 5) {
		// RATIONAL
		const r = readRational(ctx, valAbs);
		const num = readU32(ctx, valAbs);
		const den = readU32(ctx, valAbs + 4);
		const display = den === 0 ? '0' : den === 1 ? String(num) : `${num}/${den}`;
		return { type, count, strVal: display, ratVal: r };
	}
	if (type === 10) {
		// SRATIONAL
		const r = readSRational(ctx, valAbs);
		return { type, count, strVal: String(r), ratVal: r };
	}
	if (type === 1 || type === 7) {
		// BYTE / UNDEFINED
		return {
			type,
			count,
			strVal: String(data[valAbs]),
			ratVal: data[valAbs],
		};
	}
	if (type === 9) {
		// SLONG
		const v = readS32(ctx, valAbs);
		return { type, count, strVal: String(v), ratVal: v };
	}
	return { type, count, strVal: '', ratVal: 0 };
}

function readGpsRationals(
	ctx: IfdContext,
	entryAbs: number,
): [number, number, number] | null {
	const count = readU32(ctx, entryAbs + 4);
	if (count !== 3) return null;
	const totalSize = 3 * 8;
	let valAbs: number;
	if (totalSize <= 4) {
		valAbs = entryAbs + 8;
	} else {
		const offset = readU32(ctx, entryAbs + 8);
		valAbs = ctx.tiffStart + offset;
	}
	if (!inBounds(ctx, valAbs, 24)) return null;
	return [
		readRational(ctx, valAbs),
		readRational(ctx, valAbs + 8),
		readRational(ctx, valAbs + 16),
	];
}

type ParsedIfd = {
	tags: ExifTag[];
	exifIfdOffset?: number;
	gpsIfdOffset?: number;
	orientation?: number;
};

function parseIfd(
	ctx: IfdContext,
	data: Uint8Array,
	ifdAbs: number,
	tagDefs: Record<number, TagDef>,
	depth: number,
): ParsedIfd {
	const result: ParsedIfd = { tags: [] };
	if (depth > MAX_IFD_DEPTH) return result;

	const relOffset = ifdAbs - ctx.tiffStart;
	if (ctx.visited.has(relOffset)) return result;
	ctx.visited.add(relOffset);

	if (!inBounds(ctx, ifdAbs, 2)) return result;
	const count = readU16(ctx, ifdAbs);
	if (count > 1000) return result;

	let entry = ifdAbs + 2;
	for (let n = 0; n < count; n++) {
		if (!inBounds(ctx, entry, 12)) break;
		const tagId = readU16(ctx, entry);

		if (tagId === 0x8769) {
			result.exifIfdOffset = readU32(ctx, entry + 8);
		} else if (tagId === 0x8825) {
			result.gpsIfdOffset = readU32(ctx, entry + 8);
		}

		if (tagId === 0x0112) {
			const v = readTagValue(ctx, data, entry);
			result.orientation = v.ratVal;
		}

		const def = tagDefs[tagId];
		if (def) {
			const v = readTagValue(ctx, data, entry);
			let displayValue = v.strVal;
			if (def.format) displayValue = def.format(displayValue);
			result.tags.push({
				tagId,
				label: def.label,
				value: displayValue,
				group: def.group,
			});
		}

		entry += 12;
	}
	return result;
}

// ---------------------------------------------------------------------------
// GPS 変換
// ---------------------------------------------------------------------------

function dmsToDecimal(dms: [number, number, number], ref: string): number {
	const [deg, min, sec] = dms;
	let decimal = deg + min / 60 + sec / 3600;
	if (ref === 'S' || ref === 'W') decimal = -decimal;
	return decimal;
}

type GpsRawData = {
	latRef?: string;
	latDms?: [number, number, number];
	lngRef?: string;
	lngDms?: [number, number, number];
	altRef?: number;
	alt?: number;
};

function parseGpsIfd(
	ctx: IfdContext,
	data: Uint8Array,
	ifdAbs: number,
	depth: number,
): { tags: ExifTag[]; gps?: GpsCoord } {
	const tags: ExifTag[] = [];
	const raw: GpsRawData = {};

	if (depth > MAX_IFD_DEPTH) return { tags };

	const relOffset = ifdAbs - ctx.tiffStart;
	if (ctx.visited.has(relOffset)) return { tags };
	ctx.visited.add(relOffset);

	if (!inBounds(ctx, ifdAbs, 2)) return { tags };
	const count = readU16(ctx, ifdAbs);
	if (count > 1000) return { tags };

	let entry = ifdAbs + 2;
	for (let n = 0; n < count; n++) {
		if (!inBounds(ctx, entry, 12)) break;
		const tagId = readU16(ctx, entry);

		if (tagId === 0x0001) {
			const v = readTagValue(ctx, data, entry);
			raw.latRef = v.strVal;
		} else if (tagId === 0x0002) {
			raw.latDms = readGpsRationals(ctx, entry) ?? undefined;
		} else if (tagId === 0x0003) {
			const v = readTagValue(ctx, data, entry);
			raw.lngRef = v.strVal;
		} else if (tagId === 0x0004) {
			raw.lngDms = readGpsRationals(ctx, entry) ?? undefined;
		} else if (tagId === 0x0005) {
			const v = readTagValue(ctx, data, entry);
			raw.altRef = v.ratVal;
		} else if (tagId === 0x0006) {
			const v = readTagValue(ctx, data, entry);
			raw.alt = v.ratVal;
		}

		const def = GPS_TAGS[tagId];
		if (def) {
			const v = readTagValue(ctx, data, entry);
			tags.push({
				tagId,
				label: def.label,
				value: v.strVal,
				group: 'gps',
			});
		}

		entry += 12;
	}

	let gps: GpsCoord | undefined;
	if (raw.latDms && raw.lngDms && raw.latRef && raw.lngRef) {
		const lat = dmsToDecimal(raw.latDms, raw.latRef);
		const lng = dmsToDecimal(raw.lngDms, raw.lngRef);
		gps = { lat, lng };
		if (raw.alt != null) {
			gps.altitude = raw.altRef === 1 ? -raw.alt : raw.alt;
		}

		tags.push({
			tagId: 0xf001,
			label: '緯度（十進）',
			value: `${lat.toFixed(6)}°`,
			group: 'gps',
		});
		tags.push({
			tagId: 0xf002,
			label: '経度（十進）',
			value: `${lng.toFixed(6)}°`,
			group: 'gps',
		});
		if (gps.altitude != null) {
			tags.push({
				tagId: 0xf003,
				label: '高度',
				value: `${gps.altitude.toFixed(1)}m`,
				group: 'gps',
			});
		}
	}

	return { tags, gps };
}

// ---------------------------------------------------------------------------
// parseExif（公開）
// ---------------------------------------------------------------------------

const EMPTY_EXIF: ExifData = {
	hasExif: false,
	hasGps: false,
	tags: [],
};

function findExifApp1(
	bytes: Uint8Array,
): { tiffStart: number; tiffLength: number } | null {
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
		return null;
	}
	let i = 2;
	while (i + 4 <= bytes.length) {
		if (bytes[i] !== 0xff) break;
		// マーカー前の 0xFF は詰め物（JPEG 仕様 B.1.1.2）。読み飛ばして同期を保つ
		if (bytes[i + 1] === 0xff) {
			i++;
			continue;
		}
		const marker = bytes[i + 1];
		if (marker === 0xda || marker === 0xd9) break;
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			i += 2;
			continue;
		}
		const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
		if (segLen < 2) break;
		if (marker === 0xe1 && matchBytes(bytes, i + 4, EXIF_ID)) {
			const tiffStart = i + 4 + 6; // skip marker(2) + length(2) + "Exif\0\0"(6)
			const tiffLength = segLen - 2 - 6; // length includes its own 2 bytes
			if (tiffLength < 8) return null;
			return { tiffStart, tiffLength };
		}
		i += 2 + segLen;
	}
	return null;
}

/** TIFF はファイル全体が EXIF と同じ IFD 構造を持つ */
function findTiffBlock(
	bytes: Uint8Array,
): { tiffStart: number; tiffLength: number } | null {
	return detectFormat(bytes) === 'tiff'
		? { tiffStart: 0, tiffLength: bytes.length }
		: null;
}

/** WebP（RIFF）の EXIF チャンクを探す。中身は TIFF ヘッダーから始まる */
function findWebpExifChunk(
	bytes: Uint8Array,
): { tiffStart: number; tiffLength: number } | null {
	if (detectFormat(bytes) !== 'webp') return null;
	let i = 12;
	while (i + 8 <= bytes.length) {
		const size =
			(bytes[i + 4] |
				(bytes[i + 5] << 8) |
				(bytes[i + 6] << 16) |
				(bytes[i + 7] << 24)) >>>
			0;
		const dataStart = i + 8;
		if (matchAscii(bytes, i, 'EXIF')) {
			let tiffStart = dataStart;
			let tiffLength = Math.min(size, bytes.length - dataStart);
			// "Exif\0\0" を前置する書き出しもあるため読み飛ばす
			if (matchBytes(bytes, tiffStart, EXIF_ID)) {
				tiffStart += EXIF_ID.length;
				tiffLength -= EXIF_ID.length;
			}
			return tiffLength >= 8 ? { tiffStart, tiffLength } : null;
		}
		// チャンクは偶数境界にそろえる
		i = dataStart + size + (size % 2);
	}
	return null;
}

export function parseExif(bytes: Uint8Array): ExifData {
	try {
		const tiffFile = findTiffBlock(bytes);
		const app1 = findExifApp1(bytes) ?? tiffFile ?? findWebpExifChunk(bytes);
		if (!app1) return EMPTY_EXIF;

		const { tiffStart, tiffLength } = app1;
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

		const bo0 = bytes[tiffStart];
		const bo1 = bytes[tiffStart + 1];
		const little = bo0 === 0x49 && bo1 === 0x49;
		if (!little && !(bo0 === 0x4d && bo1 === 0x4d)) return EMPTY_EXIF;

		const ctx: IfdContext = {
			view,
			tiffStart,
			tiffLength,
			little,
			visited: new Set(),
		};

		const magic = readU16(ctx, tiffStart + 2);
		if (magic !== 0x002a) return EMPTY_EXIF;

		const ifd0Offset = readU32(ctx, tiffStart + 4);
		const ifd0Abs = tiffStart + ifd0Offset;

		const ifd0 = parseIfd(ctx, bytes, ifd0Abs, IFD0_TAGS, 0);
		const allTags: ExifTag[] = [...ifd0.tags];
		let orientation = ifd0.orientation;
		let gps: GpsCoord | undefined;

		if (ifd0.exifIfdOffset != null) {
			const exifAbs = tiffStart + ifd0.exifIfdOffset;
			const exifIfd = parseIfd(ctx, bytes, exifAbs, EXIF_IFD_TAGS, 1);
			allTags.push(...exifIfd.tags);
			if (orientation == null) orientation = exifIfd.orientation;
		}

		if (ifd0.gpsIfdOffset != null) {
			const gpsAbs = tiffStart + ifd0.gpsIfdOffset;
			const gpsResult = parseGpsIfd(ctx, bytes, gpsAbs, 1);
			allTags.push(...gpsResult.tags);
			gps = gpsResult.gps;
		}

		// TIFF は画像の構造自体が IFD なので、表示対象のタグがなければ EXIF なしとする
		if (tiffFile && allTags.length === 0 && gps == null) return EMPTY_EXIF;

		return {
			hasExif: true,
			hasGps: gps != null,
			gps,
			tags: allTags,
			orientation,
		};
	} catch {
		return EMPTY_EXIF;
	}
}

// ---------------------------------------------------------------------------
// hasGps（公開）
// ---------------------------------------------------------------------------

export function hasGps(exif: ExifData): boolean {
	return exif.hasGps;
}

// ---------------------------------------------------------------------------
// stripMetadata（公開）— JPEG セグメント除去（純粋関数）
// ---------------------------------------------------------------------------

export type StripOptions = {
	/**
	 * 残す回転情報（EXIF の Orientation、2〜8）。指定すると、ほかのメタデータを
	 * すべて消したうえで、この値だけを持つ最小の EXIF を書き戻す。
	 * 回転情報まで消すと、画素を回さない限り、縦に撮った写真が横倒しで開くため。
	 * 1・範囲外・未指定のときは EXIF を残さない。
	 */
	keepOrientation?: number | null;
};

/** 見た目の向きを変える Orientation（2〜8）か。1 は「そのまま」なので残す必要がない */
export function isRotatingOrientation(
	orientation: number | null | undefined,
): orientation is number {
	return (
		typeof orientation === 'number' &&
		Number.isInteger(orientation) &&
		orientation >= 2 &&
		orientation <= 8
	);
}

export function stripMetadata(
	bytes: Uint8Array,
	format: 'jpeg' | 'tiff' | 'webp',
	options: StripOptions = {},
): StripResult {
	if (format !== 'jpeg') {
		throw new Error(
			'この形式ではメタデータのロスレス削除ができないため、再エンコードが必要です。',
		);
	}

	const stripped = stripJpegMetadata(bytes);
	if (!isRotatingOrientation(options.keepOrientation)) return stripped;
	return {
		data: insertOrientationExif(stripped.data, options.keepOrientation),
		warnings: stripped.warnings,
	};
}

/**
 * Orientation だけを持つ EXIF の APP1 セグメント（36バイト）を作る。
 * 値はこの関数が決めた1バイトだけで、元の EXIF からは何も写さない。
 */
function buildOrientationApp1(orientation: number): Uint8Array {
	return new Uint8Array([
		0xff,
		0xe1,
		0x00,
		0x22, // セグメント長 34（長さ2 + Exif識別子6 + TIFF 26）
		...EXIF_ID,
		0x4d,
		0x4d,
		0x00,
		0x2a, // TIFF ヘッダー（ビッグエンディアン）
		0x00,
		0x00,
		0x00,
		0x08, // IFD0 の位置
		0x00,
		0x01, // エントリ数 1
		0x01,
		0x12, // タグ 0x0112（Orientation）
		0x00,
		0x03, // 型 SHORT
		0x00,
		0x00,
		0x00,
		0x01, // 個数 1
		0x00,
		orientation,
		0x00,
		0x00, // 値（左詰め）
		0x00,
		0x00,
		0x00,
		0x00, // 次の IFD なし
	]);
}

/**
 * メタデータを消した JPEG に、Orientation だけの EXIF を差し込む。
 * 位置は SOI の直後。JFIF の APP0 があれば、その直後（JFIF は APP0 を先頭に置く決まり）。
 */
function insertOrientationExif(
	jpeg: Uint8Array,
	orientation: number,
): Uint8Array {
	if (jpeg.length < 2 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
	let insertAt = 2;
	if (jpeg.length >= 6 && jpeg[2] === 0xff && jpeg[3] === 0xe0) {
		const app0End = 4 + ((jpeg[4] << 8) | jpeg[5]);
		if (app0End <= jpeg.length) insertAt = app0End;
	}
	const app1 = buildOrientationApp1(orientation);
	const result = new Uint8Array(jpeg.length + app1.length);
	result.set(jpeg.subarray(0, insertAt), 0);
	result.set(app1, insertAt);
	result.set(jpeg.subarray(insertAt), insertAt + app1.length);
	return result;
}

function isExifApp1(data: Uint8Array, payloadStart: number): boolean {
	return matchBytes(data, payloadStart, EXIF_ID);
}

function isXmpApp1(data: Uint8Array, payloadStart: number): boolean {
	return (
		matchAscii(data, payloadStart, XMP_ID_STR) ||
		matchAscii(data, payloadStart, EXTENDED_XMP_ID_STR)
	);
}

function isIptcApp13(data: Uint8Array, payloadStart: number): boolean {
	return matchAscii(data, payloadStart, IPTC_ID_STR);
}

/** セグメントの途中に EXIF（TIFF ヘッダーつき）か XMP が埋まっているか */
function containsMetadata(
	data: Uint8Array,
	start: number,
	end: number,
): boolean {
	const segment = data.subarray(start, end);
	for (
		let i = segment.indexOf(0x45);
		i >= 0;
		i = segment.indexOf(0x45, i + 1)
	) {
		if (
			matchBytes(segment, i, EXIF_ID) &&
			(matchBytes(segment, i + 6, [0x49, 0x49, 0x2a, 0x00]) ||
				matchBytes(segment, i + 6, [0x4d, 0x4d, 0x00, 0x2a]))
		) {
			return true;
		}
	}
	for (
		let i = segment.indexOf(0x68);
		i >= 0;
		i = segment.indexOf(0x68, i + 1)
	) {
		if (isXmpApp1(segment, i)) return true;
	}
	return false;
}

const TRAILING_DATA_WARNING =
	'画像の後ろに付いていた追加データ（モーションフォト・HDR用の画像など）も削除しました。';

const OTHER_SEGMENTS_WARNING =
	'EXIF以外の付帯情報（コメント、埋め込みサムネイル、コンテンツ認証情報、メーカー独自の領域など）も削除しました。';

const JFIF_ID_STR = 'JFIF\0';
const ICC_ID_STR = 'ICC_PROFILE\0';
const ADOBE_ID_STR = 'Adobe';
/** サムネイルのない JFIF の APP0 のセグメント長（長さ2 + 識別子5 + 版2 + 単位1 + 密度4 + 寸法2） */
const JFIF_HEADER_SEGMENT_LENGTH = 16;

/**
 * 画像を正しく表示するのに要るセグメントか。ここで真になるものだけを出力に写す。
 * - 表・フレーム・スキャン: SOF0〜SOF15（DHT・DAC を含む）、SOS、DQT、DNL、DRI、DHP、EXP
 * - APP0 の JFIF（画素の密度）、APP2 の ICC プロファイル（色）、APP14 の Adobe（CMYK・YCCK の色変換）
 */
function isDisplaySegment(
	data: Uint8Array,
	marker: number,
	payloadStart: number,
): boolean {
	if (marker >= 0xc0 && marker <= 0xcf) return true;
	if (marker >= 0xda && marker <= 0xdf) return true;
	if (marker === 0xe0) return matchAscii(data, payloadStart, JFIF_ID_STR);
	if (marker === 0xe2) return matchAscii(data, payloadStart, ICC_ID_STR);
	if (marker === 0xee) return matchAscii(data, payloadStart, ADOBE_ID_STR);
	return false;
}

/** これまでも消していて、消したことを改めて知らせなくてよい領域（EXIF・XMP・IPTC・MPF）か */
function isKnownMetadataSegment(
	data: Uint8Array,
	marker: number,
	payloadStart: number,
): boolean {
	if (marker === 0xe1) {
		return isExifApp1(data, payloadStart) || isXmpApp1(data, payloadStart);
	}
	if (marker === 0xed) return isIptcApp13(data, payloadStart);
	if (marker === 0xe2) return matchAscii(data, payloadStart, MPF_ID_STR);
	return false;
}

function stripJpegMetadata(bytes: Uint8Array): StripResult {
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
		return { data: bytes, warnings: ['JPEG形式ではありません'] };
	}

	const chunks: Uint8Array[] = [];
	chunks.push(bytes.subarray(0, 2)); // SOI

	let i = 2;
	let hasFrameHeader = false;
	let hasImageData = false;
	const warnings: string[] = [];

	// 読み取れない部分は写さず、次のマーカーか打ち切りへ進む。
	// そのまま写すと、中に紛れた EXIF・GPS を残したまま「削除しました」と渡してしまう。
	let droppedBroken = false;
	// EXIF・XMP・IPTC・MPF 以外の付帯情報（コメント、メーカー独自の領域など）を捨てたか
	let droppedOther = false;

	while (i + 2 <= bytes.length) {
		const marker = bytes[i + 1];

		// マーカー前の 0xFF は詰め物。読み飛ばして同期を保つ
		if (bytes[i] === 0xff && marker === 0xff) {
			i++;
			continue;
		}
		// マーカーでない余分なバイト。デコーダーと同じように次のマーカーまで読み飛ばす
		if (bytes[i] !== 0xff || marker === 0x00) {
			droppedBroken = true;
			i++;
			continue;
		}
		// 主画像の SOI（先頭）より後に SOI が来たら、EOI が欠けたまま次の画像が
		// 始まっている。次の画像は独自の EXIF・GPS を持ち得るため、ここで打ち切る。
		if (marker === 0xd8) {
			warnings.push(TRAILING_DATA_WARNING);
			break;
		}
		if (marker === 0xd9) {
			// 主画像の EOI で打ち切る。後ろに連結された副画像（モーションフォト・
			// HDR のゲインマップなど）は独自の EXIF・GPS を持ち得るため出力しない。
			chunks.push(bytes.subarray(i, i + 2));
			if (i + 2 < bytes.length) warnings.push(TRAILING_DATA_WARNING);
			break;
		}

		// スタンドアロンマーカー
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			chunks.push(bytes.subarray(i, i + 2));
			i += 2;
			continue;
		}

		// 予約済みのマーカーや、長さがファイルに収まらないセグメントは、
		// デコーダーもここで読むのをやめる。以降は何が入っているか分からないので捨てる
		const segLen =
			i + 4 <= bytes.length ? (bytes[i + 2] << 8) | bytes[i + 3] : 0;
		const segEnd = i + 2 + segLen;
		if (marker < 0xc0 || segLen < 2 || segEnd > bytes.length) {
			droppedBroken = true;
			break;
		}

		const payloadStart = i + 4;
		// SOS のヘッダーに 0xFF は現れない。あれば長さが壊れて後ろを飲み込んでいて、
		// 続きを画像データとして写すと、後ろの画像の EXIF の途中から写してしまう
		if (
			marker === 0xda &&
			bytes.subarray(payloadStart, segEnd).includes(0xff)
		) {
			droppedBroken = true;
			break;
		}

		// 残すものを名指しする（#1101）。表示に要るセグメントだけを写し、それ以外
		// （COM、JFXX、C2PA の APP11、メーカー独自の APPn など）は、中身を調べずに捨てる。
		// 消すものを名指しする作りだと、知らない領域が「削除しました」のあとに残る。
		let skip = !isDisplaySegment(bytes, marker, payloadStart);
		if (skip && !isKnownMetadataSegment(bytes, marker, payloadStart)) {
			droppedOther = true;
		}
		// 埋め込みのサムネイルや、長さが壊れて後ろの画像を飲み込んだセグメント
		if (!skip && containsMetadata(bytes, payloadStart, segEnd)) skip = true;

		// JFIF の APP0 は、ヘッダーの後ろにサムネイルを持てる。ヘッダーだけを写す
		if (!skip && marker === 0xe0 && segLen > JFIF_HEADER_SEGMENT_LENGTH) {
			const header = bytes.slice(i, i + 2 + JFIF_HEADER_SEGMENT_LENGTH);
			header[2] = 0x00;
			header[3] = JFIF_HEADER_SEGMENT_LENGTH;
			header[16] = 0; // サムネイルの幅
			header[17] = 0; // サムネイルの高さ
			chunks.push(header);
			droppedOther = true;
			i = segEnd;
			continue;
		}

		if (!skip) {
			chunks.push(bytes.subarray(i, segEnd));
			// SOF0〜SOF15（DHT・JPG・DAC を除く）
			if (marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
				hasFrameHeader = true;
			}
		}

		i = segEnd;

		if (marker === 0xda) {
			hasImageData ||= i < bytes.length;
			// SOS の後はエントロピー符号化データ。次のマーカー（0xFF00 の
			// バイトスタッフィングと RSTn を除く）まで画像データとしてそのまま写す。
			const dataStart = i;
			while (i + 1 < bytes.length) {
				const next = bytes[i + 1];
				if (
					bytes[i] === 0xff &&
					next !== 0x00 &&
					next !== 0xff &&
					!(next >= 0xd0 && next <= 0xd7)
				) {
					break;
				}
				i++;
			}
			if (i + 1 >= bytes.length) i = bytes.length;
			chunks.push(bytes.subarray(dataStart, i));
		}
	}

	// 画像データまでたどれない画像や、画像の寸法（SOF）を1つも写せなかった画像は
	// 開けないので、「削除しました」と渡さない。SOF を写せないのは、壊れた部分と一緒に
	// 失った場合と、残す対象にないフレームのマーカー（JPEG-LS の 0xF7 など）の場合
	if (!hasImageData || !hasFrameHeader) {
		throw new Error(
			'画像データが見つからないため、処理できません。ファイルが壊れている可能性があります。',
		);
	}
	if (droppedBroken) {
		warnings.push(
			'ファイルの壊れている部分を取り除きました。画像が正しく表示されるか確認してください。',
		);
	}

	if (droppedOther) warnings.push(OTHER_SEGMENTS_WARNING);

	let totalLen = 0;
	for (const c of chunks) totalLen += c.length;
	const result = new Uint8Array(totalLen);
	let offset = 0;
	for (const c of chunks) {
		result.set(c, offset);
		offset += c.length;
	}

	return { data: result, warnings };
}

// ---------------------------------------------------------------------------
// Orientation を画像そのものに反映する（ブラウザ専用ヘルパー）
// ---------------------------------------------------------------------------

/**
 * canvas.toBlob の結果を検証する。null または0バイトはエンコード失敗とみなし、
 * 呼び出し元に無音で空ファイルを渡さないよう例外を投げる。
 */
export function assertEncodedBlob(blob: Blob | null): Blob {
	if (!blob || blob.size === 0) {
		throw new Error(
			'回転情報を画像に反映できませんでした（画像のエンコードに失敗）。別の画像でお試しください。',
		);
	}
	return blob;
}

/**
 * 回転情報（Orientation 2〜8）を画像そのものに反映した JPEG を返す。
 *
 * ブラウザのデコード（imageOrientation: 'from-image'）が向きを反映するので、
 * 得られた画像をそのまま描く。ここで自前の回転を重ねると二重に回る（#1084）。
 */
export async function bakeOrientation(
	bytes: Uint8Array,
	orientation: number,
): Promise<Uint8Array<ArrayBuffer>> {
	if (!isRotatingOrientation(orientation)) return new Uint8Array(bytes);

	const blob = new Blob([bytes.slice()], { type: 'image/jpeg' });
	const bmp = await createImageBitmap(blob, {
		imageOrientation: 'from-image',
	});

	const canvas = document.createElement('canvas');
	canvas.width = bmp.width;
	canvas.height = bmp.height;
	const ctx2d = canvas.getContext('2d');
	if (!ctx2d) {
		bmp.close();
		return new Uint8Array(bytes);
	}
	ctx2d.drawImage(bmp, 0, 0);
	bmp.close();

	const outBlob = await new Promise<Blob | null>((resolve) =>
		canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.95),
	);
	return new Uint8Array(await assertEncodedBlob(outBlob).arrayBuffer());
}
