// image-merge.ts — 複数画像の結合（縦・横・グリッド）コアロジック（純粋関数中心）
// 処理はすべてブラウザ内（Canvas API）で完結し、サーバーへの送信は行わない。

import {
	BATCH_MAX_FILE_COUNT,
	BATCH_TOTAL_SIZE_LIMIT_BYTES,
	BYTES_PER_MB,
	FILE_SIZE_LIMITS_MB,
} from '../constants.ts';
import { mimeForFormat } from '../image-canvas.ts';

export { mimeForFormat };

// ---------------------------------------------------------------------------
// 型定義
// ---------------------------------------------------------------------------

export type MergeMode = 'vertical' | 'horizontal' | 'grid';
/**
 * サイズ方針。
 * - original: 原寸のまま
 * - fit-width: 大きい画像にそろえる（縦は最大幅、横は最大高さへ拡大・縮小）
 * - fit-min: 小さい画像にそろえる（縦は最小幅、横は最小高さへ縮小。拡大しない。#855）
 * - uniform-cell: 最大幅×最大高さのセルに収める（余白あり）
 * - cover: 最小幅×最小高さのセルを埋め、はみ出す部分を切り抜く（余白なし。#855）
 */
export type FitPolicy =
	| 'original'
	| 'fit-width'
	| 'fit-min'
	| 'uniform-cell'
	| 'cover';
export type OutputFormat = 'png' | 'jpeg' | 'webp';

export type MergeOptions = {
	mode: MergeMode;
	columns: number;
	gap: number;
	padding: number;
	background: string;
	fit: FitPolicy;
	align: 'start' | 'center' | 'end';
	output: OutputFormat;
	quality: number;
};

/** 元画像のうち描く範囲。元画像の幅・高さに対する割合（0〜1）で持つ */
export type CropFraction = { x: number; y: number; w: number; h: number };

export type Cell = {
	x: number;
	y: number;
	w: number;
	h: number;
	/**
	 * 切り抜き（cover のときだけ）。割合で持つので、フル解像度の画像にも
	 * プレビュー用の縮小画像にも同じ値を使える。
	 */
	crop?: CropFraction;
};

export type MergeLayout = {
	width: number;
	height: number;
	cells: Cell[];
};

export type ImageSize = { width: number; height: number };

export type ImageInputValidation =
	| { ok: true; format: 'png' | 'jpeg' | 'webp' | 'gif' }
	| {
			ok: false;
			reason:
				| 'unsupported-type'
				| 'too-large'
				| 'too-many-files'
				| 'total-size-exceeded';
			message: string;
	  };

// ---------------------------------------------------------------------------
// 定数
// ---------------------------------------------------------------------------

const SUPPORTED_TYPES: Record<string, 'png' | 'jpeg' | 'webp' | 'gif'> = {
	'image/png': 'png',
	'image/jpeg': 'jpeg',
	'image/webp': 'webp',
	'image/gif': 'gif',
};

export const MAX_FILE_SIZE = FILE_SIZE_LIMITS_MB.IMAGE_MERGE * BYTES_PER_MB;
export const MAX_FILE_COUNT = BATCH_MAX_FILE_COUNT;
export const MAX_TOTAL_SIZE = BATCH_TOTAL_SIZE_LIMIT_BYTES;
export const MAX_CANVAS_DIMENSION = 16384;
export const DEFAULT_QUALITY = 85;

export const DEFAULT_MERGE_OPTIONS: MergeOptions = {
	mode: 'vertical',
	columns: 2,
	gap: 0,
	padding: 0,
	background: '#ffffff',
	fit: 'fit-width',
	align: 'center',
	output: 'png',
	quality: DEFAULT_QUALITY,
};

// ---------------------------------------------------------------------------
// バリデーション（純粋関数）
// ---------------------------------------------------------------------------

