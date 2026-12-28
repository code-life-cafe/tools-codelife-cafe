import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	addBusinessDaysMcpTool,
	countBusinessDaysMcpTool,
} from '../../src/lib/tools/business-days.mcp.ts';
import {
	addBusinessDays,
	countBusinessDays,
	MAX_CUSTOM_HOLIDAYS_LENGTH,
	MAX_OFFSET,
	parseDate,
} from '../../src/lib/tools/business-days.ts';
import {
	caseConverterMcpTool,
	slugMcpTool,
} from '../../src/lib/tools/case-converter.mcp.ts';
import {
	CASE_FORMATS,
	convertCase,
	slugify,
} from '../../src/lib/tools/case-converter.ts';
import { jsonDiffMcpTool } from '../../src/lib/tools/json-diff.mcp.ts';
import {
	compareJsonTexts,
	formatDiffAsText,
} from '../../src/lib/tools/json-diff.ts';
import { jsonToTypesMcpTool } from '../../src/lib/tools/json-to-types.mcp.ts';
import {
	convertJsonToTypes,
	MAX_ROOT_NAME_LENGTH,
	OUTPUT_FORMATS,
} from '../../src/lib/tools/json-to-types.ts';
import { kanaConverterMcpTool } from '../../src/lib/tools/kana-converter.mcp.ts';
import {
	convertKana,
	DEFAULT_KANA_SETTINGS,
	KANA_MODES,
} from '../../src/lib/tools/kana-converter.ts';
import { formatSql } from '../../src/lib/tools/sql-format.ts';
import { sqlFormatterMcpTool } from '../../src/lib/tools/sql-formatter.mcp.ts';
import {
	warekiToWesternMcpTool,
	westernToWarekiMcpTool,
} from '../../src/lib/tools/wareki-converter.mcp.ts';
import {
	convertWesternYearToResult,
	formatAgeColumnText,
	formatEraColumnText,
} from '../../src/lib/tools/wareki-converter.ts';
import { xmlFormatterMcpTool } from '../../src/lib/tools/xml-formatter.mcp.ts';
import { runXmlTool, XML_MODES } from '../../src/lib/tools/xml-formatter.ts';
import { generateWebMcpDescriptor } from '../../src/lib/webmcp/descriptor-generator.ts';
import {
	limitOutput,
	MCP_MAX_ERROR_LENGTH,
	MCP_MAX_OUTPUT_BYTES,
	MCP_MAX_TEXT_LENGTH,
} from '../../src/lib/webmcp/text-tool.ts';

// 第1弾（Issue #900）で追加したテキスト入出力系 WebMCP ツールの検証。
// 期待値は人間向けUIが使う純粋関数（src/lib/tools/*.ts）の結果と突き合わせる。

const westernToWareki = generateWebMcpDescriptor(westernToWarekiMcpTool);
const warekiToWestern = generateWebMcpDescriptor(warekiToWesternMcpTool);
const countDays = generateWebMcpDescriptor(countBusinessDaysMcpTool);
const addDays = generateWebMcpDescriptor(addBusinessDaysMcpTool);
const kana = generateWebMcpDescriptor(kanaConverterMcpTool);
const caseTool = generateWebMcpDescriptor(caseConverterMcpTool);
const slug = generateWebMcpDescriptor(slugMcpTool);
const jsonDiff = generateWebMcpDescriptor(jsonDiffMcpTool);
const jsonToTypes = generateWebMcpDescriptor(jsonToTypesMcpTool);
const xml = generateWebMcpDescriptor(xmlFormatterMcpTool);
const sql = generateWebMcpDescriptor(sqlFormatterMcpTool);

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

function schemaProps(tool: { inputSchema: Record<string, unknown> }) {
	return tool.inputSchema.properties as Record<string, Record<string, unknown>>;
}

const REF = '2026-12-17';

// --- 和暦 ---

test('和暦: 西暦→和暦は改元年の候補・干支・年齢を画面と同じ結果で返す', async () => {
	const value = await ok(westernToWareki, { year: 2019, referenceDate: REF });
	const expected = convertWesternYearToResult(2019, REF);
	assert.equal(value.westernYear, 2019);
	assert.equal(value.wareki, formatEraColumnText(expected));
	assert.equal(value.wareki, '平成31年 / 令和元年');
	assert.equal(value.zodiac, '亥');
	assert.equal(value.age, formatAgeColumnText(expected));
	assert.equal(value.referenceDate, REF);
	assert.deepEqual(value.notices, expected.notices);
	assert.deepEqual(value.eraCandidates, [
		{ eraName: '平成', eraYear: 31, label: '平成31年' },
		{ eraName: '令和', eraYear: 1, label: '令和元年' },
	]);
});

