import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	normalizeSearchText,
	scoreToolMatch,
	searchTools,
} from '../../src/lib/tools/search.ts';

test('normalizeSearchText: 全角英数字は半角小文字に正規化される', () => {
	assert.strictEqual(normalizeSearchText('ＪＳＯＮ'), 'json');
	assert.strictEqual(normalizeSearchText('ＣＳＶ'), 'csv');
	assert.strictEqual(
		normalizeSearchText('JSON'),
		normalizeSearchText('ＪＳＯＮ'),
	);
});

test('normalizeSearchText: 半角カナは全角カナに正規化される', () => {
	assert.strictEqual(normalizeSearchText('ｶｳﾝﾄ'), 'カウント');
	assert.strictEqual(
		normalizeSearchText('ｶｳﾝﾄ'),
		normalizeSearchText('カウント'),
	);
});

test('normalizeSearchText: 半角の濁点・半濁点付きカナも合成される', () => {
	assert.strictEqual(normalizeSearchText('ｶﾞ'), 'ガ');
	assert.strictEqual(normalizeSearchText('ﾊﾟ'), 'パ');
});

test('normalizeSearchText: 既存のひらがな→カタカナ変換・大文字小文字は維持される', () => {
	assert.strictEqual(normalizeSearchText('かうんと'), 'カウント');
	assert.strictEqual(normalizeSearchText('CSV'), 'csv');
	assert.strictEqual(normalizeSearchText('Csv'), 'csv');
});

test('normalizeSearchText: 通常の日本語・記号は変化しない', () => {
	assert.strictEqual(normalizeSearchText('文字数カウント'), '文字数カウント');
	assert.strictEqual(normalizeSearchText('json-csv'), 'json-csv');
});

test('scoreToolMatch: 全角クエリと半角クエリで同じ候補・スコアを返す', () => {
	const tool = {
		id: 'json-csv',
		title: 'JSON ↔ CSV 変換',
		description: 'JSONとCSVを相互変換します',
		categories: ['データ変換'],
		keywords: ['JSON', 'CSV'],
	} as unknown as import('../../src/lib/tools/catalog.ts').ToolCatalogItem;

	const halfwidthScore = scoreToolMatch(tool, 'json');
	const fullwidthScore = scoreToolMatch(tool, 'ＪＳＯＮ');
	assert.ok(halfwidthScore > 0, '半角クエリはヒットする');
	assert.strictEqual(
		fullwidthScore,
		halfwidthScore,
		'全角クエリと半角クエリのスコアは一致する',
	);
});

test('scoreToolMatch: 半角カナクエリでカタカナタイトルにヒットする', () => {
	const tool = {
		id: 'char-count',
		title: '文字数カウント',
		description: '文字数・バイト数・行数を数えます',
		categories: ['テキスト処理'],
		keywords: ['文字数', 'バイト数', '行数'],
	} as unknown as import('../../src/lib/tools/catalog.ts').ToolCatalogItem;

	assert.ok(scoreToolMatch(tool, 'ｶｳﾝﾄ') > 0, '半角カナ「ｶｳﾝﾄ」がヒットする');
	assert.strictEqual(
		scoreToolMatch(tool, 'ｶｳﾝﾄ'),
		scoreToolMatch(tool, 'カウント'),
		'半角カナと全角カナのスコアは一致する',
	);
});

// ---------------------------------------------------------------------------
// よく使われそうな語で 0件にならないこと（#1088）
// ---------------------------------------------------------------------------

/** [検索語, 結果に入っていてほしいツールの id] */
const EXPECTED_HITS: readonly (readonly [string, string])[] = [
	['文字カウント', 'char-count'],
	['もじすう', 'char-count'],
	['sha256', 'hash'],
	['SHA-256', 'hash'],
	['sha1', 'hash'],
	['hmac', 'hash'],
	['エクセル', 'csv-editor'],
	['エクセル', 'json-csv'],
	['エクセル', 'ai-spreadsheet-prompt'],
	['大文字', 'case-converter'],
	['小文字', 'case-converter'],
	['拡大', 'upscale'],
	['縮小', 'image-compress'],
	['背景透明', 'bg-remove'],
	['抽選', 'random-sort'],
	['くじ', 'random-sort'],
	['スプレッドシート', 'ai-spreadsheet-prompt'],
	['文字認識', 'image-ocr'],
	['color', 'color'],
	['PDF 合体', 'pdf-merge'],
	['pdf くっつける', 'pdf-merge'],
];

for (const [query, id] of EXPECTED_HITS) {
	test(`searchTools: 「${query}」で ${id} が出る（#1088）`, () => {
		const ids = searchTools(query).map((tool) => tool.id);
		assert.ok(
			ids.includes(id),
			`「${query}」の結果: ${ids.join(', ') || '0件'}`,
		);
	});
}

test('searchTools: 「aes256」「AES-256」で暗号化QRが出る（#1089）', () => {
	for (const query of ['aes256', 'AES-256', 'aes 256']) {
		assert.strictEqual(searchTools(query)[0]?.id, 'qr-encrypt', query);
	}
});

test('searchTools: 英数字は、ハイフン・空白・アンダースコアの有無を無視して当たる（#1088）', () => {
	const first = (query: string) => searchTools(query)[0]?.id;
	assert.strictEqual(first('sha256'), 'hash');
	assert.strictEqual(first('SHA-256'), 'hash');
	assert.strictEqual(first('ｓｈａ２５６'), 'hash');
	assert.strictEqual(first('snakecase'), 'case-converter');
	assert.strictEqual(first('snake_case'), 'case-converter');
	assert.strictEqual(first('real esrgan'), 'upscale');
	assert.strictEqual(first('realesrgan'), 'upscale');
});

test('searchTools: 記号だけの語は、これまでどおりその記号を含むツールだけに当たる（#1088）', () => {
	const hyphen = searchTools('-');
	assert.ok(hyphen.length < searchTools('').length);
	for (const tool of hyphen) {
		const fields = [
			tool.title,
			...tool.keywords,
			...tool.categories,
			tool.description,
		].join(' ');
		assert.ok(fields.normalize('NFKC').includes('-'), tool.id);
	}
});

test('searchTools: 区切りを無視しても、関係のないツールは増えない（#1088）', () => {
	// 「json」はこれまでどおり題名に JSON を含むツールが先頭
	assert.strictEqual(searchTools('json')[0]?.id, 'json-formatter');
	// 対応するツールがない語は 0件のまま（バーコードは QR だけに対応、GIF の変換はない）
	assert.strictEqual(searchTools('バーコード').length, 0);
	assert.strictEqual(searchTools('gif').length, 0);
});

test('searchTools: 名前を変えたツールは、以前の名前でも新しい名前でも見つかる（#1156）', () => {
	for (const [query, id] of [
		['ランダム並べ替え', 'random-sort'],
		['ランダム並び替え', 'random-sort'],
		['電話番号フォーマッタ', 'phone-formatter'],
		['電話番号変換', 'phone-formatter'],
		['ファビコン生成', 'favicon'],
		['ファビコン作成', 'favicon'],
		['画像テキスト挿入', 'image-text'],
		['画像文字入れ', 'image-text'],
		['クロップ', 'image-edit'],
		['画像トリミング', 'image-edit'],
	] as const) {
		assert.ok(
			searchTools(query).some((tool) => tool.id === id),
			`「${query}」で ${id} が見つからない`,
		);
	}
});
