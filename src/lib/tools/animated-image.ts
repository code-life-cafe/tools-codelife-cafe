// animated-image.ts — 動く画像（APNG・アニメーション WebP）の判定と、
// canvas の書き出しに失敗したときの文（純粋関数。#1117）。
//
// canvas に描いて書き出すツールは、動く画像を入れると1コマ目だけの静止画になる。
// 黙って静止画にしないよう、入力の時点で判定して、画面で知らせるかエラーにする。

export type AnimatedImageKind = 'apng' | 'webp';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** APNG の判定で読むチャンク数の上限（acTL は IDAT より前にある） */
const MAX_PNG_CHUNKS = 256;

function hasPngSignature(bytes: Uint8Array): boolean {
	return (
		bytes.length >= PNG_SIGNATURE.length &&
		PNG_SIGNATURE.every((b, i) => bytes[i] === b)
	);
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
	return String.fromCharCode(...bytes.subarray(start, start + length));
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
	return (
		((bytes[offset] << 24) |
			(bytes[offset + 1] << 16) |
			(bytes[offset + 2] << 8) |
			bytes[offset + 3]) >>>
		0
	);
}

/**
 * PNG のバイト列が APNG（動く PNG）かどうか。
 * APNG は、画像本体（IDAT）より前に acTL チャンクを持つ。
 */
export function isAnimatedPng(bytes: Uint8Array): boolean {
	if (!hasPngSignature(bytes)) return false;
	let offset = PNG_SIGNATURE.length;
	for (let i = 0; i < MAX_PNG_CHUNKS && offset + 8 <= bytes.length; i++) {
		const type = ascii(bytes, offset + 4, 4);
		if (type === 'acTL') return true;
		if (type === 'IDAT' || type === 'IEND') return false;
		offset += 12 + readUint32BE(bytes, offset);
	}
	return false;
}

/**
 * WebP の先頭のバイト列（21バイト以上）が、アニメーション WebP かどうか。
 * 拡張形式（VP8X）のフラグの、アニメーションのビット（0x02）を見る。
 */
export function isAnimatedWebp(head: Uint8Array): boolean {
	if (head.length < 21) return false;
	if (ascii(head, 0, 4) !== 'RIFF' || ascii(head, 8, 4) !== 'WEBP') {
		return false;
	}
	if (ascii(head, 12, 4) !== 'VP8X') return false;
	return (head[20] & 0x02) !== 0;
}

/**
 * ファイルが動く画像かどうかを、必要な部分だけ読んで判定する。
 * 読めないとき・動く画像でないときは null。
 */
export async function detectAnimatedImage(
	blob: Blob,
): Promise<AnimatedImageKind | null> {
	try {
		const head = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
		if (isAnimatedWebp(head)) return 'webp';
		if (!hasPngSignature(head)) return null;
		// PNG はチャンクの見出し（8バイト）だけを順に読む。中身は読まない。
		let offset = PNG_SIGNATURE.length;
		for (let i = 0; i < MAX_PNG_CHUNKS && offset + 8 <= blob.size; i++) {
			const header = new Uint8Array(
				await blob.slice(offset, offset + 8).arrayBuffer(),
			);
			if (header.length < 8) return null;
			const type = ascii(header, 4, 4);
			if (type === 'acTL') return 'apng';
			if (type === 'IDAT' || type === 'IEND') return null;
			offset += 12 + readUint32BE(header, 0);
		}
		return null;
	} catch {
		return null;
	}
}

/** 動く画像を入れたときの知らせ（保存の前） */
export const ANIMATED_FIRST_FRAME_NOTICE =
	'動く画像のため、最初の1コマだけを静止画として保存します。';

/** 動く画像を静止画として保存したあとの知らせ */
export const ANIMATED_FIRST_FRAME_SAVED =
	'動く画像のため、最初の1コマだけを静止画として保存しました。';

/** 動く PNG を受け付けないツール（PDF への埋め込み）のエラー文 */
export function animatedPngUnsupportedMessage(name: string): string {
	return `${name}: 動く PNG（APNG）には対応していません。静止画の PNG か JPEG に変換してからお試しください。`;
}

/** これより画素数の多い画像の書き出しの失敗は、大きさが原因とみなす（4096×4096） */
export const LARGE_EXPORT_PIXELS = 4096 * 4096;

/**
 * canvas の書き出し（toBlob）が失敗したときの文。
 * 大きな画像では、形式ではなく、ブラウザが扱える canvas の大きさを超えたことが原因になる。
 */
export function describeExportFailure(width: number, height: number): string {
	if (width * height > LARGE_EXPORT_PIXELS) {
		return `画像の書き出しに失敗しました。画像が大きすぎる可能性があります（${width}×${height}px）。縮小してからお試しください。`;
	}
	return '画像の書き出しに失敗しました。ブラウザがこの形式に対応していない可能性があります。';
}