export function validateImageFile(
	file: Pick<File, 'type' | 'size'>,
): ImageInputValidation {
	const format = SUPPORTED_TYPES[file.type];
	if (!format) {
		return {
			ok: false,
			reason: 'unsupported-type',
			message:
				'対応していない形式です。PNG / JPEG / WebP / GIF 画像を選択してください。',
		};
	}
	if (file.size > MAX_FILE_SIZE) {
		return {
			ok: false,
			reason: 'too-large',
			message: 'ファイルサイズが50MBを超えています。',
		};
	}
	return { ok: true, format };
}

export function validateBatch(
	count: number,
	totalSize: number,
): ImageInputValidation {
	if (count > MAX_FILE_COUNT) {
		return {
			ok: false,
			reason: 'too-many-files',
			message: `一度に処理できるのは${MAX_FILE_COUNT}ファイルまでです。`,
		};
	}
	if (totalSize > MAX_TOTAL_SIZE) {
		return {
			ok: false,
			reason: 'total-size-exceeded',
			message: '選択ファイルの合計サイズが300MBを超えています。',
		};
	}
	return { ok: true, format: 'png' };
}

// ---------------------------------------------------------------------------
// レイアウト計算（純粋関数 — unit test 対象）
// ---------------------------------------------------------------------------

function scaleToWidth(
	size: ImageSize,
	targetWidth: number,
): { w: number; h: number } {
	if (size.width === 0) return { w: 0, h: 0 };
	const scale = targetWidth / size.width;
	return {
		w: Math.round(targetWidth),
		h: Math.max(1, Math.round(size.height * scale)),
	};
}

function scaleToFit(
	size: ImageSize,
	cellW: number,
	cellH: number,
): { w: number; h: number } {
	if (size.width === 0 || size.height === 0) return { w: 0, h: 0 };
	const scale = Math.min(cellW / size.width, cellH / size.height);
	return {
		w: Math.max(1, Math.round(size.width * scale)),
		h: Math.max(1, Math.round(size.height * scale)),
	};
}

function alignOffset(
	cellSize: number,
	contentSize: number,
	align: 'start' | 'center' | 'end',
): number {
	switch (align) {
		case 'start':
			return 0;
		case 'center':
			return Math.round((cellSize - contentSize) / 2);
		case 'end':
			return cellSize - contentSize;
	}
}

/**
 * 画像を cellW×cellH のセルいっぱいに（縦横比を保って）拡大縮小したとき、
 * はみ出す側を切り落とすための切り抜き範囲（元画像に対する割合）。
 * 切り落とす位置は align に従う（start: 先頭側を残す / center: 中央 / end: 末尾側を残す）。
 */
export function computeCoverCrop(
	size: ImageSize,
	cellW: number,
	cellH: number,
	align: 'start' | 'center' | 'end',
): CropFraction {
	if (size.width <= 0 || size.height <= 0 || cellW <= 0 || cellH <= 0) {
		return { x: 0, y: 0, w: 1, h: 1 };
	}
	const scale = Math.max(cellW / size.width, cellH / size.height);
	const w = Math.min(1, cellW / (size.width * scale));
	const h = Math.min(1, cellH / (size.height * scale));
	const offset = (rest: number) =>
		align === 'start' ? 0 : align === 'end' ? rest : rest / 2;
	return { x: offset(1 - w), y: offset(1 - h), w, h };
}

/** cover: 全画像を「最小幅×最小高さ」の同じセルにし、切り抜き範囲を付ける */
function coverCells(
	sizes: ImageSize[],
	align: 'start' | 'center' | 'end',
): { cellW: number; cellH: number; crops: CropFraction[] } {
	const cellW = Math.min(...sizes.map((s) => s.width));
	const cellH = Math.min(...sizes.map((s) => s.height));
	return {
		cellW,
		cellH,
		crops: sizes.map((s) => computeCoverCrop(s, cellW, cellH, align)),
	};
}

export function computeLayout(
	sizes: ImageSize[],
	opts: MergeOptions,
): MergeLayout {
	if (sizes.length === 0) {
		return { width: 0, height: 0, cells: [] };
	}

	const { mode, columns, gap, padding, fit, align } = opts;

	switch (mode) {
		case 'vertical':
			return computeVerticalLayout(sizes, { gap, padding, fit, align });
		case 'horizontal':
			return computeHorizontalLayout(sizes, { gap, padding, fit, align });
		case 'grid':
			return computeGridLayout(sizes, {
				columns,
				gap,
				padding,
				fit,
				align,
			});
	}
}

