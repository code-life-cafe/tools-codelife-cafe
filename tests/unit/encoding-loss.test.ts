// 実行方法: npm run test:unit
// 単体実行: node --test tests/unit/encoding-loss.test.ts
//
// #1106: 変換先の文字コードで表せない文字を、保存の前に見つける。出力名と行数。
// #1105: CSVエディタの保存の文字コードとファイル名。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePreview } from '../../src/lib/csv/preview.ts';
import {
	convertEncoding,
	convertedFileName,
	inspectConversion,
} from '../../src/lib/encoding/convert.ts';
import {
	encodeText,
	findUnrepresentableChars,
} from '../../src/lib/encoding/encode.ts';
import { countLines } from '../../src/lib/encoding/lineEndings.ts';
import {
	decodeCsvBytes,
	decodeCsvFile,
	editedFileName,
} from '../../src/lib/tools/csv-editor.ts';

function toBuffer(str: string): ArrayBuffer {
	return new TextEncoder().encode(str).buffer as ArrayBuffer;
}

// ============================================================
// findUnrepresentableChars（#1106）
// ============================================================

test('findUnrepresentableChars: Shift_JIS で表せない絵文字・サロゲートペア・ダッシュ・ハングル・簡体字・欧文を数える', () => {
	const report = findUnrepresentableChars(
		'😀,𠮷野家,é,한글,简体字,—,ｱｲｳ',
		'SJIS',
		10,
	);
	assert.deepEqual(
		report.samples.map((s) => [s.char, s.codePoint, s.count, s.line]),
		[
			['😀', 'U+1F600', 1, 1],
			['𠮷', 'U+20BB7', 1, 1],
			['é', 'U+00E9', 1, 1],
			['한', 'U+D55C', 1, 1],
			['글', 'U+AE00', 1, 1],
			['简', 'U+7B80', 1, 1],
			['—', 'U+2014', 1, 1],
		],
	);
	assert.equal(report.count, 7);
	assert.equal(report.kinds, 7);
	// 見つけた文字は、実際に変換すると「?」になる
	for (const sample of report.samples)
		assert.deepEqual(encodeText(sample.char, 'SJIS'), [0x3f], sample.char);
});

test('findUnrepresentableChars: 表せる文字だけなら 0（日本語・機種依存文字・半角カナ・もとからの「?」）', () => {
	for (const text of [
		'名前,金額\n山田太郎,1000\n',
		'髙橋,山﨑,①,㈱,Ⅲ,ｱｲｳ',
		// 見た目の近い全角の文字に置き換わるが、「?」にはならない
		'〜,～,−,－,―,‖,∥,¢,£,¬',
		'本当?,はい？',
		'',
		'plain ascii only',
	]) {
		assert.deepEqual(
			findUnrepresentableChars(text, 'SJIS'),
			{ count: 0, kinds: 0, samples: [] },
			text,
		);
		assert.equal(findUnrepresentableChars(text, 'EUCJP').count, 0, text);
	}
});

test('findUnrepresentableChars: 同じ文字は回数をまとめ、最初の行を返す（LF・CRLF・CR）', () => {
	for (const eol of ['\n', '\r\n', '\r']) {
		const report = findUnrepresentableChars(
			['名前,備考', '山田,ありがとう😀', '𠮷田,Café—한😀', '😀'].join(eol),
			'SJIS',
		);
		assert.equal(report.count, 7, JSON.stringify(eol));
		assert.equal(report.kinds, 5);
		assert.deepEqual(
			report.samples.map((s) => [s.char, s.count, s.line]),
			[
				['😀', 3, 2],
				['𠮷', 1, 3],
				['é', 1, 3],
				['—', 1, 3],
				['한', 1, 3],
			],
			JSON.stringify(eol),
		);
	}
});

test('findUnrepresentableChars: 例は maxSamples 種類まで。数と種類は全部を数える', () => {
	const report = findUnrepresentableChars('😀😁😂🤣😃😄😅', 'SJIS', 3);
	assert.equal(report.count, 7);
	assert.equal(report.kinds, 7);
	assert.deepEqual(
		report.samples.map((s) => s.char),
		['😀', '😁', '😂'],
	);
});

test('findUnrepresentableChars: 文字コードごとに判定する（é は EUC-JP なら表せる。UTF-8 は何でも表せる）', () => {
	assert.equal(findUnrepresentableChars('Café', 'SJIS').count, 1);
	assert.equal(findUnrepresentableChars('Café', 'EUCJP').count, 0);
	assert.equal(findUnrepresentableChars('😀한—', 'EUCJP').count, 3);
	for (const encoding of ['UTF8', 'UTF16', 'UTF16LE', 'UTF16BE'] as const)
		assert.equal(findUnrepresentableChars('😀한—é', encoding).count, 0);
});

test('findUnrepresentableChars: 片方だけのサロゲートも表せない文字として数える', () => {
	const report = findUnrepresentableChars('a\ud83db', 'SJIS');
	assert.equal(report.count, 1);
	assert.equal(report.samples[0].codePoint, 'U+D83D');
});

