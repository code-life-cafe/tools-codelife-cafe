// image-to-pdf.ts — 画像→PDF変換のコアロジック（純粋関数中心）
// 処理はすべてブラウザ内で完結し、サーバーへの送信は行わない。
// pdf-lib は本モジュール内でのみ dynamic import し、他ツールのバンドルに影響させない。
// JPEG は再圧縮しない（画像のデータはそのまま）。撮影情報などの付帯情報は、PDF に入れる前に取り除く。PNG は pdf-lib が画素をデコードして
// 可逆圧縮（Flate）で埋め込み直す（8bit化・色プロファイルは省かれる）。
// JPEG の EXIF Orientation は、付帯情報を取り除く前に読み、変換行列で反映する（画素を描き直さない）。

import { yieldToEventLoop } from '../async.ts';
import {
	BATCH_MAX_FILE_COUNT,
	BATCH_TOTAL_SIZE_LIMIT_BYTES,
	BYTES_PER_MB,
	FILE_SIZE_LIMITS_MB,
} from '../constants.ts';
import {
	animatedPngUnsupportedMessage,
	isAnimatedPng,
} from './animated-image.ts';
import { parseExif, stripMetadata } from './exif.ts';

export type PageSizeId = 'fit' | 'a4' | 'a3' | 'b5' | 'letter';
export type PageOrientation = 'auto' | 'portrait' | 'landscape';
export type MarginId = 'none' | 'small' | 'normal';

export type ImageToPdfSettings = {
	pageSize: PageSizeId;
	orientation: PageOrientation;
	margin: MarginId;
};

export const PAGE_SIZE_IDS: readonly PageSizeId[] = [
	'fit',
	'a4',
	'a3',
	'b5',
	'letter',
];
export const PAGE_ORIENTATIONS: readonly PageOrientation[] = [
	'auto',
	'portrait',
	'landscape',
];
export const MARGIN_IDS: readonly MarginId[] = ['none', 'small', 'normal'];

export const DEFAULT_IMAGE_TO_PDF_SETTINGS: ImageToPdfSettings = {
	pageSize: 'a4',
	orientation: 'auto',
	margin: 'none',
};

/** 埋め込み可能な画像形式（WebP は呼び出し側で PNG に変換してから渡す） */
export type EmbeddableMime = 'image/jpeg' | 'image/png';
/** 入力として受け付ける画像形式 */
export type SupportedImageMime = EmbeddableMime | 'image/webp';

export type ImagePdfInput = {
	name: string;
	bytes: Uint8Array;
	mime: EmbeddableMime;
};

export type Box = { x: number; y: number; width: number; height: number };

export type PageLayout = {
	pageWidth: number;
	pageHeight: number;
	/** 画像を（回転反映後の向きで）描く領域。単位はpt、原点はページ左下 */
	box: Box;
};

/** PDFの変換行列 [a, b, c, d, e, f] */
export type Matrix = [number, number, number, number, number, number];

export const MAX_FILE_SIZE_BYTES =
	FILE_SIZE_LIMITS_MB.IMAGE_TO_PDF * BYTES_PER_MB;
export const MAX_FILES = BATCH_MAX_FILE_COUNT;
export const MAX_TOTAL_INPUT_BYTES = BATCH_TOTAL_SIZE_LIMIT_BYTES;

/** 1インチ = 72pt = 25.4mm */
const MM_TO_PT = 72 / 25.4;
/** 96dpi の画像ピクセルを PDF ポイント（72dpi）へ換算する係数（/pdf-merge/ と同じ） */
export const PX_TO_PT = 72 / 96;
/** 多くのPDFビューアが扱えるページ辺長の上限（200インチ = 14400pt） */
export const MAX_PAGE_EDGE_PT = 14400;

/** 用紙サイズ（縦向き、mm） */
const PAPER_SIZES_MM: Record<Exclude<PageSizeId, 'fit'>, [number, number]> = {
	a4: [210, 297],
	a3: [297, 420],
	b5: [182, 257], // JIS B5
	letter: [215.9, 279.4],
};

const MARGINS_MM: Record<MarginId, number> = {
	none: 0,
	small: 10,
	normal: 20,
};

