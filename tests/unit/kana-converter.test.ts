import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	convertKana,
	DEFAULT_KANA_SETTINGS,
	hiraganaToKatakana,
	kanaToRomaji,
	katakanaToHiragana,
	romajiToKana,
	sanitizeKanaSettings,
} from '../../src/lib/tools/kana-converter.ts';

test('hiraganaToKatakana: ひらがなだけをカタカナにし、他の文字は残す', () => {
	assert.equal(hiraganaToKatakana('やまだ たろう'), 'ヤマダ タロウ');
	assert.equal(
		hiraganaToKatakana('ゔ ぁぃぅぇぉ っゃゅょ ゎ ゕゖ ゝゞ'),
		'ヴ ァィゥェォ ッャュョ ヮ ヵヶ ヽヾ',
	);
	assert.equal(
		hiraganaToKatakana('漢字とABC123、ー！\n2行目'),
		'漢字トABC123、ー！\n2行目',
	);
	assert.equal(hiraganaToKatakana(''), '');
});

test('hiraganaToKatakana: 範囲の境界（ぁ・ゖ とその外側）', () => {
	assert.equal(hiraganaToKatakana('ぁゖ'), 'ァヶ');
	// U+3040（未割り当て）・U+3097（未割り当て）・濁点 U+309B は変換しない
	assert.equal(hiraganaToKatakana('぀゗゛'), '぀゗゛');
});

test('katakanaToHiragana: カタカナだけをひらがなにし、長音と対応のない文字は残す', () => {
	assert.equal(katakanaToHiragana('ヤマダ タロウ'), 'やまだ たろう');
	assert.equal(katakanaToHiragana('ラーメン'), 'らーめん');
	assert.equal(katakanaToHiragana('ヴ ヵヶ ヽヾ'), 'ゔ ゕゖ ゝゞ');
	// ヷヸヹヺ は対応するひらがながない
	assert.equal(katakanaToHiragana('ヷヸヹヺ'), 'ヷヸヹヺ');
	assert.equal(katakanaToHiragana('漢字ABC・'), '漢字ABC・');
});

test('katakanaToHiragana: 半角カタカナは halfWidth が true のときだけ変換する', () => {
	assert.equal(katakanaToHiragana('ｶﾞｸｾｲ ﾊﾟﾝ'), 'ｶﾞｸｾｲ ﾊﾟﾝ');
	assert.equal(
		katakanaToHiragana('ｶﾞｸｾｲ ﾊﾟﾝ', { halfWidth: true }),
		'がくせい ぱん',
	);
	// 英数字の文字幅は変えない
	assert.equal(
		katakanaToHiragana('ｱ A1 Ａ１', { halfWidth: true }),
		'あ A1 Ａ１',
	);
});

test('ひらがな→カタカナ→ひらがな で元に戻る', () => {
	const text = 'あいうえお がぎぐげご ぱぴぷぺぽ きゃきゅきょ っ ん ゔ';
	assert.equal(katakanaToHiragana(hiraganaToKatakana(text)), text);
});

test('kanaToRomaji: ヘボン式の基本・拗音', () => {
	assert.equal(kanaToRomaji('しちつふじ'), 'shichitsufuji');
	assert.equal(kanaToRomaji('しゃ ちゅ じょ きゃ りょ'), 'sha chu jo kya ryo');
	assert.equal(kanaToRomaji('やまだ たろう'), 'yamada tarou');
	assert.equal(kanaToRomaji('つづく ぢ を'), 'tsuzuku ji o');
	// 助詞や母音の連続は読み替えない
	assert.equal(kanaToRomaji('こんにちは'), 'konnichiha');
	assert.equal(kanaToRomaji('とうきょう'), 'toukyou');
});

test('kanaToRomaji: 訓令式', () => {
	const kunrei = { system: 'kunrei' } as const;
	assert.equal(kanaToRomaji('しちつふじ', kunrei), 'sitituhuzi');
	assert.equal(kanaToRomaji('しゃ ちゅ じょ', kunrei), 'sya tyu zyo');
	assert.equal(kanaToRomaji('まっちゃ', kunrei), 'mattya');
});

