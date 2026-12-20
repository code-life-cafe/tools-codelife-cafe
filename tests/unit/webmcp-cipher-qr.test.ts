import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caesarCipher } from '../../src/lib/cipher/caesar.ts';
import {
	kanaGridDecode,
	kanaGridEncode,
} from '../../src/lib/cipher/kana-grid.ts';
import { morseDecode, morseEncode } from '../../src/lib/cipher/morse.ts';
import { numberDecode, numberEncode } from '../../src/lib/cipher/number.ts';
import { reverseString } from '../../src/lib/cipher/reverse.ts';
import { rot13 } from '../../src/lib/cipher/rot13.ts';
import { scoredCaesarCandidates } from '../../src/lib/tools/caesar-score.ts';
import {
	convertCipherMcpTool,
	crackCaesarMcpTool,
	MAX_CRACK_CAESAR_LENGTH,
} from '../../src/lib/tools/cipher.mcp.ts';
import {
	MAX_QR_TEXT_LENGTH,
	qrGeneratorMcpTool,
} from '../../src/lib/tools/qr-generator.mcp.ts';
import { generateQRSvg } from '../../src/lib/tools/qr-generator.ts';
import { generateWebMcpDescriptor } from '../../src/lib/webmcp/descriptor-generator.ts';
import {
	MCP_MAX_OUTPUT_BYTES,
	MCP_MAX_TEXT_LENGTH,
} from '../../src/lib/webmcp/text-tool.ts';

// Issue #925: /cipher/ とQRコード生成の WebMCP ツール。
// 画面と同じ純粋関数の結果を返すこと、不正な入力は部分結果なしでエラーになることを確認する。

const convert = generateWebMcpDescriptor(convertCipherMcpTool);
const crack = generateWebMcpDescriptor(crackCaesarMcpTool);
const qr = generateWebMcpDescriptor(qrGeneratorMcpTool);

type Descriptor = { run: (input: unknown) => Promise<unknown> };

async function ok<T = Record<string, unknown>>(
	tool: Descriptor,
	input: unknown,
): Promise<T> {
	const result = (await tool.run(input)) as
		| { ok: true; value: T }
		| { ok: false; error: string };
	assert.ok(result.ok, result.ok ? '' : result.error);
	return result.value;
}

async function fails(tool: Descriptor, input: unknown): Promise<string> {
	const result = (await tool.run(input)) as
		| { ok: true }
		| { ok: false; error: string };
	assert.equal(
		result.ok,
		false,
		`成功してはいけない入力: ${JSON.stringify(input).slice(0, 80)}`,
	);
	return (result as { error: string }).error;
}

type ConvertValue = { output: string; notes: string[] };

test('暗号: 各方式で画面と同じ関数の結果を返す', async () => {
	const kana = 'あいうえお がぎぐ';
	const cases: [Record<string, unknown>, string][] = [
		[
			{ text: kana, method: 'caesar', shift: 3 },
			caesarCipher(kana, { shift: 3, direction: 'encode' }).output,
		],
		[
			{ text: 'Khoor', method: 'caesar', shift: 3, direction: 'decode' },
			'Hello',
		],
		[{ text: 'Hello', method: 'rot13' }, rot13('Hello').output],
		[{ text: 'Hello', method: 'rot13', direction: 'decode' }, 'Uryyb'],
		[{ text: 'あいう', method: 'reverse' }, reverseString('あいう').output],
		[{ text: 'SOS', method: 'morse' }, morseEncode('SOS', 'intl').output],
		[
			{
				text: '-.-.- -..-',
				method: 'morse',
				morseMode: 'wabun',
				direction: 'decode',
			},
			morseDecode('-.-.- -..-', 'wabun').output,
		],
		[
			{ text: 'こんにちは', method: 'kana-grid' },
			kanaGridEncode('こんにちは').output,
		],
		[
			{ text: '15 03', method: 'kana-grid', direction: 'decode' },
			kanaGridDecode('15 03').output,
		],
		[{ text: 'あい', method: 'number' }, numberEncode('あい', 'kana').output],
		[
			{ text: 'abc', method: 'number', charset: 'latin' },
			numberEncode('abc', 'latin').output,
		],
		[
			{
				text: '8-5-12-12-15',
				method: 'number',
				charset: 'latin',
				direction: 'decode',
			},
			numberDecode('8-5-12-12-15', 'latin').output,
		],
	];
	for (const [input, expected] of cases) {
		const value = await ok<ConvertValue>(convert, input);
		assert.equal(value.output, expected, JSON.stringify(input));
	}
	assert.equal(
		(await ok<ConvertValue>(convert, { text: 'SOS', method: 'morse' })).output,
		'... --- ...',
	);
});

