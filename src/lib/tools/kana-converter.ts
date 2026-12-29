import { convert as convertWidth } from './zenkaku-hankaku.ts';

/**
 * ひらがな⇔カタカナ、かな→ローマ字、ローマ字→かなの変換（純粋関数）。
 * 漢字の読みは扱わない（辞書が必要なため）。変換できない文字はそのまま残す。
 */

export const KANA_MODES = [
	'hira-to-kata',
	'kata-to-hira',
	'kana-to-romaji',
	'romaji-to-hira',
	'romaji-to-kata',
] as const;
export type KanaMode = (typeof KANA_MODES)[number];

export const ROMAJI_SYSTEMS = ['hepburn', 'kunrei'] as const;
export type RomajiSystem = (typeof ROMAJI_SYSTEMS)[number];

export const LONG_VOWEL_STYLES = ['hyphen', 'repeat', 'macron'] as const;
export type LongVowelStyle = (typeof LONG_VOWEL_STYLES)[number];

export type KanaSettings = {
	mode: KanaMode;
	/** かな→ローマ字の方式 */
	system: RomajiSystem;
	/** かな→ローマ字での長音「ー」の書き方 */
	longVowel: LongVowelStyle;
	/** かな→ローマ字を大文字で出力する */
	upperCase: boolean;
	/** カタカナ→ひらがなで半角カタカナも変換する */
	halfWidth: boolean;
};

export const DEFAULT_KANA_SETTINGS: KanaSettings = {
	mode: 'hira-to-kata',
	system: 'hepburn',
	longVowel: 'hyphen',
	upperCase: false,
	halfWidth: true,
};

export const KANA_MODE_LABELS: Record<KanaMode, string> = {
	'hira-to-kata': 'ひらがな → カタカナ',
	'kata-to-hira': 'カタカナ → ひらがな',
	'kana-to-romaji': 'かな → ローマ字',
	'romaji-to-hira': 'ローマ字 → ひらがな',
	'romaji-to-kata': 'ローマ字 → カタカナ',
};

export const ROMAJI_SYSTEM_LABELS: Record<RomajiSystem, string> = {
	hepburn: 'ヘボン式（shi・chi・tsu）',
	kunrei: '訓令式（si・ti・tu）',
};

export const LONG_VOWEL_LABELS: Record<LongVowelStyle, string> = {
	hyphen: 'ハイフン（ra-men）',
	repeat: '母音を重ねる（raamen）',
	macron: '長音符号（rāmen）',
};

const HIRA_START = 0x3041; // ぁ
const HIRA_END = 0x3096; // ゖ
const KATA_START = 0x30a1; // ァ
const KATA_END = 0x30f6; // ヶ
const KANA_OFFSET = KATA_START - HIRA_START;
// 繰り返し記号 ゝゞ ⇔ ヽヾ
const HIRA_ITERATION = [0x309d, 0x309e];
const KATA_ITERATION = [0x30fd, 0x30fe];

/** ひらがなをカタカナにする。ひらがな以外はそのまま。 */
export function hiraganaToKatakana(text: string): string {
	let out = '';
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (
			(code >= HIRA_START && code <= HIRA_END) ||
			HIRA_ITERATION.includes(code)
		) {
			out += String.fromCharCode(code + KANA_OFFSET);
		} else {
			out += text[i];
		}
	}
	return out;
}

function halfWidthKanaToFullWidth(text: string): string {
	return convertWidth(text, 'toZenkaku', {
		katakana: true,
		alpha: false,
		numbers: false,
		symbols: false,
	});
}

/**
 * カタカナをひらがなにする。対応するひらがなのない ヷヸヹヺ と、長音「ー」はそのまま。
 * halfWidth が true のときは半角カタカナ（濁点・半濁点の合成を含む）も変換する。
 */