test('kanaToRomaji: 促音', () => {
	assert.equal(kanaToRomaji('がっこう'), 'gakkou');
	assert.equal(kanaToRomaji('きって'), 'kitte');
	assert.equal(kanaToRomaji('ざっし'), 'zasshi');
	// ヘボン式では ch の前は t
	assert.equal(kanaToRomaji('まっちゃ'), 'matcha');
	// 次が子音でない・文末のときは t
	assert.equal(kanaToRomaji('あっ'), 'at');
	assert.equal(kanaToRomaji('あっあ'), 'ata');
});

test("kanaToRomaji: 撥音は母音・や行の前で n' になる", () => {
	assert.equal(kanaToRomaji('しんぶん'), 'shinbun');
	assert.equal(kanaToRomaji('きんえん'), "kin'en");
	assert.equal(kanaToRomaji('ほんや'), "hon'ya");
	assert.equal(kanaToRomaji('おんな'), 'onna');
	assert.equal(kanaToRomaji('ん'), 'n');
});

test('kanaToRomaji: 長音の書き方', () => {
	assert.equal(kanaToRomaji('ラーメン'), 'ra-men');
	assert.equal(kanaToRomaji('ラーメン', { longVowel: 'repeat' }), 'raamen');
	assert.equal(kanaToRomaji('ラーメン', { longVowel: 'macron' }), 'rāmen');
	assert.equal(
		kanaToRomaji('コーヒー', { system: 'kunrei', longVowel: 'macron' }),
		'kôhî',
	);
	// 直前が母音でない（文頭・「ん」の後・記号の後・連続）は - のまま
	assert.equal(kanaToRomaji('ー', { longVowel: 'repeat' }), '-');
	assert.equal(kanaToRomaji('んー', { longVowel: 'macron' }), 'n-');
	assert.equal(kanaToRomaji('a-b ー', { longVowel: 'repeat' }), 'a-b -');
	assert.equal(kanaToRomaji('あーー', { longVowel: 'repeat' }), 'aa-');
});

test('kanaToRomaji: カタカナ・半角カタカナ・外来音・大文字', () => {
	assert.equal(kanaToRomaji('ガッコウ'), 'gakkou');
	assert.equal(kanaToRomaji('ｶﾞｯｺｳ'), 'gakkou');
	assert.equal(
		kanaToRomaji('ファイル ティー ヴァイオリン ジェット'),
		'fairu ti- vaiorin jetto',
	);
	assert.equal(kanaToRomaji('ヷ'), 'va');
	assert.equal(kanaToRomaji('やまだ', { upperCase: true }), 'YAMADA');
});

test('kanaToRomaji: 漢字・英数字・記号・改行は残す', () => {
	assert.equal(kanaToRomaji('山田たろう（30）\nABC'), '山田tarou（30）\nABC');
	assert.equal(kanaToRomaji(''), '');
});

test('romajiToKana: ヘボン式・訓令式のつづり', () => {
	assert.equal(romajiToKana('yamada tarou'), 'やまだ たろう');
	assert.equal(romajiToKana('shi chi tsu fu ji'), 'し ち つ ふ じ');
	assert.equal(romajiToKana('si ti tu hu zi'), 'し ち つ ふ じ');
	assert.equal(
		romajiToKana('sha chu jo sya tyu zyo'),
		'しゃ ちゅ じょ しゃ ちゅ じょ',
	);
	assert.equal(romajiToKana('konnichiwa'), 'こんにちわ');
	assert.equal(romajiToKana('wo'), 'を');
});

test('romajiToKana: 促音・撥音', () => {
	assert.equal(romajiToKana('gakkou kitte zasshi'), 'がっこう きって ざっし');
	assert.equal(romajiToKana('matcha mattya'), 'まっちゃ まっちゃ');
	assert.equal(romajiToKana('shinbun'), 'しんぶん');
	assert.equal(romajiToKana("kin'en hon'ya"), 'きんえん ほんや');
	assert.equal(romajiToKana('kinen'), 'きねん');
	assert.equal(romajiToKana('onna'), 'おんな');
	assert.equal(romajiToKana('shinnyuu'), 'しんにゅう');
	assert.equal(romajiToKana('kannji'), 'かんじ');
	assert.equal(romajiToKana('n'), 'ん');
});

