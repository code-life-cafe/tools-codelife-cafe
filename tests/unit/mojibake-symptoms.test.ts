import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolCatalog } from '../../src/lib/tools/catalog.ts';
import {
	analyzeMojibake,
	garbleText,
	MOJIBAKE_REASON_MESSAGES,
	type MojibakeReason,
} from '../../src/lib/tools/mojibake.ts';
import { MOJIBAKE_SYMPTOMS } from '../../src/lib/tools/mojibake-symptoms.ts';

// 早見表（Issue #965 の AC 8）の例が、このツールで表に書いたとおりに動くことを確かめる。

const utf8 = (text: string) => new TextEncoder().encode(text);
const readAs = (label: string, bytes: Uint8Array | number[]) =>
	new TextDecoder(label).decode(Uint8Array.from(bytes));

// 「こんにちは」「テスト」の各文字コードでのバイト列（文字コード表から書き起こした固定値）。
const HELLO_SJIS = [0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd];
const HELLO_EUC = [0xa4, 0xb3, 0xa4, 0xf3, 0xa4, 0xcb, 0xa4, 0xc1, 0xa4, 0xcf];
const TEST_EUC = [0xa5, 0xc6, 0xa5, 0xb9, 0xa5, 0xc8];

function row(id: string) {
	const found = MOJIBAKE_SYMPTOMS.find((symptom) => symptom.id === id);
	assert.ok(found, `早見表に ${id} の行がない`);
	return found;
}

/** 「貼り付けて戻せる」行と、その例を作る組み合わせ（ISO-2022-JP は作る機能の対象外）。 */
const RESTORABLE: readonly {
	id: string;
	example: string;
	original: string;
	garbleId: string | null;
}[] = [
	{
		id: 'utf8-as-sjis',
		example: '縺薙ｓ縺ｫ縺｡縺ｯ',
		original: 'こんにちは',
		garbleId: 'utf-8@shift_jis',
	},
	{
		id: 'utf8-as-latin',
		example: 'æ—¥æœ¬èªž',
		original: '日本語',
		garbleId: 'utf-8@windows-1252',
	},
	{
		id: 'sjis-as-latin',
		example: '‚±‚ñ‚É‚¿‚Í',
		original: 'こんにちは',
		garbleId: 'shift_jis@windows-1252',
	},
	{
		id: 'eucjp-as-latin',
		example: '¤³¤ó¤Ë¤Á¤Ï',
		original: 'こんにちは',
		garbleId: 'euc-jp@windows-1252',
	},
	{
		id: 'eucjp-as-sjis',
		example: '･ﾆ･ｹ･ﾈ',
		original: 'テスト',
		garbleId: 'euc-jp@shift_jis',
	},
	{
		id: 'jis-escape-lost',
		example: '$B$3$s$K$A$O(B',
		original: 'こんにちは',
		garbleId: null,
	},
];

/** 「戻せない」「文字化けではない」行の例と、復元に貼ったときに出る理由。 */
const NOT_RESTORABLE: readonly {
	id: string;
	kind: 'unrestorable' | 'not-mojibake';
	examples: readonly string[];
	reasons: readonly MojibakeReason[];
}[] = [
	{
		id: 'legacy-as-utf8',
		kind: 'unrestorable',
		examples: ['\ufffd\ufffd\ufffd\ufffd\u0242\ufffd\ufffd\ufffd'],
		reasons: ['has-replacement'],
	},
	{
		id: 'question-marks',
		kind: 'unrestorable',
		examples: ['???'],
		reasons: ['has-question-marks'],
	},
	{
		id: 'replacement-garbled',
		kind: 'unrestorable',
		examples: ['鐃緒申鐃緒申', 'ï¿½ï¿½', 'ｿｽｿｽ'],
		reasons: ['replacement-garbled'],
	},
	{
		id: 'tofu',
		kind: 'not-mojibake',
		examples: ['□□□'],
		reasons: ['no-pattern'],
	},
	{
		id: 'url-encoded',
		kind: 'not-mojibake',
		examples: ['%E3%81%93%E3%82%93'],
		reasons: ['ascii-only'],
	},
	{
		id: 'unicode-escape',
		kind: 'not-mojibake',
		examples: ['\\u3053\\u3093'],
		reasons: ['ascii-only'],
	},
];

test('早見表: 行の並びと id（AC 8 の一覧どおり）', () => {
	const ids = MOJIBAKE_SYMPTOMS.map((symptom) => symptom.id);
	assert.deepEqual(ids, [
		'utf8-as-sjis',
		'utf8-as-latin',
		'sjis-as-latin',
		'eucjp-as-latin',
		'eucjp-as-sjis',
		'jis-escape-lost',
		'legacy-as-utf8',
		'question-marks',
		'replacement-garbled',
		'tofu',
		'url-encoded',
		'unicode-escape',
	]);
	assert.equal(new Set(ids).size, ids.length);
	// このテストの期待値の表が、全行を漏れなく扱っていること。
	assert.deepEqual(
		[...RESTORABLE, ...NOT_RESTORABLE].map((expected) => expected.id),
		ids,
	);
	assert.deepEqual(
		MOJIBAKE_SYMPTOMS.map((symptom) => symptom.kind),
		[
			...RESTORABLE.map(() => 'restorable'),
			...NOT_RESTORABLE.map((expected) => expected.kind),
		],
	);
});

