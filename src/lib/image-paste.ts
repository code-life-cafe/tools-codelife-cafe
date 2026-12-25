// image-paste.ts — クリップボードから貼り付けた画像の取り出し（純粋関数。#790・#1005）
// paste イベントのデータだけを使い、クリップボードの読み取り許可は求めない。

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