test('romajiToKana: 長音・ローマ字入力のつづり・カタカナ出力', () => {
	assert.equal(romajiToKana('ra-men', 'katakana'), 'ラーメン');
	assert.equal(romajiToKana('Tōkyō'), 'とーきょー');
	assert.equal(romajiToKana('kôhî', 'katakana'), 'コーヒー');
	assert.equal(romajiToKana('xtu ltsu xa lya'), 'っ っ ぁ ゃ');
	assert.equal(
		romajiToKana('fairu thi- vaiorin', 'katakana'),
		'ファイル ティー ヴァイオリン',
	);
	assert.equal(romajiToKana('YAMADA Tarou', 'katakana'), 'ヤマダ タロウ');
});

test('romajiToKana: かなにできない文字は残す', () => {
	// かなの直後でない - は長音にしない
	// #1089: 大文字を含む語は、全体をかなにできないときはそのまま残す（以前は「てL」になっていた）
	assert.equal(romajiToKana('TEL 03-1234-5678'), 'TEL 03-1234-5678');
	assert.equal(romajiToKana('tel 03-1234-5678'), 'てl 03-1234-5678');
	assert.equal(romajiToKana('123-456 漢字、！'), '123-456 漢字、！');
	assert.equal(romajiToKana('q c'), 'q c');
	// 既存のかなはそのまま（カタカナ出力でも入力のひらがなは変えない）
	assert.equal(romajiToKana('ka か', 'katakana'), 'カ か');
	// #1089: İ（U+0130）は大文字なので、かなにできない字が残る語としてそのまま残す（以前は「İか」）。
	// İ は小文字にすると長さが変わる字で、以前はこの行が位置のずれを見張っていた。
	// いまは İ を含む語が語ごとそのまま残るので、位置がずれても出力は変わらない（この2行では見張れない）
	assert.equal(romajiToKana('İka'), 'İka');
	assert.equal(romajiToKana('İka ka'), 'İka か');
	assert.equal(romajiToKana(''), '');
});

test('かな→ローマ字→かな で元に戻る（長音・拗音・促音・撥音）', () => {
	for (const text of [
		'がっこう',
		'きんえん',
		'まっちゃ',
		'しんにゅう',
		'らーめん',
		'ちゅうしゃじょう',
	]) {
		for (const system of ['hepburn', 'kunrei'] as const) {
			assert.equal(romajiToKana(kanaToRomaji(text, { system })), text);
		}
	}
});

test('convertKana: 設定に応じて変換を切り替える', () => {
	const base = DEFAULT_KANA_SETTINGS;
	assert.equal(convertKana('かな', base), 'カナ');
	assert.equal(convertKana('ｶﾅ', { ...base, mode: 'kata-to-hira' }), 'かな');
	assert.equal(
		convertKana('ｶﾅ', { ...base, mode: 'kata-to-hira', halfWidth: false }),
		'ｶﾅ',
	);
	assert.equal(
		convertKana('しーと', {
			...base,
			mode: 'kana-to-romaji',
			system: 'kunrei',
			longVowel: 'repeat',
			upperCase: true,
		}),
		'SIITO',
	);
	assert.equal(
		convertKana('kana', { ...base, mode: 'romaji-to-hira' }),
		'かな',
	);
	assert.equal(
		convertKana('kana', { ...base, mode: 'romaji-to-kata' }),
		'カナ',
	);
});