test('暗号: 変換できない文字・未定義の符号は画面と同じ日本語の注意を返す', async () => {
	const encoded = await ok<ConvertValue>(convert, {
		text: 'SOS😀',
		method: 'morse',
	});
	assert.equal(encoded.output, '... --- ...');
	assert.equal(encoded.notes.length, 1);
	assert.match(encoded.notes[0], /1件を除外/);

	const decoded = await ok<ConvertValue>(convert, {
		text: '........',
		method: 'morse',
		morseMode: 'wabun',
		direction: 'decode',
	});
	assert.equal(decoded.output, '?');
	assert.match(decoded.notes[0], /morseMode を intl/);
	assert.doesNotMatch(decoded.notes[0], /符号の種類/);

	const clean = await ok<ConvertValue>(convert, {
		text: 'abc',
		method: 'rot13',
	});
	assert.deepEqual(clean.notes, []);
});

test('暗号: シーザーの shift は必須で、かなを含まない入力は25まで', async () => {
	assert.match(
		await fails(convert, { text: 'abc', method: 'caesar' }),
		/shift/,
	);
	assert.match(
		await fails(convert, { text: 'abc', method: 'caesar', shift: 26 }),
		/1〜25/,
	);
	await ok(convert, { text: 'あ', method: 'caesar', shift: 45 });
	await fails(convert, { text: 'あ', method: 'caesar', shift: 46 });
	await fails(convert, { text: 'あ', method: 'caesar', shift: 0 });
	await fails(convert, { text: 'あ', method: 'caesar', shift: 1.5 });
	// シーザー以外では shift を無視する
	await ok(convert, { text: 'abc', method: 'rot13', shift: 30 });
});

test('暗号: 空・空白だけ・未知の方式・上限超えはエラーにし、上限ちょうどは受け付ける', async () => {
	await fails(convert, { text: '', method: 'rot13' });
	await fails(convert, { text: '   ', method: 'rot13' });
	await fails(convert, { text: 'abc', method: 'vigenere' });
	await fails(convert, { text: 'abc', method: 'morse', morseMode: 'x' });
	await fails(convert, {
		text: 'a'.repeat(MCP_MAX_TEXT_LENGTH + 1),
		method: 'rot13',
	});
	await ok(convert, { text: 'a'.repeat(MCP_MAX_TEXT_LENGTH), method: 'rot13' });
});

test('暗号: 上限の長さの入力でも、結果は1MiBに収まるかエラーになり、短時間で返る', async () => {
	const inputs: Record<string, unknown>[] = [
		{ text: 'あ'.repeat(MCP_MAX_TEXT_LENGTH), method: 'caesar', shift: 45 },
		{ text: '0'.repeat(MCP_MAX_TEXT_LENGTH), method: 'morse' },
		{
			text: 'ぱ'.repeat(MCP_MAX_TEXT_LENGTH),
			method: 'morse',
			morseMode: 'wabun',
		},
		{
			text: '.'.repeat(MCP_MAX_TEXT_LENGTH),
			method: 'morse',
			direction: 'decode',
		},
		{
			text: '. '.repeat(MCP_MAX_TEXT_LENGTH / 2),
			method: 'morse',
			direction: 'decode',
		},
		{ text: 'ぱ'.repeat(MCP_MAX_TEXT_LENGTH), method: 'kana-grid' },
		{
			text: '9'.repeat(MCP_MAX_TEXT_LENGTH),
			method: 'kana-grid',
			direction: 'decode',
		},
		{ text: 'ん'.repeat(MCP_MAX_TEXT_LENGTH), method: 'number' },
		{
			text: '1-'.repeat(MCP_MAX_TEXT_LENGTH / 2),
			method: 'number',
			direction: 'decode',
		},
		{ text: '😀'.repeat(MCP_MAX_TEXT_LENGTH / 2), method: 'reverse' },
	];
	for (const input of inputs) {
		const started = performance.now();
		const result = (await convert.run(input)) as
			| { ok: true; value: ConvertValue }
			| { ok: false; error: string };
		const elapsed = performance.now() - started;
		assert.ok(
			elapsed < 3000,
			`${elapsed}ms: ${JSON.stringify(input).slice(0, 60)}`,
		);
		if (result.ok) {
			const bytes = new TextEncoder().encode(
				JSON.stringify(result.value),
			).byteLength;
			assert.ok(bytes <= MCP_MAX_OUTPUT_BYTES);
		} else {
			assert.match(result.error, /1MiB/);
		}
	}
});