export function katakanaToHiragana(
	text: string,
	options: { halfWidth?: boolean } = {},
): string {
	const source = options.halfWidth ? halfWidthKanaToFullWidth(text) : text;
	let out = '';
	for (let i = 0; i < source.length; i++) {
		const code = source.charCodeAt(i);
		if (
			(code >= KATA_START && code <= KATA_END) ||
			KATA_ITERATION.includes(code)
		) {
			out += String.fromCharCode(code - KANA_OFFSET);
		} else {
			out += source[i];
		}
	}
	return out;
}

// --- かな → ローマ字 ---

const HEPBURN_BASE: Record<string, string> = {
	あ: 'a',
	い: 'i',
	う: 'u',
	え: 'e',
	お: 'o',
	か: 'ka',
	き: 'ki',
	く: 'ku',
	け: 'ke',
	こ: 'ko',
	さ: 'sa',
	し: 'shi',
	す: 'su',
	せ: 'se',
	そ: 'so',
	た: 'ta',
	ち: 'chi',
	つ: 'tsu',
	て: 'te',
	と: 'to',
	な: 'na',
	に: 'ni',
	ぬ: 'nu',
	ね: 'ne',
	の: 'no',
	は: 'ha',
	ひ: 'hi',
	ふ: 'fu',
	へ: 'he',
	ほ: 'ho',
	ま: 'ma',
	み: 'mi',
	む: 'mu',
	め: 'me',
	も: 'mo',
	や: 'ya',
	ゆ: 'yu',
	よ: 'yo',
	ら: 'ra',
	り: 'ri',
	る: 'ru',
	れ: 're',
	ろ: 'ro',
	わ: 'wa',
	ゐ: 'i',
	ゑ: 'e',
	を: 'o',
	が: 'ga',
	ぎ: 'gi',
	ぐ: 'gu',
	げ: 'ge',
	ご: 'go',
	ざ: 'za',
	じ: 'ji',
	ず: 'zu',
	ぜ: 'ze',
	ぞ: 'zo',
	だ: 'da',
	ぢ: 'ji',
	づ: 'zu',
	で: 'de',
	ど: 'do',
	ば: 'ba',
	び: 'bi',
	ぶ: 'bu',
	べ: 'be',
	ぼ: 'bo',
	ぱ: 'pa',
	ぴ: 'pi',
	ぷ: 'pu',
	ぺ: 'pe',
	ぽ: 'po',
	ゔ: 'vu',
	// 小書きが単独で現れた場合は、通常の文字と同じつづりにする
	ぁ: 'a',
	ぃ: 'i',
	ぅ: 'u',
	ぇ: 'e',
	ぉ: 'o',
	ゃ: 'ya',
	ゅ: 'yu',
	ょ: 'yo',
	ゎ: 'wa',
	ゕ: 'ka',
	ゖ: 'ke',
	// ひらがなのないカタカナ
	ヷ: 'va',
	ヸ: 'vi',
	ヹ: 've',
	ヺ: 'vo',
};

const KUNREI_OVERRIDES: Record<string, string> = {
	し: 'si',
	ち: 'ti',
	つ: 'tu',
	ふ: 'hu',
	じ: 'zi',
	ぢ: 'zi',
};

// 拗音の子音部分（い段の文字 → [ヘボン式, 訓令式]）
const YOON_CONSONANTS: Record<string, readonly [string, string]> = {
	き: ['ky', 'ky'],
	し: ['sh', 'sy'],
	ち: ['ch', 'ty'],
	に: ['ny', 'ny'],
	ひ: ['hy', 'hy'],
	み: ['my', 'my'],
	り: ['ry', 'ry'],
	ぎ: ['gy', 'gy'],
	じ: ['j', 'zy'],
	ぢ: ['j', 'zy'],
	び: ['by', 'by'],
	ぴ: ['py', 'py'],
};

const YOON_VOWELS: Record<string, string> = { ゃ: 'a', ゅ: 'u', ょ: 'o' };