test('和暦: 月日を指定すると改元日で元号を1つに確定し、満年齢を返す', async () => {
	const before = await ok(westernToWareki, {
		year: 2019,
		month: 4,
		day: 30,
		referenceDate: REF,
	});
	assert.equal(before.wareki, '平成31年');
	assert.equal(before.age, '7歳');
	const after = await ok(westernToWareki, {
		year: 2019,
		month: 5,
		day: 1,
		referenceDate: REF,
	});
	assert.equal(after.wareki, '令和元年');
});

test('和暦: 基準日を省略すると端末の今日を使う', async () => {
	const value = await ok(westernToWareki, { year: 2000 });
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, '0');
	const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
	// 日付が変わる瞬間をまたいだ場合に備え、前日も許容する
	const yesterdayDate = new Date(now.getTime() - 86_400_000);
	const yesterday = `${yesterdayDate.getFullYear()}-${pad(yesterdayDate.getMonth() + 1)}-${pad(yesterdayDate.getDate())}`;
	assert.ok([today, yesterday].includes(value.referenceDate as string));
});

test('和暦: 和暦→西暦は略記・元年・漢数字を解釈する', async () => {
	assert.equal(
		(await ok(warekiToWestern, { wareki: '令和6年', referenceDate: REF }))
			.westernYear,
		2024,
	);
	assert.equal(
		(await ok(warekiToWestern, { wareki: '平成元年', referenceDate: REF }))
			.westernYear,
		1989,
	);
	assert.equal(
		(await ok(warekiToWestern, { wareki: 'S60', referenceDate: REF }))
			.westernYear,
		1985,
	);
	assert.equal(
		(await ok(warekiToWestern, { wareki: '昭和六十年', referenceDate: REF }))
			.westernYear,
		1985,
	);
});

test('和暦: 不正な入力は結果を返さずエラーにする', async () => {
	assert.match(
		await fails(westernToWareki, { year: 2019, month: 2, day: 30 }),
		/存在しない日付/,
	);
	assert.match(
		await fails(westernToWareki, { year: 2019, referenceDate: '2026-02-30' }),
		/referenceDate/,
	);
	assert.match(
		await fails(westernToWareki, { year: 2019, referenceDate: '2026/12/17' }),
		/referenceDate/,
	);
	assert.match(await fails(westernToWareki, { year: 0 }), /year/);
	// 対応する最古の元号（弘化、1844年）より前は「対応元号なし」を成功として返さない
	assert.match(await fails(westernToWareki, { year: 1843 }), /year/);
	assert.equal(
		(await ok(westernToWareki, { year: 1844, referenceDate: REF })).wareki,
		formatEraColumnText(convertWesternYearToResult(1844, REF)),
	);
	assert.equal(schemaProps(westernToWareki).year.minimum, 1844);
	assert.match(await fails(westernToWareki, { year: 10000 }), /year/);
	assert.match(await fails(westernToWareki, { year: 2019.5 }), /integer/);
	assert.match(
		await fails(westernToWareki, { year: 2019, month: 13 }),
		/month/,
	);
	assert.match(await fails(westernToWareki, {}), /year/);
	assert.match(await fails(warekiToWestern, { wareki: 'あ' }), /元号/);
	assert.match(await fails(warekiToWestern, { wareki: '平成32年' }), /平成/);
	// 令和の期間ではない日付との組み合わせ
	assert.match(
		await fails(warekiToWestern, { wareki: '令和元年', month: 4, day: 30 }),
		/一致しません/,
	);
	assert.match(
		await fails(warekiToWestern, { wareki: '令'.repeat(51) }),
		/wareki/,
	);
});

// --- 営業日 ---

