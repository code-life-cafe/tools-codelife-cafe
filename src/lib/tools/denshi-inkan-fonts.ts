// denshi-inkan-fonts.ts — 電子印鑑の字形データを、同じサイトの静的ファイルから読み込む。
// 字ごとではなく書体ごとにまとめて読むので、どの字を入れたかは通信に出ない。
// 第1水準と人名でよく使う字のほかが入ったときだけ、残り全部のファイル（extra）を読む。

import type { GlyphLookup, SealFontId, SealGlyph } from './denshi-inkan.ts';
import {
	HANKO_FONT_BASE_PATH,
	HANKO_FONT_FILES,
} from './denshi-inkan-font-files.ts';

export type FontPart = 'basic' | 'extra';

type FontData = { unitsPerEm: number; glyphs: Map<string, SealGlyph> };

const cache = new Map<string, Promise<FontData>>();

export function hankoFontUrl(font: SealFontId, part: FontPart): string {
	return `${HANKO_FONT_BASE_PATH}${HANKO_FONT_FILES[font][part].file}`;
}

function loadPart(font: SealFontId, part: FontPart): Promise<FontData> {
	const url = hankoFontUrl(font, part);
	const cached = cache.get(url);
	if (cached) return cached;
	const loading = (async () => {
		const response = await fetch(url);
		if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
		const data = (await response.json()) as {
			unitsPerEm: number;
			glyphs: Record<string, SealGlyph>;
		};
		return {
			unitsPerEm: data.unitsPerEm,
			glyphs: new Map(Object.entries(data.glyphs)),
		};
	})();
	cache.set(url, loading);
	// 失敗は残さない。次の操作で読み直せるようにする
	loading.catch(() => cache.delete(url));
	return loading;
}

/** 指定した字を描くのに要る字形を読み込む。書体にない字は get が undefined を返す */
export async function loadSealGlyphs(
	font: SealFontId,
	chars: readonly string[],
): Promise<GlyphLookup> {
	const basic = await loadPart(font, 'basic');
	const extra = chars.every((char) => basic.glyphs.has(char))
		? null
		: await loadPart(font, 'extra');
	return {
		unitsPerEm: basic.unitsPerEm,
		get: (char) => basic.glyphs.get(char) ?? extra?.glyphs.get(char),
	};
}
