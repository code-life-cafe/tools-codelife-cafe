import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import {
	cellRefToCoords,
	excelSerialToDate,
	isDecompressionStreamSupported,
	MAX_ENTRY_DECOMPRESSED_BYTES,
	MAX_TOTAL_DECOMPRESSED_BYTES,
	parseXlsx,
	parseXmlString,
	stripPhoneticRuns,
} from '../../src/lib/tools/xlsx-reader.ts';

/** テスト用の最小ZIP（deflate、CRCは検証されないため0）を組み立てる */
function buildZip(files: { name: string; data: Uint8Array }[]): ArrayBuffer {
	const encoder = new TextEncoder();
	const locals: Uint8Array[] = [];
	const centrals: Uint8Array[] = [];
	let offset = 0;
	for (const file of files) {
		const name = encoder.encode(file.name);
		const comp = deflateRawSync(file.data);
		const local = new Uint8Array(30 + name.length + comp.length);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(4, 20, true);
		lv.setUint16(8, 8, true);
		lv.setUint32(18, comp.length, true);
		lv.setUint32(22, file.data.length, true);
		lv.setUint16(26, name.length, true);
		local.set(name, 30);
		local.set(comp, 30 + name.length);

		const central = new Uint8Array(46 + name.length);
		const cv = new DataView(central.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(4, 20, true);
		cv.setUint16(6, 20, true);
		cv.setUint16(10, 8, true);
		cv.setUint32(20, comp.length, true);
		cv.setUint32(24, file.data.length, true);
		cv.setUint16(28, name.length, true);
		cv.setUint32(42, offset, true);
		central.set(name, 46);

		locals.push(local);
		centrals.push(central);
		offset += local.length;
	}
	const cdSize = centrals.reduce((sum, c) => sum + c.length, 0);
	const eocd = new Uint8Array(22);
	const ev = new DataView(eocd.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, files.length, true);
	ev.setUint16(10, files.length, true);
	ev.setUint32(12, cdSize, true);
	ev.setUint32(16, offset, true);

	const out = new Uint8Array(offset + cdSize + 22);
	let pos = 0;
	for (const part of [...locals, ...centrals, eocd]) {
		out.set(part, pos);
		pos += part.length;
	}
	return out.buffer;
}

/** 指定セル参照だけを持つ1シートのブックを作る */
function buildWorkbook(
	cellRefs: string[],
	extra: { name: string; data: Uint8Array }[] = [],
): ArrayBuffer {
	const encoder = new TextEncoder();
	const cells = cellRefs.map((r) => `<c r="${r}"><v>1</v></c>`).join('');
	return buildZip([
		{
			name: 'xl/workbook.xml',
			data: encoder.encode(
				'<workbook><sheets><sheet name="Sheet1" sheetId="1"/></sheets></workbook>',
			),
		},
		{
			name: 'xl/worksheets/sheet1.xml',
			data: encoder.encode(
				`<worksheet><sheetData><row>${cells}</row></sheetData></worksheet>`,
			),
		},
		...extra,
	]);
}

function buildFormattedWorkbook(
	formatCode: string,
	numFmtId = 164,
): ArrayBuffer {
	const encoder = new TextEncoder();
	const escaped = formatCode
		.replace(/&/g, '&amp;')
		.replace(/"/g, '&quot;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
	return buildWorkbook(
		[],
		[
			{
				name: 'xl/styles.xml',
				data: encoder.encode(
					`<styleSheet><numFmts><numFmt numFmtId="${numFmtId}" formatCode="${escaped}"/></numFmts><cellXfs><xf numFmtId="${numFmtId}"/></cellXfs></styleSheet>`,
				),
			},
			{
				name: 'xl/worksheets/sheet1.xml',
				data: encoder.encode(
					'<worksheet><sheetData><row><c r="A1" s="0"><v>100</v></c></row></sheetData></worksheet>',
				),
			},
		],
	);
}

for (const format of [
	'0 "USD"',
	'0.00;[Red]-0.00',
	'0 \\d',
	'0_d',
	'0*m',
	'[Color10]0',
	'[$USD-409]0',
	'[>=100]0;[Red]0',
	'0 "年月日"',
]) {
	test(`parseXlsx - 数値書式 ${format} の100を日付に変えない（#618）`, async () => {
		const result = await parseXlsx(buildFormattedWorkbook(format));
		assert.deepEqual(result.sheets[0].rows, [['100']]);
	});
}

for (const format of [
	'yyyy-mm-dd',
	'yyyy"年"m"月"d"日"',
	'[Red]yyyy/mm/dd',
	'[h]:mm:ss',
	'[mm]',
	'[ss]',
	'hh:mm:ss',
	'[$-409]m/d/yy',
]) {
	test(`parseXlsx - 実際の日付・時刻書式 ${format} の変換を維持する`, async () => {
		const result = await parseXlsx(buildFormattedWorkbook(format));
		assert.deepEqual(result.sheets[0].rows, [['1900-04-09']]);
	});
}

test('parseXlsx - 組込み日付書式14の変換を維持する', async () => {
	assert.deepEqual(
		(await parseXlsx(buildFormattedWorkbook('', 14))).sheets[0].rows,
		[['1900-04-09']],
	);
});

test('isDecompressionStreamSupported - 環境チェック', () => {
	const supported = isDecompressionStreamSupported();
	assert.equal(typeof supported, 'boolean');
});

test('excelSerialToDate - 日付シリアル値変換 (1900日付系)', () => {
	const d1 = excelSerialToDate(1, false);
	assert.equal(d1.getUTCFullYear(), 1900);
	assert.equal(d1.getUTCMonth(), 0);
	assert.equal(d1.getUTCDate(), 1);

	const d2 = excelSerialToDate(46201, false);
	assert.equal(d2.getUTCFullYear(), 2026);
	assert.equal(d2.getUTCMonth(), 5);
	assert.equal(d2.getUTCDate(), 28);
});

test('excelSerialToDate - 日付シリアル値変換 (1904日付系)', () => {
	const d1 = excelSerialToDate(0, true);
	assert.equal(d1.getUTCFullYear(), 1904);
	assert.equal(d1.getUTCMonth(), 0);
	assert.equal(d1.getUTCDate(), 1);
});

test('cellRefToCoords - 座標変換', () => {
	assert.deepEqual(cellRefToCoords('A1'), { row: 0, col: 0 });
	assert.deepEqual(cellRefToCoords('B3'), { row: 2, col: 1 });
	assert.deepEqual(cellRefToCoords('Z10'), { row: 9, col: 25 });
	assert.deepEqual(cellRefToCoords('AA1'), { row: 0, col: 26 });
});

test('parseXmlString - XML解析ヘルパーおよびinlineStr / cellXfs構造', () => {
	const xml = `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><r><t>山</t></r><r><t>田</t></r></is></c></row></sheetData></worksheet>`;
	const doc = parseXmlString(xml);
	assert.ok(doc);
	const cNode = doc.querySelector('c');
	assert.ok(cNode);
	const tNodes = cNode.querySelectorAll('t');
	const text = tNodes.map((t) => t.textContent).join('');
	assert.equal(text, '山田');
});

test('parseXmlString - 特殊文字を含む属性やセレクタでも安全に解析できる (escapeRegExp)', () => {
	const xml = `<worksheet><custom[tag] attr(1)="value[test]">hello</custom[tag]></worksheet>`;
	const doc = parseXmlString(xml);
	assert.ok(doc);
	const node = doc.querySelector('custom[tag]');
	assert.ok(node, 'custom[tag] が見つかること');
	assert.equal(node.getAttribute('attr(1)'), 'value[test]');
});

test('parseXmlString - 数値書式の引用符・文字参照を一度だけ復元する', () => {
	for (const quote of ['&quot;', '&#34;', '&#x22;']) {
		const doc = parseXmlString(`<numFmt formatCode="0 ${quote}USD${quote}"/>`);
		assert.equal(doc.getAttribute('formatCode'), '0 "USD"');
	}
	const doc = parseXmlString('<numFmt formatCode="0 &quot;&amp;quot;&quot;"/>');
	assert.equal(doc.getAttribute('formatCode'), '0 "&quot;"');
});

test('parseXlsx - 最小ブックを解析できる（テスト用ZIPの健全性確認）', async () => {
	const result = await parseXlsx(buildWorkbook(['A1', 'B2']));
	assert.equal(result.sheets.length, 1);
	assert.deepEqual(result.sheets[0].rows, [
		['1', ''],
		['', '1'],
	]);
});

test('parseXlsx - 行数上限: 100,000行目は許可し100,001行目は拒否する', async () => {
	const ok = await parseXlsx(buildWorkbook(['A100000']));
	assert.equal(ok.sheets[0].rows.length, 100_000);
	await assert.rejects(
		parseXlsx(buildWorkbook(['A100001'])),
		/最大100,000行・1,000列/,
	);
});

test('parseXlsx - 列数上限: 1,000列目(ALL)は許可し1,001列目(ALM)は拒否する', async () => {
	const ok = await parseXlsx(buildWorkbook(['ALL1']));
	assert.equal(ok.sheets[0].rows[0].length, 1_000);
	await assert.rejects(
		parseXlsx(buildWorkbook(['ALM1'])),
		/最大100,000行・1,000列/,
	);
});

test('parseXlsx - 総セル数上限: 2,000,000セルは許可し超過は拒否する', async () => {
	// ALL2000 → 2,000行 × 1,000列 = 2,000,000セル
	const ok = await parseXlsx(buildWorkbook(['A1', 'ALL2000']));
	assert.equal(ok.sheets[0].rows.length, 2_000);
	await assert.rejects(
		parseXlsx(buildWorkbook(['A1', 'ALL2001'])),
		/最大2,000,000セル/,
	);
});

test('parseXlsx - 展開後1エントリ上限: 20MBちょうどは許可し超過は拒否する', async () => {
	const ok = await parseXlsx(
		buildWorkbook(
			['A1'],
			[
				{
					name: 'xl/media/image1.bin',
					data: new Uint8Array(MAX_ENTRY_DECOMPRESSED_BYTES),
				},
			],
		),
	);
	assert.equal(ok.sheets.length, 1);
	await assert.rejects(
		parseXlsx(
			buildWorkbook(
				['A1'],
				[
					{
						name: 'xl/media/image1.bin',
						data: new Uint8Array(MAX_ENTRY_DECOMPRESSED_BYTES + 1),
					},
				],
			),
		),
		/展開後サイズが安全上限を超えています/,
	);
});

test('parseXlsx - 展開後合計上限: 合計60MB超過は拒否する', async () => {
	const chunk = MAX_TOTAL_DECOMPRESSED_BYTES / 4;
	const extra = [1, 2, 3, 4].map((n) => ({
		name: `xl/media/image${n}.bin`,
		data: new Uint8Array(chunk),
	}));
	// 1エントリ15MBは単体上限内だが、ブック本体と合わせて60MBを超える
	await assert.rejects(
		parseXlsx(buildWorkbook(['A1'], extra)),
		/展開後サイズが安全上限を超えています/,
	);
});

test('parseXlsx - 展開対象外のエントリは上限を超えていても展開しない', async () => {
	const result = await parseXlsx(
		buildWorkbook(
			['A1'],
			[
				{
					name: 'docProps/huge.bin',
					data: new Uint8Array(MAX_ENTRY_DECOMPRESSED_BYTES + 1),
				},
			],
		),
	);
	assert.deepEqual(result.sheets[0].rows, [['1']]);
});

// ---------------------------------------------------------------------------
// #1103: ふりがな・日本語の組み込み日付書式・時刻だけのセル
// ---------------------------------------------------------------------------

/** 共有文字列・書式・セルのXMLを指定して1シートのブックを作る */
function buildJapaneseWorkbook(parts: {
	sharedStrings?: string;
	cellXfs?: string;
	numFmts?: string;
	cells: string;
}): ArrayBuffer {
	const encoder = new TextEncoder();
	const files = [
		{
			name: 'xl/workbook.xml',
			data: encoder.encode(
				'<workbook><sheets><sheet name="Sheet1" sheetId="1"/></sheets></workbook>',
			),
		},
		{
			name: 'xl/worksheets/sheet1.xml',
			data: encoder.encode(
				`<worksheet><sheetData><row>${parts.cells}</row></sheetData></worksheet>`,
			),
		},
	];
	if (parts.sharedStrings !== undefined) {
		files.push({
			name: 'xl/sharedStrings.xml',
			data: encoder.encode(`<sst>${parts.sharedStrings}</sst>`),
		});
	}
	if (parts.cellXfs !== undefined) {
		files.push({
			name: 'xl/styles.xml',
			data: encoder.encode(
				`<styleSheet>${parts.numFmts ? `<numFmts>${parts.numFmts}</numFmts>` : ''}<cellXfs>${parts.cellXfs}</cellXfs></styleSheet>`,
			),
		});
	}
	return buildZip(files);
}

test('parseXlsx - ふりがなつきの共有文字列は本文だけを読む（#1103）', async () => {
	const result = await parseXlsx(
		buildJapaneseWorkbook({
			sharedStrings: [
				// ふりがなが1つ
				'<si><t>氏名</t><rPh sb="0" eb="2"><t>シメイ</t></rPh><phoneticPr fontId="1"/></si>',
				// ふりがなが複数
				'<si><t>山田太郎</t><rPh sb="0" eb="2"><t>ヤマダ</t></rPh><rPh sb="2" eb="4"><t>タロウ</t></rPh><phoneticPr fontId="1"/></si>',
				// 装飾つきの r と rPh の両方
				'<si><r><t>東京</t></r><r><rPr><b/><rFont val="游ゴシック"/></rPr><t xml:space="preserve">都 港区</t></r><rPh sb="0" eb="3"><t>トウキョウト</t></rPh><rPh sb="4" eb="6"><t>ミナトク</t></rPh><phoneticPr fontId="1"/></si>',
				// ふりがななし
				'<si><t>ABC</t></si>',
			].join(''),
			cells:
				'<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c>',
		}),
	);
	assert.deepEqual(result.sheets[0].rows, [
		['氏名', '山田太郎', '東京都 港区', 'ABC'],
	]);
});

test('parseXlsx - ふりがなつきのインライン文字列は本文だけを読む（#1103）', async () => {
	const result = await parseXlsx(
		buildJapaneseWorkbook({
			cells:
				'<c r="A1" t="inlineStr"><is><t>佐藤</t><rPh sb="0" eb="2"><t>サトウ</t></rPh><phoneticPr fontId="1"/></is></c><c r="B1" t="inlineStr"><is><r><t>花</t></r><r><t>子</t></r><rPh sb="0" eb="2"><t>ハナコ</t></rPh></is></c>',
		}),
	);
	assert.deepEqual(result.sheets[0].rows, [['佐藤', '花子']]);
});

test('stripPhoneticRuns - rPh だけを取り除き、ほかの要素と本文は変えない（#1103）', () => {
	assert.equal(stripPhoneticRuns('<si><t>a</t></si>'), '<si><t>a</t></si>');
	assert.equal(
		stripPhoneticRuns(
			'<si><t>a</t><rPh sb="0" eb="1"><t>x</t></rPh><rPh sb="1" eb="2"/><phoneticPr fontId="1"/></si><si><r><rPr><b/></rPr><t>b</t></r></si>',
		),
		'<si><t>a</t><phoneticPr fontId="1"/></si><si><r><rPr><b/></rPr><t>b</t></r></si>',
	);
	// rPhで始まる別の名前の要素と、閉じていない rPh は消さない
	assert.equal(
		stripPhoneticRuns('<rPhx><t>a</t></rPhx><rPh><t>b</t>'),
		'<rPhx><t>a</t></rPhx><rPh><t>b</t>',
	);
});

test('stripPhoneticRuns - 閉じていない rPh が大量に並んでも時間が2乗にならない（#1103）', () => {
	const xml = '<rPh>'.repeat(400_000);
	const start = performance.now();
	assert.equal(stripPhoneticRuns(xml), xml);
	assert.ok(performance.now() - start < 2000);
});

const JAPANESE_DATE_FORMAT_IDS = [
	27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58,
];

test('parseXlsx - 日本語環境の組み込み日付書式 27〜36・50〜58 は、14 と同じ形の日付になる（#1103）', async () => {
	const ids = [14, ...JAPANESE_DATE_FORMAT_IDS];
	const result = await parseXlsx(
		buildJapaneseWorkbook({
			cellXfs: ids.map((id) => `<xf numFmtId="${id}"/>`).join(''),
			cells: ids
				.map(
					(_, i) =>
						`<c r="${String.fromCharCode(65 + i)}1" s="${i}"><v>46384</v></c>`,
				)
				.join(''),
		}),
	);
	assert.deepEqual(
		result.sheets[0].rows,
		[ids.map(() => '2026-12-28')],
		`書式番号: ${ids.join(',')}`,
	);
});

test('parseXlsx - 時刻だけの書式で1日未満の値は、時刻だけになる（#1103）', async () => {
	// 18〜21・45〜47 と、日本語環境の 32・33（h"時"mm"分" など）、独自の時刻書式
	const builtIn = [18, 19, 20, 21, 32, 33, 45, 46, 47];
	const custom = ['h:mm', 'hh:mm:ss', 'h"時"mm"分"', '[h]:mm:ss', 'h:mm AM/PM'];
	const xfs = [
		...builtIn.map((id) => `<xf numFmtId="${id}"/>`),
		...custom.map((_, i) => `<xf numFmtId="${164 + i}"/>`),
	];
	const result = await parseXlsx(
		buildJapaneseWorkbook({
			numFmts: custom
				.map(
					(code, i) =>
						`<numFmt numFmtId="${164 + i}" formatCode="${code.replace(/"/g, '&quot;')}"/>`,
				)
				.join(''),
			cellXfs: xfs.join(''),
			cells: xfs
				.map(
					(_, i) =>
						`<c r="${String.fromCharCode(65 + i)}1" s="${i}"><v>0.375</v></c>`,
				)
				.join(''),
		}),
	);
	assert.deepEqual(result.sheets[0].rows, [xfs.map(() => '09:00:00')]);
});

test('parseXlsx - 日本語環境の時刻の書式 32・33 でも、値が1日以上なら日付を落とさない（#1103）', async () => {
	const result = await parseXlsx(
		buildJapaneseWorkbook({
			cellXfs: '<xf numFmtId="32"/><xf numFmtId="33"/>',
			cells:
				'<c r="A1" s="0"><v>46384</v></c><c r="B1" s="1"><v>46384.375</v></c>',
		}),
	);
	assert.deepEqual(result.sheets[0].rows, [
		['2026-12-28', '2026-12-28 09:00:00'],
	]);
});

test('parseXlsx - 時刻だけの書式の境界値（0・秒つき・23:59:59）（#1103）', async () => {
	const result = await parseXlsx(
		buildJapaneseWorkbook({
			cellXfs: '<xf numFmtId="21"/>',
			cells:
				'<c r="A1" s="0"><v>0</v></c><c r="B1" s="0"><v>0.52431712962963</v></c><c r="C1" s="0"><v>0.999988425925926</v></c><c r="D1" s="0"><v>0.999999</v></c>',
		}),
	);
	// 最後の 0.999999（23:59:59.9）は、秒に丸めると翌日の 0 時になる
	assert.deepEqual(result.sheets[0].rows, [
		['00:00:00', '12:35:01', '23:59:59', '00:00:00'],
	]);
});

test('parseXlsx - 日付と時刻の両方を持つ書式・1日以上の値は、これまでどおり日付つきで出す（#1103）', async () => {
	const result = await parseXlsx(
		buildJapaneseWorkbook({
			numFmts: '<numFmt numFmtId="164" formatCode="yyyy/m/d h:mm"/>',
			cellXfs:
				'<xf numFmtId="22"/><xf numFmtId="164"/><xf numFmtId="20"/><xf numFmtId="0"/>',
			cells:
				// 22（m/d/yy h:mm）と独自の日時書式は、1日未満でも日付つき
				'<c r="A1" s="0"><v>46384.375</v></c><c r="B1" s="1"><v>0.375</v></c>' +
				// 時刻だけの書式でも、値が1日以上なら日付を落とさない
				'<c r="C1" s="2"><v>46384.375</v></c>' +
				// 日付でも時刻でもない書式の小数はそのまま
				'<c r="D1" s="3"><v>0.375</v></c>',
		}),
	);
	assert.deepEqual(result.sheets[0].rows, [
		[
			'2026-12-28 09:00:00',
			'1899-12-31 09:00:00',
			'2026-12-28 09:00:00',
			'0.375',
		],
	]);
});
