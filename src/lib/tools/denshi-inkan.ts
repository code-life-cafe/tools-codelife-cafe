// denshi-inkan.ts — 電子印鑑（丸印・角印・日付印）の配置と SVG 組み立て。DOM・React に依存しない。
// 座標は、印影の1辺を 1000 とした値で扱う。

import { clamp } from '../math.ts';

export const SEAL_KINDS = ['round', 'square', 'date'] as const;
export type SealKind = (typeof SEAL_KINDS)[number];
export const SEAL_KIND_LABELS: Record<SealKind, string> = {
	round: '丸印（認印）',
	square: '角印（社印）',
	date: '日付印',
};

export const SEAL_FONT_IDS = [
	'zen-antique',
	'yuji-syuku',
	'shippori-antique',
] as const;
export type SealFontId = (typeof SEAL_FONT_IDS)[number];
export const SEAL_FONT_LABELS: Record<SealFontId, string> = {
	'zen-antique': '太明朝',
	'yuji-syuku': '楷書',
	'shippori-antique': 'ゴシック',
};

export const SEAL_DIRECTIONS = ['vertical', 'horizontal'] as const;
export type SealDirection = (typeof SEAL_DIRECTIONS)[number];

export const SEAL_SUFFIXES = ['none', 'in', 'noin'] as const;
export type SealSuffix = (typeof SEAL_SUFFIXES)[number];
export const SEAL_SUFFIX_LABELS: Record<SealSuffix, string> = {
	none: '付けない',
	in: '「印」を付ける',
	noin: '「之印」を付ける',
};
const SUFFIX_TEXT: Record<SealSuffix, string> = {
	none: '',
	in: '印',
	noin: '之印',
};

export const SEAL_DATE_FORMATS = ['full', 'short', 'wareki'] as const;
export type SealDateFormat = (typeof SEAL_DATE_FORMATS)[number];
export const SEAL_DATE_FORMAT_LABELS: Record<SealDateFormat, string> = {
	full: '2026.1.5（西暦4桁）',
	short: "'26.1.5（西暦2桁）",
	wareki: 'R8.1.5（和暦）',
};

export const PNG_SIZES = [200, 400, 800, 1600] as const;
export const FRAME_MIN = 0;
export const FRAME_MAX = 10;
export const TEXT_SCALE_MIN = 60;
export const TEXT_SCALE_MAX = 115;
export const MIN_DATE = '1989-01-08';
export const MAX_DATE = '2099-12-31';

/** 朱色・赤・黒・藍。どれも白い紙の上で読める濃さ */
export const COLOR_PRESETS = [
	{ value: '#d3381c', label: '朱色' },
	{ value: '#b7101f', label: '赤' },
	{ value: '#1f1f1f', label: '黒' },
	{ value: '#1b3a78', label: '藍色' },
] as const;

/** 保存する設定。氏名・社名・日付は入れない */
export type SealSettings = {
	kind: SealKind;
	font: SealFontId;
	color: string;
	/** 枠の太さ（印影の1辺に対する%）。0 は枠なし */
	frame: number;
	/** 文字の大きさ（%） */
	textScale: number;
	/** 角印の文字の向き */
	direction: SealDirection;
	/** 角印の末尾に足す字 */
	suffix: SealSuffix;
	dateFormat: SealDateFormat;
	pngSize: number;
};

export const DEFAULT_SEAL_SETTINGS: SealSettings = {
	kind: 'round',
	font: 'zen-antique',
	color: COLOR_PRESETS[0].value,
	frame: 4,
	textScale: 100,
	direction: 'vertical',
	suffix: 'none',
	dateFormat: 'full',
	pngSize: 800,
};