test('findUnrepresentableChars: 5MB の入力でも1秒以内に終わる', () => {
	const text = '山田太郎,ありがとう😀,Café\n'.repeat(250_000);
	const start = performance.now();
	const report = findUnrepresentableChars(text, 'SJIS');
	assert.equal(report.count, 500_000);
	assert.ok(performance.now() - start < 3000);
});

test('inspectConversion: 変換の結果と同じ数の「?」を、保存の前に知らせる', async () => {
	const source = '名前,備考\r\n山田太郎,ありがとう😀\r\n𠮷田,Café—한글\r\n';
	const options = {
		outputEncoding: 'SJIS',
		lineEnding: 'CRLF',
		addBom: false,
	} as const;
	const report = inspectConversion(toBuffer(source), 'UTF8', options);
	assert.equal(report.count, 6);
	assert.deepEqual(
		report.samples.map((s) => [s.char, s.line]),
		[
			['😀', 2],
			['𠮷', 3],
			['é', 3],
			['—', 3],
			['한', 3],
		],
	);
	// 続けた場合のファイルは、これまでどおり「?」になる（知らせた数と同じ）
	const result = convertEncoding(toBuffer(source), 'UTF8', options, 'a.csv');
	const text = new TextDecoder('shift-jis').decode(
		await result.blob.arrayBuffer(),
	);
	assert.equal(text, '名前,備考\r\n山田太郎,ありがとう?\r\n?田,Caf????\r\n');
	assert.equal(text.split('?').length - 1, report.count);
});

test('inspectConversion: BOM つきの UTF-8・Shift_JIS の入力・UTF-8 への出力では、知らせない', () => {
	const sjis = new Uint8Array(encodeText('名前,金額\n山田,100\n', 'SJIS'));
	assert.equal(
		inspectConversion(sjis.buffer as ArrayBuffer, 'SJIS', {
			outputEncoding: 'EUCJP',
			lineEnding: 'LF',
			addBom: false,
		}).count,
		0,
	);
	const withBom = new Uint8Array([
		0xef,
		0xbb,
		0xbf,
		...new TextEncoder().encode('山田,😀'),
	]);
	// BOM（U+FEFF）そのものを、表せない文字として数えない
	assert.deepEqual(
		inspectConversion(withBom.buffer as ArrayBuffer, 'UTF8', {
			outputEncoding: 'SJIS',
			lineEnding: 'LF',
			addBom: false,
		}).samples.map((s) => s.char),
		['😀'],
	);
	assert.equal(
		inspectConversion(withBom.buffer as ArrayBuffer, 'UTF8', {
			outputEncoding: 'UTF8',
			lineEnding: 'LF',
			addBom: true,
		}).count,
		0,
	);
});

// ============================================================
// 出力のファイル名と行数（#1106 への追記）
// ============================================================

test('convertedFileName: .tsv と .txt は拡張子を保ち、ほかは .csv', () => {
	const cases: [string, string][] = [
		['data.csv', 'data_converted.csv'],
		['data3.tsv', 'data3_converted.tsv'],
		['memo.txt', 'memo_converted.txt'],
		['DATA.TSV', 'DATA_converted.TSV'],
		['archive.tar.csv', 'archive.tar_converted.csv'],
		['noext', 'noext_converted.csv'],
		['売上.2026.txt', '売上.2026_converted.txt'],
	];
	for (const [input, expected] of cases)
		assert.equal(convertedFileName(input), expected);
	assert.equal(
		convertEncoding(
			toBuffer('a\tb'),
			'UTF8',
			{ outputEncoding: 'UTF8', lineEnding: 'LF', addBom: false },
			'data3.tsv',
		).fileName,
		'data3_converted.tsv',
	);
});

test('countLines: 最後の改行のあとの空の行は数えない', () => {
	const cases: [string, number][] = [
		['a\nb\nc', 3],
		['a\nb\nc\n', 3],
		['a\r\nb\r\nc\r\n', 3],
		['a\rb\rc\r', 3],
		['a', 1],
		['a\n', 1],
		['', 1],
		['\n', 1],
		// 最後の空の行が2つ以上あれば、1つだけ除く
		['a\n\n', 2],
	];
	for (const [input, expected] of cases)
		assert.equal(countLines(input), expected, JSON.stringify(input));
	assert.equal(parsePreview('a,b\nc,d\ne,f\n', 10).totalRowEstimate, 3);
	assert.equal(parsePreview('a,b\nc,d\ne,f', 10).totalRowEstimate, 3);
	assert.equal(
		convertEncoding(
			toBuffer('a\nb\nc\n'),
			'UTF8',
			{ outputEncoding: 'UTF8', lineEnding: 'CRLF', addBom: false },
			'x.csv',
		).lineCount,
		3,
	);
});

