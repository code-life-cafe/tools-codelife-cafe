import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookmarkletMcpTool } from '../../src/lib/tools/bookmarklet.mcp.ts';
import {
	beautifyJs,
	decodeBookmarklet,
	encodeBookmarklet,
} from '../../src/lib/tools/bookmarklet.ts';
import { colorMcpTool } from '../../src/lib/tools/color.mcp.ts';
import { dummyDataMcpTool } from '../../src/lib/tools/dummy-data.mcp.ts';
import { FIELD_LABELS } from '../../src/lib/tools/dummy-data.ts';
import {
	logTimeAnalyzerMcpTool,
	MAX_LISTED_ROWS,
} from '../../src/lib/tools/log-time-analyzer.mcp.ts';
import {
	analyzeLog,
	MAX_LINES,
} from '../../src/lib/tools/log-time-analyzer.ts';
import {
	shuffleLinesMcpTool,
	splitIntoGroupsMcpTool,
} from '../../src/lib/tools/random-sort.mcp.ts';
import { MAX_ITEMS } from '../../src/lib/tools/random-sort.ts';
import { urlParserMcpTool } from '../../src/lib/tools/url-parser.mcp.ts';
import { MAX_PARAMS, MAX_URL_LENGTH } from '../../src/lib/tools/url-parser.ts';
import { generateWebMcpDescriptor } from '../../src/lib/webmcp/descriptor-generator.ts';
import { MCP_MAX_TEXT_LENGTH } from '../../src/lib/webmcp/text-tool.ts';

// 第2弾（Issue #900）で追加した WebMCP ツールの検証。
// 期待値は人間向けUIが使う純粋関数（src/lib/tools/*.ts）の結果と突き合わせる。

const color = generateWebMcpDescriptor(colorMcpTool);
const urlParser = generateWebMcpDescriptor(urlParserMcpTool);
const logTime = generateWebMcpDescriptor(logTimeAnalyzerMcpTool);
const shuffleLines = generateWebMcpDescriptor(shuffleLinesMcpTool);
const splitGroups = generateWebMcpDescriptor(splitIntoGroupsMcpTool);
const bookmarklet = generateWebMcpDescriptor(bookmarkletMcpTool);
const dummyData = generateWebMcpDescriptor(dummyDataMcpTool);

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

// --- カラー ---

test('カラー: HEX・RGB・HSL・CMYK を自動判定して相互変換する', async () => {
	assert.deepEqual(await ok(color, { color: '#0d9488' }), {
		inputFormat: 'hex',
		hex: '#0d9488',
		rgb: 'rgb(13, 148, 136)',
		hsl: 'hsl(174.7, 83.9%, 31.6%)',
		cmyk: 'cmyk(91.2%, 0%, 8.1%, 42%)',
	});
	const fromRgb = await ok(color, { color: 'rgb(13, 148, 136)' });
	assert.equal(fromRgb.inputFormat, 'rgb');
	assert.equal(fromRgb.hex, '#0d9488');
	const fromHsl = await ok(color, { color: 'hsl(0, 100%, 50%)' });
	assert.equal(fromHsl.inputFormat, 'hsl');
	assert.equal(fromHsl.hex, '#ff0000');
	const fromCmyk = await ok(color, { color: 'cmyk(0%, 0%, 0%, 100%)' });
	assert.equal(fromCmyk.inputFormat, 'cmyk');
	assert.equal(fromCmyk.hex, '#000000');
});

test('カラー: 透明度・3桁HEX・#なし・全角を受け付ける', async () => {
	const alpha = await ok(color, { color: 'rgba(13,148,136,0.5)' });
	assert.equal(alpha.hex, '#0d948880');
	assert.equal(alpha.rgb, 'rgba(13, 148, 136, 0.5)');
	assert.equal(alpha.hsl, 'hsla(174.7, 83.9%, 31.6%, 0.5)');
	assert.equal((await ok(color, { color: 'fff' })).hex, '#ffffff');
	assert.equal((await ok(color, { color: '＃ＦＦＦ' })).hex, '#ffffff');
});

test('カラー: 読み取れない指定・範囲外・長すぎる入力はエラーにする', async () => {
	for (const value of [
		// #1087 で CSS の色名（red など）を読めるようにしたので、色名でない語に替えた
		'reds',
		'',
		'#12',
		'rgb(256, 0, 0)',
		'hsl(0, 101%, 0%)',
	]) {
		assert.match(
			await fails(color, { color: value }),
			/色として読み取れません/,
		);
	}
	assert.match(await fails(color, { color: 'f'.repeat(101) }), /"color"/);
	assert.match(await fails(color, { color: 0xffffff }), /string/);
	assert.match(await fails(color, {}), /"color"/);
});

