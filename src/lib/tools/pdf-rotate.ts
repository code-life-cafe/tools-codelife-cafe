// pdf-rotate.ts — PDFページ回転のコアロジック（純粋関数中心）
// 処理はすべてブラウザ内で完結し、サーバーへの送信は行わない。
// pdf-lib は本モジュール内でのみ dynamic import し、他ツールのバンドルに影響させない。
// ページの /Rotate 値だけを書き換え、ページ内容・ページ数・ページ順は変更しない。

/** 時計回りの回転角（右に90° = 90、180°、左に90° = 270） */
export type RotateAngle = 90 | 180 | 270;

export const ROTATE_ANGLES: readonly RotateAngle[] = [90, 180, 270];

export type RotatePdfOptions = {
	angle: RotateAngle;
	/** 回転する1始まりのページ番号。省略時は全ページ。重複は1回として扱う */
	pages?: readonly number[];
};

export type RotatePdfResult = {
	bytes: Uint8Array;
	pageCount: number;
	/** 実際に回転した1始まりのページ番号（昇順・重複なし） */
	rotatedPages: number[];
};

/** 回転角の入力値が対応する値（90/180/270）かを判定する */
export function isRotateAngle(value: unknown): value is RotateAngle {
	return value === 90 || value === 180 || value === 270;
}

/**
 * 既存の /Rotate 値に回転角を加えた値を 0/90/180/270 に正規化して返す。
 * PDFの仕様上 /Rotate は90の倍数だが、不正な値（45など）や非有限値が入った
 * 既存PDFもあるため、元の値は最も近い90の倍数に丸めてから加算する。
 */
export function composeRotation(current: number, delta: number): number {
	const base = Number.isFinite(current) ? Math.round(current / 90) * 90 : 0;
	const step = Number.isFinite(delta) ? Math.round(delta / 90) * 90 : 0;
	return (((base + step) % 360) + 360) % 360;
}

/** 出力ファイル名（{basename}_rotated.pdf）を組み立てる */
export function rotatedFileName(baseName: string): string {
	return `${baseName}_rotated.pdf`;
}

/**
 * PDFの指定ページ（省略時は全ページ）を時計回りに回転したPDFを返す。
 * 範囲外のページ番号が含まれる場合は日本語メッセージの Error を投げる。
 * 暗号化PDF・破損PDFは pdf-lib の load エラーがそのまま throw される。
 */
export async function rotatePdf(
	bytes: Uint8Array,
	options: RotatePdfOptions,
): Promise<RotatePdfResult> {
	if (!isRotateAngle(options.angle)) {
		throw new Error('回転角は90°・180°・270°のいずれかを指定してください。');
	}
	const { PDFDocument, degrees } = await import('pdf-lib');
	const doc = await PDFDocument.load(bytes, { updateMetadata: false });
	const pageCount = doc.getPageCount();

	let targets: number[];
	if (options.pages === undefined) {
		targets = Array.from({ length: pageCount }, (_, i) => i + 1);
	} else {
		for (const p of options.pages) {
			if (!Number.isInteger(p) || p < 1 || p > pageCount) {
				throw new Error(
					`ページ番号 ${p} は範囲外です（全${pageCount}ページ）。`,
				);
			}
		}
		targets = [...new Set(options.pages)].sort((a, b) => a - b);
	}
	if (targets.length === 0) {
		throw new Error('回転するページを指定してください。');
	}

	const pages = doc.getPages();
	for (const pageNumber of targets) {
		const page = pages[pageNumber - 1];
		const next = composeRotation(page.getRotation().angle, options.angle);
		page.setRotation(degrees(next));
	}

	return {
		bytes: await doc.save(),
		pageCount,
		rotatedPages: targets,
	};
}
