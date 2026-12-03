// 五十音座標・文字↔数字・対応表（Issue #792）
// 単体実行: node --test tests/unit/cipher-codes.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	caesarCipher,
	caesarMapping,
	kanaGridDecode,
	kanaGridEncode,
	kanaGridMapping,
	numberDecode,
	numberEncode,
	numberMapping,
	rot13,
	rot13Mapping,
} from '../../src/lib/cipher/index.ts';
import { composeKana, toBaseKana } from '../../src/lib/cipher/kana.ts';

// ---------------------------------------------------------------------------
// かなの前処理
// ---------------------------------------------------------------------------

test('toBaseKana: カタカナ・半角カナ・濁音・小書きを清音のひらがなにそろえる', () => {
	assert.deepEqual(toBaseKana('ガ'), {
		text: 'か\u3099',
		smallKanaConverted: false,
	});
	assert.deepEqual(toBaseKana('ｶﾞ'), {
		text: 'か\u3099',
		smallKanaConverted: false,
	});
	assert.deepEqual(toBaseKana('ぱ'), {
		text: 'は\u309A',
		smallKanaConverted: false,
	});
	assert.deepEqual(toBaseKana('きゃっと'), {
		text: 'きやつと',
		smallKanaConverted: true,
	});
	// 単独の濁点は結合用にそろえる（互換分解の空白を混ぜない）
	assert.equal(toBaseKana('か゛').text, 'か\u3099');
	// かな以外（全角英数字・漢字・長音）は変えない
	assert.equal(toBaseKana('Ａ１漢ー').text, 'Ａ１漢ー');
});

test('composeKana: 結合できる濁点は結合し、できないものは単独の記号で残す', () => {
	assert.equal(composeKana('か\u3099は\u309A'), 'がぱ');
	assert.equal(composeKana('あ\u3099'), 'あ゛');
	assert.equal(composeKana('ん\u309A'), 'ん゜');
});

// ---------------------------------------------------------------------------
// 五十音座標
// ---------------------------------------------------------------------------

test('kanaGridEncode: 行と段の2桁にし、濁点04・半濁点05を基字の後ろに置く', () => {
	assert.equal(kanaGridEncode('あ').output, '11');
	assert.equal(kanaGridEncode('こんにちは').output, '25 03 52 42 61');
	// ポケベルの2タッチ入力の例と一致する
	assert.equal(kanaGridEncode('ごくろうさん').output, '25 04 23 95 13 31 03');
	assert.equal(kanaGridEncode('やきにく').output, '81 22 52 23');
	assert.equal(kanaGridEncode('ぱ').output, '61 05');
	// や行は表の位置（や=81・ゆ=83・よ=85）、わ行は0（わ=01・を=02・ん=03）
	assert.equal(kanaGridEncode('やゆよわをん').output, '81 83 85 01 02 03');
});

test('kanaGridEncode: カタカナはひらがなと同じ、単語は「 / 」で区切る', () => {
	const result = kanaGridEncode('ネコ　いぬ\nとり');
	assert.equal(result.output, '54 25 / 12 53 / 45 92');
	assert.equal(result.unsupportedCount, 0);
	assert.equal(result.smallKanaConverted, false);
});

test('kanaGridEncode: 変換できない文字は除外して件数と種類を返し、小書きは読み替えを知らせる', () => {
	const result = kanaGridEncode('ラーメンA1 きゃっと ラー');
	assert.equal(result.output, '91 74 03 / 22 81 43 45 / 91');
	assert.deepEqual(result.unsupportedChars, ['ー', 'A', '1']);
	assert.equal(result.unsupportedCount, 4);
	assert.equal(result.smallKanaConverted, true);
});

test('kanaGridEncode: 空文字・かなを含まない入力は空の結果', () => {
	assert.equal(kanaGridEncode('').output, '');
	assert.equal(kanaGridEncode('   ').output, '');
	const result = kanaGridEncode('ABC');
	assert.equal(result.output, '');
	assert.equal(result.unsupportedCount, 3);
});

test('kanaGridDecode: 続けて書いた数字も、区切った数字も戻せる', () => {
	assert.equal(kanaGridDecode('25042395133103').output, 'ごくろうさん');
	assert.equal(kanaGridDecode('25 04 23 95 13 31 03').output, 'ごくろうさん');
	assert.equal(kanaGridDecode('81225223').output, 'やきにく');
	assert.equal(kanaGridDecode('54 25 / 12 53').output, 'ねこ いぬ');
	assert.equal(kanaGridDecode('6105').output, 'ぱ');
});