test('営業日: 営業日数は画面と同じ規則（開始日を含めない・祝日を除く）で数える', async () => {
	const value = await ok(countDays, {
		start: '2026-12-25',
		end: '2027-01-08',
	});
	const expected = countBusinessDays(
		parseDate('2026-12-25') as number,
		parseDate('2027-01-08') as number,
		{
			closedWeekdays: [0, 6],
			excludeHolidays: true,
			excludeYearEnd: false,
			customDays: new Set(),
		},
		false,
	);
	assert.ok(expected.ok);
	assert.equal(value.businessDays, expected.businessDays);
	assert.equal(value.businessDays, 9);
	assert.equal(value.from, '2026-12-26');
	assert.equal(value.to, '2027-01-08');
	assert.equal(value.calendarDays, 14);
	assert.equal(value.closedWeekdayDays, 4);
	assert.deepEqual(value.otherClosedDays, [
		{ date: '2027-01-01', label: '元日' },
	]);
});

test('営業日: 定休日・年末年始・独自の休業日・開始日を含める指定が反映される', async () => {
	const value = await ok(countDays, {
		start: '2026-12-25',
		end: '2027-01-08',
		includeStart: true,
		excludeYearEnd: true,
		closedWeekdays: ' 6, 0 ,0',
		customHolidays: '2027-01-04\n2027/1/5、2027年1月6日',
	});
	assert.equal(value.from, '2026-12-25');
	assert.equal(value.businessDays, 4);
	const labels = (value.otherClosedDays as { label: string }[]).map(
		(d) => d.label,
	);
	assert.equal(labels.filter((l) => l === '年末年始').length, 3);
	assert.equal(labels.filter((l) => l === '独自の休業日').length, 3);

	// 定休日なし・祝日も営業: 暦日数と一致する
	const everyDay = await ok(countDays, {
		start: '2027-01-01',
		end: '2027-01-10',
		closedWeekdays: '',
		excludeHolidays: false,
	});
	assert.equal(everyDay.businessDays, 9);
	assert.equal(everyDay.calendarDays, 9);
});

test('営業日: N営業日後は年末年始と祝日を飛ばし、負の値は前へ進む', async () => {
	const value = await ok(addDays, {
		start: '2026-12-28',
		offset: 5,
		excludeYearEnd: true,
	});
	const expected = addBusinessDays(parseDate('2026-12-28') as number, 5, {
		closedWeekdays: [0, 6],
		excludeHolidays: true,
		excludeYearEnd: true,
		customDays: new Set(),
	});
	assert.ok(expected.ok);
	assert.equal(value.date, '2027-01-08');
	assert.equal(value.weekday, '金');
	assert.equal(value.startIsClosed, false);
	assert.equal((value.skipped as unknown[]).length, expected.skipped.length);
	assert.deepEqual((value.skipped as { date: string }[])[0], {
		date: '2026-12-29',
		label: '年末年始',
	});

	const back = await ok(addDays, { start: '2027-01-04', offset: -1 });
	assert.equal(back.date, '2026-12-31');

	// 0営業日後: 起算日が休みなら次の営業日
	const zero = await ok(addDays, { start: '2027-01-01', offset: 0 });
	assert.equal(zero.date, '2027-01-04');
	assert.equal(zero.startIsClosed, true);
});

test('営業日: 上限の境界と不正な入力', async () => {
	await ok(addDays, { start: '2040-01-06', offset: MAX_OFFSET });
	await ok(addDays, { start: '2040-01-06', offset: -MAX_OFFSET });
	assert.match(
		await fails(addDays, { start: '2040-01-06', offset: MAX_OFFSET + 1 }),
		/offset/,
	);
	assert.match(
		await fails(addDays, { start: '2040-01-06', offset: -MAX_OFFSET - 1 }),
		/offset/,
	);
	assert.match(
		await fails(addDays, { start: '2040-01-06', offset: 1.5 }),
		/integer/,
	);
	assert.match(
		await fails(addDays, { start: '2026/2/30', offset: 1 }),
		/start/,
	);
	assert.match(
		await fails(countDays, { start: '2026-12-25', end: 'tomorrow' }),
		/end/,
	);
	// 対応範囲外（2007〜2099年）
	assert.match(
		await fails(countDays, { start: '2006-12-31', end: '2007-01-10' }),
		/2007年/,
	);
	assert.match(
		await fails(addDays, { start: '2099-12-30', offset: 5 }),
		/対応範囲/,
	);
	for (const closedWeekdays of ['7', '0,,6', 'a', '0;6', '-1', '06']) {
		assert.match(
			await fails(countDays, {
				start: '2026-12-25',
				end: '2027-01-08',
				closedWeekdays,
			}),
			/closedWeekdays/,
		);
	}
	assert.match(
		await fails(countDays, {
			start: '2026-12-25',
			end: '2027-01-08',
			closedWeekdays: '0,1,2,3,4,5,6',
		}),
		/すべての曜日/,
	);
	// 読めない休業日は無視せずエラーにする。入力内容そのものはエラー文に含めない
	const error = await fails(countDays, {
		start: '2026-12-25',
		end: '2027-01-08',
		customHolidays: '2027-01-04\nsecret-token',
	});
	assert.match(error, /customHolidays/);
	assert.ok(!error.includes('secret-token'));
	const longHolidays = '2027-01-04\n'.repeat(1000);
	assert.ok(longHolidays.length > MAX_CUSTOM_HOLIDAYS_LENGTH);
	assert.match(
		await fails(countDays, {
			start: '2026-12-25',
			end: '2027-01-08',
			customHolidays: longHolidays,
		}),
		/customHolidays/,
	);
});