function computeVerticalLayout(
	sizes: ImageSize[],
	opts: { gap: number; padding: number; fit: FitPolicy; align: string },
): MergeLayout {
	const { gap, padding, fit, align } = opts;
	const alignVal = align as 'start' | 'center' | 'end';

	if (fit === 'original') {
		const maxW = Math.max(...sizes.map((s) => s.width));
		const cells: Cell[] = [];
		let y = padding;
		for (let i = 0; i < sizes.length; i++) {
			if (i > 0) y += gap;
			const s = sizes[i];
			const x = padding + alignOffset(maxW, s.width, alignVal);
			cells.push({ x, y, w: s.width, h: s.height });
			y += s.height;
		}
		return {
			width: maxW + padding * 2,
			height: y + padding,
			cells,
		};
	}

	if (fit === 'fit-width' || fit === 'fit-min') {
		// 最大幅（fit-width）または最小幅（fit-min）に全画像をそろえる
		const widths = sizes.map((s) => s.width);
		const targetW =
			fit === 'fit-min' ? Math.min(...widths) : Math.max(...widths);
		const cells: Cell[] = [];
		let y = padding;
		for (let i = 0; i < sizes.length; i++) {
			if (i > 0) y += gap;
			const scaled = scaleToWidth(sizes[i], targetW);
			const x = padding + alignOffset(targetW, scaled.w, alignVal);
			cells.push({ x, y, w: scaled.w, h: scaled.h });
			y += scaled.h;
		}
		return {
			width: targetW + padding * 2,
			height: y + padding,
			cells,
		};
	}

	if (fit === 'cover') {
		const { cellW, cellH, crops } = coverCells(sizes, alignVal);
		const cells: Cell[] = [];
		let y = padding;
		for (let i = 0; i < sizes.length; i++) {
			if (i > 0) y += gap;
			cells.push({ x: padding, y, w: cellW, h: cellH, crop: crops[i] });
			y += cellH;
		}
		return {
			width: cellW + padding * 2,
			height: y + padding,
			cells,
		};
	}

	// uniform-cell: 全画像を最大幅×最大高さのセルに収める
	const cellW = Math.max(...sizes.map((s) => s.width));
	const cellH = Math.max(...sizes.map((s) => s.height));
	const cells: Cell[] = [];
	let y = padding;
	for (let i = 0; i < sizes.length; i++) {
		if (i > 0) y += gap;
		const fitted = scaleToFit(sizes[i], cellW, cellH);
		const x = padding + alignOffset(cellW, fitted.w, alignVal);
		const yOff = alignOffset(cellH, fitted.h, alignVal);
		cells.push({ x, y: y + yOff, w: fitted.w, h: fitted.h });
		y += cellH;
	}
	return {
		width: cellW + padding * 2,
		height: y + padding,
		cells,
	};
}

