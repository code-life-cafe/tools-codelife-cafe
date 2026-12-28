// カラーコード変換ロジック（純粋関数・ゼロ依存）
//
// 対応形式: HEX（3/4/6/8桁、#有無どちらも可）/ rgb() / rgba() / hsl() / hsla() / cmyk()
// CMYKはICCプロファイルを使用しない単純変換（naive conversion）であり、
// 印刷用途の正確な色再現を保証するものではない。

import { clamp } from '../math.ts';

export type Rgb = { r: number; g: number; b: number; alpha?: number }; // 0-255, alpha 0-1
export type Hsl = { h: number; s: number; l: number; alpha?: number }; // h 0-360, s/l 0-100
export type Cmyk = { c: number; m: number; y: number; k: number }; // 0-100
export type ParsedColor = { format: 'hex' | 'rgb' | 'hsl' | 'cmyk'; rgb: Rgb };
/** 貼り付けた値の読み取り結果。色名で読んだときは format が 'name' になり、name に色名（小文字）が入る */
export type PastedColor =
	ParsedColor | { format: 'name'; name: string; rgb: Rgb };

// ---------------------------------------------------------------------------
// 入力正規化
// ---------------------------------------------------------------------------

/** 全角文字を半角に変換し、前後の空白を除去する */
function normalizeInput(input: string): string {
	return input
		.trim()
		.replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)) // 全角英数記号 → 半角
		.replace(/　/g, ' ') // 全角スペース → 半角スペース
		.replace(/＃/g, '#'); // 念のため（上の範囲で変換されない場合）
}

function roundTo(value: number, digits: number): number {
	const factor = 10 ** digits;
	return Math.round(value * factor) / factor;
}

// ---------------------------------------------------------------------------
// HEX <-> RGB
// ---------------------------------------------------------------------------

/** RGB（+alpha）をHEX文字列（小文字、#始まり）に変換する。alphaがある場合は8桁HEXを返す */
export function rgbToHex(rgb: Rgb): string {
	const r = Math.round(clamp(rgb.r, 0, 255));
	const g = Math.round(clamp(rgb.g, 0, 255));
	const b = Math.round(clamp(rgb.b, 0, 255));
	const toHex = (n: number) => n.toString(16).padStart(2, '0');
	let hex = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
	if (rgb.alpha !== undefined && rgb.alpha < 1) {
		const a = Math.round(clamp(rgb.alpha, 0, 1) * 255);
		hex += toHex(a);
	}
	return hex;
}

/**
 * HEX文字列（#有無どちらも可、3/4/6/8桁）をRGBに変換する。
 * 不正な形式（桁数不正・16進数以外の文字）は null を返す。
 */
export function hexToRgb(hex: string): Rgb | null {
	const normalized = hex.trim().replace(/^#/, '');
	if (!/^[0-9a-fA-F]+$/.test(normalized)) return null;

	const expand = (ch: string) => ch + ch;

	switch (normalized.length) {
		case 3: {
			const [r, g, b] = normalized.split('');
			return {
				r: Number.parseInt(expand(r), 16),
				g: Number.parseInt(expand(g), 16),
				b: Number.parseInt(expand(b), 16),
			};
		}
		case 4: {
			const [r, g, b, a] = normalized.split('');
			return {
				r: Number.parseInt(expand(r), 16),
				g: Number.parseInt(expand(g), 16),
				b: Number.parseInt(expand(b), 16),
				alpha: roundTo(Number.parseInt(expand(a), 16) / 255, 3),
			};
		}
		case 6: {
			return {
				r: Number.parseInt(normalized.slice(0, 2), 16),
				g: Number.parseInt(normalized.slice(2, 4), 16),
				b: Number.parseInt(normalized.slice(4, 6), 16),
			};
		}
		case 8: {
			return {
				r: Number.parseInt(normalized.slice(0, 2), 16),
				g: Number.parseInt(normalized.slice(2, 4), 16),
				b: Number.parseInt(normalized.slice(4, 6), 16),
				alpha: roundTo(Number.parseInt(normalized.slice(6, 8), 16) / 255, 3),
			};
		}
		default:
			return null;
	}
}

// ---------------------------------------------------------------------------
// RGB <-> HSL
// ---------------------------------------------------------------------------

/** RGB（0-255）をHSL（h:0-360, s/l:0-100）に変換する。alphaは保持される */
export function rgbToHsl(rgb: Rgb): Hsl {
	const r = clamp(rgb.r, 0, 255) / 255;
	const g = clamp(rgb.g, 0, 255) / 255;
	const b = clamp(rgb.b, 0, 255) / 255;

	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const delta = max - min;

	let h = 0;
	if (delta !== 0) {
		switch (max) {
			case r:
				h = ((g - b) / delta) % 6;
				break;
			case g:
				h = (b - r) / delta + 2;
				break;
			default:
				h = (r - g) / delta + 4;
				break;
		}
		h *= 60;
		if (h < 0) h += 360;
	}

	const l = (max + min) / 2;
	const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));

	const result: Hsl = {
		h: roundTo(h, 1),
		s: roundTo(s * 100, 1),
		l: roundTo(l * 100, 1),
	};
	if (rgb.alpha !== undefined) result.alpha = rgb.alpha;
	return result;
}

