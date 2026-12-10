/**
 * ケース変換（camelCase・snake_case・kebab-case など）とslug生成（純粋関数）。
 * 複数行は1行ずつ独立に変換する。
 */

export const CASE_FORMATS = [
	'camel',
	'pascal',
	'snake',
	'constant',
	'kebab',
	'train',
	'dot',
	'title',
	'lower',
	'upper',
] as const;
export type CaseFormat = (typeof CASE_FORMATS)[number];

export const CASE_FORMAT_LABELS: Record<CaseFormat, string> = {
	camel: 'camelCase',
	pascal: 'PascalCase',
	snake: 'snake_case',
	constant: 'CONSTANT_CASE',
	kebab: 'kebab-case',
	train: 'Train-Case',
	dot: 'dot.case',
	title: 'Title Case',
	lower: 'lower case',
	upper: 'UPPER CASE',
};

export const CASE_FORMAT_DESCRIPTIONS: Record<CaseFormat, string> = {
	camel: 'キャメルケース（JavaScript・Javaの変数名など）',
	pascal: 'パスカルケース（クラス名・コンポーネント名など）',
	snake: 'スネークケース（Python・Ruby・DBの列名など）',
	constant: 'コンスタントケース（定数・環境変数など）',
	kebab: 'ケバブケース（URL・CSSクラス・ファイル名など）',
	train: 'トレインケース（HTTPヘッダー名など）',
	dot: 'ドットケース（設定キーなど）',
	title: 'タイトルケース（単語の先頭を大文字）',
	lower: '小文字（空白区切り）',
	upper: '大文字（空白区切り）',
};

/**
 * 1行の文字列を単語に分割する。
 * - 英数字・文字以外（空白・_・-・.・/ など）は区切りとして捨てる。
 * - 小文字・数字の直後の大文字で分ける（userName → user, Name）。
 * - 連続した大文字の後に小文字が続くときは、最後の大文字の前で分ける（XMLHttp → XML, Http）。
 * - 数字の前後では分けない（user2name は1語）。
 */
export function splitWords(line: string): string[] {
	return line
		.replace(/([\p{Ll}\p{Nd}])(\p{Lu})/gu, '$1\u0000$2')
		.replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1\u0000$2')
		.split(/[^\p{L}\p{N}\p{M}]+/u)
		.filter((word) => word.length > 0);
}

function capitalize(word: string): string {
	const lower = word.toLowerCase();
	// サロゲートペアの先頭文字を壊さないよう、コードポイント単位で先頭を取り出す
	const [first = ''] = lower;
	return first.toUpperCase() + lower.slice(first.length);
}

/** 単語の並びを指定の形式で連結する */
export function joinWords(
	words: readonly string[],
	format: CaseFormat,
): string {
	switch (format) {
		case 'camel':
			return words
				.map((word, index) =>
					index === 0 ? word.toLowerCase() : capitalize(word),
				)
				.join('');
		case 'pascal':
			return words.map(capitalize).join('');
		case 'snake':
			return words.map((word) => word.toLowerCase()).join('_');
		case 'constant':
			return words.map((word) => word.toUpperCase()).join('_');
		case 'kebab':
			return words.map((word) => word.toLowerCase()).join('-');
		case 'train':
			return words.map(capitalize).join('-');
		case 'dot':
			return words.map((word) => word.toLowerCase()).join('.');
		case 'title':
			return words.map(capitalize).join(' ');
		case 'lower':
			return words.map((word) => word.toLowerCase()).join(' ');
		case 'upper':
			return words.map((word) => word.toUpperCase()).join(' ');
	}
}

function mapLines(text: string, convert: (line: string) => string): string {
	return text
		.split(/\r\n|\r|\n/)
		.map((line) => convert(line))
		.join('\n');
}

/** テキストを1行ずつ指定の形式に変換する。空行は空行のまま残す */
export function convertCase(text: string, format: CaseFormat): string {
	return mapLines(text, (line) => joinWords(splitWords(line), format));
}

/** すべての形式へ変換する */
export function convertAllCases(text: string): Record<CaseFormat, string> {
	const lines = text.split(/\r\n|\r|\n/).map(splitWords);
	const result = {} as Record<CaseFormat, string>;
	for (const format of CASE_FORMATS) {
		result[format] = lines.map((words) => joinWords(words, format)).join('\n');
	}
	return result;
}

// --- slug ---

export const SLUG_SEPARATORS = ['-', '_'] as const;
export type SlugSeparator = (typeof SLUG_SEPARATORS)[number];

export type SlugSettings = {
	separator: SlugSeparator;
	/** 日本語などASCII以外の文字を取り除く（false のときは残す） */
	asciiOnly: boolean;
};

export const DEFAULT_SLUG_SETTINGS: SlugSettings = {
	separator: '-',
	asciiOnly: false,
};

// NFKD で分解されない文字のうち、英語のつづりへ置き換えるのが一般的なもの
const SPECIAL_LATIN: Record<string, string> = {
	ß: 'ss',
	æ: 'ae',
	œ: 'oe',
	ø: 'o',
	đ: 'd',
	ð: 'd',
	þ: 'th',
	ł: 'l',
	ı: 'i',
};

/**
 * 1行の文字列からURL用のslugを作る。
 * - 全角英数字は半角に、アクセント付きの文字は基本の文字にする（café → cafe）。
 * - 小文字にし、文字・数字以外の連続を区切り文字1つにまとめ、先頭と末尾の区切りは取り除く。
 * - asciiOnly が true のときは、ASCIIの英数字以外をすべて区切りとして扱う。
 * - 日本語の読み（ローマ字）への変換はしない。
 */
export function slugifyLine(
	line: string,
	settings: SlugSettings = DEFAULT_SLUG_SETTINGS,
): string {
	const normalized = line
		// 全角英数字を半角にし、合成済みの文字にそろえる
		.normalize('NFKC')
		// アクセント記号を取るのはラテン文字だけ（かなの濁点・半濁点を消さないため）
		.replace(/\p{Script=Latin}/gu, (char) =>
			char.normalize('NFD').replace(/\p{M}+/gu, ''),
		)
		.toLowerCase()
		.replace(/[ßæœøđðþłı]/g, (char) => SPECIAL_LATIN[char] ?? char);
	const separatorPattern = settings.asciiOnly
		? /[^a-z0-9]+/g
		: /[^\p{L}\p{N}\p{M}]+/gu;
	return normalized
		.replace(separatorPattern, settings.separator)
		.replace(
			new RegExp(`^\\${settings.separator}+|\\${settings.separator}+$`, 'g'),
			'',
		);
}

/** テキストを1行ずつslugにする。空行は空行のまま残す */
export function slugify(
	text: string,
	settings: SlugSettings = DEFAULT_SLUG_SETTINGS,
): string {
	return mapLines(text, (line) => slugifyLine(line, settings));
}

/** useToolSettings 用の検証 */
export function sanitizeSlugSettings(
	value: unknown,
	defaults: SlugSettings,
): SlugSettings {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		return { ...defaults };
	}
	const v = value as Record<string, unknown>;
	return {
		separator: (SLUG_SEPARATORS as readonly unknown[]).includes(v.separator)
			? (v.separator as SlugSeparator)
			: defaults.separator,
		asciiOnly:
			typeof v.asciiOnly === 'boolean' ? v.asciiOnly : defaults.asciiOnly,
	};
}