function computeHorizontalLayout(
	sizes: ImageSize[],
	opts: { gap: number; padding: number; fit: FitPolicy; align: string },
): MergeLayout {
	const { gap, padding, fit, align } = opts;
	const alignVal = align as 'start' | 'center' | 'end';

	if (fit === 'original') {
		const maxH = Math.max(...sizes.map((s) => s.height));
		const cells: Cell[] = [];
		let x = padding;
		for (let i = 0; i < sizes.length; i++) {
			if (i > 0) x += gap;
			const s = sizes[i];
			const y = padding + alignOffset(maxH, s.height, alignVal);
			cells.push({ x, y, w: s.width, h: s.height });
			x += s.width;
		}
		return {
			width: x + padding,
			height: maxH + padding * 2,
			cells,
		};
	}

	if (fit === 'fit-width' || fit === 'fit-min') {
		// 横結合: 高さを最大高さ（fit-width）または最小高さ（fit-min）に合わせてスケール
		const heights = sizes.map((s) => s.height);
		const targetH =
			fit === 'fit-min' ? Math.min(...heights) : Math.max(...heights);
		const cells: Cell[] = [];
		let x = padding;
		for (let i = 0; i < sizes.length; i++) {
			if (i > 0) x += gap;
			const s = sizes[i];
			const scale = s.height === 0 ? 0 : targetH / s.height;
			const scaledW = Math.max(1, Math.round(s.width * scale));
			cells.push({ x, y: padding, w: scaledW, h: targetH });
			x += scaledW;
		}
		return {
			width: x + padding,
			height: targetH + padding * 2,
			cells,
		};
	}

	if (fit === 'cover') {
		const { cellW, cellH, crops } = coverCells(sizes, alignVal);
		const cells: Cell[] = [];
		let x = padding;
		for (let i = 0; i < sizes.length; i++) {
			if (i > 0) x += gap;
			cells.push({ x, y: padding, w: cellW, h: cellH, crop: crops[i] });
			x += cellW;
		}
		return {
			width: x + padding,
			height: cellH + padding * 2,
			cells,
		};
	}

	// uniform-cell
	const cellW = Math.max(...sizes.map((s) => s.width));
	const cellH = Math.max(...sizes.map((s) => s.height));
	const cells: Cell[] = [];
	let x = padding;
	for (let i = 0; i < sizes.length; i++) {
		if (i > 0) x += gap;
		const fitted = scaleToFit(sizes[i], cellW, cellH);
		const xOff = alignOffset(cellW, fitted.w, alignVal);
		const y = padding + alignOffset(cellH, fitted.h, alignVal);
		cells.push({ x: x + xOff, y, w: fitted.w, h: fitted.h });
		x += cellW;
	}
	return {
		width: x + padding,
		height: cellH + padding * 2,
		cells,
	};
}

