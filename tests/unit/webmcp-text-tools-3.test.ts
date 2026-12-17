import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePhoneNumber } from '../../src/lib/phone-formatter/parse.ts';
import { phoneFormatterMcpTool } from '../../src/lib/phone-formatter/phone-formatter.mcp.ts';
import { mojibakeMcpTool } from '../../src/lib/tools/mojibake.mcp.ts';
import {
	analyzeMojibake,
	MAX_MOJIBAKE_INPUT_LENGTH,
	MOJIBAKE_REASON_MESSAGES,
} from '../../src/lib/tools/mojibake.ts';
import { zipcodeMcpTool } from '../../src/lib/tools/zipcode.mcp.ts';
import type { ZipRecord } from '../../src/lib/tools/zipcode.ts';
import { generateWebMcpDescriptor } from '../../src/lib/webmcp/descriptor-generator.ts';
import { MCP_MAX_OUTPUT_BYTES } from '../../src/lib/webmcp/text-tool.ts';

// Issue #900 第3弾: 文字化け復元・郵便番号・電話番号の WebMCP ツール。
// 画面と同じ純粋関数の結果を返すこと、不正な入力は部分結果なしでエラーになることを確認する。

const mojibake = generateWebMcpDescriptor(mojibakeMcpTool);
const zipcode = generateWebMcpDescriptor(zipcodeMcpTool);
const phone = generateWebMcpDescriptor(phoneFormatterMcpTool);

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

// --- 文字化け復元 ---

type MojibakeValue = {
	found: boolean;
	candidates: {
		text: string;
		actualEncoding: string;
		shownAsEncoding: string;
		times: number;
		description: string;
		lostCount: number;
	}[];
	notes: string[];
};

test('文字化け: UTF-8 を Shift_JIS として読んだ文を復元し、画面と同じ候補を同じ順で返す', async () => {
	const text = '縺薙ｓ縺ｫ縺｡縺ｯ縲∽ｸ也阜';
	const value = await ok<MojibakeValue>(mojibake, { text });
	assert.equal(value.found, true);
	assert.deepEqual(value.candidates[0], {
		text: 'こんにちは、世界',
		actualEncoding: 'UTF-8',
		shownAsEncoding: 'Shift_JIS',
		times: 1,
		description: 'UTF-8 の文章を Shift_JIS として読み込んだ文字化け',
		lostCount: 0,
	});
	const expected = analyzeMojibake(text);
	assert.deepEqual(
		value.candidates.map((candidate) => candidate.text),
		expected.candidates.map((candidate) => candidate.text),
	);
	assert.deepEqual(value.notes, []);
});

test('文字化け: 一部が欠けた入力は「�」と欠けた箇所の数、理由を返す', async () => {
	// 「リスト」を Windows が Shift_JIS として読むと、末尾の読めないバイトが「・」になる
	const text = '繝ｪ繧ｹ繝・';
	const value = await ok<MojibakeValue>(mojibake, { text });
	const expected = analyzeMojibake(text);
	assert.equal(value.found, expected.candidates.length > 0);
	assert.deepEqual(
		value.candidates.map(({ text, lostCount }) => ({ text, lostCount })),
		expected.candidates.map(({ text, lostCount }) => ({ text, lostCount })),
	);
	assert.ok(value.candidates[0].lostCount > 0);
	assert.ok(value.candidates[0].text.includes('\uFFFD'));
	assert.deepEqual(
		value.notes,
		expected.reasons.map((reason) => MOJIBAKE_REASON_MESSAGES[reason]),
	);
	assert.ok(value.notes.length > 0);
});

test('文字化け: 候補がないときはエラーにせず、理由を返す', async () => {
	const ascii = await ok<MojibakeValue>(mojibake, { text: 'hello world' });
	assert.deepEqual(ascii, {
		found: false,
		candidates: [],
		notes: [MOJIBAKE_REASON_MESSAGES['ascii-only']],
	});
	const normal = await ok<MojibakeValue>(mojibake, { text: 'こんにちは' });
	assert.equal(normal.found, false);
	assert.deepEqual(normal.notes, [MOJIBAKE_REASON_MESSAGES['no-pattern']]);
});