/** HSL（h:0-360, s/l:0-100）をRGB（0-255）に変換する。alphaは保持される */
export function hslToRgb(hsl: Hsl): Rgb {
	const h = ((hsl.h % 360) + 360) % 360;
	const s = clamp(hsl.s, 0, 100) / 100;
	const l = clamp(hsl.l, 0, 100) / 100;

	const c = (1 - Math.abs(2 * l - 1)) * s;
	const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
	const m = l - c / 2;

	let r1 = 0;
	let g1 = 0;
	let b1 = 0;
	if (h < 60) {
		[r1, g1, b1] = [c, x, 0];
	} else if (h < 120) {
		[r1, g1, b1] = [x, c, 0];
	} else if (h < 180) {
		[r1, g1, b1] = [0, c, x];
	} else if (h < 240) {
		[r1, g1, b1] = [0, x, c];
	} else if (h < 300) {
		[r1, g1, b1] = [x, 0, c];
	} else {
		[r1, g1, b1] = [c, 0, x];
	}

	const result: Rgb = {
		r: Math.round((r1 + m) * 255),
		g: Math.round((g1 + m) * 255),
		b: Math.round((b1 + m) * 255),
	};
	if (hsl.alpha !== undefined) result.alpha = hsl.alpha;
	return result;
}

// ---------------------------------------------------------------------------
// RGB <-> CMYK（簡易変換、ICCプロファイル非対応）
// ---------------------------------------------------------------------------

/**
 * RGB（0-255）をCMYK（0-100）に変換する。
 * ICCプロファイルを使用しない単純な減法混色変換（naive conversion）であり、
 * 印刷機・インクの特性は考慮していない。alphaは無視する。
 */
export function rgbToCmyk(rgb: Rgb): Cmyk {
	const r = clamp(rgb.r, 0, 255) / 255;
	const g = clamp(rgb.g, 0, 255) / 255;
	const b = clamp(rgb.b, 0, 255) / 255;

	const k = 1 - Math.max(r, g, b);
	if (k === 1) {
		return { c: 0, m: 0, y: 0, k: 100 };
	}
	const c = (1 - r - k) / (1 - k);
	const m = (1 - g - k) / (1 - k);
	const y = (1 - b - k) / (1 - k);

	return {
		c: roundTo(c * 100, 1),
		m: roundTo(m * 100, 1),
		y: roundTo(y * 100, 1),
		k: roundTo(k * 100, 1),
	};
}

/**
 * CMYK（0-100）をRGB（0-255）に変換する。
 * ICCプロファイルを使用しない単純な加法変換（naive conversion）。
 */
