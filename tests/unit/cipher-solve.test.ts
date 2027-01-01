import assert from 'node:assert/strict';
import test from 'node:test';
import {
	caesarCipher,
	HIRAGANA,
	kanaGridEncode,
	morseEncode,
	numberEncode,
	reverseString,
	rot13,
} from '../../src/lib/cipher/index.ts';
import {
	KANA_ALPHABET,
	KANA_TABLE,
	LATIN_ALPHABET,
	LATIN_TABLE,
} from '../../src/lib/tools/cipher-language-model.ts';
import {
	applySolveMethod,
	scoreText,
	solveCipher,
} from '../../src/lib/tools/cipher-solve.ts';

// 学習に使っていない、外で決まっている文（江戸いろはかるたと英語のことわざ）
const IROHA = [
	'いぬもあるけばぼうにあたる',
	'ろんよりしょうこ',
	'はなよりだんご',
	'にくまれっこよにはばかる',
	'ほねおりぞんのくたびれもうけ',
	'へをひってしりつぼめる',
	'としよりのひやみず',
	'ちりもつもればやまとなる',
	'りちぎもののこだくさん',
	'ぬすびとのひるね',
	'るりもはりもてらせばひかる',
	'おいてはこにしたがえ',
	'われなべにとじぶた',
	'かったいのかさうらみ',
	'よしのずいからてんじょうのぞく',
	'たびはみちづれよはなさけ',
	'りょうやくはくちににがし',
	'そうりょうのじんろく',
	'つきよにかまをぬく',
	'ねんにはねんをいれ',
	'なきつらにはち',
	'らくあればくあり',
	'むりがとおればどうりひっこむ',
	'うそからでたまこと',
	'いものにえたもごぞんじなく',
	'のどもとすぎればあつさをわすれる',
	'おににかなぼう',
	'くさいものにふた',
	'やすものかいのぜにうしない',
	'まけるがかち',
	'げいはみをたすける',
	'ふみはやりたしかくてはもたぬ',
	'こはさんがいのくびかせ',
	'えてにほをあげ',
	'ていしゅのすきなあかえぼし',
	'あたまかくしてしりかくさず',
	'さんべんまわってたばこにしょ',
	'きいてごくらくみてじごく',
	'ゆだんたいてき',
	'めのうえのこぶ',
	'みからでたさび',
	'しらぬがほとけ',
	'えんはいなものあじなもの',
	'びんぼうひまなし',
	'もんぜんのこぞうならわぬきょうをよむ',
	'せにはらはかえられぬ',
	'すいはみをくう',
];
const PROVERBS = [
	'a stitch in time saves nine',
	'all that glitters is not gold',
	'better late than never',
	'birds of a feather flock together',
	'curiosity killed the cat',
	'dont count your chickens before they hatch',
	'easy come easy go',
	'haste makes waste',
	'honesty is the best policy',
	'knowledge is power',
	'look before you leap',
	'no pain no gain',
	'practice makes perfect',
	'rome was not built in a day',
	'the early bird catches the worm',
	'time flies',
	'too many cooks spoil the broth',
	'when in rome do as the romans do',
	'where there is smoke there is fire',
	'the pen is mightier than the sword',
];

const first = (input: string) => solveCipher(input).candidates[0];

/** 小書き・カタカナ・空白・大文字の違いをそろえて比べる */
const flatten = (text: string) =>
	text
		.normalize('NFC')
		.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
		.replace(/[ぁぃぅぇぉっゃゅょゎ]/g, (c) =>
			String.fromCharCode(c.charCodeAt(0) + 1),
		)
		.replace(/\s/g, '')
		.toLowerCase();

test('solveCipher: 対応する全方式で、代表例の正しい候補が先頭に出る', () => {
	const cases: [input: string, key: string, output: string][] = [
		['すうのとへ', 'caesar-3', 'こんにちは'],
		['KHOOR ZRUOG', 'caesar-3', 'HELLO WORLD'],
		['はちにんこ', 'reverse', 'こんにちは'],
		['.... . .-.. .-.. ---', 'morse-intl', 'HELLO'],
		['---- .-.-. -.-. ..-. -...', 'morse-wabun', 'コンニチハ'],
		['25 03 52 42 61', 'kana-grid', 'こんにちは'],
		['2503524261', 'kana-grid', 'こんにちは'],
		['8-5-12-12-15', 'number-latin', 'HELLO'],
		[numberEncode('ありがとう', 'kana').output, 'number-kana', 'ありがとう'],
	];
	for (const [input, key, output] of cases) {
		const result = solveCipher(input);
		assert.equal(result.candidates[0].key, key, input);
		assert.equal(result.candidates[0].preview, output, input);
		assert.equal(result.confident, true, input);
		assert.equal(result.inputLooksPlain, false, input);
	}
});