// --- URL解析 ---

test('URL解析: 構成要素とクエリパラメータ（順序・重複・デコード）を返す', async () => {
	const value = await ok(urlParser, {
		url: ' https://example.com:8443/a/b?q=%E6%97%A5%E6%9C%AC&x=1&x=2&plus=a+b&flag#top ',
	});
	assert.equal(value.protocol, 'https:');
	assert.equal(value.host, 'example.com:8443');
	assert.equal(value.hostname, 'example.com');
	assert.equal(value.port, '8443');
	assert.equal(value.pathname, '/a/b');
	assert.equal(value.hash, '#top');
	assert.equal(value.hasCredentials, false);
	assert.deepEqual(value.params, [
		{ key: 'q', value: '日本', decoded: true },
		{ key: 'x', value: '1', decoded: true },
		{ key: 'x', value: '2', decoded: true },
		{ key: 'plus', value: 'a b', decoded: true },
		{ key: 'flag', value: '', decoded: true },
	]);
	assert.deepEqual(value.warnings, []);
});

test('URL解析: 不正なパーセント表記は元の表記のまま返し、認証情報は値を返さず有無だけ知らせる', async () => {
	const value = await ok(urlParser, {
		url: 'https://alice:s3cret-pass@example.com/?bad=%E3%81&ok=1',
	});
	assert.deepEqual(value.params, [
		{ key: 'bad', value: '%E3%81', decoded: false },
		{ key: 'ok', value: '1', decoded: true },
	]);
	assert.equal(value.hasCredentials, true);
	assert.equal((value.warnings as string[]).length, 2);
	assert.ok(!JSON.stringify(value).includes('s3cret-pass'));
	assert.ok(!JSON.stringify(value).includes('alice'));
});

test('URL解析: http(s) 以外・相対URL・空・上限超えはエラーにする', async () => {
	assert.match(await fails(urlParser, { url: 'ftp://example.com' }), /対象外/);
	assert.match(
		await fails(urlParser, { url: 'javascript:alert(1)' }),
		/対象外/,
	);
	assert.match(await fails(urlParser, { url: '/path?a=1' }), /解析できません/);
	assert.match(await fails(urlParser, { url: '  ' }), /URLを入力/);
	const base = 'https://example.com/?';
	const atLimit = `${base}${'a'.repeat(MAX_URL_LENGTH - base.length)}`;
	assert.equal(atLimit.length, MAX_URL_LENGTH);
	await ok(urlParser, { url: atLimit });
	assert.match(await fails(urlParser, { url: `${atLimit}a` }), /"url"/);
	const manyParams = `${base}${Array.from({ length: MAX_PARAMS + 1 }, (_, i) => `k${i}=1`).join('&')}`;
	assert.match(await fails(urlParser, { url: manyParams }), /多すぎます/);
});

// --- ログ時間差 ---

const LOG = [
	'2026-12-17T09:00:00Z start',
	'2026-12-17T09:00:01.500Z a',
	'',
	'broken line',
	'2026-12-17T09:00:01Z back',
	'2026-12-17T09:05:01Z end',
].join('\n');

test('ログ時間差: 長い間隔・逆転・解析できない行を画面と同じ解析結果から返す', async () => {
	const value = await ok(logTime, { text: LOG });
	const expected = analyzeLog(LOG, 'iso');
	assert.ok(expected.ok);
	assert.equal(value.totalLines, expected.value.totalLines);
	assert.equal(value.totalLines, 6);
	assert.equal(value.blankLines, 1);
	assert.equal(value.validCount, 4);
	assert.equal(value.invalidCount, 1);
	assert.deepEqual(value.invalidLines, expected.value.invalidLines);
	assert.equal(value.intervalCount, 3);
	assert.equal(value.zeroCount, 0);
	assert.equal(value.reversedCount, 1);
	assert.deepEqual(value.reversed, [
		{
			fromLine: 2,
			toLine: 5,
			fromTime: '2026-12-17T09:00:01.500Z',
			toTime: '2026-12-17T09:00:01Z',
			diffMs: '-500',
			skippedBetween: true,
		},
	]);
	assert.deepEqual(
		(value.longest as { diffMs: string }[]).map((row) => row.diffMs),
		['300000', '1500'],
	);
	// bigint を含まず、そのままJSONにできる
	assert.doesNotThrow(() => JSON.stringify(value));
});

