export type CipherAlgorithm =
	| 'caesar'
	| 'rot13'
	| 'reverse'
	| 'morse'
	| 'kana-grid'
	| 'number';
export type CipherDirection = 'encode' | 'decode';

export type CaesarOptions = {
	shift: number;
	direction: CipherDirection;
};

export type MorseOptions = {
	direction: CipherDirection;
	separator?: string;
};

export type CipherResult = {
	output: string;
	algorithm: CipherAlgorithm;
	inputLength: number;
	outputLength: number;
};

/** モールス符号の種類。intl は欧文（国際モールス符号）、wabun は和文 */
export type MorseMode = 'intl' | 'wabun';

export type MorseEncodeResult = CipherResult & {
	/** 変換できず除外した文字（重複を除き、出現順） */
	unsupportedChars: string[];
	/** 変換できず除外した文字の総数（重複を含む） */
	unsupportedCount: number;
	/** 和文で、小書きのかな（ャ・ッ など）を大きいかなとして符号化したか */
	smallKanaConverted: boolean;
};

export type MorseDecodeResult = CipherResult & {
	/** 未定義の符号（重複を除き、出現順）。出力では「?」に置換される */
	unknownCodes: string[];
	/** 未定義の符号の総数（重複を含む） */
	unknownCount: number;
};

/** 文字↔数字で番号を振る文字種。latin は A=1〜Z=26、kana は あ=1〜ん=46 */
export type NumberCharset = 'latin' | 'kana';

/** 文字 → 数字の変換結果（五十音座標・文字↔数字で共通） */
export type CodeEncodeResult = CipherResult & {
	/** 変換できず除外した文字（重複を除き、出現順） */
	unsupportedChars: string[];
	/** 変換できず除外した文字の総数（重複を含む） */
	unsupportedCount: number;
	/** 小書きのかな（ゃ・っ など）を大きいかなとして変換したか */
	smallKanaConverted: boolean;
};

/** 数字 → 文字の変換結果（五十音座標・文字↔数字で共通） */
export type CodeDecodeResult = CipherResult & {
	/** 文字にできなかった部分（重複を除き、出現順）。出力では「?」に置換される */
	unknownCodes: string[];
	/** 文字にできなかった部分の総数（重複を含む） */
	unknownCount: number;
};

export type KanaGridEncodeResult = CodeEncodeResult;
export type KanaGridDecodeResult = CodeDecodeResult;
export type NumberEncodeResult = CodeEncodeResult;
export type NumberDecodeResult = CodeDecodeResult;

export type BruteForceResult = {
	shift: number;
	output: string;
};