function computeGridLayout(
	sizes: ImageSize[],
	opts: {
		columns: number;
		gap: number;
		padding: number;
		fit: FitPolicy;
		align: string;
	},
): MergeLayout {
	const { columns, gap, padding, fit, align } = opts;
	const alignVal = align as 'start' | 'center' | 'end';
	const cols = Math.max(1, Math.min(columns, sizes.length));
	const rows = Math.ceil(sizes.length / cols);

	if (fit === 'original') {
		// 各列の最大幅、各行の最大高さを算出
		const colWidths = new Array(cols).fill(0) as number[];
		const rowHeights = new Array(rows).fill(0) as number[];
		for (let i = 0; i < sizes.length; i++) {
			const col = i % cols;
			const row = Math.floor(i / cols);
			colWidths[col] = Math.max(colWidths[col], sizes[i].width);
			rowHeights[row] = Math.max(rowHeights[row], sizes[i].height);
		}

		const cells: Cell[] = [];
		for (let i = 0; i < sizes.length; i++) {
			const col = i % cols;
			const row = Math.floor(i / cols);
			const cellX =
				padding +
				colWidths.slice(0, col).reduce((a, b) => a + b, 0) +
				col * gap;
			const cellY =
				padding +
				rowHeights.slice(0, row).reduce((a, b) => a + b, 0) +
				row * gap;
			const s = sizes[i];
			const x = cellX + alignOffset(colWidths[col], s.width, alignVal);
			const y = cellY + alignOffset(rowHeights[row], s.height, alignVal);
			cells.push({ x, y, w: s.width, h: s.height });
		}

		const totalW =
			colWidths.reduce((a, b) => a + b, 0) + (cols - 1) * gap + padding * 2;
		const totalH =
			rowHeights.reduce((a, b) => a + b, 0) + (rows - 1) * gap + padding * 2;
		return { width: totalW, height: totalH, cells };
	}

	if (fit === 'fit-width' || fit === 'fit-min') {
		// 列幅を最大幅（fit-width）または最小幅（fit-min）にそろえ、行の高さは
		// その行で最も高い画像に合わせる。行の高さを全体の最大高さで固定すると、
		// 幅に合わせて拡大した画像が収まらず、縦につぶして描くことになる（#855）。
		const widths = sizes.map((s) => s.width);
		const cellW = fit === 'fit-min' ? Math.min(...widths) : Math.max(...widths);
		const scaled = sizes.map((s) => scaleToWidth(s, cellW));
		const rowHeights = new Array(rows).fill(0) as number[];
		for (let i = 0; i < scaled.length; i++) {
			const row = Math.floor(i / cols);
			rowHeights[row] = Math.max(rowHeights[row], scaled[i].h);
		}
		const cells: Cell[] = [];
		let rowY = padding;
		for (let row = 0; row < rows; row++) {
			if (row > 0) rowY += gap;
			for (let col = 0; col < cols; col++) {
				const i = row * cols + col;
				if (i >= scaled.length) break;
				const x = padding + col * (cellW + gap);
				const y = rowY + alignOffset(rowHeights[row], scaled[i].h, alignVal);
				cells.push({ x, y, w: scaled[i].w, h: scaled[i].h });
			}
			rowY += rowHeights[row];
		}
		return {
			width: cols * cellW + (cols - 1) * gap + padding * 2,
			height: rowY + padding,
			cells,
		};
	}

	if (fit === 'cover') {
		const { cellW, cellH, crops } = coverCells(sizes, alignVal);
		const cells: Cell[] = sizes.map((_, i) => ({
			x: padding + (i % cols) * (cellW + gap),
			y: padding + Math.floor(i / cols) * (cellH + gap),
			w: cellW,
			h: cellH,
			crop: crops[i],
		}));
		return {
			width: cols * cellW + (cols - 1) * gap + padding * 2,
			height: rows * cellH + (rows - 1) * gap + padding * 2,
			cells,
		};
	}

	// uniform-cell: 最大幅×最大高さの統一セルに収める
	const cellW = Math.max(...sizes.map((s) => s.width));
	const cellH = Math.max(...sizes.map((s) => s.height));

	const cells: Cell[] = [];
	for (let i = 0; i < sizes.length; i++) {
		const col = i % cols;
		const row = Math.floor(i / cols);
		const cellX = padding + col * (cellW + gap);
		const cellY = padding + row * (cellH + gap);
		const fitted = scaleToFit(sizes[i], cellW, cellH);
		const x = cellX + alignOffset(cellW, fitted.w, alignVal);
		const y = cellY + alignOffset(cellH, fitted.h, alignVal);
		cells.push({ x, y, w: fitted.w, h: fitted.h });
	}

	const totalW = cols * cellW + (cols - 1) * gap + padding * 2;
	const totalH = rows * cellH + (rows - 1) * gap + padding * 2;
	return { width: totalW, height: totalH, cells };
}

// ---------------------------------------------------------------------------
// プレビュー用の縮小（#738）
// ---------------------------------------------------------------------------

/**
 * プレビュー描画の画素数の上限。出力（ダウンロード）はこの値に関係なくフル解像度。
 * スマホ写真（4000×3000）を数枚縦に並べると数千万画素になり、余白変更や並び替えのたびに
 * メインスレッドで描き直すと次の描画まで1〜2秒かかっていた（#738）。
 * 描画時間はおおむね描き先の画素数に比例し、モバイル相当（CPU 4倍減速）で
 * 400万画素は約100〜160ms、200万画素は約50〜70msだった。操作後の描画を200ms以内に
 * 収めるため200万画素とする（スマホ表示幅×DPRに対しておおむね足りる確認用の解像度）。
 */
export const PREVIEW_MAX_PIXELS = 2_000_000;

/**
 * 出力サイズ（width×height）をプレビュー用に縮小する倍率（0〜1）。
 * 上限以下なら 1（等倍）。幅・高さが0以下なら 1。
 */
export function computePreviewScale(
	width: number,
	height: number,
	maxPixels: number = PREVIEW_MAX_PIXELS,
): number {
	if (width <= 0 || height <= 0 || maxPixels <= 0) return 1;
	const pixels = width * height;
	if (pixels <= maxPixels) return 1;
	return Math.sqrt(maxPixels / pixels);
}