// 外来音など（[ヘボン式, 訓令式]。訓令式に定めのない音はヘボン式と同じつづり）
const EXTENDED_DIGRAPHS: Record<string, readonly [string, string]> = {
	ふぁ: ['fa', 'fa'],
	ふぃ: ['fi', 'fi'],
	ふぇ: ['fe', 'fe'],
	ふぉ: ['fo', 'fo'],
	ふゅ: ['fyu', 'fyu'],
	てぃ: ['ti', 'ti'],
	でぃ: ['di', 'di'],
	てゅ: ['tyu', 'tyu'],
	でゅ: ['dyu', 'dyu'],
	とぅ: ['tu', 'tu'],
	どぅ: ['du', 'du'],
	うぃ: ['wi', 'wi'],
	うぇ: ['we', 'we'],
	うぉ: ['wo', 'wo'],
	ゔぁ: ['va', 'va'],
	ゔぃ: ['vi', 'vi'],
	ゔぇ: ['ve', 've'],
	ゔぉ: ['vo', 'vo'],
	しぇ: ['she', 'sye'],
	ちぇ: ['che', 'tye'],
	じぇ: ['je', 'zye'],
	つぁ: ['tsa', 'tsa'],
	つぃ: ['tsi', 'tsi'],
	つぇ: ['tse', 'tse'],
	つぉ: ['tso', 'tso'],
	いぇ: ['ye', 'ye'],
	くぁ: ['kwa', 'kwa'],
	ぐぁ: ['gwa', 'gwa'],
};

function buildKanaToRomajiTable(system: RomajiSystem): Map<string, string> {
	const index = system === 'hepburn' ? 0 : 1;
	const table = new Map<string, string>(Object.entries(HEPBURN_BASE));
	if (system === 'kunrei') {
		for (const [kana, romaji] of Object.entries(KUNREI_OVERRIDES)) {
			table.set(kana, romaji);
		}
	}
	for (const [kana, consonants] of Object.entries(YOON_CONSONANTS)) {
		for (const [small, vowel] of Object.entries(YOON_VOWELS)) {
			table.set(kana + small, consonants[index] + vowel);
		}
	}
	for (const [kana, romaji] of Object.entries(EXTENDED_DIGRAPHS)) {
		table.set(kana, romaji[index]);
	}
	return table;
}

const KANA_TO_ROMAJI: Record<RomajiSystem, Map<string, string>> = {
	hepburn: buildKanaToRomajiTable('hepburn'),
	kunrei: buildKanaToRomajiTable('kunrei'),
};

const MACRONS: Record<RomajiSystem, Record<string, string>> = {
	hepburn: { a: 'ā', i: 'ī', u: 'ū', e: 'ē', o: 'ō' },
	kunrei: { a: 'â', i: 'î', u: 'û', e: 'ê', o: 'ô' },
};

function matchKana(
	text: string,
	index: number,
	table: Map<string, string>,
): { romaji: string; length: number } | null {
	const two = table.get(text.slice(index, index + 2));
	if (two !== undefined && index + 1 < text.length) {
		return { romaji: two, length: 2 };
	}
	const one = table.get(text[index]);
	if (one !== undefined) return { romaji: one, length: 1 };
	return null;
}

export type KanaToRomajiOptions = {
	system?: RomajiSystem;
	longVowel?: LongVowelStyle;
	upperCase?: boolean;
};

/**
 * かな（ひらがな・カタカナ・半角カタカナ）をローマ字にする。
 * - 促音「っ」は次の子音を重ねる（ヘボン式で ch の前は t）。次が子音でないときは t。
 * - 撥音「ん」は n。母音・や行の前は n'（例: きんえん → kin'en）。
 * - 長音「ー」は longVowel の指定に従う。直前が母音でないときは - のまま。
 * - 助詞の「は」「へ」や、「おう」などの母音の連続は読み替えない（文字どおりに変換する）。
 */
