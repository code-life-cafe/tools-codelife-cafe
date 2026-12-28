import type { Page } from '@playwright/test';

/**
 * WebP を書き出せないブラウザ（Safari 系）と同じ状態を作る（#1134）。
 * そうしたブラウザは、WebP を頼まれるとエラーにせず PNG を返す（HTML の仕様）。
 * ページを開く前に呼ぶ。
 */
export async function disableWebpExport(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const toBlob = HTMLCanvasElement.prototype.toBlob;
		HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
			return toBlob.call(
				this,
				callback,
				type === 'image/webp' ? 'image/png' : type,
				quality,
			);
		};
		const toDataURL = HTMLCanvasElement.prototype.toDataURL;
		HTMLCanvasElement.prototype.toDataURL = function (type, quality) {
			return toDataURL.call(
				this,
				type === 'image/webp' ? 'image/png' : type,
				quality,
			);
		};
		if (typeof OffscreenCanvas !== 'undefined') {
			const convertToBlob = OffscreenCanvas.prototype.convertToBlob;
			OffscreenCanvas.prototype.convertToBlob = function (options) {
				return convertToBlob.call(
					this,
					options?.type === 'image/webp'
						? { ...options, type: 'image/png' }
						: options,
				);
			};
		}
	});
}

/** 知らせの文（src/lib/image-canvas.ts の WEBP_FALLBACK_NOTICE と同じ） */
export const WEBP_FALLBACK_TEXT =
	'このブラウザは WebP の書き出しに対応していないため、PNG で保存しました。';

export const isPng = (data: Uint8Array): boolean =>
	data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47;

export const isWebp = (data: Uint8Array): boolean =>
	Buffer.from(data.subarray(0, 4)).toString('latin1') === 'RIFF' &&
	Buffer.from(data.subarray(8, 12)).toString('latin1') === 'WEBP';
