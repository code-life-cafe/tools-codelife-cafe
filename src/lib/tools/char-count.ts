// 文字数カウントロジック（純粋関数）
import Encoding from 'encoding-japanese';

export interface CharCountResult {
	charsWithSpaces: number;
	charsWithoutSpaces: number;
	graphemes: number;
	bytesUtf8: number;
	bytesShiftJis: number;
	unsupportedShiftJisCount: number;
	hasUnsupportedShiftJis: boolean;
	lines: number;
	manuscriptPages: number; // 原稿用紙 400字詰め
}

function getGraphemeCount(text: string): number {
	if (typeof Intl !== 'undefined' && Intl.Segmenter) {
		const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
		return Array.from(segmenter.segment(text)).length;
	}
	return [...text].length;
}

/** 1文字の Shift_JIS でのバイト数。変換できない文字は -1 */
function measureShiftJisChar(char: string): number {
	const unicodeCodes = Encoding.stringToCode(char);
	const sjisBytes = Encoding.convert(unicodeCodes, {
		to: 'SJIS',
		from: 'UNICODE',
	}) as number[];

	// 元の文字が '?' でないのに SJIS 変換後が 63 ('?') になった場合は SJIS非対応
	const isOriginalQuestion = char === '?';
	const isConvertedQuestion = sjisBytes.length === 1 && sjisBytes[0] === 63;
	return !isOriginalQuestion && isConvertedQuestion ? -1 : sjisBytes.length;
}

// 同じ文字を何度も変換しないための控え。長い文章では、ほとんどの文字が繰り返し出てくる。
// 文字の種類が増えすぎたら捨てて作り直す（結果は変わらない）。
const SHIFT_JIS_CACHE_LIMIT = 20_000;
const shiftJisCharCache = new Map<string, number>();

function getShiftJisCharBytes(char: string): number {
	const cached = shiftJisCharCache.get(char);
	if (cached !== undefined) return cached;
	const measured = measureShiftJisChar(char);
	if (shiftJisCharCache.size >= SHIFT_JIS_CACHE_LIMIT)
		shiftJisCharCache.clear();
	shiftJisCharCache.set(char, measured);
	return measured;
}

function getShiftJisDetails(text: string): {
	bytes: number;
	unsupportedCount: number;
} {
	if (!text) return { bytes: 0, unsupportedCount: 0 };

	let bytes = 0;
	let unsupportedCount = 0;

	// サロゲートペアや結合文字を考慮して文字ごとに評価
	for (const char of text) {
		const charBytes = getShiftJisCharBytes(char);
		if (charBytes < 0) {
			// SJIS非対応文字は0バイトとして集計
			unsupportedCount++;
		} else {
			bytes += charBytes;
		}
	}

	return { bytes, unsupportedCount };
}

// UTF-8バイト数計算
function getUtf8Bytes(text: string): number {
	return new TextEncoder().encode(text).length;
}

export function countChars(text: string): CharCountResult {
	const charsWithSpaces = [...text].length;
	const charsWithoutSpaces = [...text.replace(/\s/g, '')].length;
	const graphemes = getGraphemeCount(text);
	const bytesUtf8 = getUtf8Bytes(text);
	const { bytes: bytesShiftJis, unsupportedCount: unsupportedShiftJisCount } =
		getShiftJisDetails(text);
	const lines = text === '' ? 0 : text.split('\n').length;
	const manuscriptPages = Math.ceil(charsWithSpaces / 400) || 0;

	return {
		charsWithSpaces,
		charsWithoutSpaces,
		graphemes,
		bytesUtf8,
		bytesShiftJis,
		unsupportedShiftJisCount,
		hasUnsupportedShiftJis: unsupportedShiftJisCount > 0,
		lines,
		manuscriptPages,
	};
}

// ===== SNS・SEO 文字数制限 =====
// 正本: docs/architecture.md 記載の設計書リンク先「文字数カウント: SNS・SEO文字数制限の一括表示機能追加」詳細設計書 4〜6

export type ServiceCategory = 'sns' | 'seo';
export type ServiceGroup = 'primary' | 'secondary';
export type CountMode = 'grapheme' | 'x-url-weighted';
export type LimitStatus = 'normal' | 'warning' | 'over';