export function kanaToRomaji(
	text: string,
	options: KanaToRomajiOptions = {},
): string {
	const system = options.system ?? 'hepburn';
	const longVowel = options.longVowel ?? 'hyphen';
	const table = KANA_TO_ROMAJI[system];
	const source = katakanaToHiragana(text, { halfWidth: true });

	let out = '';
	// 直前に出力したのがかな由来のローマ字かどうか（長音の処理に使う）
	let lastWasKana = false;
	let i = 0;
	while (i < source.length) {
		const char = source[i];
		if (char === 'っ') {
			const next = matchKana(source, i + 1, table);
			const first = next?.romaji[0];
			if (next && first && !'aiueo'.includes(first)) {
				out +=
					system === 'hepburn' && next.romaji.startsWith('ch') ? 't' : first;
			} else {
				out += 't';
			}
			lastWasKana = true;
			i += 1;
			continue;
		}
		if (char === 'ん') {
			const next = matchKana(source, i + 1, table);
			const first = next?.romaji[0];
			out += first && 'aiueoy'.includes(first) ? "n'" : 'n';
			lastWasKana = true;
			i += 1;
			continue;
		}
		if (char === 'ー') {
			const prev = out[out.length - 1];
			if (lastWasKana && prev && 'aiueo'.includes(prev)) {
				if (longVowel === 'repeat') {
					out += prev;
				} else if (longVowel === 'macron') {
					out = out.slice(0, -1) + MACRONS[system][prev];
				} else {
					out += '-';
				}
			} else {
				out += '-';
			}
			// 「ー」が続いても、母音を重ねるのは1回目だけにする
			lastWasKana = false;
			i += 1;
			continue;
		}
		const matched = matchKana(source, i, table);
		if (matched) {
			out += matched.romaji;
			lastWasKana = true;
			i += matched.length;
			continue;
		}
		out += char;
		lastWasKana = false;
		i += 1;
	}
	return options.upperCase ? out.toUpperCase() : out;
}

// --- ローマ字 → かな ---

function buildRomajiToKanaTable(): Map<string, string> {
	const table = new Map<string, string>();
	const add = (romaji: string, kana: string) => {
		if (!table.has(romaji)) table.set(romaji, kana);
	};
	// 同じつづりになる文字（ぢ=ji、を=o、小書き等）は、一般的な側を優先する
	const skip = new Set([
		'ゐ',
		'ゑ',
		'を',
		'ぢ',
		'づ',
		'ぁ',
		'ぃ',
		'ぅ',
		'ぇ',
		'ぉ',
		'ゃ',
		'ゅ',
		'ょ',
		'ゎ',
		'ゕ',
		'ゖ',
		'ヷ',
		'ヸ',
		'ヹ',
		'ヺ',
	]);
	for (const system of ROMAJI_SYSTEMS) {
		const index = system === 'hepburn' ? 0 : 1;
		for (const [kana, romaji] of Object.entries(HEPBURN_BASE)) {
			if (skip.has(kana)) continue;
			add(
				system === 'kunrei' ? (KUNREI_OVERRIDES[kana] ?? romaji) : romaji,
				kana,
			);
		}
		for (const [kana, consonants] of Object.entries(YOON_CONSONANTS)) {
			if (skip.has(kana)) continue;
			for (const [small, vowel] of Object.entries(YOON_VOWELS)) {
				add(consonants[index] + vowel, kana + small);
			}
		}
	}
	// ローマ字入力（IME）で一般的なつづり。ここで ti・tu・di・du は ち・つ・ぢ・づ に確定する
	const extras: Record<string, string> = {
		wo: 'を',
		di: 'ぢ',
		du: 'づ',
		dya: 'ぢゃ',
		dyu: 'ぢゅ',
		dyo: 'ぢょ',
		jya: 'じゃ',
		jyu: 'じゅ',
		jyo: 'じょ',
		cya: 'ちゃ',
		cyu: 'ちゅ',
		cyo: 'ちょ',
		fa: 'ふぁ',
		fi: 'ふぃ',
		fe: 'ふぇ',
		fo: 'ふぉ',
		fyu: 'ふゅ',
		thi: 'てぃ',
		dhi: 'でぃ',
		thu: 'てゅ',
		dhu: 'でゅ',
		twu: 'とぅ',
		dwu: 'どぅ',
		wi: 'うぃ',
		we: 'うぇ',
		va: 'ゔぁ',
		vi: 'ゔぃ',
		vu: 'ゔ',
		ve: 'ゔぇ',
		vo: 'ゔぉ',
		she: 'しぇ',
		sye: 'しぇ',
		che: 'ちぇ',
		tye: 'ちぇ',
		je: 'じぇ',
		zye: 'じぇ',
		tsa: 'つぁ',
		tsi: 'つぃ',
		tse: 'つぇ',
		tso: 'つぉ',
		ye: 'いぇ',
		kwa: 'くぁ',
		gwa: 'ぐぁ',
		wyi: 'ゐ',
		wye: 'ゑ',
		xa: 'ぁ',
		xi: 'ぃ',
		xu: 'ぅ',
		xe: 'ぇ',
		xo: 'ぉ',
		xya: 'ゃ',
		xyu: 'ゅ',
		xyo: 'ょ',
		xwa: 'ゎ',
		xtu: 'っ',
		xtsu: 'っ',
		xka: 'ゕ',
		xke: 'ゖ',
		la: 'ぁ',
		li: 'ぃ',
		lu: 'ぅ',
		le: 'ぇ',
		lo: 'ぉ',
		lya: 'ゃ',
		lyu: 'ゅ',
		lyo: 'ょ',
		lwa: 'ゎ',
		ltu: 'っ',
		ltsu: 'っ',
	};
	for (const [romaji, kana] of Object.entries(extras)) add(romaji, kana);
	return table;
}