test('早見表: 文言がそろっている', () => {
	for (const symptom of MOJIBAKE_SYMPTOMS) {
		assert.ok(
			['restorable', 'unrestorable', 'not-mojibake'].includes(symptom.kind),
			symptom.id,
		);
		assert.ok(symptom.examples.length > 0, symptom.id);
		for (const example of symptom.examples) {
			assert.ok(example.trim().length > 0, symptom.id);
		}
		assert.ok(symptom.look.trim().length > 0, `${symptom.id} look`);
		assert.ok(symptom.cause.trim().length > 0, `${symptom.id} cause`);
		assert.ok(symptom.verdict.trim().length > 0, `${symptom.id} verdict`);
		assert.ok(symptom.action.trim().length > 0, `${symptom.id} action`);
		// 元の文章を持つのは「貼り付けて戻せる」行だけ。
		assert.equal(
			symptom.original !== undefined,
			symptom.kind === 'restorable',
			symptom.id,
		);
	}
});

test('早見表: 例は、表に書いた原因どおりの読み違えで作った表示になっている（固定のバイト列から）', () => {
	// UTF-8 の「こんにちは」を Shift_JIS として読む。
	assert.equal(readAs('shift_jis', utf8('こんにちは')), '縺薙ｓ縺ｫ縺｡縺ｯ');
	// UTF-8 の「日本語」（E6 97 A5 E6 9C AC E8 AA 9E）を Windows-1252 として読む。
	assert.deepEqual(
		[...utf8('日本語')],
		[0xe6, 0x97, 0xa5, 0xe6, 0x9c, 0xac, 0xe8, 0xaa, 0x9e],
	);
	assert.equal(readAs('windows-1252', utf8('日本語')), 'æ—¥æœ¬èªž');
	// Shift_JIS・EUC-JP の「こんにちは」を Windows-1252 として読む。
	assert.equal(readAs('shift_jis', HELLO_SJIS), 'こんにちは');
	assert.equal(readAs('windows-1252', HELLO_SJIS), '‚±‚ñ‚É‚¿‚Í');
	assert.equal(readAs('euc-jp', HELLO_EUC), 'こんにちは');
	assert.equal(readAs('windows-1252', HELLO_EUC), '¤³¤ó¤Ë¤Á¤Ï');
	// EUC-JP の「テスト」を Shift_JIS として読む。
	assert.equal(readAs('euc-jp', TEST_EUC), 'テスト');
	assert.equal(readAs('shift_jis', TEST_EUC), '･ﾆ･ｹ･ﾈ');
	// ISO-2022-JP の「こんにちは」（ESC $ B ... ESC ( B）から、ESC（1B）だけが抜けた並び。
	const jis = [
		0x1b, 0x24, 0x42, 0x24, 0x33, 0x24, 0x73, 0x24, 0x4b, 0x24, 0x41, 0x24,
		0x4f, 0x1b, 0x28, 0x42,
	];
	assert.equal(readAs('iso-2022-jp', jis), 'こんにちは');
	assert.equal(
		String.fromCharCode(...jis.filter((byte) => byte !== 0x1b)),
		'$B$3$s$K$A$O(B',
	);
	// Shift_JIS の「こんにちは」を UTF-8 として読む。
	assert.equal(
		readAs('utf-8', HELLO_SJIS),
		'\ufffd\ufffd\ufffd\ufffd\u0242\ufffd\ufffd\ufffd',
	);
	// 「�」（EF BF BD）を EUC-JP・Windows-1252 として読む。
	assert.equal(readAs('euc-jp', utf8('\ufffd'.repeat(4))), '鐃緒申鐃緒申');
	assert.equal(readAs('windows-1252', utf8('\ufffd\ufffd')), 'ï¿½ï¿½');
	// 「ｿｽ」は「�」の後ろ2バイト（BF BD）を Shift_JIS として読んだ表示。
	assert.equal(readAs('shift_jis', [0xbf, 0xbd, 0xbf, 0xbd]), 'ｿｽｿｽ');
	// 「%E3%81%93%E3%82%93」「\u3053\u3093」は「こん」の別の表記。
	assert.equal(decodeURIComponent('%E3%81%93%E3%82%93'), 'こん');
	assert.equal(JSON.parse('"\\u3053\\u3093"'), 'こん');

	// 早見表の例が、上で確かめた表示そのものであること。
	for (const expected of RESTORABLE) {
		const symptom = row(expected.id);
		assert.deepEqual(symptom.examples, [expected.example], expected.id);
		assert.equal(symptom.original, expected.original, expected.id);
	}
	for (const expected of NOT_RESTORABLE) {
		assert.deepEqual(row(expected.id).examples, expected.examples, expected.id);
	}
});