test('ログ時間差: UNIX秒・UNIXミリ秒の形式を指定できる', async () => {
	const seconds = await ok(logTime, {
		text: '1700000000 a\n1700000060.5 b',
		format: 'unix-s',
	});
	assert.equal((seconds.longest as { diffMs: string }[])[0]?.diffMs, '60500');
	const millis = await ok(logTime, {
		text: '1700000000000 a\n1700000000250 b',
		format: 'unix-ms',
	});
	assert.equal((millis.longest as { diffMs: string }[])[0]?.diffMs, '250');
	assert.match(
		await fails(logTime, { text: LOG, format: 'rfc2822' }),
		/format/,
	);
});

test('ログ時間差: 一覧は100件までに絞り、総数は別に返す', async () => {
	const lines = Array.from({ length: 300 }, (_, i) =>
		i % 2 === 0
			? `2026-12-17T09:00:${String(59 - (i % 60)).padStart(2, '0')}Z x`
			: 'no timestamp',
	).join('\n');
	const value = await ok(logTime, { text: lines });
	assert.equal(value.invalidCount, 150);
	assert.equal((value.invalidLines as unknown[]).length, MAX_LISTED_ROWS);
	assert.ok((value.reversedCount as number) > MAX_LISTED_ROWS);
	assert.equal((value.reversed as unknown[]).length, MAX_LISTED_ROWS);
	assert.ok((value.longest as unknown[]).length <= 10);
});

test('ログ時間差: 行数と文字数の上限', async () => {
	const atLimit = Array.from({ length: MAX_LINES }, () => '1 a').join('\n');
	assert.ok(atLimit.length <= MCP_MAX_TEXT_LENGTH);
	const value = await ok(logTime, { text: atLimit, format: 'unix-s' });
	assert.equal(value.totalLines, MAX_LINES);
	assert.equal(value.zeroCount, MAX_LINES - 1);
	assert.match(
		await fails(logTime, { text: `${atLimit}\n1 a`, format: 'unix-s' }),
		/行数が多すぎます/,
	);
	assert.match(
		await fails(logTime, { text: 'a'.repeat(MCP_MAX_TEXT_LENGTH + 1) }),
		/"text"/,
	);
});

// --- ランダム並べ替え ---

test('並べ替え: 項目を過不足なく返し、空行は除外して数える', async () => {
	const value = await ok(shuffleLines, { text: 'a\nb\n\n  \nc\nb\n' });
	assert.equal(value.itemCount, 4);
	assert.equal(value.skippedEmptyLines, 2);
	assert.deepEqual((value.result as string).split('\n').sort(), [
		'a',
		'b',
		'b',
		'c',
	]);
});

test('並べ替え: 20項目を10回並べ替えて、すべて同じ順序になることはない', async () => {
	const items = Array.from({ length: 20 }, (_, i) => `item${i}`);
	const results = new Set<string>();
	for (let i = 0; i < 10; i++) {
		const value = await ok(shuffleLines, { text: items.join('\n') });
		assert.deepEqual(
			(value.result as string).split('\n').sort(),
			[...items].sort(),
		);
		results.add(value.result as string);
	}
	assert.ok(results.size > 1);
});

test('グループ分け: 全項目を均等に（差は最大1）分ける', async () => {
	const items = Array.from({ length: 11 }, (_, i) => `p${i}`);
	const value = await ok(splitGroups, {
		text: items.join('\n'),
		groupCount: 3,
	});
	const groups = value.groups as string[][];
	assert.deepEqual(
		groups.map((g) => g.length),
		[4, 4, 3],
	);
	assert.deepEqual(groups.flat().sort(), [...items].sort());
	assert.match(value.result as string, /^グループ1（4件）\n/);
	assert.equal(value.itemCount, 11);
});

test('並べ替え・グループ分け: 項目なし・グループ数の範囲外・上限超えはエラーにする', async () => {
	assert.match(
		await fails(shuffleLines, { text: '\n \n' }),
		/項目がありません/,
	);
	assert.match(
		await fails(splitGroups, { text: '', groupCount: 1 }),
		/項目がありません/,
	);
	assert.match(
		await fails(splitGroups, { text: 'a\nb', groupCount: 3 }),
		/項目数（2）以下/,
	);
	assert.match(
		await fails(splitGroups, { text: 'a\nb', groupCount: 0 }),
		/groupCount/,
	);
	assert.match(
		await fails(splitGroups, { text: 'a\nb', groupCount: 1.5 }),
		/integer/,
	);
	assert.match(await fails(splitGroups, { text: 'a\nb' }), /groupCount/);
	const atLimit = Array.from({ length: MAX_ITEMS }, () => 'a').join('\n');
	assert.equal(
		(await ok(shuffleLines, { text: atLimit })).itemCount,
		MAX_ITEMS,
	);
	assert.match(
		await fails(shuffleLines, { text: `${atLimit}\na` }),
		/項目が多すぎます/,
	);
	assert.match(
		await fails(shuffleLines, { text: 'a'.repeat(MCP_MAX_TEXT_LENGTH + 1) }),
		/"text"/,
	);
});