test('文字化け: 空・上限超え・型違いはエラーにし、上限ちょうどは受け付ける', async () => {
	assert.match(await fails(mojibake, { text: ' \n ' }), /入力してください/);
	assert.match(await fails(mojibake, {}), /"text"/);
	assert.match(await fails(mojibake, { text: 1 }), /"text"/);
	await ok(mojibake, { text: '縺'.repeat(MAX_MOJIBAKE_INPUT_LENGTH) });
	assert.match(
		await fails(mojibake, { text: '縺'.repeat(MAX_MOJIBAKE_INPUT_LENGTH + 1) }),
		/"text"/,
	);
	// サロゲートペアは schema では1文字だが、画面と同じ上限（UTF-16単位）で弾く
	assert.match(
		await fails(mojibake, {
			text: '😀'.repeat(MAX_MOJIBAKE_INPUT_LENGTH / 2 + 1),
		}),
		/入力が長すぎます/,
	);
});

test('文字化け: 上限の長さの入力でも結果は1MiBに収まり、短時間で返る', async () => {
	const started = performance.now();
	for (const unit of ['縺薙ｓ縺ｫ縺｡縺ｯ', 'ã“ã‚“ã«ã¡ã¯', '繝・', 'あ']) {
		const text = unit
			.repeat(Math.ceil(MAX_MOJIBAKE_INPUT_LENGTH / unit.length))
			.slice(0, MAX_MOJIBAKE_INPUT_LENGTH);
		const value = await ok(mojibake, { text });
		assert.ok(
			new TextEncoder().encode(JSON.stringify(value)).byteLength <=
				MCP_MAX_OUTPUT_BYTES,
		);
	}
	assert.ok(performance.now() - started < 5000);
});

// --- 郵便番号 ---

const CHUNKS: Record<string, ZipRecord[]> = {
	'10': [
		['1000001', '東京都', '千代田区', '千代田'],
		['1000002', '東京都', '千代田区', '皇居外苑'],
	],
	'53': [['5300001', '大阪府', '大阪市北区', '梅田']],
	'45': [
		['4520961', '愛知県', '清須市', '春日江先'],
		['4520961', '愛知県', '清須市', '春日五反地'],
	],
};

/** fetch を差し替え、取得したURLを記録する。 */
function stubFetch(t: { after: (fn: () => void) => void }) {
	const original = globalThis.fetch;
	const requested: string[] = [];
	let failNext = false;
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const url = String(input);
		requested.push(url);
		if (failNext) {
			failNext = false;
			return new Response('', { status: 500 });
		}
		const prefix = /^\/data\/zipcode\/(\d{2})\.json$/.exec(url)?.[1];
		const chunk = prefix ? CHUNKS[prefix] : undefined;
		return chunk
			? new Response(JSON.stringify(chunk), { status: 200 })
			: new Response('', { status: 404 });
	}) as typeof fetch;
	t.after(() => {
		globalThis.fetch = original;
	});
	return {
		requested,
		failOnce() {
			failNext = true;
		},
	};
}

test('郵便番号: 表記ゆれを正規化して住所を返し、取得するのは上2桁のファイルだけ', async (t) => {
	const { requested } = stubFetch(t);
	assert.deepEqual(await ok(zipcode, { zipcode: '〒１００−０００１' }), {
		zipcode: '1000001',
		found: true,
		addresses: [
			{
				prefecture: '東京都',
				city: '千代田区',
				town: '千代田',
				address: '東京都千代田区千代田',
			},
		],
	});
	// 同じ上2桁は読み込み済みのデータを使う
	const second = await ok<{ addresses: unknown[] }>(zipcode, {
		zipcode: '100-0002',
	});
	assert.equal(second.addresses.length, 1);
	assert.deepEqual(requested, ['/data/zipcode/10.json']);
});