const ROMAJI_TO_KANA = buildRomajiToKanaTable();
const MAX_ROMAJI_LENGTH = 4;

// 長音符号つきの母音（ā・â など）→ 母音＋長音
const MACRON_TO_VOWEL: Record<string, string> = {
	ā: 'a',
	ī: 'i',
	ū: 'u',
	ē: 'e',
	ō: 'o',
	â: 'a',
	î: 'i',
	û: 'u',
	ê: 'e',
	ô: 'o',
};

function matchRomaji(
	lower: string,
	index: number,
): { kana: string; length: number } | null {
	for (let length = MAX_ROMAJI_LENGTH; length >= 1; length--) {
		if (index + length > lower.length) continue;
		const kana = ROMAJI_TO_KANA.get(lower.slice(index, index + length));
		if (kana !== undefined) return { kana, length };
	}
	return null;
}

const SOKUON_CONSONANTS = 'bcdfghjklmpqrstvwxyz';

/**
 * ローマ字をかなにする。ヘボン式・訓令式・一般的なローマ字入力のつづりを受け付け、
 * 大文字と小文字を区別しない。変換できない文字はそのまま残す。
 * - 同じ子音の連続（kk・tt など）と tch は促音「っ」。
 * - n は、次が母音・y でなければ「ん」。n' と nn も「ん」（nn の次が母音・y のときは「ん」＋な行）。
 * - かなの直後の「-」と、長音符号つきの母音（ō・ô など）は長音「ー」。
 * - 大文字を含む語は、語の全体をかなにできるときだけ変換する（ABC・NHK・iPhone はそのまま残す）。
 */
export function romajiToKana(
	text: string,
	target: 'hiragana' | 'katakana' = 'hiragana',
): string {
	if (!UPPERCASE_LETTER.test(text)) return convertRomajiRun(text, target);
	// 大文字を含む語は、語の全体をかなにできるときだけ変換する（TOKYO → ときょ、Yamada → やまだ）。
	// かなにできない字が残る語（ABC・NHK・iPhone など）は略語や英語とみなし、そのまま残す。
	// 「-」は長音の書き方でもあるので、「-」でつないだ語（Tokyo-NHK など）は1つの語として扱う
	return text.replace(ROMAJI_WORD, (word) => {
		const converted = convertRomajiRun(word, target);
		return UPPERCASE_LETTER.test(word) && UNCONVERTED_LETTER.test(converted)
			? word
			: converted;
	});
}

