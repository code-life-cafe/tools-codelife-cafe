// JPEG に付帯情報を足した入力と、出力の PDF の中身を調べる道具（unit と E2E で共有する）。
import {
	decodePDFRawStream,
	PDFArray,
	PDFDocument,
	PDFName,
	PDFRawStream,
} from 'pdf-lib';
import { stripMetadata } from '../../src/lib/tools/exif.ts';

const ascii = (text: string) => Uint8Array.from(text, (ch) => ch.charCodeAt(0));

function concat(parts: readonly Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

function segment(marker: number, payload: Uint8Array): Uint8Array {
	const length = payload.length + 2;
	return concat([
		Uint8Array.of(0xff, marker, length >> 8, length & 0xff),
		payload,
	]);
}

/** 出力に入っていてはいけない目印 */
export const EXTRA_MARKERS = {
	exif: 'EXTRA-EXIF-DESCRIPTION',
	xmp: 'EXTRA-XMP-PACKET',
	comment: 'EXTRA-COMMENT-TEXT',
	iptc: 'EXTRA-IPTC-CAPTION',
	trailing: 'EXTRA-TRAILING-DATA',
} as const;

/** 出力に残っているべき目印（色の再現に要る情報） */
export const KEPT_MARKERS = {
	icc: 'KEPT-ICC-PROFILE-BODY',
} as const;

/** Orientation と説明文（目印）を持つ EXIF の APP1 */
function exifSegment(orientation: number): Uint8Array {
	const description = ascii(`${EXTRA_MARKERS.exif}\0`);
	const tiff = new Uint8Array(8 + 2 + 12 * 2 + 4 + description.length);
	const view = new DataView(tiff.buffer);
	tiff.set(ascii('II'), 0);
	view.setUint16(2, 42, true);
	view.setUint32(4, 8, true);
	view.setUint16(8, 2, true);
	// ImageDescription（ASCII）
	view.setUint16(10, 0x010e, true);
	view.setUint16(12, 2, true);
	view.setUint32(14, description.length, true);
	view.setUint32(18, 8 + 2 + 24 + 4, true);
	// Orientation（SHORT）
	view.setUint16(22, 0x0112, true);
	view.setUint16(24, 3, true);
	view.setUint32(26, 1, true);
	view.setUint16(30, orientation, true);
	view.setUint32(34, 0, true);
	tiff.set(description, 38);
	return segment(0xe1, concat([ascii('Exif\0\0'), tiff]));
}

export type JpegExtrasOptions = {
	/** EXIF の Orientation（1〜8）。null なら EXIF を足さない */
	orientation?: number | null;
	/** ICC プロファイル（APP2）と Adobe（APP14）のセグメントも足す */
	colorSegments?: boolean;
};

/**
 * 画像のデータは base のまま、EXIF・XMP・IPTC・コメントと、画像の後ろに続くデータを足した JPEG を作る。
 */
export function jpegWithExtras(
	base: Uint8Array,
	options: JpegExtrasOptions = {},
): Uint8Array {
	const clean = stripMetadata(base, 'jpeg').data;
	const orientation =
		options.orientation === undefined ? 6 : options.orientation;
	const parts: Uint8Array[] = [clean.subarray(0, 2)];
	if (orientation !== null) parts.push(exifSegment(orientation));
	parts.push(
		segment(
			0xe1,
			ascii(
				`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>${EXTRA_MARKERS.xmp}</x:xmpmeta>`,
			),
		),
		segment(0xed, ascii(`Photoshop 3.0\x008BIM${EXTRA_MARKERS.iptc}`)),
		segment(0xfe, ascii(EXTRA_MARKERS.comment)),
	);
	if (options.colorSegments) {
		parts.push(
			segment(0xe2, ascii(`ICC_PROFILE\0\x01\x01${KEPT_MARKERS.icc}`)),
			segment(
				0xee,
				concat([ascii('Adobe'), Uint8Array.of(0, 100, 0, 0, 0, 0, 1)]),
			),
		);
	}
	parts.push(clean.subarray(2), ascii(EXTRA_MARKERS.trailing));
	return concat(parts);
}

/**
 * フレーム情報（SOF）はあるが、画像のデータ（SOS 以降）がない JPEG。EXIF（目印つき）を持つ。
 * 画像として表示できないので、PDF にはせずエラーにする入力。
 */
export function jpegWithoutImageData(): Uint8Array {
	return concat([
		Uint8Array.of(0xff, 0xd8),
		exifSegment(6),
		// SOF0: 8bit、48×64、3成分
		segment(
			0xc0,
			Uint8Array.of(8, 0, 48, 0, 64, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1),
		),
		Uint8Array.of(0xff, 0xd9),
	]);
}

/** JPEG のフレーム情報（最後の SOF0）から後ろのバイト列 */
export function fromFrameHeader(jpeg: Uint8Array): Uint8Array {
	const at = Buffer.from(jpeg).lastIndexOf(Buffer.from([0xff, 0xc0]));
	if (at < 0) throw new Error('SOF0 が見つかりません');
	return jpeg.subarray(at);
}

/** 付帯情報を取り除いた JPEG（PDF に入るはずのバイト列の基準。画像のデータは base と同じ） */
export function cleanJpeg(base: Uint8Array): Uint8Array {
	return stripMetadata(base, 'jpeg').data;
}

function includes(haystack: Uint8Array, needle: Uint8Array): boolean {
	return Buffer.from(haystack).includes(Buffer.from(needle));
}

/**
 * PDF のファイル全体と、すべてのストリーム（そのままと、展開したもの）から text を探し、
 * 見つかった目印を返す。
 */
export async function findInPdf(
	pdf: Uint8Array,
	texts: readonly string[],
): Promise<string[]> {
	const doc = await PDFDocument.load(pdf, { updateMetadata: false });
	const blobs: Uint8Array[] = [pdf];
	for (const [, object] of doc.context.enumerateIndirectObjects()) {
		if (!(object instanceof PDFRawStream)) continue;
		blobs.push(object.contents);
		try {
			blobs.push(decodePDFRawStream(object).decode());
		} catch {
			// 展開できないストリーム（DCTDecode など）は、そのままのバイト列だけを見る
		}
	}
	return texts.filter((text) =>
		blobs.some((blob) => includes(blob, ascii(text))),
	);
}

/** PDF に入っている画像（XObject）のストリームのバイト列 */
export async function imageStreams(pdf: Uint8Array): Promise<Uint8Array[]> {
	const doc = await PDFDocument.load(pdf, { updateMetadata: false });
	const found: Uint8Array[] = [];
	for (const [, object] of doc.context.enumerateIndirectObjects()) {
		if (
			object instanceof PDFRawStream &&
			object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')
		) {
			found.push(object.contents);
		}
	}
	return found;
}

/** ページの内容（描画の命令）の文字列 */
export async function pageContents(pdf: Uint8Array): Promise<string[]> {
	const doc = await PDFDocument.load(pdf, { updateMetadata: false });
	return doc.getPages().map((page) => {
		const contents = page.node.Contents();
		const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
		return refs
			.map((ref) => {
				const stream = doc.context.lookup(ref);
				return stream instanceof PDFRawStream
					? Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')
					: '';
			})
			.join('\n');
	});
}
