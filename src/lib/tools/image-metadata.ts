import {
	BYTES_PER_MB,
	FILE_SIZE_LIMITS_MB,
	IMAGE_METADATA_MAX_FILE_COUNT,
} from '../constants.ts';
import { resolveEncodedFormat, WEBP_FALLBACK_NOTICE } from '../image-canvas.ts';
import {
	describeExportFailure,
	detectAnimatedImage,
} from './animated-image.ts';

export const SUPPORTED_METADATA_IMAGE_TYPES = [
	'image/jpeg',
	'image/png',
	'image/webp',
] as const;

export const MAX_METADATA_FILE_COUNT = IMAGE_METADATA_MAX_FILE_COUNT;
export const MAX_METADATA_FILE_SIZE =
	FILE_SIZE_LIMITS_MB.IMAGE_METADATA * BYTES_PER_MB;

export type MetadataImageType = (typeof SUPPORTED_METADATA_IMAGE_TYPES)[number];

export interface StripMetadataOptions {
	format: 'original' | 'jpeg' | 'png' | 'webp';
	quality: number;
	background: string;
}

export interface StripMetadataResult {
	blob: Blob;
	fileName: string;
	mimeType: MetadataImageType;
	/** 利用者に知らせること（WebP を書き出せず PNG にした、など） */
	warnings: string[];
	originalSize: number;
	resultSize: number;
	removedBytes: number;
	reductionRate: number;
	width: number;
	height: number;
}

export function validateMetadataImageFile(file: File): string | null {
	if (
		!SUPPORTED_METADATA_IMAGE_TYPES.includes(file.type as MetadataImageType)
	) {
		return 'JPEG・PNG・WebP 形式の画像を選択してください。';
	}
	if (file.size <= 0) {
		return '空のファイルは処理できません。';
	}
	if (file.size > MAX_METADATA_FILE_SIZE) {
		return '25MB以下の画像を選択してください。';
	}
	return null;
}

export function validateMetadataFileCount(
	current: number,
	added: number,
): string | null {
	if (current + added > MAX_METADATA_FILE_COUNT) {
		return `一度に処理できる画像は最大${MAX_METADATA_FILE_COUNT}枚です。`;
	}
	return null;
}

export const ANIMATED_METADATA_UNSUPPORTED_MESSAGE =
	'動く画像（APNG・アニメーション WebP）には対応していません。処理すると最初の1コマだけの静止画になるため、中止しました。';

export const METADATA_DECODE_ERROR_MESSAGE =
	'画像を読み込めませんでした。ファイルが破損しているか、ブラウザが対応していない形式です。';

export async function stripImageMetadata(
	file: File,
	options: StripMetadataOptions,
): Promise<StripMetadataResult> {
	const validationError = validateMetadataImageFile(file);
	if (validationError) {
		throw new Error(validationError);
	}

	// 動く画像は、canvas に描き直すと1コマ目だけの静止画になる。元のまま返せないので、
	// 黙って静止画にせず、理由を伝えて止める（#1117）。
	if ((await detectAnimatedImage(file)) !== null) {
		throw new Error(ANIMATED_METADATA_UNSUPPORTED_MESSAGE);
	}

	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(file);
	} catch {
		throw new Error(METADATA_DECODE_ERROR_MESSAGE);
	}
	try {
		const canvas = document.createElement('canvas');
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		const context = canvas.getContext('2d');
		if (!context) {
			throw new Error('画像処理の初期化に失敗しました。');
		}

		const outputType = resolveMetadataOutputType(file.type, options.format);
		if (outputType === 'image/jpeg') {
			context.fillStyle = options.background;
			context.fillRect(0, 0, canvas.width, canvas.height);
		}
		context.drawImage(bitmap, 0, 0);

		const blob = await canvasToBlob(canvas, outputType, options.quality);
		// WebP を書き出せないブラウザは PNG を返す。名前と形式は実際の中身に合わせる（#1134）
		const fellBack =
			outputType === 'image/webp' &&
			resolveEncodedFormat(blob, 'webp') === 'png';
		const encodedType: MetadataImageType = fellBack ? 'image/png' : outputType;
		const removedBytes = Math.max(0, file.size - blob.size);
		return {
			blob,
			fileName: buildMetadataOutputFileName(file.name, encodedType),
			mimeType: encodedType,
			warnings: fellBack ? [WEBP_FALLBACK_NOTICE] : [],
			originalSize: file.size,
			resultSize: blob.size,
			removedBytes,
			reductionRate: file.size > 0 ? removedBytes / file.size : 0,
			width: bitmap.width,
			height: bitmap.height,
		};
	} finally {
		bitmap.close();
	}
}

export function resolveMetadataOutputType(
	inputType: string,
	format: StripMetadataOptions['format'],
): MetadataImageType {
	if (format === 'original') {
		return SUPPORTED_METADATA_IMAGE_TYPES.includes(
			inputType as MetadataImageType,
		)
			? (inputType as MetadataImageType)
			: 'image/jpeg';
	}
	return `image/${format}` as MetadataImageType;
}

export function buildMetadataOutputFileName(
	name: string,
	mimeType: MetadataImageType,
): string {
	const base = name.replace(/\.[^.]+$/, '') || 'image';
	const extension =
		mimeType === 'image/jpeg' ? 'jpg' : mimeType.replace('image/', '');
	return `${base}-metadata-removed.${extension}`;
}

function canvasToBlob(
	canvas: HTMLCanvasElement,
	type: MetadataImageType,
	quality: number,
): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvas.toBlob(
			(blob) => {
				if (blob) resolve(blob);
				else
					reject(new Error(describeExportFailure(canvas.width, canvas.height)));
			},
			type,
			type === 'image/png' ? undefined : quality,
		);
	});
}