test('sanitizeKanaSettings: 不正な値は既定値に戻す', () => {
	const d = DEFAULT_KANA_SETTINGS;
	assert.deepEqual(sanitizeKanaSettings(null, d), d);
	assert.deepEqual(sanitizeKanaSettings([], d), d);
	assert.deepEqual(sanitizeKanaSettings('x', d), d);
	assert.deepEqual(
		sanitizeKanaSettings(
			{
				mode: 'evil',
				system: 1,
				longVowel: 'macron',
				upperCase: 'yes',
				halfWidth: false,
				extra: 'ignored',
			},
			d,
		),
		{ ...d, longVowel: 'macron', halfWidth: false },
	);
	assert.deepEqual(
		sanitizeKanaSettings(
			{
				mode: 'kana-to-romaji',
				system: 'kunrei',
				longVowel: 'repeat',
				upperCase: true,
				halfWidth: true,
			},
			d,
		),
		{
			mode: 'kana-to-romaji',
			system: 'kunrei',
			longVowel: 'repeat',
			upperCase: true,
			halfWidth: true,
		},
	);
});

test('romajiToKana: 大文字を含む語は、全体をかなにできるときだけ変換する（#1089）', () => {
	// 略語・英語はそのまま残す（以前は あBC・んHK・いPほね になっていた）
	assert.equal(romajiToKana('ABC'), 'ABC');
	assert.equal(romajiToKana('NHK'), 'NHK');
	assert.equal(romajiToKana('iPhone'), 'iPhone');
	assert.equal(romajiToKana('OK'), 'OK');
	// 全体をかなにできる語は、大文字でも変換する
	assert.equal(romajiToKana('KONNICHIWA'), 'こんにちわ');
	assert.equal(romajiToKana('Yamada Tarou'), 'やまだ たろう');
	assert.equal(romajiToKana('TŌKYŌ', 'katakana'), 'トーキョー');
	assert.equal(romajiToKana("Kan'i"), 'かんい');
	// 語ごとに決める
	assert.equal(romajiToKana('NHK no bangumi'), 'NHK の ばんぐみ');
	assert.equal(romajiToKana('JR higashi'), 'JR ひがし');
	// 小文字だけの語は、これまでどおり変換できるところまで変換する（入力の途中を含む）
	assert.equal(romajiToKana('kak'), 'かk');
	assert.equal(romajiToKana('abc'), 'あbc');
	// 符号つきの英字が残る語も、かなにできない語として扱う（以前の判定は ASCII の英字だけを見ていた）
	assert.equal(romajiToKana('Aé'), 'Aé');
	assert.equal(romajiToKana('Café'), 'Café');
	assert.equal(romajiToKana('ÉCOLE'), 'ÉCOLE');
});

test('romajiToKana: 符号つきの大文字（É・Ü など）で始まる語も、大文字を含む語として扱う（#1089）', () => {
	// 以前は ASCII の大文字（A〜Z）だけを見ていたので、École は「Écおぇ」になっていた
	assert.equal(romajiToKana('École'), 'École');
	assert.equal(romajiToKana('Über'), 'Über');
	assert.equal(romajiToKana('Ña'), 'Ña');
	// 語ごとに決める（小文字だけの語は、これまでどおり変換できるところまで変換する）
	assert.equal(romajiToKana('École no namae'), 'École の なまえ');
	assert.equal(romajiToKana('école'), 'écおぇ');
	// 全体をかなにできる語は、符号つきの大文字で始まっても変換する
	assert.equal(romajiToKana('Ōsaka'), 'おーさか');
	assert.equal(romajiToKana('Ōsaka', 'katakana'), 'オーサカ');
});

test('romajiToKana: 大文字を含む語の決まりで、残している限界（#1089）', () => {
	// 「-」は長音の書き方でもあるので、「-」でつないだ語は1つの語として扱う。片方が略語なら全体を残す
	assert.equal(romajiToKana('Tokyo-NHK'), 'Tokyo-NHK');
	assert.equal(romajiToKana('RA-MEN'), 'らーめん');
	// 全体をかなにできる略語は、名前のローマ字（YAMADA など）と見分けられないので変換する
	assert.equal(romajiToKana('USA'), 'うさ');
	// 入力の途中の1文字（N）は、かなにできるので変換する。次の字で略語と分かれば元に戻る
	assert.equal(romajiToKana('N'), 'ん');
	assert.equal(romajiToKana('NH'), 'NH');
});
