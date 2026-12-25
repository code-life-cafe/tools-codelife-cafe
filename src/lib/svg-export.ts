// svg-export.ts — ブラウザ内で作った SVG を、SVG / PNG ファイルとして書き出す共通処理（#880 候補2）

import { canvasToBlob } from './image-canvas.ts';

/** PNG にできなかったときに利用者へ見せる文言 */
export const PNG_EXPORT_ERROR_MESSAGE =
	'PNG画像の書き出しに失敗しました。SVG形式での保存をお試しください。';

// XML 1.0 で使えない文字。入力データから1文字でも混じると、SVG 全体が開けなくなる
export const INVALID_XML_CHARS =
	// biome-ignore lint/suspicious/noControlCharactersInRegex: 制御文字そのものを取り除く
	/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

// PNG の1辺と画素数の上限。これを超える canvas はブラウザによって作れない
// （画素数は、古い iOS Safari の上限 4096×4096 に収まる値）
const MAX_PNG_SIDE = 16_384;
const MAX_PNG_PIXELS = 16_000_000;

/** SVG 文字列を、ファイルとして開ける Blob にする */
export function toSvgBlob(svg: string): Blob {
	return new Blob([svg.replace(INVALID_XML_CHARS, '')], {
		type: 'image/svg+xml;charset=utf-8',
	});
}

/** PNG の画素数を決める。上限を超える図は、縦横比を保って収まる倍率まで下げる */
export function pngSize(
	width: number,
	height: number,
	scale: number,
): { width: number; height: number } {
	const fitted = Math.min(
		scale,
		MAX_PNG_SIDE / Math.max(width, height),
		Math.sqrt(MAX_PNG_PIXELS / (width * height)),
	);
	return {
		width: Math.round(width * fitted),
		height: Math.round(height * fitted),
	};
}

export type SvgToPngOptions = {
	/** 図の大きさ（px） */
	width: number;
	height: number;
	/** 書き出し倍率 */
	scale?: number;
	/** 背景色。省略すると透過になる */
	background?: string;
};

/**
 * SVG 文字列を PNG に変換する。
 * 失敗は必ず reject で返るので、呼び出し側は PNG_EXPORT_ERROR_MESSAGE を表示する。
 */
export async function svgToPngBlob(
	svg: string,
	{ width, height, scale = 1, background }: SvgToPngOptions,
): Promise<Blob> {
	const image = await loadSvgImage(svg);
	const canvas = document.createElement('canvas');
	const size = pngSize(width, height, scale);
	canvas.width = size.width;
	canvas.height = size.height;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Canvas 2D コンテキストの取得に失敗しました');
	if (background) {
		ctx.fillStyle = background;
		ctx.fillRect(0, 0, size.width, size.height);
	}
	ctx.drawImage(image, 0, 0, size.width, size.height);
	const png = await canvasToBlob(canvas, 'image/png', 1);
	if (!png) throw new Error('PNG への変換に失敗しました');
	return png;
}

/**
 * SVG を画像として読み込む。
 * blob: URL だと、foreignObject を含む SVG（Mermaid のラベルなど）を描いた canvas が
 * 書き出し禁止になるブラウザがあるため、data: URL で読み込む。
 */
function loadSvgImage(svg: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const fail = () => reject(new Error('SVG の読み込みに失敗しました'));
		const reader = new FileReader();
		reader.onerror = fail;
		reader.onload = () => {
			const image = new Image();
			image.onerror = fail;
			image.onload = () => resolve(image);
			image.src = reader.result as string;
		};
		reader.readAsDataURL(toSvgBlob(svg));
	});
}