/**
 * レイアウト全体（キャンバスと各セル）を倍率 scale で縮小する。プレビュー専用。
 * キャンバスの幅・高さは切り捨てて画素数の上限を超えないようにする。
 * セルは左上・右下の座標を丸めて（右下はキャンバス内に収めて）隣接セルとの隙間・重なりの差を
 * 1px以内に抑え、幅・高さは1px以上を保つ。scale >= 1 のときは元のレイアウトをそのまま返す。
 */
export function scaleLayout(layout: MergeLayout, scale: number): MergeLayout {
	if (!(scale > 0) || scale >= 1) return layout;
	const width = Math.max(1, Math.floor(layout.width * scale));
	const height = Math.max(1, Math.floor(layout.height * scale));
	const cells = layout.cells.map((c) => {
		const x = Math.round(c.x * scale);
		const y = Math.round(c.y * scale);
		const right = Math.min(Math.round((c.x + c.w) * scale), width);
		const bottom = Math.min(Math.round((c.y + c.h) * scale), height);
		const scaled: Cell = {
			x,
			y,
			w: Math.max(1, right - x),
			h: Math.max(1, bottom - y),
		};
		// 切り抜きは元画像に対する割合なので、縮小しても同じ値を使う
		if (c.crop) scaled.crop = c.crop;
		return scaled;
	});
	return { width, height, cells };
}

/**
 * プレビュー描画の元にする縮小画像のサイズ。画素数が maxPixels 以下になるよう縦横比を保って縮める。
 * 縮小が不要なら null。プレビューのcanvas全体が maxPixels 以下なので、切り抜きなしのセルは
 * この縮小画像より大きく描かれることはなく、元画像から描く場合と見た目の解像度は変わらない
 * （cover で大きく切り抜くセルは、プレビューだけ少し粗くなることがある。出力はフル解像度）。
 */
export function computePreviewSourceSize(
	width: number,
	height: number,
	maxPixels: number = PREVIEW_MAX_PIXELS,
): ImageSize | null {
	const scale = computePreviewScale(width, height, maxPixels);
	if (scale >= 1) return null;
	return {
		width: Math.max(1, Math.floor(width * scale)),
		height: Math.max(1, Math.floor(height * scale)),
	};
}

/** 合成後のキャンバスが上限を超える場合に日本語メッセージで例外を投げる */
export function assertCanvasWithinLimit(layout: MergeLayout): void {
	if (
		layout.width > MAX_CANVAS_DIMENSION ||
		layout.height > MAX_CANVAS_DIMENSION
	) {
		throw new Error(
			`合成後のキャンバスサイズが上限（${MAX_CANVAS_DIMENSION}px）を超えています。画像数・余白を減らしてください。`,
		);
	}
}

// ---------------------------------------------------------------------------
// 出力ファイル名・MIMEタイプ
// ---------------------------------------------------------------------------

export function buildMergedFilename(format: OutputFormat): string {
	const ext = format === 'jpeg' ? 'jpg' : format;
	return `merged.${ext}`;
}

// ---------------------------------------------------------------------------
// クリップボードからの貼り付け（純粋関数。#790）
// ---------------------------------------------------------------------------

/** paste イベントの clipboardData のうち、画像の取り出しに使う部分だけの型 */
export type PasteDataLike = {
	files?: ArrayLike<File> | null;
	items?: ArrayLike<{
		kind: string;
		type: string;
		getAsFile: () => File | null;
	}> | null;
	getData?: (format: string) => string;
};

/**
 * 貼り付けデータから画像ファイルだけを取り出す（順序は保つ）。
 * files を優先し、空のときだけ items を見る（同じ画像を二重に数えないため）。
 * 形式・サイズの検証はしない。呼び出し側がファイル選択と同じ検証へ渡す。
 */
export function extractPastedImages(
	data: PasteDataLike | null | undefined,
): File[] {
	if (!data) return [];
	const fromFiles = Array.from(data.files ?? []).filter((file) =>
		file.type.startsWith('image/'),
	);
	if (fromFiles.length > 0) return fromFiles;

	const fromItems: File[] = [];
	for (const item of Array.from(data.items ?? [])) {
		if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
		const file = item.getAsFile();
		if (file) fromItems.push(file);
	}
	return fromItems;
}