// 英字（長音符号つきの母音を含む）と、ローマ字の中で使う「'」「-」の並び
const ROMAJI_WORD = /[A-Za-z\u00c0-\u017f'-]+/g;
// かなにできずに残った英字（é などの、符号つきの字を含む）
const UNCONVERTED_LETTER = /\p{Script=Latin}/u;
// 大文字（É・Ü などの、符号つきの字を含む）
const UPPERCASE_LETTER = /\p{Lu}/u;

function convertRomajiRun(
	text: string,
	target: 'hiragana' | 'katakana',
): string {
	// 長音符号つきの母音を「母音＋-」に展開してから処理する（文字数は変わるため元の文字も同時に展開）
	let source = '';
	for (const char of text) {
		const vowel = MACRON_TO_VOWEL[char.toLowerCase()];
		source += vowel ? `${vowel}-` : char;
	}
	// 位置がずれないよう、小文字化はASCIIの英字だけにする（İ などは小文字化で長さが変わる）
	const lower = source.replace(/[A-Z]/g, (c) => c.toLowerCase());
	const emit = (kana: string) =>
		target === 'katakana' ? hiraganaToKatakana(kana) : kana;

	let out = '';
	let lastWasKana = false;
	let i = 0;
	while (i < lower.length) {
		const char = lower[i];
		const next = lower[i + 1];

		if (char === '-' && lastWasKana) {
			out += 'ー';
			i += 1;
			continue;
		}

		// 促音: 同じ子音の連続、または tch。後ろがかなに変換できる場合だけ
		if (
			SOKUON_CONSONANTS.includes(char) &&
			(next === char || (char === 't' && lower.startsWith('ch', i + 1))) &&
			matchRomaji(lower, i + 1)
		) {
			out += emit('っ');
			lastWasKana = true;
			i += 1;
			continue;
		}

		const matched = matchRomaji(lower, i);
		if (matched) {
			out += emit(matched.kana);
			lastWasKana = true;
			i += matched.length;
			continue;
		}

		if (char === 'n') {
			out += emit('ん');
			lastWasKana = true;
			i += 1;
			if (next === "'") {
				i += 1;
			} else if (next === 'n' && !matchRomaji(lower, i)) {
				// nn の次が母音・y でないとき（kannji など）は、2つ目の n も「ん」に含める
				i += 1;
			}
			continue;
		}

		out += source[i];
		lastWasKana = false;
		i += 1;
	}
	return out;
}

/** 設定に従って変換する */
export function convertKana(text: string, settings: KanaSettings): string {
	switch (settings.mode) {
		case 'hira-to-kata':
			return hiraganaToKatakana(text);
		case 'kata-to-hira':
			return katakanaToHiragana(text, { halfWidth: settings.halfWidth });
		case 'kana-to-romaji':
			return kanaToRomaji(text, {
				system: settings.system,
				longVowel: settings.longVowel,
				upperCase: settings.upperCase,
			});
		case 'romaji-to-hira':
			return romajiToKana(text, 'hiragana');
		case 'romaji-to-kata':
			return romajiToKana(text, 'katakana');
	}
}

/** useToolSettings 用の検証。列挙値・型が合わない項目は既定値に戻す */
export function sanitizeKanaSettings(
	value: unknown,
	defaults: KanaSettings,
): KanaSettings {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		return { ...defaults };
	}
	const v = value as Record<string, unknown>;
	const oneOf = <T extends string>(
		raw: unknown,
		allowed: readonly T[],
		fallback: T,
	): T =>
		typeof raw === 'string' && (allowed as readonly string[]).includes(raw)
			? (raw as T)
			: fallback;
	const bool = (raw: unknown, fallback: boolean) =>
		typeof raw === 'boolean' ? raw : fallback;
	return {
		mode: oneOf(v.mode, KANA_MODES, defaults.mode),
		system: oneOf(v.system, ROMAJI_SYSTEMS, defaults.system),
		longVowel: oneOf(v.longVowel, LONG_VOWEL_STYLES, defaults.longVowel),
		upperCase: bool(v.upperCase, defaults.upperCase),
		halfWidth: bool(v.halfWidth, defaults.halfWidth),
	};
}