test('早見表: 「貼り付けて戻せる」例は、そのまま貼ると元の文章が最上位の候補になる', () => {
	assert.equal(RESTORABLE.length, 6);
	for (const expected of RESTORABLE) {
		const symptom = row(expected.id);
		assert.equal(symptom.kind, 'restorable', expected.id);
		const result = analyzeMojibake(symptom.examples[0]);
		assert.ok(result.candidates.length > 0, `${expected.id}: 候補がない`);
		assert.equal(result.candidates[0].text, expected.original, expected.id);
		assert.equal(result.candidates[0].lostCount, 0, expected.id);
		assert.deepEqual(result.reasons, [], expected.id);
	}
});

test('早見表: 「貼り付けて戻せる」例は、「文字化けを作る」で元の文章から作れる表示と一致する', () => {
	let checked = 0;
	for (const expected of RESTORABLE) {
		const symptom = row(expected.id);
		const made = garbleText(expected.original).results;
		const same = made.filter((item) => item.text === symptom.examples[0]);
		if (expected.garbleId === null) {
			// ISO-2022-JP の文字化けは作る機能の対象外。
			assert.deepEqual(same, [], expected.id);
			continue;
		}
		checked++;
		assert.deepEqual(
			same.map((item) => item.id),
			[expected.garbleId],
			expected.id,
		);
		// 作る側でも「元に戻せます」と表示され、見えない文字を含まない。
		assert.equal(same[0].restore, 'full', expected.id);
		assert.equal(same[0].hiddenCount, 0, expected.id);
		assert.equal(same[0].unsupportedCount, 0, expected.id);
	}
	assert.equal(checked, 5);
});

test('早見表: 例は目に見える文字だけでできている（そのままコピーして貼り付けられる）', () => {
	// 「�」を含む行は「戻せない」行であること（「貼り付けて戻せる」例には「�」がない）。
	assert.equal(row('legacy-as-utf8').kind, 'unrestorable');
	for (const symptom of MOJIBAKE_SYMPTOMS) {
		for (const example of symptom.examples) {
			for (const char of example) {
				const cp = char.codePointAt(0) as number;
				const label = `${symptom.id}: U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
				// 制御文字（C0・DEL・C1）、改行しない空白、ソフトハイフン。
				assert.ok(cp > 0x1f, label);
				assert.ok(cp < 0x7f || cp > 0xa0, label);
				assert.notEqual(cp, 0xad, label);
				// 幅のない文字・書字方向の制御・行や段落の区切り・BOM・全角空白。
				assert.ok(cp < 0x200b || cp > 0x200f, label);
				assert.ok(cp < 0x2028 || cp > 0x202f, label);
				assert.ok(cp < 0x2060 || cp > 0x206f, label);
				assert.notEqual(cp, 0xfeff, label);
				assert.notEqual(cp, 0x3000, label);
				// 私用領域・孤立サロゲート（環境によって表示が変わる、表示できない）。
				assert.ok(cp < 0xd800 || cp > 0xf8ff, label);
				// 「�」を例に使うのは、「�」が並ぶこと自体を見せる行（戻せない行）だけ。
				assert.ok(cp !== 0xfffd || symptom.id === 'legacy-as-utf8', label);
			}
			// 前後に空白がない（コピーのときに抜けて結果が変わらない）。
			assert.equal(example, example.trim(), symptom.id);
		}
	}
});

test('早見表: 「戻せない」「文字化けではない」例は、貼っても候補が出ず、理由が表示される', () => {
	let examples = 0;
	for (const expected of NOT_RESTORABLE) {
		const symptom = row(expected.id);
		assert.equal(symptom.kind, expected.kind, expected.id);
		for (const example of symptom.examples) {
			examples++;
			const label = `${expected.id} ${JSON.stringify(example)}`;
			const result = analyzeMojibake(example);
			assert.deepEqual(result.candidates, [], label);
			assert.deepEqual(result.reasons, expected.reasons, label);
			for (const reason of result.reasons) {
				assert.ok(
					MOJIBAKE_REASON_MESSAGES[reason].trim().length > 10,
					`${label}: ${reason} の文言が空`,
				);
			}
		}
	}
	// 6行・8例（「�」の跡の行だけ例が3つ）。
	assert.equal(NOT_RESTORABLE.length, 6);
	assert.equal(examples, 8);
});

test('早見表: 案内するツールのリンク先と名前が、カタログと一致する', () => {
	const links = MOJIBAKE_SYMPTOMS.flatMap((symptom) =>
		symptom.link ? [{ id: symptom.id, ...symptom.link }] : [],
	);
	assert.deepEqual(
		links.map(({ id, href }) => [id, href]),
		[
			['legacy-as-utf8', '/csv-fixer/'],
			['url-encoded', '/url-encoder/'],
			['unicode-escape', '/unicode-converter/'],
		],
	);
	for (const link of links) {
		const tool = toolCatalog.find((item) => item.href === link.href);
		assert.ok(tool, `${link.href} がカタログにない`);
		assert.notEqual(tool.published, false, `${link.href} が非公開`);
		assert.equal(link.label, tool.title, link.id);
	}
});