test('solveCipher: 3文字ほどの短い暗号は、先頭に出しても「有力」とは言わない', () => {
	const result = solveCipher('... --- ...');
	assert.equal(result.candidates[0].preview, 'SOS');
	assert.equal(result.confident, false);
});

test('solveCipher: 英字の ROT13 はシーザーのシフト13と1つの候補にまとめる', () => {
	const result = solveCipher('Uryyb Jbeyq');
	assert.equal(result.candidates[0].label, 'シーザー暗号（シフト13）・ROT13');
	assert.equal(result.candidates[0].preview, 'Hello World');
	assert.equal(
		result.candidates.filter((c) => c.label.includes('ROT13')).length,
		1,
	);
});

test('solveCipher: かなは45シフト、英字は25シフトをすべて候補に残す', () => {
	const shifts = (input: string) =>
		solveCipher(input).candidates.filter((c) => c.method.id === 'caesar')
			.length;
	assert.equal(shifts('すうのとへ'), 45);
	assert.equal(shifts('KHOOR'), 25);
});

test('solveCipher: 合わない方式は候補に出さず、理由を付けて知らせる', () => {
	const kana = solveCipher('すうのとへ');
	assert.deepEqual(
		kana.skipped.map((s) => s.label),
		['ROT13', 'モールス信号', '五十音座標・文字↔数字'],
	);
	assert.ok(kana.skipped.every((s) => s.reason.length > 0));
	assert.ok(
		kana.candidates.every((c) => ['caesar', 'reverse'].includes(c.method.id)),
	);
	const digits = solveCipher('25 03 52 42 61');
	assert.deepEqual(
		digits.skipped.map((s) => s.label),
		['シーザー暗号', 'ROT13', 'モールス信号'],
	);
	// 文字が1つも戻らない方式も、黙って消さずに理由を出す
	assert.deepEqual(solveCipher('99 99').candidates, []);
	assert.equal(solveCipher('99 99').skipped.length, 7);
	assert.ok(
		solveCipher('しんぶんし').skipped.some((s) => s.label === '文字列反転'),
	);
});

test('solveCipher: 濁点の多い「文字↔数字（かな）」も数字の並びとして試す', () => {
	for (const plain of ['げきが', 'がくがく', 'ぱぴぷぺぽ']) {
		const input = numberEncode(plain, 'kana').output;
		const found = solveCipher(input).candidates.find(
			(c) => c.key === 'number-kana',
		);
		assert.equal(found?.preview, plain, input);
	}
	assert.ok(
		solveCipher('第3回 大会').skipped.some((s) => s.label.includes('数字')),
	);
});

test('solveCipher: 空・漢字・絵文字・1文字でも例外にせず、有力と言わない', () => {
	for (const input of [
		'',
		'  \n ',
		'漢字',
		'😀',
		'あ',
		'a',
		'1',
		'-',
		'|',
		'?',
	]) {
		const result = solveCipher(input);
		assert.equal(result.confident, false, JSON.stringify(input));
		assert.ok(result.candidates.every((c) => Number.isFinite(c.score)));
	}
	assert.deepEqual(solveCipher('').skipped, []);
});

test('solveCipher: 暗号でない文は、そのまま読めると知らせる', () => {
	for (const input of ['こんにちは', 'good morning', 'あしたはたのしいひ']) {
		assert.equal(solveCipher(input).inputLooksPlain, true, input);
	}
	assert.equal(solveCipher('12345').inputLooksPlain, false);
});

test('applySolveMethod: 選んだ候補の全文は、一覧の表示と食い違わない', () => {
	const long = caesarCipher(
		'たからものはふるいさくらのきのしたにある。'.repeat(100),
		{
			shift: 9,
			direction: 'encode',
		},
	).output;
	const result = solveCipher(long);
	assert.equal(result.candidates[0].key, 'caesar-9');
	for (const candidate of result.candidates) {
		const full = applySolveMethod(long, candidate.method);
		assert.ok(
			full.startsWith(candidate.preview.replace(/…$/, '')),
			candidate.key,
		);
		assert.equal(full.length, long.length);
	}
});