export interface ServiceDefinition {
	id: string;
	label: string;
	category: ServiceCategory;
	group: ServiceGroup;
	limit: number;
	countMode: CountMode;
	note?: string;
	/** 有料プラン等での上限緩和を補足表示する場合のみ指定する（別プログレスバーは作らない） */
	premiumLimit?: number;
}

// X（旧Twitter）の実効URL換算長。公式クライアントの短縮URL仕様に合わせた固定値。
const X_URL_WEIGHT = 23;

export const SERVICE_DEFINITIONS: readonly ServiceDefinition[] = [
	{
		id: 'x',
		label: 'X',
		category: 'sns',
		group: 'primary',
		limit: 280,
		countMode: 'x-url-weighted',
		note: `URLは1件${X_URL_WEIGHT}字として換算`,
		premiumLimit: 25000,
	},
	{
		id: 'bluesky',
		label: 'Bluesky',
		category: 'sns',
		group: 'primary',
		limit: 300,
		countMode: 'grapheme',
	},
	{
		id: 'threads',
		label: 'Threads',
		category: 'sns',
		group: 'primary',
		limit: 500,
		countMode: 'grapheme',
	},
	{
		id: 'instagram',
		label: 'Instagram',
		category: 'sns',
		group: 'secondary',
		limit: 2200,
		countMode: 'grapheme',
	},
	{
		id: 'linkedin',
		label: 'LinkedIn',
		category: 'sns',
		group: 'secondary',
		limit: 3000,
		countMode: 'grapheme',
	},
	{
		id: 'seo-title',
		label: 'title',
		category: 'seo',
		group: 'primary',
		limit: 60,
		countMode: 'grapheme',
		note: '検索結果表示の目安であり、仕様上の厳密な上限ではない',
	},
	{
		id: 'seo-description',
		label: 'meta description',
		category: 'seo',
		group: 'primary',
		limit: 120,
		countMode: 'grapheme',
		note: '検索結果表示の目安であり、仕様上の厳密な上限ではない',
	},
] as const;