export function isSealColor(value: unknown): value is string {
	return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function pick<T>(value: unknown, allowed: readonly T[], fallback: T): T {
	return allowed.includes(value as T) ? (value as T) : fallback;
}

function pickInteger(
	value: unknown,
	min: number,
	max: number,
	fallback: number,
): number {
	return typeof value === 'number' && Number.isFinite(value)
		? clamp(Math.round(value), min, max)
		: fallback;
}

export function sanitizeSealSettings(
	value: unknown,
	defaults: SealSettings,
): SealSettings {
	if (value === null || typeof value !== 'object') return { ...defaults };
	const raw = value as Record<string, unknown>;
	return {
		kind: pick(raw.kind, SEAL_KINDS, defaults.kind),
		font: pick(raw.font, SEAL_FONT_IDS, defaults.font),
		color: isSealColor(raw.color) ? raw.color.toLowerCase() : defaults.color,
		frame: pickInteger(raw.frame, FRAME_MIN, FRAME_MAX, defaults.frame),
		textScale: pickInteger(
			raw.textScale,
			TEXT_SCALE_MIN,
			TEXT_SCALE_MAX,
			defaults.textScale,
		),
		direction: pick(raw.direction, SEAL_DIRECTIONS, defaults.direction),
		suffix: pick(raw.suffix, SEAL_SUFFIXES, defaults.suffix),
		dateFormat: pick(raw.dateFormat, SEAL_DATE_FORMATS, defaults.dateFormat),
		pngSize: pick<number>(raw.pngSize, PNG_SIZES, defaults.pngSize),
	};
}

/** 入力した内容。保存・送信・共有のどれにも含めない */
export type SealContent = {
	roundText: string;
	squareText: string;
	dateTop: string;
	/** YYYY-MM-DD */
	date: string;
	dateBottom: string;
};

export const ROUND_MAX_LINES = 2;
export const ROUND_MAX_CHARS = 6;
export const SQUARE_MAX_LINES = 6;
export const SQUARE_MAX_CHARS = 12;
export const DATE_TEXT_MAX_CHARS = 12;

/**
 * 1行を、印影に置く字の並びにする。空白・制御文字・異体字セレクターは除く。
 * 外字などの、字形がない字は残す（画面で、出せない字として知らせるため）。
 * 濁点が分かれた字（か＋゛）だけを1字にまとめる。全体を NFC にすると、
 * 「神」などの人名の旧字が別の字に置き換わるため、行わない。
 */
export function splitChars(text: string): string[] {
	return [
		...text
			.replace(/.[\u3099\u309a]/gu, (pair) => pair.normalize('NFC'))
			.replace(/[\s\p{Cc}\p{Cf}\p{Variation_Selector}]/gu, ''),
	];
}

function splitLines(text: string): string[][] {
	return text
		.split(/\r\n|\r|\n/)
		.map(splitChars)
		.filter((line) => line.length > 0);
}

function chunk(chars: string[], size: number): string[][] {
	const lines: string[][] = [];
	for (let i = 0; i < chars.length; i += size) {
		lines.push(chars.slice(i, i + size));
	}
	return lines;
}

const COMPANY_WORDS = [
	'株式会社',
	'有限会社',
	'合同会社',
	'合資会社',
	'合名会社',
	'医療法人',
	'学校法人',
	'宗教法人',
];

/** 改行のない社名を、できるだけ正方形に近い行の組に分ける */
export function arrangeSquareLines(
	name: string[],
	suffix: string[],
): string[][] {
	const text = name.join('');
	const word = COMPANY_WORDS.find(
		(item) => text.startsWith(item) || text.endsWith(item),
	);
	if (word && name.length > word.length) {
		const wordChars = [...word];
		if (text.startsWith(word)) {
			const rest = [...name.slice(wordChars.length), ...suffix];
			return [wordChars, ...chunkEvenly(rest)];
		}
		const rest = chunkEvenly(name.slice(0, -wordChars.length));
		return suffix.length > 0
			? [...rest, wordChars, suffix]
			: [...rest, wordChars];
	}
	const chars = [...name, ...suffix];
	let best: string[][] = [chars];
	let bestScore = Number.POSITIVE_INFINITY;
	for (let columns = 1; columns <= SQUARE_MAX_LINES; columns++) {
		const rows = Math.ceil(chars.length / columns);
		const lines = chunk(chars, rows);
		if (lines.length !== columns) continue;
		const score =
			Math.abs(rows - columns) + (rows * columns - chars.length) / 2;
		if (score < bestScore) {
			best = lines;
			bestScore = score;
		}
	}
	return best;
}

/** 会社の種類の語（4字）に並べる残りの字を、4〜5字ずつの行に分ける */
function chunkEvenly(chars: string[]): string[][] {
	const lines = Math.max(1, Math.ceil(chars.length / 5));
	return chunk(chars, Math.max(4, Math.ceil(chars.length / lines)));
}

/** 日付印の中央に入れる文字列。読めない日付・範囲外は null */
export function formatSealDate(
	iso: string,
	format: SealDateFormat,
): string | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
	if (!match || iso < MIN_DATE || iso > MAX_DATE) return null;
	const [year, month, day] = match.slice(1).map(Number);
	const date = new Date(Date.UTC(year, month - 1, day));
	if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
		return null;
	const tail = `${month}.${day}`;
	if (format === 'short') return `'${String(year).slice(-2)}.${tail}`;
	if (format === 'wareki') {
		return iso >= '2019-05-01'
			? `R${year - 2018}.${tail}`
			: `H${year - 1988}.${tail}`;
	}
	return `${year}.${tail}`;
}