export const PAGE_SIZE_LABELS: Record<PageSizeId, string> = {
	fit: '画像に合わせる',
	a4: 'A4',
	a3: 'A3',
	b5: 'B5（JIS）',
	letter: 'レター',
};

export const ORIENTATION_LABELS: Record<PageOrientation, string> = {
	auto: '自動',
	portrait: '縦',
	landscape: '横',
};

export const MARGIN_LABELS: Record<MarginId, string> = {
	none: 'なし',
	small: '狭い（10mm）',
	normal: '標準（20mm）',
};

export function mmToPt(mm: number): number {
	return mm * MM_TO_PT;
}

/** 余白（pt） */
export function marginPt(margin: MarginId): number {
	return mmToPt(MARGINS_MM[margin]);
}

/** 用紙サイズ（縦向き、pt）。'fit' は null */
export function paperSizePt(pageSize: PageSizeId): [number, number] | null {
	if (pageSize === 'fit') return null;
	const [w, h] = PAPER_SIZES_MM[pageSize];
	return [mmToPt(w), mmToPt(h)];
}

/** 保存値・共有URLから復元した設定を検証し、不正な値は既定値に戻す */
export function sanitizeImageToPdfSettings(
	value: unknown,
	defaults: ImageToPdfSettings = DEFAULT_IMAGE_TO_PDF_SETTINGS,
): ImageToPdfSettings {
	const v =
		value !== null && typeof value === 'object' && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: {};
	const pick = <T extends string>(
		raw: unknown,
		allowed: readonly T[],
		fallback: T,
	): T =>
		typeof raw === 'string' && (allowed as readonly string[]).includes(raw)
			? (raw as T)
			: fallback;
	return {
		pageSize: pick(v.pageSize, PAGE_SIZE_IDS, defaults.pageSize),
		orientation: pick(v.orientation, PAGE_ORIENTATIONS, defaults.orientation),
		margin: pick(v.margin, MARGIN_IDS, defaults.margin),
	};
}

/**
 * ファイル先頭のバイト列（12バイト以上）から画像形式を判定する。
 * 拡張子やMIMEではなく中身で判定し、対応外（HEIC・GIF等）は null を返す。
 */
export function detectImageMime(head: Uint8Array): SupportedImageMime | null {
	if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8) {
		return head[2] === 0xff ? 'image/jpeg' : null;
	}
	const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
	if (head.length >= 8 && png.every((b, i) => head[i] === b)) {
		return 'image/png';
	}
	const ascii = (start: number, end: number) =>
		String.fromCharCode(...head.subarray(start, end));
	if (head.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
		return 'image/webp';
	}
	return null;
}

/** ファイル先頭が HEIC/HEIF（ISO BMFF の ftyp ボックス）かを判定する（案内文の出し分け用） */
export function isHeicLike(head: Uint8Array): boolean {
	if (head.length < 12) return false;
	const box = String.fromCharCode(...head.subarray(4, 8));
	if (box !== 'ftyp') return false;
	const brand = String.fromCharCode(...head.subarray(8, 12));
	return [
		'heic',
		'heix',
		'hevc',
		'hevx',
		'heim',
		'heis',
		'mif1',
		'msf1',
	].includes(brand);
}

export const UNSUPPORTED_TYPE_MESSAGE =
	'対応していない形式です。JPEG / PNG / WebP の画像を選択してください。';
export const HEIC_MESSAGE =
	'HEIC/HEIF形式には対応していません。JPEGに変換してから追加してください（iPhoneは「設定 > カメラ > フォーマット」で「互換性優先」にするとJPEGで保存されます）。';
export const TOO_LARGE_MESSAGE = `ファイルサイズが${FILE_SIZE_LIMITS_MB.IMAGE_TO_PDF}MBを超えています。`;
export const TOO_MANY_FILES_MESSAGE = `一度に変換できるのは${BATCH_MAX_FILE_COUNT}枚までです。`;
export const TOTAL_SIZE_EXCEEDED_MESSAGE =
	'合計サイズが300MBを超えています。ブラウザのメモリ上限により処理できない可能性があります。枚数またはサイズを減らしてください。';