// --- かな ---

test('かな: 5つのモードが画面と同じ結果を返し、省略した設定は既定値になる', async () => {
	const text = 'とうきょうタワー ｶﾞｷﾞ toukyou';
	for (const mode of KANA_MODES) {
		const value = await ok(kana, { text, mode });
		assert.equal(
			value.result,
			convertKana(text, { ...DEFAULT_KANA_SETTINGS, mode }),
			mode,
		);
	}
	assert.equal(
		(
			await ok(kana, {
				text: 'ラーメン',
				mode: 'kana-to-romaji',
				longVowel: 'macron',
				upperCase: true,
			})
		).result,
		'RĀMEN',
	);
	assert.equal(
		(await ok(kana, { text: 'しち', mode: 'kana-to-romaji', system: 'kunrei' }))
			.result,
		'siti',
	);
	assert.equal(
		(await ok(kana, { text: 'ｶﾞｷﾞ', mode: 'kata-to-hira', halfWidth: false }))
			.result,
		'ｶﾞｷﾞ',
	);
	assert.deepEqual(schemaProps(kana).mode.enum, [...KANA_MODES]);
});

test('かな: 列挙外・型違い・必須漏れはエラーにする', async () => {
	assert.match(await fails(kana, { text: 'あ', mode: 'hira' }), /mode/);
	assert.match(await fails(kana, { text: 'あ' }), /mode/);
	assert.match(await fails(kana, { mode: 'hira-to-kata' }), /text/);
	assert.match(
		await fails(kana, { text: 'あ', mode: 'kana-to-romaji', upperCase: 'yes' }),
		/upperCase/,
	);
	assert.match(
		await fails(kana, { text: 'あ', mode: 'kana-to-romaji', system: 'nihon' }),
		/system/,
	);
});

// --- ケース変換・slug ---

test('ケース変換: すべての形式が画面と同じ結果を返す', async () => {
	const text = 'user profile id\n\nXMLHttpRequest';
	for (const format of CASE_FORMATS) {
		assert.equal(
			(await ok(caseTool, { text, format })).result,
			convertCase(text, format),
			format,
		);
	}
	assert.equal(
		(await ok(caseTool, { text, format: 'snake' })).result,
		'user_profile_id\n\nxml_http_request',
	);
	assert.deepEqual(schemaProps(caseTool).format.enum, [...CASE_FORMATS]);
	assert.match(await fails(caseTool, { text, format: 'sponge' }), /format/);
	assert.match(await fails(caseTool, { text }), /format/);
});

test('slug: 区切り文字とASCII限定の指定が反映される', async () => {
	const text = 'Café の Menu 2026!';
	assert.equal(
		(await ok(slug, { text })).result,
		slugify(text, { separator: '-', asciiOnly: false }),
	);
	assert.equal((await ok(slug, { text })).result, 'cafe-の-menu-2026');
	assert.equal(
		(await ok(slug, { text, separator: '_', asciiOnly: true })).result,
		'cafe_menu_2026',
	);
	assert.match(await fails(slug, { text, separator: '.' }), /separator/);
	assert.match(await fails(slug, { text, asciiOnly: 1 }), /asciiOnly/);
});

// --- JSON diff ---