test('郵便番号: 複数の町域はすべて返し、該当なしは found: false で返す', async (t) => {
	stubFetch(t);
	const many = await ok<{ addresses: { town: string }[] }>(zipcode, {
		zipcode: '4520961',
	});
	assert.deepEqual(
		many.addresses.map((address) => address.town),
		['春日江先', '春日五反地'],
	);
	// データにない番号（上2桁のファイルはある）
	assert.deepEqual(await ok(zipcode, { zipcode: '1009999' }), {
		zipcode: '1009999',
		found: false,
		addresses: [],
	});
	// 上2桁のファイル自体がない（404）
	assert.deepEqual(await ok(zipcode, { zipcode: '0000000' }), {
		zipcode: '0000000',
		found: false,
		addresses: [],
	});
});

test('郵便番号: 7桁でない入力は通信せずエラーにし、入力をエラー文に含めない', async (t) => {
	const { requested } = stubFetch(t);
	for (const bad of ['12345', '12345678', 'abc-defg', '', '100-000a']) {
		const message = await fails(zipcode, { zipcode: bad });
		assert.match(message, /7桁/);
		if (bad !== '') assert.ok(!message.includes(bad));
	}
	assert.match(await fails(zipcode, { zipcode: '1'.repeat(21) }), /"zipcode"/);
	assert.match(await fails(zipcode, { zipcode: 1000001 }), /"zipcode"/);
	assert.deepEqual(requested, []);
});

test('郵便番号: データを読み込めないときは固定文のエラーにし、次の呼び出しで再取得する', async (t) => {
	const { requested, failOnce } = stubFetch(t);
	failOnce();
	assert.equal(
		await fails(zipcode, { zipcode: '5300001' }),
		'住所データを読み込めませんでした。通信状態を確認して、もう一度お試しください。',
	);
	const retry = await ok<{ found: boolean }>(zipcode, { zipcode: '5300001' });
	assert.equal(retry.found, true);
	assert.deepEqual(requested, [
		'/data/zipcode/53.json',
		'/data/zipcode/53.json',
	]);
});

// --- 電話番号 ---

test('電話番号: 各表記・種別・地域名を画面と同じ解析結果から返す', async () => {
	for (const number of [
		'０３−１２３４−５６７８',
		'09012345678',
		'0120-123-456',
		'050-1234-5678',
		'+1 212 555 0123',
	]) {
		const expected = parsePhoneNumber(number);
		assert.equal(expected.valid, true, number);
		const value = await ok(phone, { number });
		assert.deepEqual(value, {
			...expected.formats,
			numberType: expected.numberType,
			numberTypeLabel: value.numberTypeLabel,
			regionName: expected.regionName ?? '',
			countryCode: expected.countryCode,
		});
	}
	assert.deepEqual(await ok(phone, { number: '03-1234-5678' }), {
		e164: '+81312345678',
		international: '+81 3-1234-5678',
		national: '03-1234-5678',
		rfc3966: 'tel:+81-3-1234-5678',
		numberType: 'fixed',
		numberTypeLabel: '固定電話',
		regionName: '東京23区',
		countryCode: 'JP',
	});
	const mobile = await ok(phone, { number: '090-1234-5678' });
	assert.equal(mobile.numberTypeLabel, '携帯電話');
	assert.equal(mobile.regionName, '');
});

test('電話番号: 無効な番号・空・上限超えは部分結果なしでエラーにし、番号をエラー文に含めない', async () => {
	for (const bad of ['abc', '03-1234', '000', '090-1234-56789012']) {
		const message = await fails(phone, { number: bad });
		assert.match(message, /有効な電話番号ではありません|エラーが発生/);
		assert.ok(!message.includes(bad));
	}
	assert.match(await fails(phone, { number: '   ' }), /入力してください/);
	await fails(phone, { number: '0'.repeat(50) });
	assert.match(await fails(phone, { number: '0'.repeat(51) }), /"number"/);
	assert.match(await fails(phone, { number: 312345678 }), /"number"/);
});

test('共通: 第3弾のツールは読み取り専用で、文字列入力に上限を宣言している', () => {
	for (const tool of [mojibake, zipcode, phone] as unknown as {
		annotations: { readOnlyHint?: boolean };
		inputSchema: { properties: Record<string, { maxLength?: number }> };
	}[]) {
		assert.equal(tool.annotations.readOnlyHint, true);
		for (const property of Object.values(tool.inputSchema.properties)) {
			assert.ok((property.maxLength ?? 0) > 0);
		}
	}
});
