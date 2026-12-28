// 全角↔半角変換ロジック（純粋関数）

export interface ConversionOptions {
	katakana: boolean;
	alpha: boolean;
	numbers: boolean;
	symbols: boolean;
}

export type Direction = 'toHankaku' | 'toZenkaku';

// 全角カタカナ → 半角カタカナ マッピング
const kanaMap: Record<string, string> = {
	ガ: 'ｶﾞ',
	ギ: 'ｷﾞ',
	グ: 'ｸﾞ',
	ゲ: 'ｹﾞ',
	ゴ: 'ｺﾞ',
	ザ: 'ｻﾞ',
	ジ: 'ｼﾞ',
	ズ: 'ｽﾞ',
	ゼ: 'ｾﾞ',
	ゾ: 'ｿﾞ',
	ダ: 'ﾀﾞ',
	ヂ: 'ﾁﾞ',
	ヅ: 'ﾂﾞ',
	デ: 'ﾃﾞ',
	ド: 'ﾄﾞ',
	バ: 'ﾊﾞ',
	ビ: 'ﾋﾞ',
	ブ: 'ﾌﾞ',
	ベ: 'ﾍﾞ',
	ボ: 'ﾎﾞ',
	パ: 'ﾊﾟ',
	ピ: 'ﾋﾟ',
	プ: 'ﾌﾟ',
	ペ: 'ﾍﾟ',
	ポ: 'ﾎﾟ',
	ヴ: 'ｳﾞ',
	// ヷ・ヺ と単独の濁点・半濁点（#1117）。足さないと、半角→全角で「ワﾞ」のように
	// 半角の濁点が残り、全角→半角でも変換されずに残る。
	ヷ: 'ﾜﾞ',
	ヺ: 'ｦﾞ',
	゛: 'ﾞ',
	゜: 'ﾟ',
	ア: 'ｱ',
	イ: 'ｲ',
	ウ: 'ｳ',
	エ: 'ｴ',
	オ: 'ｵ',
	カ: 'ｶ',
	キ: 'ｷ',
	ク: 'ｸ',
	ケ: 'ｹ',
	コ: 'ｺ',
	サ: 'ｻ',
	シ: 'ｼ',
	ス: 'ｽ',
	セ: 'ｾ',
	ソ: 'ｿ',
	タ: 'ﾀ',
	チ: 'ﾁ',
	ツ: 'ﾂ',
	テ: 'ﾃ',
	ト: 'ﾄ',
	ナ: 'ﾅ',
	ニ: 'ﾆ',
	ヌ: 'ﾇ',
	ネ: 'ﾈ',
	ノ: 'ﾉ',
	ハ: 'ﾊ',
	ヒ: 'ﾋ',
	フ: 'ﾌ',
	ヘ: 'ﾍ',
	ホ: 'ﾎ',
	マ: 'ﾏ',
	ミ: 'ﾐ',
	ム: 'ﾑ',
	メ: 'ﾒ',
	モ: 'ﾓ',
	ヤ: 'ﾔ',
	ユ: 'ﾕ',
	ヨ: 'ﾖ',
	ラ: 'ﾗ',
	リ: 'ﾘ',
	ル: 'ﾙ',
	レ: 'ﾚ',
	ロ: 'ﾛ',
	ワ: 'ﾜ',
	ヲ: 'ｦ',
	ン: 'ﾝ',
	ァ: 'ｧ',
	ィ: 'ｨ',
	ゥ: 'ｩ',
	ェ: 'ｪ',
	ォ: 'ｫ',
	ッ: 'ｯ',
	ャ: 'ｬ',
	ュ: 'ｭ',
	ョ: 'ｮ',
	'。': '｡',
	'、': '､',
	ー: 'ｰ',
	'「': '｢',
	'」': '｣',
	'・': '･',
};

// 逆マッピング生成
const reverseKanaMap: Record<string, string> = {};
for (const [zen, han] of Object.entries(kanaMap)) {
	reverseKanaMap[han] = zen;
}