test('JSON diff: 追加・削除・変更を数え、画面のコピー用テキストと同じ差分を返す', async () => {
	const before = '{"a":1,"b":[1,2],"d":"x"}';
	const after = '{"b":[2,1],"a":1,"c":null,"d":"y"}';
	const value = await ok(jsonDiff, { before, after });
	const expected = compareJsonTexts(before, after, { ignoreArrayOrder: false });
	assert.equal(expected.status, 'ok');
	if (expected.status !== 'ok') return;
	assert.equal(value.diff, formatDiffAsText(expected.entries));
	assert.equal(value.identical, false);
	assert.equal(value.added, expected.counts.added);
	assert.equal(value.removed, expected.counts.removed);
	assert.equal(value.changed, expected.counts.changed);
	assert.equal(value.added, 1);
	assert.equal(value.changed, 3);
	assert.equal(value.truncated, false);

	const unordered = await ok(jsonDiff, {
		before,
		after,
		ignoreArrayOrder: true,
	});
	assert.equal(unordered.changed, 1);
	assert.equal(unordered.diff, '~ $.d: "x" → "y"\n+ $.c: null');
});

test('JSON diff: キーの順序と空白だけの違いは差分なしになる', async () => {
	const value = await ok(jsonDiff, {
		before: '{"a":1,"b":{"c":[1]}}',
		after: '{ "b": { "c": [1] }, "a": 1 }',
	});
	assert.deepEqual(value, {
		identical: true,
		added: 0,
		removed: 0,
		changed: 0,
		diff: '',
		truncated: false,
	});
});

test('JSON diff: 構文エラーと空の入力は、どちら側かを示してエラーにする', async () => {
	assert.match(
		await fails(jsonDiff, { before: '{"a":1}', after: '{' }),
		/^after: JSONの構文エラー/,
	);
	assert.match(
		await fails(jsonDiff, { before: '', after: '{}' }),
		/^before: JSONを入力してください/,
	);
	assert.match(await fails(jsonDiff, { before: '{}' }), /after/);
	assert.match(
		await fails(jsonDiff, { before: '{}', after: '{}', ignoreArrayOrder: 'x' }),
		/ignoreArrayOrder/,
	);
});

// --- JSON→型定義 ---

test('JSON→型定義: 3形式が画面と同じコードを返し、既定は TypeScript・Root', async () => {
	const json = '{"id":1,"tags":["a"],"owner":{"name":"x"}}';
	for (const format of OUTPUT_FORMATS) {
		const expected = convertJsonToTypes(json, format, 'user');
		assert.equal(expected.status, 'ok');
		if (expected.status !== 'ok') return;
		assert.equal(
			(await ok(jsonToTypes, { json, format, rootName: 'user' })).code,
			expected.code,
			format,
		);
	}
	const fallback = convertJsonToTypes(json, 'typescript');
	assert.equal(fallback.status, 'ok');
	if (fallback.status !== 'ok') return;
	const value = await ok(jsonToTypes, { json });
	assert.equal(value.code, fallback.code);
	assert.match(value.code as string, /Root/);
	assert.deepEqual(schemaProps(jsonToTypes).format.enum, [...OUTPUT_FORMATS]);
});

test('JSON→型定義: 空・構文エラー・列挙外・長すぎる型名はエラーにする', async () => {
	assert.match(await fails(jsonToTypes, { json: '  ' }), /JSONを入力/);
	assert.match(await fails(jsonToTypes, { json: '{' }), /構文エラー/);
	assert.match(
		await fails(jsonToTypes, { json: '{}', format: 'go' }),
		/format/,
	);
	await ok(jsonToTypes, {
		json: '{}',
		rootName: 'A'.repeat(MAX_ROOT_NAME_LENGTH),
	});
	assert.match(
		await fails(jsonToTypes, {
			json: '{}',
			rootName: 'A'.repeat(MAX_ROOT_NAME_LENGTH + 1),
		}),
		/rootName/,
	);
});

// --- XML ---

test('XML: 4つのモードが画面と同じ結果を返し、既定は2スペースの整形', async () => {
	const source = '<a><b x="1">t</b><c/></a>';
	for (const mode of XML_MODES) {
		const text = mode === 'json-to-xml' ? '{"a":{"b":"t"}}' : source;
		const expected = runXmlTool(text, { mode, indent: '4' });
		assert.ok(expected.ok);
		assert.equal(
			(await ok(xml, { text, mode, indent: '4' })).output,
			expected.output,
			mode,
		);
	}
	assert.equal(
		(await ok(xml, { text: source })).output,
		'<a>\n  <b x="1">t</b>\n  <c/>\n</a>',
	);
	assert.deepEqual(schemaProps(xml).mode.enum, [...XML_MODES]);
});