export type FileCheck =
	{ ok: true; mime: SupportedImageMime } | { ok: false; message: string };

/** 1ファイルのサイズと形式（先頭バイト）を検証する */
export function checkImageFile(size: number, head: Uint8Array): FileCheck {
	const mime = detectImageMime(head);
	if (!mime) {
		return {
			ok: false,
			message: isHeicLike(head) ? HEIC_MESSAGE : UNSUPPORTED_TYPE_MESSAGE,
		};
	}
	if (size > MAX_FILE_SIZE_BYTES) {
		return { ok: false, message: TOO_LARGE_MESSAGE };
	}
	return { ok: true, mime };
}

/** 追加後の枚数・合計サイズを検証する。問題なければ null */
export function checkBatch(count: number, totalBytes: number): string | null {
	if (count > MAX_FILES) return TOO_MANY_FILES_MESSAGE;
	if (totalBytes > MAX_TOTAL_INPUT_BYTES) return TOTAL_SIZE_EXCEEDED_MESSAGE;
	return null;
}

/** JPEG の EXIF Orientation（1〜8）を返す。無い・不正な値は 1 */
export function readJpegOrientation(bytes: Uint8Array): number {
	const o = parseExif(bytes).orientation;
	return typeof o === 'number' && Number.isInteger(o) && o >= 1 && o <= 8
		? o
		: 1;
}

/**
 * PDF に入れる JPEG を用意する。向き（Orientation）を先に読み、撮影情報・位置情報・
 * コメントなどの付帯情報と、画像の後ろに続くデータを取り除いたバイト列を返す。
 * 画像のデータ（画素）と、色の再現に要る情報（ICC プロファイルなど）はそのまま残す。
 * 画像として読めないファイルは Error を投げる。
 */
export function prepareJpegForPdf(bytes: Uint8Array): {
	bytes: Uint8Array;
	orientation: number;
} {
	const orientation = readJpegOrientation(bytes);
	return { bytes: stripMetadata(bytes, 'jpeg').data, orientation };
}

/** Orientation を反映した見た目の幅・高さ（5〜8 は縦横が入れ替わる） */
export function orientedSize(
	width: number,
	height: number,
	orientation: number,
): { width: number; height: number } {
	return orientation >= 5 && orientation <= 8
		? { width: height, height: width }
		: { width, height };
}

/**
 * 見た目の画像サイズ（px）と設定から、ページサイズと描画領域を求める。
 * - 'fit': ページ＝画像（96dpi換算）＋余白。辺長がPDFの上限を超える場合は全体を縮小する。
 * - 用紙: 縦横比を保って余白内に収まる最大サイズで中央に配置する（小さい画像は拡大する）。
 */
export function computePageLayout(
	imageWidth: number,
	imageHeight: number,
	settings: ImageToPdfSettings,
): PageLayout {
	if (
		!Number.isFinite(imageWidth) ||
		!Number.isFinite(imageHeight) ||
		imageWidth <= 0 ||
		imageHeight <= 0
	) {
		throw new Error('画像の幅・高さを読み取れませんでした。');
	}
	const m = marginPt(settings.margin);
	const paper = paperSizePt(settings.pageSize);

	if (!paper) {
		const w = imageWidth * PX_TO_PT;
		const h = imageHeight * PX_TO_PT;
		const pageWidth = w + m * 2;
		const pageHeight = h + m * 2;
		const scale = Math.min(
			1,
			MAX_PAGE_EDGE_PT / pageWidth,
			MAX_PAGE_EDGE_PT / pageHeight,
		);
		return {
			pageWidth: pageWidth * scale,
			pageHeight: pageHeight * scale,
			box: { x: m * scale, y: m * scale, width: w * scale, height: h * scale },
		};
	}

	const landscape =
		settings.orientation === 'landscape' ||
		(settings.orientation === 'auto' && imageWidth > imageHeight);
	const [pw, ph] = landscape ? [paper[1], paper[0]] : paper;
	const scale = Math.min((pw - m * 2) / imageWidth, (ph - m * 2) / imageHeight);
	const width = imageWidth * scale;
	const height = imageHeight * scale;
	return {
		pageWidth: pw,
		pageHeight: ph,
		box: { x: (pw - width) / 2, y: (ph - height) / 2, width, height },
	};
}

