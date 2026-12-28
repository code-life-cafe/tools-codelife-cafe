import assert from 'node:assert/strict';
import { test } from 'node:test';
import { convert } from '../../src/lib/tools/zenkaku-hankaku.ts';

test('convert: スペースは記号と連動し、タブ・改行・ひらがな・漢字は維持する', () => {
	const options = {
		katakana: false,
		alpha: true,
		numbers: true,
		symbols: false,
	};
	assert.equal(
		convert('Ａ１　！\t\nかな漢字', 'toHankaku', options),
		'A1　！\t\nかな漢字',
	);
	assert.equal(
		convert('Ａ１　！\t\nかな漢字', 'toHankaku', { ...options, symbols: true }),
		'A1 !\t\nかな漢字',
	);
	assert.equal(
		convert('A1 !\t\nかな漢字', 'toZenkaku', options),
		'Ａ１ !\t\nかな漢字',
	);
	assert.equal(
		convert('A1 !\t\nかな漢字', 'toZenkaku', { ...options, symbols: true }),
		'Ａ１　！\t\nかな漢字',
	);
});

test('convert: カナ項目の既存の長音・句読点変換を維持する', () => {
	const options = {
		katakana: true,
		alpha: false,
		numbers: false,
		symbols: false,
	};
	assert.equal(
		convert('｢ﾊﾟｰﾃｨｰ｣｡ ABC123', 'toZenkaku', options),
		'「パーティー」。 ABC123',
	);
});

test('convert: 記号全種（［］｛｝（）．＊＋ 等）の往復変換が正しく、例外を投げない', () => {
	const zenkakuSymbols =
		'！＂＃＄％＆＇（）＊＋，－．／：；＜＝＞？＠［＼］＾＿｀｛｜｝～　';
	const hankakuSymbols = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~ ';

	const options = { katakana: true, alpha: true, numbers: true, symbols: true };

	// 全角 → 半角
	const toHankakuResult = convert(zenkakuSymbols, 'toHankaku', options);
	assert.strictEqual(toHankakuResult, hankakuSymbols);

	// 半角 → 全角
	const toZenkakuResult = convert(hankakuSymbols, 'toZenkaku', options);
	assert.strictEqual(toZenkakuResult, zenkakuSymbols);
});

test('convert: 英数字・カナ・記号が混在するテキストの変換検証', () => {
	const input = 'Ｈｅｌｌｏ！　２０２６年（令和８年）［テスト］＋＊';
	const expected = 'Hello! 2026年(令和8年)[テスト]+*';
	const options = {
		katakana: false,
		alpha: true,
		numbers: true,
		symbols: true,
	};

	const result = convert(input, 'toHankaku', options);
	assert.strictEqual(result, expected);
});

const ALL_ON = { katakana: true, alpha: true, numbers: true, symbols: true };

test('convert: 円記号を変換する（半角は U+00A5。#1117）', () => {
	assert.equal(convert('￥１，０００', 'toHankaku', ALL_ON), '¥1,000');
	assert.equal(convert('¥1,000', 'toZenkaku', ALL_ON), '￥１，０００');
	// 「＼」と「\\」の対応は変えない
	assert.equal(convert('＼', 'toHankaku', ALL_ON), '\\');
	assert.equal(convert('\\', 'toZenkaku', ALL_ON), '＼');
	// 記号がオフなら触らない
	assert.equal(convert('￥', 'toHankaku', { ...ALL_ON, symbols: false }), '￥');
});

test('convert: 半角→全角で、半角の濁点・半濁点を残さない（#1117）', () => {
	assert.equal(convert('ﾜﾞ', 'toZenkaku', ALL_ON), 'ヷ');
	assert.equal(convert('ｦﾞ', 'toZenkaku', ALL_ON), 'ヺ');
	assert.equal(convert('ｱﾞ', 'toZenkaku', ALL_ON), 'ア゛');
	assert.equal(convert('ﾞ ﾟ', 'toZenkaku', ALL_ON), '゛　゜');
	// これまでの組み合わせは変えない
	assert.equal(convert('ｶﾞﾊﾟｳﾞ', 'toZenkaku', ALL_ON), 'ガパヴ');
	assert.doesNotMatch(convert('ﾜﾞｦﾞｱﾞﾞﾟｶﾞﾊﾟ', 'toZenkaku', ALL_ON), /[ｦ-ﾟ]/);
});

test('convert: 全角→半角で、ヷ・ヺ・単独の濁点・別の文字になった濁点を変換する（#1117）', () => {
	assert.equal(convert('ヷヺ', 'toHankaku', ALL_ON), 'ﾜﾞｦﾞ');
	assert.equal(convert('゛゜', 'toHankaku', ALL_ON), 'ﾞﾟ');
	// 濁点が別の文字（U+3099・U+309A）になっている形
	assert.equal(convert('カ\u3099ハ\u309A', 'toHankaku', ALL_ON), 'ｶﾞﾊﾟ');
	assert.equal(convert('ア\u3099', 'toHankaku', ALL_ON), 'ｱﾞ');
	// ひらがなの濁点は触らない
	assert.equal(convert('か\u3099が', 'toHankaku', ALL_ON), 'か\u3099が');
	// 半角に対応する文字がないものは、そのまま残す（FAQ のとおり）
	assert.equal(
		convert('ヵヶヮヸヹヽヾ', 'toHankaku', ALL_ON),
		'ヵヶヮヸヹヽヾ',
	);
	// 往復で元に戻る
	assert.equal(
		convert(convert('ヷヺ゛゜ガパ', 'toHankaku', ALL_ON), 'toZenkaku', ALL_ON),
		'ヷヺ゛゜ガパ',
	);
});