test('XML: 構文エラー・不正なJSON・列挙外はエラーにする', async () => {
	assert.match(await fails(xml, { text: '<a>' }), /XMLの構文エラー/);
	assert.match(
		await fails(xml, { text: '{', mode: 'json-to-xml' }),
		/JSONの構文エラー/,
	);
	assert.match(await fails(xml, { text: '<a/>', indent: '3' }), /indent/);
	assert.match(await fails(xml, { text: '<a/>', indent: 2 }), /indent/);
	assert.match(await fails(xml, { text: '<a/>', mode: 'pretty' }), /mode/);
});

// --- SQL ---

test('SQL: 整形・大文字化・圧縮が画面と同じ結果を返す', async () => {
	const source = 'select a,b from t where x=1 -- note\n and y=2';
	const base = {
		dialect: 'sql',
		indent: '2spaces',
		uppercase: false,
		compress: false,
	} as const;
	assert.equal(
		(await ok(sql, { sql: source })).output,
		formatSql(source, base).output,
	);
	assert.equal(
		(await ok(sql, { sql: source, uppercase: true, indent: 'tabs' })).output,
		formatSql(source, { ...base, uppercase: true, indent: 'tabs' }).output,
	);
	assert.equal(
		(await ok(sql, { sql: source, compress: true, dialect: 'mysql' })).output,
		formatSql(source, { ...base, compress: true, dialect: 'mysql' }).output,
	);
	assert.equal(
		(await ok(sql, { sql: 'select a,b from t', uppercase: true })).output,
		'SELECT\n  a,\n  b\nFROM\n  t',
	);
	assert.equal(
		(await ok(sql, { sql: 'select a, -- c\n b from t', compress: true }))
			.output,
		'select a, b from t',
	);
});

test('SQL: 構文エラーは短い説明だけを返し、列挙外はエラーにする', async () => {
	const error = await fails(sql, { sql: 'select (' });
	assert.match(error, /^SQLの構文エラー:/);
	// ライブラリのメッセージ（文法の展開で数万文字）をそのまま返さない
	assert.ok(error.length < 300, `長すぎるエラー: ${error.length}文字`);
	assert.ok(!error.includes('\n'));
	assert.match(
		await fails(sql, { sql: 'select 1', dialect: 'sqlite' }),
		/dialect/,
	);
	assert.match(
		await fails(sql, { sql: 'select 1', indent: '8spaces' }),
		/indent/,
	);
	assert.match(
		await fails(sql, { sql: 'select 1', compress: 'yes' }),
		/compress/,
	);
});

// --- 共通 ---

test('共通: テキスト入力は100,000文字ちょうどまで受け付け、1文字超えるとエラーにする', async () => {
	const atLimit = 'a'.repeat(MCP_MAX_TEXT_LENGTH);
	const overLimit = `${atLimit}a`;
	// サロゲートペアは1文字として数える（JSON Schema の maxLength と同じ）
	const emojiAtLimit = '😀'.repeat(MCP_MAX_TEXT_LENGTH);
	const cases: [Descriptor, string, Record<string, unknown>][] = [
		[kana, 'text', { mode: 'hira-to-kata' }],
		[caseTool, 'text', { format: 'upper' }],
		[slug, 'text', {}],
	];
	for (const [tool, key, rest] of cases) {
		await ok(tool, { ...rest, [key]: atLimit });
		await ok(tool, { ...rest, [key]: emojiAtLimit });
		assert.match(
			await fails(tool, { ...rest, [key]: overLimit }),
			/上限を超えています/,
		);
	}
	const jsonAtLimit = `"${'a'.repeat(MCP_MAX_TEXT_LENGTH - 2)}"`;
	const jsonOverLimit = `"${'a'.repeat(MCP_MAX_TEXT_LENGTH - 1)}"`;
	await ok(jsonDiff, { before: jsonAtLimit, after: jsonAtLimit });
	assert.match(
		await fails(jsonDiff, { before: jsonAtLimit, after: jsonOverLimit }),
		/"after"/,
	);
	await ok(jsonToTypes, { json: jsonAtLimit });
	assert.match(await fails(jsonToTypes, { json: jsonOverLimit }), /"json"/);
	const xmlAtLimit = `<a>${'b'.repeat(MCP_MAX_TEXT_LENGTH - 7)}</a>`;
	await ok(xml, { text: xmlAtLimit });
	assert.match(await fails(xml, { text: `${xmlAtLimit} ` }), /"text"/);
	const sqlAtLimit = `select '${'a'.repeat(MCP_MAX_TEXT_LENGTH - 9)}'`;
	assert.equal(sqlAtLimit.length, MCP_MAX_TEXT_LENGTH);
	await ok(sql, { sql: sqlAtLimit, compress: true });
	assert.match(
		await fails(sql, { sql: `${sqlAtLimit} `, compress: true }),
		/"sql"/,
	);
});