/**
 * EXIF Orientation を反映して、画像XObject（単位正方形、v=1 が保存画像の上端）を
 * 描画領域 box に写す変換行列を返す。1〜8 以外は 1 として扱う。
 *
 * 保存画像上の位置 (s, t)（左上原点・0〜1）が、見た目の位置 (s', t') に移る対応:
 * 1:(s,t) 2:(1-s,t) 3:(1-s,1-t) 4:(s,1-t) 5:(t,s) 6:(1-t,s) 7:(1-t,1-s) 8:(t,1-s)
 */
export function orientationMatrix(orientation: number, box: Box): Matrix {
	const map: Record<number, (s: number, t: number) => [number, number]> = {
		1: (s, t) => [s, t],
		2: (s, t) => [1 - s, t],
		3: (s, t) => [1 - s, 1 - t],
		4: (s, t) => [s, 1 - t],
		5: (s, t) => [t, s],
		6: (s, t) => [1 - t, s],
		7: (s, t) => [1 - t, 1 - s],
		8: (s, t) => [t, 1 - s],
	};
	const f = map[orientation] ?? map[1];
	// 単位正方形の座標 (u, v)（左下原点）→ ページ座標
	const toPage = (u: number, v: number): [number, number] => {
		const [sx, ty] = f(u, 1 - v);
		return [box.x + sx * box.width, box.y + (1 - ty) * box.height];
	};
	const [e, fy] = toPage(0, 0);
	const [ux, uy] = toPage(1, 0);
	const [vx, vy] = toPage(0, 1);
	return [ux - e, uy - fy, vx - e, vy - fy, e, fy];
}

/** 出力ファイル名。1枚なら「元の名前.pdf」、複数なら「images.pdf」 */
export function outputFileName(names: readonly string[]): string {
	if (names.length !== 1) return 'images.pdf';
	const base = names[0].replace(/\.[^./\\]+$/, '').trim();
	return `${base === '' ? 'image' : base}.pdf`;
}

/**
 * 画像（JPEG / PNG）を1枚1ページのPDFにする。
 * 読み込めない画像は「ファイル名: 理由」の日本語メッセージで Error を投げる。
 */
export async function buildImagePdf(
	inputs: readonly ImagePdfInput[],
	settings: ImageToPdfSettings,
	onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
	if (inputs.length === 0) {
		throw new Error('画像を追加してください。');
	}
	const {
		PDFDocument,
		concatTransformationMatrix,
		drawObject,
		popGraphicsState,
		pushGraphicsState,
	} = await import('pdf-lib');
	const doc = await PDFDocument.create();
	let done = 0;
	for (const input of inputs) {
		// 動く PNG は壊れているわけではないので、原因に合った文を出す（#1117）
		if (input.mime === 'image/png' && isAnimatedPng(input.bytes)) {
			throw new Error(animatedPngUnsupportedMessage(input.name));
		}
		let image: Awaited<ReturnType<typeof doc.embedPng>>;
		let orientation = 1;
		try {
			if (input.mime === 'image/jpeg') {
				const jpeg = prepareJpegForPdf(input.bytes);
				orientation = jpeg.orientation;
				image = await doc.embedJpg(jpeg.bytes);
			} else {
				image = await doc.embedPng(input.bytes);
			}
		} catch {
			throw new Error(
				`${input.name}: 画像を読み込めませんでした。ファイルが破損している可能性があります。`,
			);
		}
		const size = orientedSize(image.width, image.height, orientation);
		const layout = computePageLayout(size.width, size.height, settings);
		const page = doc.addPage([layout.pageWidth, layout.pageHeight]);
		const name = page.node.newXObject('Image', image.ref);
		page.pushOperators(
			pushGraphicsState(),
			concatTransformationMatrix(...orientationMatrix(orientation, layout.box)),
			drawObject(name),
			popGraphicsState(),
		);
		done++;
		onProgress?.(done, inputs.length);
		await yieldToEventLoop();
	}
	return doc.save();
}
