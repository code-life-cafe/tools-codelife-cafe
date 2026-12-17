import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	buildMorseTimeline,
	hasMorseTones,
	MAX_MORSE_TONES,
	MORSE_SPEEDS,
	morseDecode,
	morseEncode,
	morseMapping,
	morseTable,
	normalizeMorseCode,
} from '../../src/lib/cipher/index.ts';

// 無線局運用規則 別表第一号の和文（イロハ順）。実装の表とは別に書き起こした照合用の固定値。
const WABUN_REFERENCE: [string, string][] = [
	['イ', '.-'],
	['ロ', '.-.-'],
	['ハ', '-...'],
	['ニ', '-.-.'],
	['ホ', '-..'],
	['ヘ', '.'],
	['ト', '..-..'],
	['チ', '..-.'],
	['リ', '--.'],
	['ヌ', '....'],
	['ル', '-.--.'],
	['ヲ', '.---'],
	['ワ', '-.-'],
	['カ', '.-..'],
	['ヨ', '--'],
	['タ', '-.'],
	['レ', '---'],
	['ソ', '---.'],
	['ツ', '.--.'],
	['ネ', '--.-'],
	['ナ', '.-.'],
	['ラ', '...'],
	['ム', '-'],
	['ウ', '..-'],
	['ヰ', '.-..-'],
	['ノ', '..--'],
	['オ', '.-...'],
	['ク', '...-'],
	['ヤ', '.--'],
	['マ', '-..-'],
	['ケ', '-.--'],
	['フ', '--..'],
	['コ', '----'],
	['エ', '-.---'],
	['テ', '.-.--'],
	['ア', '--.--'],
	['サ', '-.-.-'],
	['キ', '-.-..'],
	['ユ', '-..--'],
	['メ', '-...-'],
	['ミ', '..-.-'],
	['シ', '--.-.'],
	['ヱ', '.--..'],
	['ヒ', '--..-'],
	['モ', '-..-.'],
	['セ', '.---.'],
	['ス', '---.-'],
	['ン', '.-.-.'],
];
const WABUN_SYMBOL_REFERENCE: [string, string][] = [
	['゛', '..'],
	['゜', '..--.'],
	['ー', '.--.-'],
	['、', '.-.-.-'],
	['」', '.-.-..'],
	['（', '-.--.-'],
	['）', '.-..-.'],
];
const DIGIT_REFERENCE: [string, string][] = [
	['1', '.----'],
	['2', '..---'],
	['3', '...--'],
	['4', '....-'],
	['5', '.....'],
	['6', '-....'],
	['7', '--...'],
	['8', '---..'],
	['9', '----.'],
	['0', '-----'],
];

test('和文: イロハ48字・記号・数字の符号が規則の表と一致し、1字ずつ往復できる', () => {
	assert.equal(WABUN_REFERENCE.length, 48);
	for (const [char, code] of [
		...WABUN_REFERENCE,
		...WABUN_SYMBOL_REFERENCE,
		...DIGIT_REFERENCE,
	]) {
		const encoded = morseEncode(char, 'wabun');
		assert.equal(encoded.output, code, char);
		assert.equal(encoded.unsupportedCount, 0, char);
		const decoded = morseDecode(code, 'wabun');
		assert.equal(decoded.output, char, code);
		assert.equal(decoded.unknownCount, 0, code);
	}
});

test('和文: 符号は互いに重複しない（復号が一意になる）', () => {
	const entries = morseTable('wabun').flatMap((group) => group.entries);
	assert.equal(entries.length, 48 + 2 + 5 + 10);
	assert.equal(new Set(entries.map(([, code]) => code)).size, entries.length);
	assert.equal(new Set(entries.map(([char]) => char)).size, entries.length);
	const intl = morseTable('intl').flatMap((group) => group.entries);
	assert.equal(new Set(intl.map(([, code]) => code)).size, intl.length);
});

test('和文: ひらがなはカタカナと同じ符号になり、復号はカタカナで返す', () => {
	const hira = morseEncode('こんにちは', 'wabun');
	const kata = morseEncode('コンニチハ', 'wabun');
	assert.equal(hira.output, '---- .-.-. -.-. ..-. -...');
	assert.equal(kata.output, hira.output);
	assert.equal(hira.smallKanaConverted, false);
	assert.equal(morseDecode(hira.output, 'wabun').output, 'コンニチハ');
	// ひらがな全体（ゐ・ゑ・を を含む）がカタカナと同じ符号
	for (const [kana, code] of WABUN_REFERENCE) {
		const hiragana = String.fromCodePoint((kana.codePointAt(0) ?? 0) - 0x60);
		assert.equal(morseEncode(hiragana, 'wabun').output, code, hiragana);
	}
});