// --- ブックマークレット ---

test('ブックマークレット: 自動判定でエンコード・デコードし、画面と同じ結果を返す', async () => {
	const code = 'alert("こんにちは"); // hi';
	const encoded = await ok(bookmarklet, { code });
	const expectedEncode = encodeBookmarklet(code, { iife: true, minify: false });
	assert.ok(expectedEncode.ok);
	assert.deepEqual(encoded, {
		direction: 'encode',
		output: expectedEncode.output,
	});
	assert.match(encoded.output as string, /^javascript:/);

	const decoded = await ok(bookmarklet, { code: encoded.output });
	const expectedDecode = decodeBookmarklet(encoded.output as string, {
		beautify: true,
	});
	assert.ok(expectedDecode.ok);
	assert.deepEqual(decoded, {
		direction: 'decode',
		output: expectedDecode.output,
	});
	assert.match(decoded.output as string, /こんにちは/);
});

test('ブックマークレット: 即時関数・圧縮・方向の指定が反映される', async () => {
	const code = 'var a = 1; // note\nalert(a);';
	const plain = await ok(bookmarklet, { code, iife: false });
	const expectedPlain = encodeBookmarklet(code, { iife: false, minify: false });
	assert.ok(expectedPlain.ok);
	assert.equal(plain.output, expectedPlain.output);
	const minified = await ok(bookmarklet, { code, minify: true });
	const expectedMinified = encodeBookmarklet(code, {
		iife: true,
		minify: true,
	});
	assert.ok(expectedMinified.ok);
	assert.equal(minified.output, expectedMinified.output);
	assert.ok(!decodeURIComponent(minified.output as string).includes('note'));
	// javascript: で始まるコードでも、encode を指定すればエンコードする
	const forced = await ok(bookmarklet, {
		code: 'javascript:alert(1)',
		direction: 'encode',
		iife: false,
	});
	assert.equal(forced.direction, 'encode');
	assert.equal(forced.output, 'javascript:javascript%3Aalert(1)');
});

test('ブックマークレット: 空・不正なURIエンコード・列挙外はエラーにする', async () => {
	assert.match(await fails(bookmarklet, { code: '  ' }), /入力してください/);
	assert.match(
		await fails(bookmarklet, { code: 'javascript:%E0' }),
		/不正なURIエンコード/,
	);
	assert.match(
		await fails(bookmarklet, { code: 'alert(1)', direction: 'both' }),
		/direction/,
	);
	assert.match(
		await fails(bookmarklet, { code: 'a'.repeat(MCP_MAX_TEXT_LENGTH + 1) }),
		/"code"/,
	);
});

// --- ダミーデータ ---

test('ダミーデータ: 指定した項目・件数・形式で生成する', async () => {
	const json = await ok(dummyData, { fields: 'name, email', count: 3 });
	const records = JSON.parse(json.output as string) as Record<
		string,
		unknown
	>[];
	assert.equal(records.length, 3);
	for (const record of records) {
		assert.deepEqual(Object.keys(record), ['name', 'email']);
		assert.match(record.email as string, /@/);
	}
	const csv = await ok(dummyData, {
		fields: 'email,name,email',
		count: 2,
		format: 'csv',
	});
	const csvLines = (csv.output as string).split('\n');
	assert.equal(csvLines[0], 'メールアドレス,氏名');
	assert.equal(csvLines.length, 3);
	const tsv = await ok(dummyData, {
		fields: 'zipcode',
		count: 1,
		format: 'tsv',
	});
	assert.match(tsv.output as string, /^郵便番号\n\d{3}-\d{4}$/);
});

test('ダミーデータ: 省略時は全項目を10件、JSONで返す', async () => {
	const value = await ok(dummyData, {});
	const records = JSON.parse(value.output as string) as Record<
		string,
		unknown
	>[];
	assert.equal(records.length, 10);
	assert.deepEqual(Object.keys(records[0] ?? {}), Object.keys(FIELD_LABELS));
});