export function cmykToRgb(cmyk: Cmyk): Rgb {
	const c = clamp(cmyk.c, 0, 100) / 100;
	const m = clamp(cmyk.m, 0, 100) / 100;
	const y = clamp(cmyk.y, 0, 100) / 100;
	const k = clamp(cmyk.k, 0, 100) / 100;

	return {
		r: Math.round(255 * (1 - c) * (1 - k)),
		g: Math.round(255 * (1 - m) * (1 - k)),
		b: Math.round(255 * (1 - y) * (1 - k)),
	};
}

// ---------------------------------------------------------------------------
// 整形（CSSでそのまま使える文字列）
// ---------------------------------------------------------------------------

/** RGB（+alpha）をHEX文字列（小文字）にフォーマットする */
export function formatHex(rgb: Rgb): string {
	return rgbToHex(rgb);
}

/** RGB（+alpha）を rgb()/rgba() 文字列にフォーマットする */
export function formatRgb(rgb: Rgb): string {
	const r = Math.round(clamp(rgb.r, 0, 255));
	const g = Math.round(clamp(rgb.g, 0, 255));
	const b = Math.round(clamp(rgb.b, 0, 255));
	if (rgb.alpha !== undefined && rgb.alpha < 1) {
		return `rgba(${r}, ${g}, ${b}, ${roundTo(clamp(rgb.alpha, 0, 1), 3)})`;
	}
	return `rgb(${r}, ${g}, ${b})`;
}

/** HSL（+alpha）を hsl()/hsla() 文字列にフォーマットする */
export function formatHsl(hsl: Hsl): string {
	const h = roundTo(((hsl.h % 360) + 360) % 360, 1);
	const s = roundTo(clamp(hsl.s, 0, 100), 1);
	const l = roundTo(clamp(hsl.l, 0, 100), 1);
	if (hsl.alpha !== undefined && hsl.alpha < 1) {
		return `hsla(${h}, ${s}%, ${l}%, ${roundTo(clamp(hsl.alpha, 0, 1), 3)})`;
	}
	return `hsl(${h}, ${s}%, ${l}%)`;
}

/** CMYKを cmyk() 文字列にフォーマットする（CSS標準ではないが表示用） */
export function formatCmyk(cmyk: Cmyk): string {
	const c = roundTo(clamp(cmyk.c, 0, 100), 1);
	const m = roundTo(clamp(cmyk.m, 0, 100), 1);
	const y = roundTo(clamp(cmyk.y, 0, 100), 1);
	const k = roundTo(clamp(cmyk.k, 0, 100), 1);
	return `cmyk(${c}%, ${m}%, ${y}%, ${k}%)`;
}

// ---------------------------------------------------------------------------
// パース（自動判定）
// ---------------------------------------------------------------------------

// 厳密な数値トークン（123 / 1.5 / .5）。"1..2" や "1.2.3" のような不正値を弾く
const NUM = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const RGB_PATTERN = new RegExp(
	String.raw`^rgba?\(\s*(${NUM}%?)\s*,\s*(${NUM}%?)\s*,\s*(${NUM}%?)\s*(?:,\s*(${NUM}%?)\s*)?\)$`,
	'i',
);
const HSL_PATTERN = new RegExp(
	String.raw`^hsla?\(\s*(${NUM})(?:deg)?\s*,\s*(${NUM})%\s*,\s*(${NUM})%\s*(?:,\s*(${NUM}%?)\s*)?\)$`,
	'i',
);
const CMYK_PATTERN = new RegExp(
	String.raw`^cmyk\(\s*(${NUM})%?\s*,\s*(${NUM})%?\s*,\s*(${NUM})%?\s*,\s*(${NUM})%?\s*\)$`,
	'i',
);