/** 文字を入力しない input の type。ここに貼り付けても文字は入らない */
const NON_TEXT_INPUT_TYPES = new Set([
	'button',
	'checkbox',
	'color',
	'file',
	'image',
	'radio',
	'range',
	'reset',
	'submit',
]);

/**
 * 貼り付け先が文字入力欄かどうか。文字入力欄への貼り付けは横取りしない
 * （表計算ソフトのセルのように、文字と画像の両方を持つクリップボードがあるため）。
 */
export type PasteTargetLike = {
	tagName?: string;
	type?: string;
	isContentEditable?: boolean;
};

export function isTextEntryTarget(
	target: PasteTargetLike | null | undefined,
): boolean {
	if (!target) return false;
	if (target.isContentEditable) return true;
	const tag = (target.tagName ?? '').toUpperCase();
	if (tag === 'TEXTAREA') return true;
	if (tag !== 'INPUT') return false;
	return !NON_TEXT_INPUT_TYPES.has((target.type ?? 'text').toLowerCase());
}

/** 貼り付けデータに文字（text/plain）が入っているか */
export function hasPastedText(data: PasteDataLike | null | undefined): boolean {
	if (!data || typeof data.getData !== 'function') return false;
	try {
		return data.getData('text/plain').length > 0;
	} catch {
		return false;
	}
}

/**
 * 画像を含む貼り付けを、貼り付け先の既定の動作に任せるかどうか（#855）。
 * - 文字入力欄でなければ任せない（画像として受ける）。
 * - contenteditable は画像そのものを受け取れるので、常に任せる。
 * - input / textarea は、文字が入っているときだけ任せる。スクリーンショットのように
 *   画像だけの貼り付けは入力欄に何も入らないため、数値欄にフォーカスが残っていても画像として受ける。
 */
export function shouldLeavePasteToTarget(
	target: PasteTargetLike | null | undefined,
	data: PasteDataLike | null | undefined,
): boolean {
	if (!isTextEntryTarget(target)) return false;
	if (target?.isContentEditable) return true;
	return hasPastedText(data);
}

// ---------------------------------------------------------------------------
// ブラウザ依存ロジック（Canvas API）
// ---------------------------------------------------------------------------

export async function loadImageBitmap(file: File): Promise<ImageBitmap> {
	return createImageBitmap(file);
}

/**
 * プレビュー描画用の縮小ImageBitmapを作る（読み込み時に1回だけ）。縮小不要なら null。
 * 出力（ダウンロード）には使わない。
 */
export async function createPreviewBitmap(
	bitmap: ImageBitmap,
): Promise<ImageBitmap | null> {
	const size = computePreviewSourceSize(bitmap.width, bitmap.height);
	if (!size) return null;
	return createImageBitmap(bitmap, {
		resizeWidth: size.width,
		resizeHeight: size.height,
		resizeQuality: 'high',
	});
}

export function mergeImages(
	bitmaps: ImageBitmap[],
	layout: MergeLayout,
	opts: MergeOptions,
): HTMLCanvasElement {
	assertCanvasWithinLimit(layout);

	const canvas = document.createElement('canvas');
	canvas.width = layout.width;
	canvas.height = layout.height;
	const ctx = canvas.getContext('2d');
	if (!ctx) {
		throw new Error('Canvas 2D コンテキストの取得に失敗しました');
	}
	drawMerged(ctx, bitmaps, layout, opts);
	return canvas;
}

/**
 * 背景を塗り、各画像をレイアウトのセルへ描く。キャンバスのサイズ設定は呼び出し側が行う。
 * 出力（mergeImages）とプレビュー（縮小レイアウト）で同じ描画手順を使う。
 */