test('ダミーデータ: 件数の境界と不正な項目名', async () => {
	const max = await ok(dummyData, { fields: 'number', count: 1000 });
	assert.equal((JSON.parse(max.output as string) as unknown[]).length, 1000);
	assert.match(await fails(dummyData, { count: 1001 }), /count/);
	assert.match(await fails(dummyData, { count: 0 }), /count/);
	assert.match(await fails(dummyData, { count: 2.5 }), /integer/);
	for (const fields of ['ssn', '', 'name,,email', 'name;email', 'Name']) {
		assert.match(await fails(dummyData, { fields }), /"fields"/);
	}
	assert.match(await fails(dummyData, { format: 'xml' }), /format/);
});

// --- 共通 ---

test('共通（第2弾）: すべて読み取り専用で、文字列入力に上限を宣言している', () => {
	const tools = [
		color,
		urlParser,
		logTime,
		shuffleLines,
		splitGroups,
		bookmarklet,
		dummyData,
	];
	for (const tool of tools) {
		assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
		assert.match(tool.description, /no data is sent externally/, tool.name);
		const props = tool.inputSchema.properties as Record<
			string,
			Record<string, unknown>
		>;
		for (const [key, prop] of Object.entries(props)) {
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

test('ブックマークレット: エンコードで結果が1MiBを超える入力は、省略せずエラーにする', async () => {
	// 絵文字1文字は %XX が4つで12文字になる（100,000文字で約1.2MB）
	assert.match(
		await fails(bookmarklet, { code: '😀'.repeat(MCP_MAX_TEXT_LENGTH) }),
		/上限1MiB/,
	);
	// 日本語だけなら9文字ずつで、入力上限いっぱいでも約0.9MBに収まる
	await ok(bookmarklet, { code: 'あ'.repeat(MCP_MAX_TEXT_LENGTH - 20) });
});

test('ブックマークレット: 波括弧が連続するデコードは、整形結果を作りきらずに短時間でエラーにする', async () => {
	// 整形結果は「{ の数」の2乗の長さになる。上限内に収まる数は返し、超える数はエラーにする
	const small = await ok(bookmarklet, {
		code: `javascript:${'{'.repeat(500)}`,
	});
	assert.equal(small.output, beautifyJs('{'.repeat(500)));

	const started = performance.now();
	assert.match(
		await fails(bookmarklet, {
			code: `javascript:${'{'.repeat(MCP_MAX_TEXT_LENGTH - 11)}`,
		}),
		/大きすぎます/,
	);
	assert.match(
		await fails(bookmarklet, { code: `javascript:${'{'.repeat(2000)}` }),
		/大きすぎます/,
	);
	// 修正前は { 600個で30秒以上かかった
	assert.ok(performance.now() - started < 5000);
});

test('ブックマークレット: 上限付近の入力でも、圧縮と整形が入力の長さに比例した時間で終わる', async () => {
	const started = performance.now();
	const spaced = 'a '.repeat(MCP_MAX_TEXT_LENGTH / 2 - 10);
	const minified = await ok(bookmarklet, {
		code: spaced,
		iife: false,
		minify: true,
		direction: 'encode',
	});
	assert.equal(
		minified.output,
		`javascript:${encodeURIComponent(spaced.trim())}`,
	);
	const statements = 'a;}'.repeat(30_000);
	const decoded = await ok(bookmarklet, {
		code: `javascript:${statements}`,
		direction: 'decode',
	});
	assert.equal(decoded.output, 'a;\n}'.repeat(30_000).replace(/}a/g, '}\na'));
	assert.ok(performance.now() - started < 5000);
});

test('URL解析: 長いスキームのエラー文を300文字に切り詰める', async () => {
	const message = await fails(urlParser, {
		url: `${'a'.repeat(MAX_URL_LENGTH - 10)}:x`,
	});
	assert.match(message, /^a+…$/);
	assert.equal(Array.from(message).length, 301);
});

test('convert_color: 空白区切りの書き方と CSS の色名を、画面と同じに読む（#1087）', async () => {
	const modern = await ok(color, { color: 'rgb(255 0 0 / 50%)' });
	assert.equal(modern.inputFormat, 'rgb');
	assert.equal(modern.hex, '#ff000080');
	const named = await ok(color, { color: 'DodgerBlue' });
	assert.equal(named.inputFormat, 'name');
	assert.equal(named.hex, '#1e90ff');
	assert.equal(named.rgb, 'rgb(30, 144, 255)');
	const failed = (await color.run({ color: 'reds' })) as { ok: boolean };
	assert.equal(failed.ok, false);
});