// ============================================================
// CSVエディタの保存の文字コードとファイル名（#1105）
// ============================================================

test('decodeCsvFile: 保存の文字コードは、読み込んだファイルに合わせる', () => {
	const utf8 = new TextEncoder().encode('名前,金額\n山田,100\n');
	const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
	const sjis = new Uint8Array(encodeText('名前,金額\n山田,100\n', 'SJIS'));
	const utf16le = new Uint8Array([0xff, 0xfe, 0x42, 0x30, 0x2c, 0x00]);
	const utf16be = new Uint8Array([0xfe, 0xff, 0x30, 0x42, 0x00, 0x2c]);
	assert.deepEqual(decodeCsvFile(utf8), {
		text: '名前,金額\n山田,100\n',
		saveEncoding: 'utf8',
	});
	assert.deepEqual(decodeCsvFile(bom), {
		text: '名前,金額\n山田,100\n',
		saveEncoding: 'utf8-bom',
	});
	assert.deepEqual(decodeCsvFile(sjis), {
		text: '名前,金額\n山田,100\n',
		saveEncoding: 'sjis',
	});
	assert.deepEqual(decodeCsvFile(utf16le), {
		text: 'あ,',
		saveEncoding: 'utf8-bom',
	});
	assert.deepEqual(decodeCsvFile(utf16be), {
		text: 'あ,',
		saveEncoding: 'utf8-bom',
	});
	// 手で選んだとき
	assert.equal(decodeCsvFile(sjis, 'shift-jis')?.saveEncoding, 'sjis');
	assert.equal(decodeCsvFile(bom, 'utf-8')?.saveEncoding, 'utf8-bom');
	assert.equal(decodeCsvFile(utf8, 'utf-8')?.saveEncoding, 'utf8');
	// どちらでも読めないバイト列は null。decodeCsvBytes はこれまでどおり
	const broken = new Uint8Array([0xff, 0xff, 0xff]);
	assert.equal(decodeCsvFile(broken), null);
	assert.equal(decodeCsvBytes(broken), null);
	assert.equal(decodeCsvBytes(sjis), '名前,金額\n山田,100\n');
	assert.throws(() => decodeCsvFile(sjis, 'utf-8'), /読み込めません/);
});

test('decodeCsvFile で読んだ Shift_JIS は、encodeText で同じバイト列に戻る', () => {
	const text = '名前,備考\r\n髙橋,①㈱Ⅲ～－ｱｲｳ\r\n山﨑,表示・能力\\~\r\n';
	const sjis = new Uint8Array(encodeText(text, 'SJIS'));
	const decoded = decodeCsvFile(sjis);
	assert.equal(decoded?.text, text);
	assert.deepEqual(encodeText(decoded?.text ?? '', 'SJIS'), [...sjis]);
	assert.equal(findUnrepresentableChars(text, 'SJIS').count, 0);
});

test('ブラウザが Shift_JIS として読める2バイト文字は、外字を除いて、保存しても同じ文字に戻る', () => {
	const decoder = new TextDecoder('shift-jis', { fatal: true });
	let checked = 0;
	const failures: string[] = [];
	for (let lead = 0x81; lead <= 0xfc; lead++) {
		if (lead >= 0xa0 && lead <= 0xdf) continue;
		// 0xF0〜0xF9 は外字（私用領域）。表せない文字として知らせる
		const userDefined = lead >= 0xf0 && lead <= 0xf9;
		for (let trail = 0x40; trail <= 0xfc; trail++) {
			let char: string;
			try {
				char = decoder.decode(new Uint8Array([lead, trail]));
			} catch {
				continue;
			}
			checked++;
			const lossy = findUnrepresentableChars(char, 'SJIS').count > 0;
			if (userDefined) {
				if (!lossy)
					failures.push(`外字 ${lead.toString(16)}${trail.toString(16)}`);
				continue;
			}
			const back = decoder.decode(new Uint8Array(encodeText(char, 'SJIS')));
			if (lossy || back !== char)
				failures.push(`${lead.toString(16)}${trail.toString(16)} ${char}`);
		}
	}
	assert.equal(checked, 9604);
	assert.deepEqual(failures, []);
});

test('editedFileName: 元の名前に _edited を付け、拡張子は区切り文字に合わせる', () => {
	const cases: [string | null, string, string][] = [
		[null, ',', 'edited.csv'],
		[null, '\t', 'edited.tsv'],
		['', ',', 'edited.csv'],
		['売上.csv', ',', '売上_edited.csv'],
		['data.tsv', '\t', 'data_edited.tsv'],
		['data.csv', '\t', 'data_edited.tsv'],
		['book.xlsx', ',', 'book_edited.csv'],
		['archive.2026.csv', ';', 'archive.2026_edited.csv'],
		['noext', ',', 'noext_edited.csv'],
		['.hidden', ',', '.hidden_edited.csv'],
	];
	for (const [name, delimiter, expected] of cases)
		assert.equal(editedFileName(name, delimiter), expected);
});