// URLとして扱う文字集合（RFC3986のURL構成文字を中心に、CJK文字・絵文字・空白は含めない）。
// これにより「URL直後に空白なしで日本語が続く」場合でも、URL部分だけを正しく切り出せる。
const URL_PATTERN = /https?:\/\/[\w\-._~:/?#[\]@!$&'()*+,;=%]+/gu;
// URL末尾に付きがちな文末記号・引用符。対応する開き括弧がある ')' は除いて保持する。
const TRAILING_PUNCTUATION_PATTERN = /[.,;:!?'"]+$/;

function stripTrailingPunctuation(url: string): string {
	let trimmed = url;
	for (;;) {
		const match = trimmed.match(TRAILING_PUNCTUATION_PATTERN);
		if (!match) return trimmed;
		trimmed = trimmed.slice(0, trimmed.length - match[0].length);
	}
}

function stripTrailingUnbalancedParen(url: string): string {
	let trimmed = url;
	while (trimmed.endsWith(')')) {
		const opens = (trimmed.match(/\(/g) ?? []).length;
		const closes = (trimmed.match(/\)/g) ?? []).length;
		if (closes <= opens) break;
		trimmed = trimmed.slice(0, -1);
	}
	return trimmed;
}

function normalizeMatchedUrl(rawMatch: string): string {
	// 括弧の対応を先に確認してから残りの記号を剥がす（例: "(https://a.com)." ）。
	let normalized = stripTrailingPunctuation(rawMatch);
	normalized = stripTrailingUnbalancedParen(normalized);
	normalized = stripTrailingPunctuation(normalized);
	return normalized;
}

let xEmojiPattern: RegExp | undefined;
let xEmojiFallbackPattern: RegExp | undefined;

function getXEmojiPattern(forceFallback = false): RegExp {
	if (forceFallback) {
		if (!xEmojiFallbackPattern) {
			// u版では修飾子・VS16・ZWJ列・国旗・キーキャップ・タグ列をまとめる。
			const pictograph = String.raw`\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?`;
			// VS16のない©/®は従来どおり通常文字（重み1）として残す。
			xEmojiFallbackPattern = new RegExp(
				String.raw`\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|(?![©®](?!\uFE0F))${pictograph}(?:\u200D${pictograph})*(?:[\u{E0020}-\u{E007E}]+\u{E007F})?`,
				'gu',
			);
		}
		return xEmojiFallbackPattern;
	}
	if (!xEmojiPattern) {
		try {
			// 構文解析時に失敗しないよう、RGI絵文字のv版は初回利用時に生成する。
			// biome-ignore lint/complexity/useRegexLiterals: v非対応環境のSyntaxErrorをcatchするため動的生成が必要。
			xEmojiPattern = new RegExp(String.raw`\p{RGI_Emoji}|[#*0-9]\u20e3`, 'gv');
		} catch {
			xEmojiPattern = getXEmojiPattern(true);
		}
	}
	return xEmojiPattern;
}

function getXTextWeight(text: string, emojiPattern: RegExp): number {
	// 絵文字1個を重み1の文字2個に置き換え、その他はコードポイントごとに加算する。
	const weightedText = text.replace(emojiPattern, 'aa');
	let weight = 0;
	for (const char of weightedText) {
		const codePoint = char.codePointAt(0) ?? 0;
		// https://github.com/twitter/twitter-text/blob/master/config/v3.json
		const isSingleWeight =
			codePoint <= 0x10ff ||
			(codePoint >= 0x2000 && codePoint <= 0x200d) ||
			(codePoint >= 0x2010 && codePoint <= 0x201f) ||
			(codePoint >= 0x2032 && codePoint <= 0x2037);
		weight += isSingleWeight ? 1 : 2;
	}
	return weight;
}

/** Xの実効文字数（NFC正規化後の重み付き文字数 + URL件数 × 23）を算出する。 */
export function getXEffectiveCount(
	text: string,
	options: { forceEmojiFallback?: boolean } = {},
): number {
	if (!text) return 0;
	const normalizedText = text.normalize('NFC');
	const emojiPattern = getXEmojiPattern(options.forceEmojiFallback);

	const matches = [...normalizedText.matchAll(URL_PATTERN)];
	if (matches.length === 0) {
		return getXTextWeight(normalizedText, emojiPattern);
	}

	let cursor = 0;
	let nonUrlWeight = 0;
	let urlCount = 0;

	for (const match of matches) {
		const start = match.index ?? 0;
		const url = normalizeMatchedUrl(match[0]);
		if (start < cursor) continue; // 前のURLに内包された重複マッチは無視
		// URLの前後を連結すると別々の絵文字・結合文字が一体化するため、区間ごとに数える。
		nonUrlWeight += getXTextWeight(
			normalizedText.slice(cursor, start),
			emojiPattern,
		);
		cursor = start + url.length;
		urlCount++;
	}
	nonUrlWeight += getXTextWeight(normalizedText.slice(cursor), emojiPattern);

	return nonUrlWeight + urlCount * X_URL_WEIGHT;
}

function countForService(
	text: string,
	graphemes: number,
	def: ServiceDefinition,
): number {
	return def.countMode === 'x-url-weighted'
		? getXEffectiveCount(text)
		: graphemes;
}

export interface ServiceProgress {
	count: number;
	limit: number;
	remaining: number;
	ratio: number;
	/** 表示幅用に0〜100へクランプした百分率 */
	progress: number;
	status: LimitStatus;
	message: string;
}

function formatRemainingMessage(remaining: number): string {
	if (remaining >= 0) {
		return `残り ${remaining.toLocaleString('ja-JP')}文字`;
	}
	return `${Math.abs(remaining).toLocaleString('ja-JP')}文字オーバー`;
}

export function getServiceProgress(
	count: number,
	limit: number,
): ServiceProgress {
	const remaining = limit - count;
	const ratio = limit > 0 ? count / limit : 0;
	const progress = Math.min(100, Math.max(0, ratio * 100));
	const status: LimitStatus =
		ratio > 1 ? 'over' : ratio >= 0.8 ? 'warning' : 'normal';

	return {
		count,
		limit,
		remaining,
		ratio,
		progress,
		status,
		message: formatRemainingMessage(remaining),
	};
}

export interface ServiceCountResult
	extends ServiceDefinition,
		ServiceProgress {}

/**
 * 全サービス定義（SNS・SEO）について、現在の入力に対する文字数進捗を算出する。
 * サービス固有の条件はこの関数と `SERVICE_DEFINITIONS` に閉じ、UI側は結果を走査するだけでよい。
 */
export function getServiceCounts(text: string): ServiceCountResult[] {
	const graphemes = getGraphemeCount(text);

	return SERVICE_DEFINITIONS.map((def) => {
		const count = countForService(text, graphemes, def);
		const progress = getServiceProgress(count, def.limit);
		return { ...def, ...progress };
	});
}

// ===== バイト数の換算（/char-count/bytes/ の早見表・上限チェック） =====

/** 早見表に載せるバイト数。業務システムの項目長でよく使われる値 */
export const BYTE_TABLE_SIZES: readonly number[] = [
	10, 20, 30, 40, 50, 60, 64, 80, 100, 128, 200, 255, 256,
];

export const BYTE_LIMIT_MIN = 1;
export const BYTE_LIMIT_MAX = 1_000_000;
export const DEFAULT_BYTE_LIMIT = 40;

/** Nバイトに入る最大文字数（同じ種類の文字だけで埋めた場合） */
export interface ByteCapacity {
	bytes: number;
	/** Shift_JIS: 全角（ひらがな・漢字・全角英数など、1文字2バイト） */
	sjisFullwidth: number;
	/** Shift_JIS: 半角英数字・半角カナ（1文字1バイト） */
	sjisHalfwidth: number;
	/** UTF-8: ひらがな・カタカナ・一般的な漢字・全角英数（1文字3バイト） */
	utf8Japanese: number;
	/** UTF-8: 半角英数字・記号（ASCII、1文字1バイト） */
	utf8Ascii: number;
}

export function getByteCapacity(bytes: number): ByteCapacity {
	const n = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
	return {
		bytes: n,
		sjisFullwidth: Math.floor(n / 2),
		sjisHalfwidth: n,
		utf8Japanese: Math.floor(n / 3),
		utf8Ascii: n,
	};
}

export interface ByteLimitResult {
	used: number;
	limit: number;
	/** 上限までの残りバイト数（超過時は0） */
	remaining: number;
	/** 上限を超えたバイト数（以内なら0） */
	overBy: number;
	status: LimitStatus;
}

/** 使用バイト数と上限から、残り・超過・状態を求める。上限の90%以上で warning */
export function getByteLimitResult(
	used: number,
	limit: number,
): ByteLimitResult {
	const safeUsed = Number.isFinite(used) ? Math.max(0, used) : 0;
	const safeLimit = Number.isFinite(limit)
		? Math.max(BYTE_LIMIT_MIN, Math.floor(limit))
		: BYTE_LIMIT_MIN;
	const overBy = Math.max(0, safeUsed - safeLimit);
	const remaining = Math.max(0, safeLimit - safeUsed);
	const status: LimitStatus =
		overBy > 0 ? 'over' : safeUsed >= safeLimit * 0.9 ? 'warning' : 'normal';
	return { used: safeUsed, limit: safeLimit, remaining, overBy, status };
}

/** 「1文字は何バイトか」の表に使う文字の種類と例。バイト数は countChars で求める */
export const BYTE_CHAR_KINDS: readonly { kind: string; sample: string }[] = [
	{ kind: '半角英数字・記号', sample: 'A' },
	{ kind: '半角カタカナ', sample: 'ｱ' },
	{ kind: 'ひらがな・全角カタカナ', sample: 'あ' },
	{ kind: '漢字（一般的なもの）', sample: '漢' },
	{ kind: '全角英数字', sample: 'Ａ' },
	{ kind: '全角記号・長音（ー）', sample: 'ー' },
	{ kind: '環境依存文字（①・㈱・髙など）', sample: '①' },
	{ kind: '絵文字（😀など多くのもの）', sample: '😀' },
	{ kind: '一部の漢字（「𠮷」など）', sample: '𠮷' },
];

export interface ByteCharKindRow {
	kind: string;
	sample: string;
	/** Shift_JISで表せない文字は null */
	sjis: number | null;
	utf8: number;
}

export function getByteCharKindRows(): ByteCharKindRow[] {
	return BYTE_CHAR_KINDS.map(({ kind, sample }) => {
		const r = countChars(sample);
		return {
			kind,
			sample,
			sjis: r.hasUnsupportedShiftJis ? null : r.bytesShiftJis,
			utf8: r.bytesUtf8,
		};
	});
}