test('solveCipher: 長い符号を途中の桁で切らない', () => {
	const text = 'あしたのごごさんじにえきのまえであいましょう';
	for (const joined of [false, true]) {
		const code = kanaGridEncode(text.repeat(60)).output;
		assert.ok(code.length > 2000);
		const input = joined ? code.replace(/\s/g, '') : code;
		assert.equal(first(input).key, 'kana-grid');
		assert.ok(!first(input).preview.includes('?'));
	}
	assert.equal(
		first(morseEncode(text.repeat(60), 'wabun').output).key,
		'morse-wabun',
	);
});

test('solveCipher: 10万字でも短い時間で終わる', () => {
	for (const unit of [
		'すうのとへ',
		'khoor ',
		'25 ',
		'9',
		'.- ',
		'か\u3099',
		'漢',
	]) {
		const input = unit.repeat(Math.ceil(100_000 / unit.length));
		const start = performance.now();
		solveCipher(input);
		assert.ok(performance.now() - start < 2000, JSON.stringify(unit));
	}
});

test('scoreText: 読めない符号と、結合できない濁点は下げる', () => {
	assert.ok(scoreText('あか?').log < scoreText('あか1').log);
	assert.ok(scoreText('が').log > scoreText('ま\u3099').log + 3);
	assert.equal(scoreText('|').letters, 0);
});

test('連接の表: 大きさが文字数の2乗で、行ごとの確率の和がほぼ1になる', () => {
	for (const [alphabet, table] of [
		[KANA_ALPHABET, KANA_TABLE],
		[LATIN_ALPHABET, LATIN_TABLE],
	]) {
		assert.equal(new Set(alphabet).size, alphabet.length);
		assert.equal(table.length, alphabet.length ** 2);
		for (let row = 0; row < alphabet.length; row++) {
			let sum = 0;
			for (let col = 0; col < alphabet.length; col++) {
				const code = table.charCodeAt(row * alphabet.length + col);
				sum += Math.exp(-(code - 35) * 0.15);
			}
			assert.ok(sum > 0.85 && sum < 1.15, `${alphabet[row]}: ${sum}`);
		}
	}
});

test('精度: 学習に使っていない文の9割以上で、正解が上位3つに入る（#1184 AC5）', () => {
	let total = 0;
	let hit = 0;
	let wrongConfident = 0;
	const check = (input: string, plain: string) => {
		const result = solveCipher(input);
		const rank = result.candidates.findIndex(
			(c) => flatten(applySolveMethod(input, c.method)) === flatten(plain),
		);
		total++;
		if (rank >= 0 && rank < 3) hit++;
		if (result.confident && rank !== 0) wrongConfident++;
	};
	const shifted = (text: string, shift: number) =>
		caesarCipher(text, { shift, direction: 'encode' }).output;
	for (const text of IROHA) {
		for (const shift of [1, 7, 20, 45]) check(shifted(text, shift), text);
		check(reverseString(text).output, text);
		check(morseEncode(text, 'wabun').output, text);
		check(kanaGridEncode(text).output, text);
		check(numberEncode(text, 'kana').output, text);
	}
	for (const text of PROVERBS) {
		for (const shift of [1, 7, 20, 25]) check(shifted(text, shift), text);
		check(rot13(text).output, text);
		check(reverseString(text).output, text);
		check(morseEncode(text).output, text);
		check(numberEncode(text, 'latin').output, text);
	}
	assert.ok(hit / total >= 0.9, `上位3つ: ${hit}/${total}`);
	assert.ok(
		wrongConfident / total <= 0.01,
		`有力の誤り: ${wrongConfident}/${total}`,
	);
});

test('無作為な並びに「有力」を出すのは5%以下（#1184 AC6）', () => {
	let seed = 20270101;
	const random = (limit: number) => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return Math.floor((seed / 2 ** 32) * limit);
	};
	const repeat = (min: number, spread: number, make: () => string, glue = '') =>
		Array.from({ length: min + random(spread) }, make).join(glue);
	const generators = {
		kana: () => repeat(6, 15, () => HIRAGANA[random(46)]),
		latin: () => repeat(6, 15, () => String.fromCharCode(97 + random(26))),
		digits: () => repeat(10, 20, () => String(random(10))),
		number26: () => repeat(5, 10, () => String(1 + random(26)), '-'),
		number46: () => repeat(5, 10, () => String(1 + random(46)), '-'),
		morse: () => repeat(5, 10, () => repeat(1, 4, () => '.-'[random(2)]), ' '),
	};
	for (const [name, generate] of Object.entries(generators)) {
		let confident = 0;
		for (let i = 0; i < 500; i++) {
			if (solveCipher(generate()).confident) confident++;
		}
		assert.ok(confident <= 25, `${name}: ${confident}/500`);
	}
});