test('和文: 濁音・半濁音は「基字＋濁点／半濁点」に分け、復号で結合して戻す', () => {
	assert.equal(morseEncode('ガ', 'wabun').output, '.-.. ..');
	assert.equal(morseEncode('ぱ', 'wabun').output, '-... ..--.');
	assert.equal(morseEncode('ヴ', 'wabun').output, '..- ..');
	const word = morseEncode('でんぽう ぷりん', 'wabun');
	assert.equal(
		word.output,
		'.-.-- .. .-.-. -.. ..--. ..- / --.. ..--. --. .-.-.',
	);
	assert.equal(morseDecode(word.output, 'wabun').output, 'デンポウ プリン');
	assert.equal(morseDecode('..- ..', 'wabun').output, 'ヴ');
	// 結合できない並びは、濁点・半濁点を単独の文字として残す
	assert.equal(morseDecode('--.-- ..', 'wabun').output, 'ア゛');
	assert.equal(morseDecode('.. .-..', 'wabun').output, '゛カ');
	// 単独の濁点・半濁点（全角・半角・結合用）も符号にできる
	assert.equal(
		morseEncode('゛ ゜ ﾞ ﾟ', 'wabun').output,
		'.. / ..--. / .. / ..--.',
	);
	assert.equal(morseEncode('ガ', 'wabun').output, '.-.. ..');
});

test('和文: 小書きのかなは大きいかなとして符号化し、その旨を返す', () => {
	const r = morseEncode('がっこう きゃく ヵヶ', 'wabun');
	assert.equal(r.output, '.-.. .. .--. ---- ..- / -.-.. .-- ...- / .-.. -.--');
	assert.equal(r.smallKanaConverted, true);
	assert.equal(r.unsupportedCount, 0);
	assert.equal(morseDecode(r.output, 'wabun').output, 'ガツコウ キヤク カケ');
	assert.equal(morseEncode('ガツコウ', 'wabun').smallKanaConverted, false);
});

test('和文: 半角カナ・全角数字・括弧の別表記を受け付ける', () => {
	assert.equal(morseEncode('ｶﾞｯｺｳ', 'wabun').output, '.-.. .. .--. ---- ..-');
	assert.equal(morseEncode('ﾊﾟﾝ', 'wabun').output, '-... ..--. .-.-.');
	assert.equal(morseEncode('１２３', 'wabun').output, '.---- ..--- ...--');
	assert.equal(
		morseEncode('ラーメン、(３)', 'wabun').output,
		'... .--.- -...- .-.-. .-.-.- -.--.- ...-- .-..-.',
	);
	assert.equal(
		morseDecode('... .--.- -...- .-.-. .-.-.- -.--.- ...-- .-..-.', 'wabun')
			.output,
		'ラーメン、（3）',
	);
});

test('和文: 漢字・英字・絵文字は除外して通知し、語の区切りは保つ', () => {
	const r = morseEncode('日本 ABC にほん😀　テスト', 'wabun');
	assert.equal(r.output, '-.-. -.. .-.-. / .-.-- ---.- ..-..');
	assert.deepEqual(r.unsupportedChars, ['日', '本', 'A', 'B', 'C', '😀']);
	assert.equal(r.unsupportedCount, 6);
	const empty = morseEncode('漢字', 'wabun');
	assert.equal(empty.output, '');
	assert.equal(empty.unsupportedCount, 2);
	assert.equal(morseEncode('', 'wabun').output, '');
	// 踊り字など、和文の符号がない仮名も除外する
	assert.deepEqual(morseEncode('ゝ', 'wabun').unsupportedChars, ['ゝ']);
});

test('復号は選んだ方式で行う（同じ符号が欧文と和文で別の文字になる）', () => {
	assert.equal(morseDecode('.-', 'intl').output, 'A');
	assert.equal(morseDecode('.-', 'wabun').output, 'イ');
	assert.equal(morseDecode('... --- ...', 'intl').output, 'SOS');
	assert.equal(morseDecode('... --- ...', 'wabun').output, 'ラレラ');
	// 方式を省略したときは従来どおり欧文
	assert.equal(morseDecode('.-').output, 'A');
	assert.equal(morseEncode('A').output, '.-');
	assert.equal(morseEncode('A').smallKanaConverted, false);
});

test('和文: 未定義の符号は「?」に置き換え、元の表記と件数を返す', () => {
	const r = morseDecode('.- ..--.. / ........ .- ........', 'wabun');
	assert.equal(r.output, 'イ? ?イ?');
	assert.deepEqual(r.unknownCodes, ['..--..', '........']);
	assert.equal(r.unknownCount, 3);
	const proto = morseDecode('constructor __proto__', 'wabun');
	assert.equal(proto.output, '??');
	assert.deepEqual(proto.unknownCodes, ['constructor', '__proto__']);
});