function parseHexInput(input: string): ParsedColor | null {
	if (!/^#?[0-9a-fA-F]+$/.test(input)) return null;
	const rgb = hexToRgb(input);
	if (!rgb) return null;
	return { format: 'hex', rgb };
}

function parseRgbInput(input: string): ParsedColor | null {
	const match = input.match(RGB_PATTERN);
	if (!match) return null;

	const parseChannel = (value: string): number | null => {
		if (value.endsWith('%')) {
			const pct = Number.parseFloat(value.slice(0, -1));
			if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
			return roundTo((pct / 100) * 255, 3);
		}
		const num = Number.parseFloat(value);
		if (!Number.isFinite(num) || num < 0 || num > 255) return null;
		return num;
	};

	const r = parseChannel(match[1]);
	const g = parseChannel(match[2]);
	const b = parseChannel(match[3]);
	if (r === null || g === null || b === null) return null;

	let alpha: number | undefined;
	if (match[4] !== undefined) {
		if (match[4].endsWith('%')) {
			const pct = Number.parseFloat(match[4].slice(0, -1));
			if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
			alpha = roundTo(pct / 100, 3);
		} else {
			const a = Number.parseFloat(match[4]);
			if (!Number.isFinite(a) || a < 0 || a > 1) return null;
			alpha = roundTo(a, 3);
		}
	}

	const rgb: Rgb = { r: roundTo(r, 0), g: roundTo(g, 0), b: roundTo(b, 0) };
	if (alpha !== undefined) rgb.alpha = alpha;
	return { format: 'rgb', rgb };
}

function parseHslInput(input: string): ParsedColor | null {
	const match = input.match(HSL_PATTERN);
	if (!match) return null;

	const h = Number.parseFloat(match[1]);
	const s = Number.parseFloat(match[2]);
	const l = Number.parseFloat(match[3]);
	if (!Number.isFinite(h) || !Number.isFinite(s) || !Number.isFinite(l)) {
		return null;
	}
	if (s < 0 || s > 100 || l < 0 || l > 100) return null;

	let alpha: number | undefined;
	if (match[4] !== undefined) {
		if (match[4].endsWith('%')) {
			const pct = Number.parseFloat(match[4].slice(0, -1));
			if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
			alpha = roundTo(pct / 100, 3);
		} else {
			const a = Number.parseFloat(match[4]);
			if (!Number.isFinite(a) || a < 0 || a > 1) return null;
			alpha = roundTo(a, 3);
		}
	}

	const hsl: Hsl = { h, s, l };
	if (alpha !== undefined) hsl.alpha = alpha;
	const rgb = hslToRgb(hsl);
	return { format: 'hsl', rgb };
}

function parseCmykInput(input: string): ParsedColor | null {
	const match = input.match(CMYK_PATTERN);
	if (!match) return null;

	const c = Number.parseFloat(match[1]);
	const m = Number.parseFloat(match[2]);
	const y = Number.parseFloat(match[3]);
	const k = Number.parseFloat(match[4]);
	if (![c, m, y, k].every((v) => Number.isFinite(v) && v >= 0 && v <= 100)) {
		return null;
	}

	return { format: 'cmyk', rgb: cmykToRgb({ c, m, y, k }) };
}

/**
 * 入力文字列を自動判定してパースする。
 * 対応形式: HEX（#有無、3/4/6/8桁）/ rgb() / rgba() / hsl() / hsla() / cmyk()
 * 全角文字・空白は正規化して許容する。判定不能・範囲外の値は null を返す。
 */
export function parseColor(input: string): ParsedColor | null {
	const normalized = normalizeInput(input);
	if (!normalized) return null;

	// 関数記法（rgb/rgba/hsl/hsla/cmyk）はスペースを除去して判定しやすくする
	const compact = normalized.replace(/\s+/g, '');

	if (/^rgba?\(/i.test(compact)) return parseRgbInput(compact);
	if (/^hsla?\(/i.test(compact)) return parseHslInput(compact);
	if (/^cmyk\(/i.test(compact)) return parseCmykInput(compact);

	// HEX（#有無、空白を含まない単一トークン）
	if (/^#?[0-9a-fA-F]+$/.test(compact)) return parseHexInput(compact);

	return null;
}

// ---------------------------------------------------------------------------
// 貼り付けた値（いまの CSS の書き方・色名）
// ---------------------------------------------------------------------------

/** CSS の色名（CSS Color Module Level 4 の named colors）と HEX */
export const CSS_NAMED_COLORS: Readonly<Record<string, string>> = {
	aliceblue: '#f0f8ff',
	antiquewhite: '#faebd7',
	aqua: '#00ffff',
	aquamarine: '#7fffd4',
	azure: '#f0ffff',
	beige: '#f5f5dc',
	bisque: '#ffe4c4',
	black: '#000000',
	blanchedalmond: '#ffebcd',
	blue: '#0000ff',
	blueviolet: '#8a2be2',
	brown: '#a52a2a',
	burlywood: '#deb887',
	cadetblue: '#5f9ea0',
	chartreuse: '#7fff00',
	chocolate: '#d2691e',
	coral: '#ff7f50',
	cornflowerblue: '#6495ed',
	cornsilk: '#fff8dc',
	crimson: '#dc143c',
	cyan: '#00ffff',
	darkblue: '#00008b',
	darkcyan: '#008b8b',
	darkgoldenrod: '#b8860b',
	darkgray: '#a9a9a9',
	darkgreen: '#006400',
	darkgrey: '#a9a9a9',
	darkkhaki: '#bdb76b',
	darkmagenta: '#8b008b',
	darkolivegreen: '#556b2f',
	darkorange: '#ff8c00',
	darkorchid: '#9932cc',
	darkred: '#8b0000',
	darksalmon: '#e9967a',
	darkseagreen: '#8fbc8f',
	darkslateblue: '#483d8b',
	darkslategray: '#2f4f4f',
	darkslategrey: '#2f4f4f',
	darkturquoise: '#00ced1',
	darkviolet: '#9400d3',
	deeppink: '#ff1493',
	deepskyblue: '#00bfff',
	dimgray: '#696969',
	dimgrey: '#696969',
	dodgerblue: '#1e90ff',
	firebrick: '#b22222',
	floralwhite: '#fffaf0',
	forestgreen: '#228b22',
	fuchsia: '#ff00ff',
	gainsboro: '#dcdcdc',
	ghostwhite: '#f8f8ff',
	gold: '#ffd700',
	goldenrod: '#daa520',
	gray: '#808080',
	green: '#008000',
	greenyellow: '#adff2f',
	grey: '#808080',
	honeydew: '#f0fff0',
	hotpink: '#ff69b4',
	indianred: '#cd5c5c',
	indigo: '#4b0082',
	ivory: '#fffff0',
	khaki: '#f0e68c',
	lavender: '#e6e6fa',
	lavenderblush: '#fff0f5',
	lawngreen: '#7cfc00',
	lemonchiffon: '#fffacd',
	lightblue: '#add8e6',
	lightcoral: '#f08080',
	lightcyan: '#e0ffff',
	lightgoldenrodyellow: '#fafad2',
	lightgray: '#d3d3d3',
	lightgreen: '#90ee90',
	lightgrey: '#d3d3d3',
	lightpink: '#ffb6c1',
	lightsalmon: '#ffa07a',
	lightseagreen: '#20b2aa',
	lightskyblue: '#87cefa',
	lightslategray: '#778899',
	lightslategrey: '#778899',
	lightsteelblue: '#b0c4de',
	lightyellow: '#ffffe0',
	lime: '#00ff00',
	limegreen: '#32cd32',
	linen: '#faf0e6',
	magenta: '#ff00ff',
	maroon: '#800000',
	mediumaquamarine: '#66cdaa',
	mediumblue: '#0000cd',
	mediumorchid: '#ba55d3',
	mediumpurple: '#9370db',
	mediumseagreen: '#3cb371',
	mediumslateblue: '#7b68ee',
	mediumspringgreen: '#00fa9a',
	mediumturquoise: '#48d1cc',
	mediumvioletred: '#c71585',
	midnightblue: '#191970',
	mintcream: '#f5fffa',
	mistyrose: '#ffe4e1',
	moccasin: '#ffe4b5',
	navajowhite: '#ffdead',
	navy: '#000080',
	oldlace: '#fdf5e6',
	olive: '#808000',
	olivedrab: '#6b8e23',
	orange: '#ffa500',
	orangered: '#ff4500',
	orchid: '#da70d6',
	palegoldenrod: '#eee8aa',
	palegreen: '#98fb98',
	paleturquoise: '#afeeee',
	palevioletred: '#db7093',
	papayawhip: '#ffefd5',
	peachpuff: '#ffdab9',
	peru: '#cd853f',
	pink: '#ffc0cb',
	plum: '#dda0dd',
	powderblue: '#b0e0e6',
	purple: '#800080',
	rebeccapurple: '#663399',
	red: '#ff0000',
	rosybrown: '#bc8f8f',
	royalblue: '#4169e1',
	saddlebrown: '#8b4513',
	salmon: '#fa8072',
	sandybrown: '#f4a460',
	seagreen: '#2e8b57',
	seashell: '#fff5ee',
	sienna: '#a0522d',
	silver: '#c0c0c0',
	skyblue: '#87ceeb',
	slateblue: '#6a5acd',
	slategray: '#708090',
	slategrey: '#708090',
	snow: '#fffafa',
	springgreen: '#00ff7f',
	steelblue: '#4682b4',
	tan: '#d2b48c',
	teal: '#008080',
	thistle: '#d8bfd8',
	tomato: '#ff6347',
	turquoise: '#40e0d0',
	violet: '#ee82ee',
	wheat: '#f5deb3',
	white: '#ffffff',
	whitesmoke: '#f5f5f5',
	yellow: '#ffff00',
	yellowgreen: '#9acd32',
};

/** 色相の単位（deg・turn・単位なし）を度に直す。読めなければ null */
function hueToDegrees(token: string): string | null {
	const match = new RegExp(String.raw`^(${NUM})(deg|turn)?$`, 'i').exec(token);
	if (!match) return null;
	const value = Number.parseFloat(match[1]);
	return String(match[2]?.toLowerCase() === 'turn' ? value * 360 : value);
}

/**
 * いまの CSS の書き方（空白区切り。透明度は「/」の後ろ）を、カンマ区切りの書き方に直す。
 * 例: rgb(255 0 0 / 50%) → rgb(255,0,0,50%)、hsl(120deg 100% 50%) → hsl(120,100%,50%)。
 * 空白区切りでない・読めない値は null。
 */
function modernToLegacySyntax(normalized: string): string | null {
	const match = /^(rgba?|hsla?)\(\s*([^(),]*?)\s*\)$/i.exec(normalized);
	if (!match) return null;
	const parts = match[2].split('/');
	if (parts.length > 2) return null;
	const channels = parts[0].trim().split(/\s+/);
	if (channels.length !== 3) return null;
	const alpha = parts[1]?.trim();
	if (alpha !== undefined && (alpha === '' || /\s/.test(alpha))) return null;

	if (/^hsl/i.test(match[1])) {
		const hue = hueToDegrees(channels[0]);
		if (hue === null) return null;
		channels[0] = hue;
		// 彩度と明度は、% を省いた数値でも書ける
		for (const i of [1, 2]) {
			if (!channels[i].endsWith('%')) channels[i] = `${channels[i]}%`;
		}
	}
	const all = alpha === undefined ? channels : [...channels, alpha];
	return `${match[1]}(${all.join(',')})`;
}

/**
 * 貼り付けた色の値を読む。parseColor が読める形に加えて、いまの CSS の書き方
 * （rgb(255 0 0)、rgb(255 0 0 / 50%)、hsl(120deg 100% 50%)）と、CSS の色名（red など）を読む。
 * 読めない値は null。
 */
export function parsePastedColor(input: string): PastedColor | null {
	const parsed = parseColor(input);
	if (parsed) return parsed;

	const normalized = normalizeInput(input);
	const legacy = modernToLegacySyntax(normalized);
	if (legacy !== null) return parseColor(legacy);

	const name = normalized.toLowerCase();
	if (name === 'transparent') {
		return { format: 'name', name, rgb: { r: 0, g: 0, b: 0, alpha: 0 } };
	}
	if (Object.hasOwn(CSS_NAMED_COLORS, name)) {
		const rgb = hexToRgb(CSS_NAMED_COLORS[name]);
		if (rgb) return { format: 'name', name, rgb };
	}
	return null;
}