/** 1字の置き場所。中心と、全角1字の枠の大きさ */
export type PlacedChar = {
	char: string;
	cx: number;
	cy: number;
	width: number;
	height: number;
	/** 縦書きで横に倒す字（ー・かっこなど） */
	rotate: boolean;
};

export type SealLayout = {
	shape: 'circle' | 'square';
	/** 枠の太さ（座標の値）。0 は枠なし */
	frame: number;
	chars: PlacedChar[];
	/** 1行に横書きする文字列。字の幅が要るので、字形を読んでから並べる */
	lines: PlacedLine[];
	/** 日付印の上下の区切り線の y 座標 */
	rules: number[];
};

export type PlacedLine = {
	chars: string[];
	cy: number;
	/** 字の高さの候補の上限 */
	maxHeight: number;
	/** 指定した字の高さのときに使える幅 */
	availableWidth: (height: number) => number;
};

const SIZE = 1000;
const CENTER = SIZE / 2;
/** 縁が切れないように残す余白 */
const EDGE = 6;
/** 1字を縦横に伸ばす上限。これより細長い枠では、字の間をあける */
const MAX_STRETCH = 1.4;

const ROTATE_IN_VERTICAL = new Set([
	...'ー－―‐-–—〜～~…‥＝=（）()「」『』【】［］[]｛｝{}〈〉《》',
]);
const SMALL_KANA = new Set([...'ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ']);
const PUNCTUATION = new Set([...'、。，．']);

function placeGrid(
	lines: string[][],
	direction: SealDirection,
	width: number,
	height: number,
): PlacedChar[] {
	const vertical = direction === 'vertical';
	const placed: PlacedChar[] = [];
	const left = CENTER - width / 2;
	const top = CENTER - height / 2;
	for (const [lineIndex, line] of lines.entries()) {
		for (const [charIndex, char] of line.entries()) {
			const cellWidth = width / (vertical ? lines.length : line.length);
			const cellHeight = height / (vertical ? line.length : lines.length);
			// 縦書きは右の列から左へ進む
			const column = vertical ? lines.length - 1 - lineIndex : charIndex;
			const row = vertical ? charIndex : lineIndex;
			const charWidth = Math.min(cellWidth, cellHeight * MAX_STRETCH);
			const charHeight = Math.min(cellHeight, cellWidth * MAX_STRETCH);
			let cx = left + cellWidth * (column + 0.5);
			let cy = top + cellHeight * (row + 0.5);
			if (vertical && SMALL_KANA.has(char)) {
				cx += charWidth * 0.1;
				cy -= charHeight * 0.1;
			} else if (vertical && PUNCTUATION.has(char)) {
				cx += charWidth * 0.55;
				cy -= charHeight * 0.55;
			}
			placed.push({
				char,
				cx,
				cy,
				width: charWidth,
				height: charHeight,
				rotate: vertical && ROTATE_IN_VERTICAL.has(char),
			});
		}
	}
	return placed;
}