test('共通: 追加したツールはすべて読み取り専用で、文字列入力に上限を宣言している', () => {
	const tools = [
		westernToWareki,
		warekiToWestern,
		countDays,
		addDays,
		kana,
		caseTool,
		slug,
		jsonDiff,
		jsonToTypes,
		xml,
		sql,
	];
	for (const tool of tools) {
		assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
		assert.match(tool.description, /no data is sent externally/, tool.name);
		for (const [key, prop] of Object.entries(schemaProps(tool))) {
			if (prop.type === 'string' && !prop.enum) {
				assert.equal(
					typeof prop.maxLength,
					'number',
					`${tool.name}.${key} に maxLength がない`,
				);
			}
		}
	}
});

test('共通: オブジェクト以外の入力はエラーにする', async () => {
	for (const tool of [westernToWareki, countDays, kana, jsonDiff, sql]) {
		assert.match(await fails(tool, 'text'), /Input must be an object/);
	}
});

// --- 独立レビュー round 1 の指摘に対する回帰テスト ---

test('営業日: 日付は順不同で、早い方から数える（同じ日は includeStart がなければ0）', async () => {
	const forward = await ok(countDays, {
		start: '2026-12-25',
		end: '2027-01-08',
	});
	const swapped = await ok(countDays, {
		start: '2027-01-08',
		end: '2026-12-25',
	});
	assert.deepEqual(swapped, forward);
	assert.equal(swapped.from, '2026-12-26');
	const sameDay = await ok(countDays, {
		start: '2026-12-17',
		end: '2026-12-17',
	});
	assert.equal(sameDay.businessDays, 0);
	assert.equal(sameDay.calendarDays, 0);
	const sameDayIncluded = await ok(countDays, {
		start: '2026-12-17',
		end: '2026-12-17',
		includeStart: true,
	});
	assert.equal(sameDayIncluded.businessDays, 1);
	assert.match(countDays.description, /either order/);
});

test('XML・SQL: 空の入力は空の結果を成功として返さずエラーにする', async () => {
	assert.match(await fails(xml, { text: '' }), /XMLを入力/);
	assert.match(await fails(xml, { text: ' \n' }), /XMLを入力/);
	assert.match(
		await fails(xml, { text: '', mode: 'json-to-xml' }),
		/JSONを入力/,
	);
	assert.match(await fails(sql, { sql: '' }), /SQLを入力/);
	assert.match(await fails(sql, { sql: ' \n', compress: true }), /SQLを入力/);
});

test('SQL: 圧縮は構文を検査せず、解析できないSQLは大文字にせず圧縮する（説明どおり）', async () => {
	const broken = await ok(sql, {
		sql: 'select (  a',
		compress: true,
		uppercase: true,
	});
	assert.equal(broken.output, 'select ( a');
	assert.match(sql.description, /compressing does not check the syntax/);
});

test('XML: 構文エラーの文は、長い要素名を含んでも300文字までに切り詰める', async () => {
	const error = await fails(xml, { text: `<${'a'.repeat(50_000)}>` });
	assert.match(error, /^XMLの構文エラー/);
	assert.equal(Array.from(error).length, MCP_MAX_ERROR_LENGTH + 1);
	assert.ok(error.endsWith('…'));
	const jsonError = await fails(xml, {
		text: JSON.stringify({ [`1${'k'.repeat(50_000)}`]: 1 }),
		mode: 'json-to-xml',
	});
	assert.ok(Array.from(jsonError).length <= MCP_MAX_ERROR_LENGTH + 1);
	// 短いエラーはそのまま返す
	assert.equal(
		await fails(xml, { text: '<a>' }),
		'XMLの構文エラー: タグ <a> が閉じられていません（1行目 4文字目）',
	);
});