test('kanaGridDecode: 表にない2桁・余った1桁は「?」にして知らせ、数字以外は残す', () => {
	const result = kanaGridDecode('11 82 1 06 11、12');
	assert.equal(result.output, 'あ???あ、い');
	assert.deepEqual(result.unknownCodes, ['82', '1', '06']);
	assert.equal(result.unknownCount, 3);
	// 空白をまたいで2桁にしない
	assert.equal(kanaGridDecode('1 1').output, '??');
	// 結合できない濁点は単独の記号で残す
	assert.equal(kanaGridDecode('1104').output, 'あ゛');
	assert.equal(kanaGridDecode('').output, '');
});

test('五十音座標: 清音・濁音・半濁音の全文字が往復一致する', () => {
	const all =
		'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ';
	const encoded = kanaGridEncode(all);
	assert.equal(encoded.unsupportedCount, 0);
	assert.equal(kanaGridDecode(encoded.output).output, all);
	// 区切りを詰めても同じ結果になる
	assert.equal(kanaGridDecode(encoded.output.replaceAll(' ', '')).output, all);
});

// ---------------------------------------------------------------------------
// 文字↔数字
// ---------------------------------------------------------------------------

test('numberEncode(latin): A=1〜Z=26、大文字と小文字は同じ番号', () => {
	assert.equal(numberEncode('AZ', 'latin').output, '1-26');
	assert.equal(
		numberEncode('Hello World', 'latin').output,
		'8-5-12-12-15 23-15-18-12-4',
	);
	const result = numberEncode('Hi, あ1', 'latin');
	assert.equal(result.output, '8-9');
	assert.deepEqual(result.unsupportedChars, [',', 'あ', '1']);
	assert.equal(result.unsupportedCount, 3);
	assert.equal(result.smallKanaConverted, false);
});

test('numberEncode(kana): あ=1〜ん=46、濁点・半濁点は番号の後ろに付ける', () => {
	assert.equal(numberEncode('あん', 'kana').output, '1-46');
	assert.equal(numberEncode('あいう', 'kana').output, '1-2-3');
	assert.equal(
		numberEncode('がっこう ぱん', 'kana').output,
		'6゛-18-10-3 26゜-46',
	);
	assert.equal(numberEncode('がっこう', 'kana').smallKanaConverted, true);
	assert.equal(numberEncode('ネコ', 'kana').output, '24-10');
	// 付ける先のない濁点・かな以外は除外して知らせる
	const result = numberEncode('゛A゛かー', 'kana');
	assert.equal(result.output, '6');
	assert.deepEqual(result.unsupportedChars, ['゛', 'A', 'ー']);
	assert.equal(result.unsupportedCount, 4);
});

test('numberDecode(latin): 区切り文字の揺れを受け、範囲外と読めない部分は「?」', () => {
	assert.equal(
		numberDecode('8-5-12-12-15 23-15-18-12-4', 'latin').output,
		'HELLO WORLD',
	);
	assert.equal(numberDecode('8,5、12・12.15 / 1', 'latin').output, 'HELLO A');
	const result = numberDecode('1-0-27-x-26-6゛', 'latin');
	assert.equal(result.output, 'A???Z?');
	assert.deepEqual(result.unknownCodes, ['0', '27', 'x', '6゛']);
	assert.equal(result.unknownCount, 4);
	assert.equal(numberDecode('', 'latin').output, '');
});

test('numberDecode(kana): 番号と濁点からかなに戻す', () => {
	assert.equal(
		numberDecode('6゛-18-10-3 26゜-46', 'kana').output,
		'がつこう ぱん',
	);
	assert.equal(numberDecode('1-46', 'kana').output, 'あん');
	const result = numberDecode('0-47-1゛', 'kana');
	assert.equal(result.output, '??あ゛');
	assert.deepEqual(result.unknownCodes, ['0', '47']);
});

test('文字↔数字: 全文字が往復一致する', () => {
	const latin = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
	assert.equal(
		numberDecode(numberEncode(latin, 'latin').output, 'latin').output,
		latin,
	);
	const kana =
		'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ';
	assert.equal(
		numberDecode(numberEncode(kana, 'kana').output, 'kana').output,
		kana,
	);
});

// ---------------------------------------------------------------------------
// 対応表
// ---------------------------------------------------------------------------