export type SealLayoutResult =
	| { ok: true; layout: SealLayout }
	| { ok: false; reason: 'empty' }
	| { ok: false; reason: 'invalid'; error: string };

function invalid(error: string): SealLayoutResult {
	return { ok: false, reason: 'invalid', error };
}

/** 字の枠（1em）より外へ、線が長く伸びる字 */
const OVERHANG = /[gjpqyQｇｊｐｑｙＱ()[\]{}|,;`$_¨´¶―，＄]/;
const OVERHANG_REACH = 0.64;
/** 漢字・かな。まれに枠をわずかに越える字がある */
const NORMAL_REACH = 0.515;

/** 文字の大きさを掛けて並べる。大きくしても、字が画像の端で切れない所で止める */
function placeScaledGrid(
	lines: string[][],
	direction: SealDirection,
	width: number,
	height: number,
	scale: number,
): PlacedChar[] {
	const reach = Math.max(
		...placeGrid(lines, direction, width, height).map((item) => {
			const ratio = OVERHANG.test(item.char) ? OVERHANG_REACH : NORMAL_REACH;
			return Math.max(
				Math.abs(item.cx - CENTER) + item.width * ratio,
				Math.abs(item.cy - CENTER) + item.height * ratio,
			);
		}),
	);
	const fitted = Math.min(scale, (CENTER - EDGE) / reach);
	return placeGrid(lines, direction, width * fitted, height * fitted);
}

/** 円の中で、中心から y だけ離れた高さに引ける横線の長さ */
function chord(radius: number, y: number): number {
	return y >= radius ? 0 : 2 * Math.sqrt(radius * radius - y * y);
}

export function layoutSeal(
	content: SealContent,
	settings: SealSettings,
): SealLayoutResult {
	const frame = settings.frame * 10;
	const scale = settings.textScale / 100;
	const inner = CENTER - EDGE - frame;

	if (settings.kind === 'round') {
		const lines = splitLines(content.roundText);
		if (lines.length === 0) return { ok: false, reason: 'empty' };
		if (lines.length > ROUND_MAX_LINES) {
			return invalid(`丸印は${ROUND_MAX_LINES}行までです。`);
		}
		const longest = Math.max(...lines.map((line) => line.length));
		if (longest > ROUND_MAX_CHARS) {
			return invalid(
				`丸印は1行${ROUND_MAX_CHARS}文字までです。改行して2行に分けてください。`,
			);
		}
		// 文字の並びの縦横比を決めて、円に内接する長方形に収める
		const stretch =
			lines.length > 1 || longest < 2 ? 1 : longest < 4 ? 1.2 : 1.4;
		const ratio = (lines.length * stretch) / longest;
		// 字の四隅は空いていることが多いので、内接する大きさより少し広げる
		const height = (2 * (inner - 8) * 1.04) / Math.sqrt(1 + ratio * ratio);
		return {
			ok: true,
			layout: {
				shape: 'circle',
				frame,
				chars: placeScaledGrid(
					lines,
					'vertical',
					height * ratio,
					height,
					scale,
				),
				lines: [],
				rules: [],
			},
		};
	}

	if (settings.kind === 'square') {
		const typed = splitLines(content.squareText);
		if (typed.length === 0) return { ok: false, reason: 'empty' };
		const suffix = [...SUFFIX_TEXT[settings.suffix]];
		const lines =
			typed.length === 1
				? arrangeSquareLines(typed[0], suffix)
				: typed.map((line, index) =>
						index === typed.length - 1 ? [...line, ...suffix] : line,
					);
		if (lines.length > SQUARE_MAX_LINES) {
			return invalid(
				`角印は${SQUARE_MAX_LINES}行までです。文字を減らすか、改行の位置を変えてください。`,
			);
		}
		if (lines.some((line) => line.length > SQUARE_MAX_CHARS)) {
			return invalid(
				`角印は1行${SQUARE_MAX_CHARS}文字までです（末尾に付ける字を含む）。改行で分けてください。`,
			);
		}
		const side = 2 * (inner - 24);
		return {
			ok: true,
			layout: {
				shape: 'square',
				frame,
				chars: placeScaledGrid(lines, settings.direction, side, side, scale),
				lines: [],
				rules: [],
			},
		};
	}

	const dateText = formatSealDate(content.date, settings.dateFormat);
	if (dateText === null) {
		return invalid(
			'日付を1989年1月8日〜2099年12月31日の範囲で入れてください。',
		);
	}
	const top = splitChars(content.dateTop);
	const bottom = splitChars(content.dateBottom);
	if (top.length > DATE_TEXT_MAX_CHARS || bottom.length > DATE_TEXT_MAX_CHARS) {
		return invalid(`日付印の上段・下段は${DATE_TEXT_MAX_CHARS}文字までです。`);
	}
	// 中央の帯の高さの半分
	const band = 125;
	const gap = 24;
	const radius = inner - 14;
	const lines: PlacedLine[] = [
		{
			chars: [...dateText],
			cy: CENTER,
			maxHeight: 190 * scale,
			availableWidth: () => chord(radius, band * 0.6) * 0.96,
		},
	];
	for (const [chars, side] of [
		[top, -1],
		[bottom, 1],
	] as const) {
		if (chars.length === 0) continue;
		const maxHeight = 220 * scale;
		lines.push({
			chars,
			// 字の高さが決まる前なので、帯に近い側へ寄せた位置を中心にする
			cy: CENTER + side * (band + gap + 220 / 2),
			maxHeight,
			availableWidth: (height) =>
				chord(radius, band + gap + 110 + height * 0.42),
		});
	}
	return {
		ok: true,
		layout: {
			shape: 'circle',
			frame,
			chars: [],
			lines,
			rules: [CENTER - band, CENTER + band],
		},
	};
}

/** 印影に使う字（重複なし） */
export function layoutChars(layout: SealLayout): string[] {
	return [
		...new Set([
			...layout.chars.map((item) => item.char),
			...layout.lines.flatMap((line) => line.chars),
		]),
	];
}

/** [字の幅, 輪郭の path]。座標は1em = unitsPerEm、y は下向き、ベースラインが 0 */
export type SealGlyph = readonly [advance: number, path: string];
export type GlyphLookup = {
	unitsPerEm: number;
	get: (char: string) => SealGlyph | undefined;
};

/** 全角の字の中心の高さ（ベースラインからの割合） */
const EM_CENTER = 0.38;
/** 横書きの1行で、字を細くできる下限 */
const MIN_CONDENSE = 0.7;

const fixed = (value: number) => String(Math.round(value * 10_000) / 10_000);

function glyphPath(
	glyph: SealGlyph,
	unitsPerEm: number,
	{ cx, cy, width, height, rotate }: Omit<PlacedChar, 'char'>,
): string {
	const [advance, path] = glyph;
	const originX = advance / 2;
	const originY = -EM_CENTER * unitsPerEm;
	if (rotate) {
		// 時計回りに90度倒す。倒した後の幅と高さが枠に合うよう、倍率を入れ替える
		const scaleX = height / unitsPerEm;
		const scaleY = width / unitsPerEm;
		return `<path transform="matrix(0 ${fixed(scaleX)} ${fixed(-scaleY)} 0 ${fixed(cx + scaleY * originY)} ${fixed(cy - scaleX * originX)})" d="${path}"/>`;
	}
	const scaleX = width / unitsPerEm;
	const scaleY = height / unitsPerEm;
	return `<path transform="matrix(${fixed(scaleX)} 0 0 ${fixed(scaleY)} ${fixed(cx - scaleX * originX)} ${fixed(cy - scaleY * originY)})" d="${path}"/>`;
}

/** 横書きの1行を、幅に収まる大きさで並べる */
export function placeLine(line: PlacedLine, glyphs: GlyphLookup): PlacedChar[] {
	const ems = line.chars.map(
		(char) => (glyphs.get(char)?.[0] ?? 0) / glyphs.unitsPerEm,
	);
	const total = ems.reduce((sum, em) => sum + em, 0);
	if (total === 0) return [];
	let height = line.maxHeight;
	while (
		height > 20 &&
		total * height * MIN_CONDENSE > line.availableWidth(height)
	) {
		height -= 2;
	}
	const width =
		height * Math.min(1, line.availableWidth(height) / (total * height));
	let x = CENTER - (total * width) / 2;
	return line.chars.map((char, index) => {
		const cx = x + (ems[index] * width) / 2;
		x += ems[index] * width;
		return { char, cx, cy: line.cy, width, height, rotate: false };
	});
}

export type RenderedSeal = {
	svg: string;
	/** この書体に字形がなく、印影に出せなかった字 */
	missing: string[];
};

/**
 * 印影の SVG を組み立てる。文字は輪郭（path）で書くので、開く側にフォントは要らない。
 * 入力した文字列そのものは SVG に入らない。
 */
export function renderSealSvg(
	layout: SealLayout,
	glyphs: GlyphLookup,
	color: string,
	size = SIZE,
): RenderedSeal {
	const fill = isSealColor(color) ? color : DEFAULT_SEAL_SETTINGS.color;
	const missing = layoutChars(layout).filter((char) => !glyphs.get(char));
	const placed = [
		...layout.chars,
		...layout.lines.flatMap((line) => placeLine(line, glyphs)),
	];
	const parts: string[] = [];
	const { frame } = layout;
	const half = CENTER - EDGE - frame / 2;
	if (frame > 0) {
		parts.push(
			layout.shape === 'circle'
				? `<circle cx="${CENTER}" cy="${CENTER}" r="${half}" fill="none" stroke="${fill}" stroke-width="${frame}"/>`
				: `<rect x="${CENTER - half}" y="${CENTER - half}" width="${half * 2}" height="${half * 2}" rx="${Math.max(24, frame / 2)}" fill="none" stroke="${fill}" stroke-width="${frame}"/>`,
		);
	}
	// 区切り線は枠に合わせ、枠なしのときも消さない
	const ruleWidth = clamp(frame * 0.7, 12, 40);
	for (const y of layout.rules) {
		const length = chord(half, Math.abs(y - CENTER));
		parts.push(
			`<rect x="${fixed(CENTER - length / 2)}" y="${fixed(y - ruleWidth / 2)}" width="${fixed(length)}" height="${fixed(ruleWidth)}"/>`,
		);
	}
	for (const { char, ...place } of placed) {
		const glyph = glyphs.get(char);
		if (glyph) parts.push(glyphPath(glyph, glyphs.unitsPerEm, place));
	}
	return {
		svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${SIZE} ${SIZE}"><g fill="${fill}">${parts.join('')}</g></svg>`,
		missing,
	};
}

/** 保存するファイル名。氏名・社名は入れない */
export function sealFileName(kind: SealKind, extension: 'png' | 'svg'): string {
	return `denshi-inkan-${kind}.${extension}`;
}