type CrackValue = {
	candidates: { shift: number; output: string; score: number }[];
	totalShifts: number;
};

test('総当たり: 点数の高い順に候補を返し、画面と同じ並びになる', async () => {
	const secret = caesarCipher('Hello world, this is a test', {
		shift: 7,
		direction: 'encode',
	}).output;
	const value = await ok<CrackValue>(crack, { text: secret });
	assert.equal(value.totalShifts, 25);
	assert.equal(value.candidates.length, 10);
	assert.equal(value.candidates[0].shift, 7);
	assert.equal(value.candidates[0].output, 'Hello world, this is a test');
	assert.deepEqual(
		value.candidates,
		scoredCaesarCandidates(secret, 'score').slice(0, 10),
	);

	const all = await ok<CrackValue>(crack, { text: 'かきくけこ', limit: 45 });
	assert.equal(all.totalShifts, 45);
	assert.equal(all.candidates.length, 45);
});

test('総当たり: 空・上限超え・limit の範囲外はエラーにし、上限ちょうどは短時間で返る', async () => {
	await fails(crack, { text: '' });
	await fails(crack, { text: 'abc', limit: 0 });
	await fails(crack, { text: 'abc', limit: 46 });
	await fails(crack, { text: 'a'.repeat(MAX_CRACK_CAESAR_LENGTH + 1) });
	for (const text of [
		'あ'.repeat(MAX_CRACK_CAESAR_LENGTH),
		'the '.repeat(MAX_CRACK_CAESAR_LENGTH / 4),
		'a'.repeat(MAX_CRACK_CAESAR_LENGTH),
	]) {
		const started = performance.now();
		const value = await ok<CrackValue>(crack, { text, limit: 45 });
		const elapsed = performance.now() - started;
		assert.ok(elapsed < 3000, `${elapsed}ms`);
		const bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength;
		assert.ok(bytes <= MCP_MAX_OUTPUT_BYTES);
	}
});

test('QRコード: 画面と同じSVGを返し、誤り訂正を変えられる', async () => {
	const value = await ok<{ svg: string }>(qr, {
		text: 'https://tools.codelife.cafe/',
	});
	assert.match(value.svg, /^<svg /);
	assert.equal(
		value.svg,
		await generateQRSvg('https://tools.codelife.cafe/', {
			size: 400,
			errorCorrection: 'M',
			foregroundColor: '#000000',
			backgroundColor: '#FFFFFF',
		}),
	);
	const high = await ok<{ svg: string }>(qr, {
		text: 'https://tools.codelife.cafe/',
		errorCorrection: 'H',
	});
	assert.notEqual(high.svg, value.svg);
	await ok(qr, { text: 'こんにちは、世界' });
});

test('QRコード: 空・入りきらない量・不正な誤り訂正はエラーにし、入力をエラー文に含めない', async () => {
	await fails(qr, { text: '' });
	await fails(qr, { text: '  ' });
	await fails(qr, { text: 'abc', errorCorrection: 'X' });
	await fails(qr, { text: '1'.repeat(MAX_QR_TEXT_LENGTH + 1) });
	const marker = 'QR_MARKER_925';
	const error = await fails(qr, {
		text: marker + 'あ'.repeat(2000),
		errorCorrection: 'H',
	});
	assert.match(error, /入りきりません/);
	assert.ok(!error.includes(marker));
	// 数字だけなら上限ちょうどまで入る
	const started = performance.now();
	await ok(qr, { text: '1'.repeat(MAX_QR_TEXT_LENGTH), errorCorrection: 'L' });
	assert.ok(performance.now() - started < 5000);
});

test('共通: 読み取り専用で、文字列入力に上限を宣言している', () => {
	for (const def of [
		convertCipherMcpTool,
		crackCaesarMcpTool,
		qrGeneratorMcpTool,
	]) {
		assert.equal(def.annotations?.readOnlyHint, true, def.name);
		assert.ok(
			typeof def.params.text.maxLength === 'number',
			`${def.name} text maxLength`,
		);
	}
});