test('caesarMapping: かな46・英字26の対応が実際の変換結果と一致する', () => {
	for (const [shift, direction] of [
		[1, 'encode'],
		[3, 'encode'],
		[3, 'decode'],
		[26, 'encode'],
		[45, 'decode'],
	] as const) {
		const [kana, latin] = caesarMapping(shift, direction);
		assert.equal(kana.id, 'kana');
		assert.equal(kana.pairs.length, 46);
		assert.equal(latin.id, 'latin');
		assert.equal(latin.pairs.length, 26);
		for (const { from, to } of [...kana.pairs, ...latin.pairs]) {
			assert.equal(to, caesarCipher(from, { shift, direction }).output);
		}
	}
	const [kana, latin] = caesarMapping(3, 'encode');
	assert.deepEqual(kana.pairs[0], { from: 'あ', to: 'え' });
	assert.deepEqual(kana.pairs.at(-1), { from: 'ん', to: 'う' });
	assert.deepEqual(latin.pairs[0], { from: 'A', to: 'D' });
	// 26のシフトでは英字が一周して元に戻り、かなは26文字ずれる
	const [kana26, latin26] = caesarMapping(26, 'encode');
	assert.deepEqual(latin26.pairs[0], { from: 'A', to: 'A' });
	assert.deepEqual(kana26.pairs[0], { from: 'あ', to: 'ひ' });
});

test('rot13Mapping: 英字だけで、rot13 の結果と一致する', () => {
	const groups = rot13Mapping();
	assert.equal(groups.length, 1);
	assert.equal(groups[0].id, 'latin');
	for (const { from, to } of groups[0].pairs) {
		assert.equal(to, rot13(from).output);
	}
	assert.deepEqual(groups[0].pairs[0], { from: 'A', to: 'N' });
});

test('kanaGridMapping / numberMapping: 表の内容が変換結果と一致する', () => {
	const grid = kanaGridMapping()[0];
	assert.equal(grid.pairs.length, 48);
	for (const { from, to } of grid.pairs) {
		if (from === '゛' || from === '゜') continue;
		assert.equal(kanaGridEncode(from).output, to);
		assert.equal(kanaGridDecode(to).output, from);
	}
	assert.deepEqual(grid.pairs.slice(-2), [
		{ from: '゛', to: '04' },
		{ from: '゜', to: '05' },
	]);
	// 2桁の数字は重複しない
	assert.equal(new Set(grid.pairs.map((p) => p.to)).size, 48);

	for (const charset of ['latin', 'kana'] as const) {
		const group = numberMapping(charset)[0];
		assert.equal(group.id, charset);
		assert.equal(group.pairs.length, charset === 'latin' ? 26 : 46);
		for (const { from, to } of group.pairs) {
			assert.equal(numberEncode(from, charset).output, to);
			assert.equal(numberDecode(to, charset).output, from);
		}
	}
});

// #796: 日本語IMEのまま打った全角数字・全角の区切りを受ける
test('numberDecode: 全角数字と全角・IMEの区切りを半角と同じように読む', () => {
	assert.equal(numberDecode('６゛ー１８ー１０ー３', 'kana').output, 'がつこう');
	assert.equal(numberDecode('２６゜－４６', 'kana').output, 'ぱん');
	assert.equal(numberDecode('８－５／１', 'latin').output, 'HE A');
	assert.equal(
		numberDecode('８−５‐１２‑１２，１５．１', 'latin').output,
		'HELLOA',
	);
	assert.equal(numberDecode('１　２', 'latin').output, 'A B');
	// 半角と全角が混ざっていても同じ結果
	assert.equal(
		numberDecode('8-５-12-１2-15', 'latin').output,
		numberDecode('8-5-12-12-15', 'latin').output,
	);
});

test('numberDecode: 全角でも範囲外・数字以外は「?」にし、数字は半角にそろえて知らせる', () => {
	const result = numberDecode('２７－Ａ－０', 'latin');
	assert.equal(result.output, '???');
	assert.deepEqual(result.unknownCodes, ['27', 'Ａ', '0']);
	assert.equal(result.unknownCount, 3);
});

test('kanaGridDecode: 全角数字と「／」を半角と同じように読む', () => {
	assert.equal(
		kanaGridDecode('２５０４２３９５１３３１０３').output,
		'ごくろうさん',
	);
	assert.equal(kanaGridDecode('５４　２５ ／ １２ ５３').output, 'ねこ いぬ');
	assert.equal(kanaGridDecode('6１05').output, 'ぱ');
	// 数字以外の文字（長音・読点）はこれまでどおりそのまま残す
	assert.equal(kanaGridDecode('１１ー１２、').output, 'あーい、');
	const result = kanaGridDecode('８２　１');
	assert.equal(result.output, '??');
	assert.deepEqual(result.unknownCodes, ['82', '1']);
});

test('全角の受け付けは文字 → 数字の出力を変えない', () => {
	assert.equal(
		numberEncode('がっこう ぱん', 'kana').output,
		'6゛-18-10-3 26゜-46',
	);
	assert.equal(kanaGridEncode('ごくろうさん').output, '25 04 23 95 13 31 03');
	// 全角数字は文字 → 数字では対象外のまま（除外して知らせる）
	assert.deepEqual(numberEncode('A１', 'latin').unsupportedChars, ['１']);
});