// 全角英字 ↔ 半角英字
function convertAlpha(text: string, direction: Direction): string {
	if (direction === 'toHankaku') {
		return text.replace(/[Ａ-Ｚａ-ｚ]/g, (ch) =>
			String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
		);
	}
	return text.replace(/[A-Za-z]/g, (ch) =>
		String.fromCharCode(ch.charCodeAt(0) + 0xfee0),
	);
}

// 全角数字 ↔ 半角数字
function convertNumbers(text: string, direction: Direction): string {
	if (direction === 'toHankaku') {
		return text.replace(/[０-９]/g, (ch) =>
			String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
		);
	}
	return text.replace(/[0-9]/g, (ch) =>
		String.fromCharCode(ch.charCodeAt(0) + 0xfee0),
	);
}

// 全角記号 ↔ 半角記号
const symbolMap: Record<string, string> = {
	'！': '!',
	'＂': '"',
	'＃': '#',
	'＄': '$',
	'％': '%',
	'＆': '&',
	'＇': "'",
	'（': '(',
	'）': ')',
	'＊': '*',
	'＋': '+',
	'，': ',',
	'－': '-',
	'．': '.',
	'／': '/',
	'：': ':',
	'；': ';',
	'＜': '<',
	'＝': '=',
	'＞': '>',
	'？': '?',
	'＠': '@',
	'［': '[',
	'＼': '\\',
	'］': ']',
	'＾': '^',
	'＿': '_',
	'｀': '`',
	'｛': '{',
	'｜': '|',
	'｝': '}',
	'～': '~',
	'　': ' ',
	// 円記号（#1117）。半角は U+00A5（¥）にする。U+005C（\）は「＼」の行き先で、
	// 円記号を \ にすると、パスやエスケープの文字と区別できなくなる。
	'￥': '¥',
};

const reverseSymbolMap: Record<string, string> = {};
for (const [zen, han] of Object.entries(symbolMap)) {
	reverseSymbolMap[han] = zen;
}

function convertSymbols(text: string, direction: Direction): string {
	if (direction === 'toHankaku') {
		return text.replace(/[！-～　￥]/g, (ch) => symbolMap[ch] ?? ch);
	}
	// 半角→全角: only convert specific symbols
	return text.replace(
		/[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~ ¥]/g,
		(ch) => reverseSymbolMap[ch] ?? ch,
	);
}

// 全角カナ ↔ 半角カナ
function convertKatakana(text: string, direction: Direction): string {
	if (direction === 'toHankaku') {
		// 濁点が別の文字になっている形（macOS のファイル名などにある「カ」＋U+3099）は、
		// 先に1文字（ガ）へまとめる。まとまらない組（ア＋U+3099）は、カタカナの直後に
		// ある結合用の濁点・半濁点だけを半角の濁点・半濁点にする（ひらがなの直後は触らない）。
		const composed = text.replace(/[ァ-ヺ][\u3099\u309A]/g, (pair) =>
			pair.normalize('NFC'),
		);
		let result = '';
		let prevWasKana = false;
		for (const ch of composed) {
			if (prevWasKana && (ch === '\u3099' || ch === '\u309A')) {
				result += ch === '\u3099' ? 'ﾞ' : 'ﾟ';
				continue;
			}
			const mapped = kanaMap[ch];
			prevWasKana = mapped !== undefined && /[ァ-ヺ]/.test(ch);
			result += mapped ?? ch;
		}
		return result;
	}
	// 半角→全角: need to handle dakuten/handakuten
	let result = '';
	let i = 0;
	while (i < text.length) {
		const twoChar = text.substring(i, i + 2);
		if (reverseKanaMap[twoChar]) {
			result += reverseKanaMap[twoChar];
			i += 2;
		} else {
			const oneChar = text[i];
			result += reverseKanaMap[oneChar] ?? oneChar;
			i += 1;
		}
	}
	return result;
}

export function convert(
	text: string,
	direction: Direction,
	options: ConversionOptions,
): string {
	let result = text;
	if (options.katakana) result = convertKatakana(result, direction);
	if (options.alpha) result = convertAlpha(result, direction);
	if (options.numbers) result = convertNumbers(result, direction);
	if (options.symbols) result = convertSymbols(result, direction);
	return result;
}