test('出力上限: 深い入れ子で結果が1MiBを超える入力は、省略せずエラーにする', async () => {
	// 199段の入れ子の最深部に空要素を並べると、インデントで出力が入力の約200倍になる
	const wide = (count: number) =>
		`${'<a>'.repeat(199)}${'<b/>'.repeat(count)}${'</a>'.repeat(199)}`;
	assert.match(
		await fails(xml, { text: wide(24_000), indent: '4' }),
		/上限1MiB/,
	);
	// 同じ形でも結果が上限内なら返す
	const small = await ok(xml, { text: wide(1_000), indent: '4' });
	assert.ok(
		new TextEncoder().encode(JSON.stringify(small)).byteLength <=
			MCP_MAX_OUTPUT_BYTES,
	);

	// 長いキーの深い入れ子では、差分1件ごとに長いパスが付く
	const nest = (leaf: string) => {
		let text = leaf;
		for (let i = 0; i < 190; i++) text = `{"${'k'.repeat(100)}":${text}}`;
		return text;
	};
	const numbers = (offset: number) =>
		`[${Array.from({ length: 6000 }, (_, i) => i + offset).join(',')}]`;
	assert.match(
		await fails(jsonDiff, {
			before: nest(numbers(0)),
			after: nest(numbers(1)),
		}),
		/上限1MiB/,
	);
	const fewDiffs = await ok(jsonDiff, {
		before: nest('[1,2,3]'),
		after: nest('[1,2,4]'),
	});
	assert.equal(fewDiffs.changed, 1);
});

test('出力上限: 上限ちょうどは返し、1バイト超えるとエラーにする', () => {
	// {"output":"…"} の外枠は13バイト
	const overhead = JSON.stringify({ output: '' }).length;
	const ascii = (bytes: number) => ({ output: 'a'.repeat(bytes - overhead) });
	assert.equal(
		limitOutput(ascii(MCP_MAX_OUTPUT_BYTES)).output.length,
		MCP_MAX_OUTPUT_BYTES - overhead,
	);
	assert.throws(() => limitOutput(ascii(MCP_MAX_OUTPUT_BYTES + 1)), /上限1MiB/);
	// 文字数ではなくUTF-8のバイト数で数える（「あ」は3バイト、絵文字は4バイト）
	const kanaCount = Math.floor((MCP_MAX_OUTPUT_BYTES - overhead) / 3);
	const rest = (MCP_MAX_OUTPUT_BYTES - overhead) % 3;
	const kanaAtLimit = { output: 'あ'.repeat(kanaCount) + 'a'.repeat(rest) };
	assert.equal(
		new TextEncoder().encode(JSON.stringify(kanaAtLimit)).byteLength,
		MCP_MAX_OUTPUT_BYTES,
	);
	assert.equal(limitOutput(kanaAtLimit), kanaAtLimit);
	assert.throws(
		() => limitOutput({ output: `${kanaAtLimit.output}a` }),
		/上限1MiB/,
	);
	assert.throws(
		() => limitOutput({ output: '😀'.repeat(MCP_MAX_OUTPUT_BYTES / 4) }),
		/上限1MiB/,
	);
});

test('JSON diff: before 側の上限超えもエラーにする', async () => {
	const over = `"${'a'.repeat(MCP_MAX_TEXT_LENGTH - 1)}"`;
	assert.match(await fails(jsonDiff, { before: over, after: '1' }), /"before"/);
});

test('slug: NFKC正規化で結果が1MiBを超える入力はエラーにし、上限内なら返す', async () => {
	// U+FDFA は NFKC で18文字（空白込み）に展開され、入力上限内でも結果が数MBになる
	const ligature = '\uFDFA';
	assert.match(
		await fails(slug, { text: ligature.repeat(100_000) }),
		/上限1MiB/,
	);
	const small = await ok(slug, { text: ligature.repeat(100) });
	assert.equal(typeof small.result, 'string');
	assert.ok((small.result as string).length > 100);
});

test('営業日: 全角の数字で書いた日付と独自の休業日を、画面と同じに読む（#1087）', async () => {
	const half = await ok(countDays, {
		start: '2026-12-25',
		end: '2027-01-08',
		customHolidays: '2027-01-04\n2027-01-05',
	});
	const full = await ok(countDays, {
		start: '２０２６年１２月２５日',
		end: '２０２７／１／８',
		customHolidays: '２０２７年１月４日\n２０２７－０１－０５',
	});
	assert.deepEqual(full, half);
	assert.equal(full.businessDays, 7);
});