export function drawMerged(
	ctx: CanvasRenderingContext2D,
	bitmaps: ImageBitmap[],
	layout: MergeLayout,
	opts: MergeOptions,
): void {
	// 背景塗り
	if (opts.background === 'transparent') {
		ctx.clearRect(0, 0, layout.width, layout.height);
	} else {
		ctx.fillStyle = opts.background;
		ctx.fillRect(0, 0, layout.width, layout.height);
	}

	// 各画像を描画
	for (let i = 0; i < bitmaps.length; i++) {
		const cell = layout.cells[i];
		if (!cell) continue;
		const source = bitmaps[i];
		if (cell.crop) {
			// 切り抜きは渡された画像（フル解像度またはプレビュー用の縮小版）の実寸に掛ける
			ctx.drawImage(
				source,
				cell.crop.x * source.width,
				cell.crop.y * source.height,
				cell.crop.w * source.width,
				cell.crop.h * source.height,
				cell.x,
				cell.y,
				cell.w,
				cell.h,
			);
		} else {
			ctx.drawImage(source, cell.x, cell.y, cell.w, cell.h);
		}
	}
}

export function exportCanvas(
	canvas: HTMLCanvasElement,
	opts: MergeOptions,
): Promise<Blob> {
	const mime = mimeForFormat(opts.output);
	const quality = opts.output === 'png' ? undefined : opts.quality / 100;

	let target = canvas;
	if (opts.output === 'jpeg' && opts.background === 'transparent') {
		// JPEG は透過非対応。白背景で合成。
		const composite = document.createElement('canvas');
		composite.width = canvas.width;
		composite.height = canvas.height;
		const ctx = composite.getContext('2d');
		if (!ctx) {
			return Promise.reject(
				new Error('Canvas 2D コンテキストの取得に失敗しました'),
			);
		}
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, composite.width, composite.height);
		ctx.drawImage(canvas, 0, 0);
		target = composite;
	}

	const ownedComposite = target === canvas ? null : target;
	return new Promise<Blob>((resolve, reject) => {
		target.toBlob(
			(blob) => {
				if (blob) {
					resolve(blob);
				} else {
					reject(new Error('画像の書き出しに失敗しました'));
				}
			},
			mime,
			quality,
		);
	}).finally(() => {
		// JPEG用に作った白背景の合成canvasはここで手放す（#816）
		if (ownedComposite) releaseCanvas(ownedComposite);
	});
}

/** 画像をクリップボードへ書き込めるブラウザかどうか */
export function canCopyImageToClipboard(): boolean {
	return (
		typeof ClipboardItem !== 'undefined' &&
		typeof navigator !== 'undefined' &&
		typeof navigator.clipboard?.write === 'function'
	);
}

/**
 * 次の描画（押したボタンの処理中表示など）が画面に出るまで待つ（#816）。
 * フル解像度の結合は数百msかかるため、操作への応答を描いてから始め、INPを悪化させない。
 */
export function waitForNextPaint(): Promise<void> {
	return new Promise((resolve) => {
		requestAnimationFrame(() => setTimeout(resolve, 0));
	});
}

/**
 * 書き出しが終わったcanvasの画素メモリをすぐ手放す（#816）。
 * フル解像度の結合canvasは数百MBになり、GC任せだと後の操作中に長いタスクとして回収される。
 */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
	canvas.width = 0;
	canvas.height = 0;
}

/**
 * render が返す canvas をPNGとしてクリップボードへ書き込む（ブラウザ内のAPIだけを使い、送信しない）。
 * クリップボードが確実に受け付ける画像形式はPNGだけなので、出力形式の設定は使わない。
 * Safari はユーザー操作の中で ClipboardItem を作る必要があるため、ClipboardItem は同期的に作り、
 * 重い結合（render）と書き出しは次の描画の後に Blob の Promise の中で行う（#816）。
 * 書き出し後は canvas の画素メモリを解放する。
 */
export async function copyRenderedPngToClipboard(
	render: () => HTMLCanvasElement,
): Promise<void> {
	const blob = (async () => {
		await waitForNextPaint();
		const canvas = render();
		try {
			return await new Promise<Blob>((resolve, reject) => {
				canvas.toBlob((result) => {
					if (result) resolve(result);
					else reject(new Error('画像の書き出しに失敗しました'));
				}, 'image/png');
			});
		} finally {
			releaseCanvas(canvas);
		}
	})();
	try {
		await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
	} finally {
		// 書き込みが先に失敗しても、結合の失敗を未処理のまま残さない
		await blob.catch(() => undefined);
	}
}
