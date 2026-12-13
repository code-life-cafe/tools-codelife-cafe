import assert from 'node:assert/strict';
import { test } from 'node:test';
import { neutralizeCsvFormula } from '../../src/lib/tools/csv-formula.ts';

test("数式として評価され得る値は先頭に「'」を付ける", () => {
	for (const value of [
		'=HYPERLINK("https://example.com","確認")',
		"+cmd|' /C calc'!A0",
		'-1+SUM(A1:A2)',
		'@SUM(A1)',
		'\t=1+1',
		'\r=1+1',
		'＝1+1',
		'＠SUM(A1)',
		'－１＋SUM（A1）',
		'+1,2',
		'-1!A1',
	]) {
		assert.equal(neutralizeCsvFormula(value), `'${value}`);
	}
});

test('符号付きの数値・電話番号と通常の文字列は変えない', () => {
	for (const value of [
		'',
		'-100',
		'+81 90-1234-5678',
		'＋81 (3) 1234-5678',
		'+81（90）1234-5678',
		'+81 90−1234−5678',
		'+81 90‐1234‐5678',
		'＋８１　９０ー１２３４―５６７８﹣',
		'－１００．５',
		'100-0001',
		'03-1234-5678',
		'東京都',
		'a=1',
	]) {
		assert.equal(neutralizeCsvFormula(value), value);
	}
});