test('復号: 「・」「－」「ー」「_」「／」で書かれた符号も読み取る（欧文・和文）', () => {
	assert.equal(morseDecode('・－　－・・・／－・－・', 'intl').output, 'AB C');
	assert.equal(morseDecode('._ _... / _._.', 'intl').output, 'AB C');
	assert.equal(
		morseDecode('－－－－ ・－・－・ －・－・ ・・－・ －・・・', 'wabun')
			.output,
		'コンニチハ',
	);
	assert.equal(morseDecode('ー・ー・ー', 'wabun').output, 'サ');
	assert.equal(normalizeMorseCode('・－ ／ ｜ _'), '.- / / -');
	// 未定義の符号は、入力された表記のまま通知する
	assert.deepEqual(morseDecode('・・・・・・・・', 'intl').unknownCodes, [
		'・・・・・・・・',
	]);
});

test('morseMapping: 対応表は変換に使う表と同じ内容で、種類ごとの見出しを持つ', () => {
	const wabun = morseMapping('wabun');
	assert.deepEqual(
		wabun.map((group) => [group.id, group.pairs.length]),
		[
			['kana', 50],
			['symbol', 5],
			['digit', 10],
		],
	);
	assert.deepEqual(wabun[0].pairs[0], { from: 'イ', to: '.-' });
	const intl = morseMapping('intl');
	assert.deepEqual(
		intl.map((group) => [group.id, group.pairs.length]),
		[
			['latin', 26],
			['digit', 10],
			['symbol', 18],
		],
	);
	for (const group of [...wabun, ...intl]) {
		assert.ok(group.label.length > 0, group.id);
		for (const pair of group.pairs) {
			const mode = wabun.includes(group) ? 'wabun' : 'intl';
			assert.equal(morseEncode(pair.from, mode).output, pair.to, pair.from);
		}
	}
});

test('buildMorseTimeline: 長点3・符号間1・文字間3・語間7の比で時間割を作る', () => {
	// wpm 12 → 短点 0.1 秒
	const t = buildMorseTimeline('.- / -', 12);
	const rounded = t.tones.map((tone) => [
		Math.round(tone.start * 1000),
		Math.round(tone.duration * 1000),
	]);
	// 「.」0〜100、符号間100、「-」200〜500、語間700、「-」1200〜1500
	assert.deepEqual(rounded, [
		[0, 100],
		[200, 300],
		[1200, 300],
	]);
	assert.equal(Math.round(t.duration * 1000), 1500);
	assert.equal(t.truncated, false);

	// 文字間は短点3つ分。空白が続いても伸びない
	const letters = buildMorseTimeline('.   .', 12);
	assert.equal(Math.round(letters.tones[1].start * 1000), 400);
	// 語の区切りの前後に空白があっても7つ分
	const words = buildMorseTimeline('. /  / .', 12);
	assert.equal(Math.round(words.tones[1].start * 1000), 800);
	// 先頭の区切りや符号以外の文字は無視する
	const noisy = buildMorseTimeline(' / ?x.', 12);
	assert.deepEqual(
		noisy.tones.map((tone) => Math.round(tone.start * 1000)),
		[0],
	);
	// 表記ゆれ（・－）も同じ時間割になる
	assert.deepEqual(buildMorseTimeline('・－ ／ －', 12), t);
});

test('buildMorseTimeline: 空・符号なしは音なし、上限ちょうどは全部、1つ超えると打ち切る', () => {
	assert.deepEqual(buildMorseTimeline('', 15), {
		tones: [],
		duration: 0,
		truncated: false,
	});
	assert.equal(buildMorseTimeline('abc / ?', 15).tones.length, 0);
	const exact = buildMorseTimeline('.'.repeat(MAX_MORSE_TONES), 15);
	assert.equal(exact.tones.length, MAX_MORSE_TONES);
	assert.equal(exact.truncated, false);
	const over = buildMorseTimeline('.'.repeat(MAX_MORSE_TONES + 1), 15);
	assert.equal(over.tones.length, MAX_MORSE_TONES);
	assert.equal(over.truncated, true);
	assert.equal(over.duration, exact.duration);
	const custom = buildMorseTimeline('.-.-', 15, 2);
	assert.equal(custom.tones.length, 2);
	assert.equal(custom.truncated, true);
});

test('hasMorseTones・MORSE_SPEEDS: 再生できる符号の判定と速さの選択肢', () => {
	assert.equal(hasMorseTones('... --- ...'), true);
	assert.equal(hasMorseTones('・'), true);
	assert.equal(hasMorseTones('SOS / ?'), false);
	assert.equal(hasMorseTones(''), false);
	assert.deepEqual(
		MORSE_SPEEDS.map((speed) => speed.value),
		['slow', 'normal', 'fast'],
	);
	const wpms = MORSE_SPEEDS.map((speed) => speed.wpm);
	assert.deepEqual(
		wpms,
		[...wpms].sort((a, b) => a - b),
	);
	for (const speed of MORSE_SPEEDS) {
		assert.ok(speed.wpm > 0 && speed.label.length > 0);
	}
});
