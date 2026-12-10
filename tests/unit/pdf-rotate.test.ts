// 実行方法: npm run test:unit（Node 22 の型ストリッピングで .ts を直接実行）
// 単体実行: node --test tests/unit/pdf-rotate.test.ts
//
// PDFページ回転（/Rotate の合成・対象ページ・範囲外・ページ不変）を検証する。
// テスト用PDFは pdf-lib でその場生成し、暗号化PDFのみ事前生成フィクスチャを使う。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
	composeRotation,
	isRotateAngle,
	ROTATE_ANGLES,
	rotatedFileName,
	rotatePdf,
} from '../../src/lib/tools/pdf-rotate.ts';

const ENCRYPTED_PDF = path.join(
	process.cwd(),
	'tests',
	'e2e',
	'fixtures',
	'encrypted.pdf',
);

/** pdf-lib で nPages ページのPDFを生成する（rotations[i] があればそのページに /Rotate を付ける） */
async function makePdf(
	nPages: number,
	rotations: Record<number, number> = {},
): Promise<Uint8Array> {
	const { PDFDocument, PDFName, PDFNumber } = await import('pdf-lib');
	const doc = await PDFDocument.create();
	for (let i = 0; i < nPages; i++) {
		const page = doc.addPage([200 + i, 300 + i]);
		page.drawText(`Page ${i + 1}`, { x: 20, y: 100 });
		const r = rotations[i + 1];
		if (r !== undefined) {
			// 不正値（45など）も入れられるよう setRotation を使わず直接書き込む
			page.node.set(PDFName.of('Rotate'), PDFNumber.of(r));
		}
	}
	return doc.save();
}

/** 出力PDFの各ページの /Rotate 値とページサイズを読み出す */
async function readPages(bytes: Uint8Array) {
	const { PDFDocument } = await import('pdf-lib');
	const doc = await PDFDocument.load(bytes);
	return doc.getPages().map((p) => ({
		rotate: p.getRotation().angle,
		width: p.getWidth(),
		height: p.getHeight(),
	}));
}

test('isRotateAngle: 90/180/270 だけを受け付ける', () => {
	assert.deepEqual([...ROTATE_ANGLES], [90, 180, 270]);
	for (const v of [90, 180, 270]) assert.equal(isRotateAngle(v), true);
	for (const v of [0, 360, -90, 45, '90', null, undefined, Number.NaN]) {
		assert.equal(isRotateAngle(v), false, String(v));
	}
});

test('composeRotation: 既存値に加算して 0/90/180/270 に正規化する', () => {
	assert.equal(composeRotation(0, 90), 90);
	assert.equal(composeRotation(90, 90), 180);
	assert.equal(composeRotation(180, 90), 270);
	assert.equal(composeRotation(270, 90), 0);
	assert.equal(composeRotation(0, 270), 270);
	assert.equal(composeRotation(90, 270), 0);
	assert.equal(composeRotation(270, 180), 90);
	// 負値・360以上の既存値
	assert.equal(composeRotation(-90, 90), 0);
	assert.equal(composeRotation(-270, 0), 90);
	assert.equal(composeRotation(450, 90), 180);
	assert.equal(composeRotation(720, 180), 180);
	// 90の倍数でない既存値は最も近い90の倍数へ丸める（45→90、44→0、135→180）
	assert.equal(composeRotation(45, 90), 180);
	assert.equal(composeRotation(44, 90), 90);
	assert.equal(composeRotation(135, 0), 180);
	// 非有限値は0として扱う
	assert.equal(composeRotation(Number.NaN, 90), 90);
	assert.equal(composeRotation(Number.POSITIVE_INFINITY, 180), 180);
	// -0 を返さない
	assert.ok(Object.is(composeRotation(-90, 90), 0));
});

test('rotatedFileName: {basename}_rotated.pdf', () => {
	assert.equal(rotatedFileName('見積書'), '見積書_rotated.pdf');
	assert.equal(rotatedFileName('document'), 'document_rotated.pdf');
});

test('rotatePdf: 全ページを右に90°回転し、ページ数・順序・サイズは変えない', async () => {
	const src = await makePdf(3);
	const result = await rotatePdf(src, { angle: 90 });
	assert.equal(result.pageCount, 3);
	assert.deepEqual(result.rotatedPages, [1, 2, 3]);
	const pages = await readPages(result.bytes);
	assert.deepEqual(
		pages.map((p) => p.rotate),
		[90, 90, 90],
	);
	// ページ順はページごとに異なるサイズで確認する
	assert.deepEqual(
		pages.map((p) => [p.width, p.height]),
		[
			[200, 300],
			[201, 301],
			[202, 302],
		],
	);
});

test('rotatePdf: 指定ページだけ回転し、対象外ページの /Rotate は元のまま', async () => {
	const src = await makePdf(5, { 2: 90, 4: 180 });
	const result = await rotatePdf(src, { angle: 270, pages: [1, 4] });
	assert.deepEqual(result.rotatedPages, [1, 4]);
	const pages = await readPages(result.bytes);
	assert.deepEqual(
		pages.map((p) => p.rotate),
		[270, 90, 0, 90, 0],
	);
});

test('rotatePdf: 元の回転に加算する（90°+右90°=180°、270°+右90°=0°）', async () => {
	const src = await makePdf(2, { 1: 90, 2: 270 });
	const result = await rotatePdf(src, { angle: 90 });
	const pages = await readPages(result.bytes);
	assert.deepEqual(
		pages.map((p) => p.rotate),
		[180, 0],
	);
});

test('rotatePdf: 180°を2回かけると元の向きに戻る', async () => {
	const src = await makePdf(2, { 2: 90 });
	const once = await rotatePdf(src, { angle: 180 });
	const twice = await rotatePdf(once.bytes, { angle: 180 });
	const pages = await readPages(twice.bytes);
	assert.deepEqual(
		pages.map((p) => p.rotate),
		[0, 90],
	);
});

test('rotatePdf: 重複・順不同の指定でも各ページを1回だけ回転する', async () => {
	const src = await makePdf(3);
	const result = await rotatePdf(src, { angle: 90, pages: [3, 1, 1, 3, 1] });
	assert.deepEqual(result.rotatedPages, [1, 3]);
	const pages = await readPages(result.bytes);
	assert.deepEqual(
		pages.map((p) => p.rotate),
		[90, 0, 90],
	);
});

test('rotatePdf: 90の倍数でない既存の /Rotate も正規化して保存できる', async () => {
	const src = await makePdf(1, { 1: 45 });
	const result = await rotatePdf(src, { angle: 90 });
	const pages = await readPages(result.bytes);
	assert.equal(pages[0].rotate, 180);
});

test('rotatePdf: 親（Pages）から継承した /Rotate に加算する', async () => {
	const { PDFDocument, PDFName, PDFNumber } = await import('pdf-lib');
	const doc = await PDFDocument.create();
	doc.addPage([200, 300]);
	doc.addPage([200, 300]);
	doc.catalog.Pages().set(PDFName.of('Rotate'), PDFNumber.of(90));
	const src = await doc.save();
	const result = await rotatePdf(src, { angle: 90, pages: [2] });
	const pages = await readPages(result.bytes);
	assert.deepEqual(
		pages.map((p) => p.rotate),
		[90, 180],
	);
});

test('rotatePdf: 範囲外・整数でないページ番号は日本語エラーで拒否する', async () => {
	const src = await makePdf(3);
	await assert.rejects(rotatePdf(src, { angle: 90, pages: [4] }), {
		message: 'ページ番号 4 は範囲外です（全3ページ）。',
	});
	await assert.rejects(rotatePdf(src, { angle: 90, pages: [0] }), {
		message: 'ページ番号 0 は範囲外です（全3ページ）。',
	});
	await assert.rejects(rotatePdf(src, { angle: 90, pages: [1.5] }), {
		message: 'ページ番号 1.5 は範囲外です（全3ページ）。',
	});
	// ちょうど最終ページは受け付ける
	const ok = await rotatePdf(src, { angle: 90, pages: [3] });
	assert.deepEqual(ok.rotatedPages, [3]);
});

test('rotatePdf: 空の指定・不正な回転角は拒否する', async () => {
	const src = await makePdf(2);
	await assert.rejects(rotatePdf(src, { angle: 90, pages: [] }), {
		message: '回転するページを指定してください。',
	});
	await assert.rejects(
		// @ts-expect-error 不正な回転角を実行時に渡す
		rotatePdf(src, { angle: 45 }),
		{ message: '回転角は90°・180°・270°のいずれかを指定してください。' },
	);
});

test('rotatePdf: 暗号化PDF・PDFでないデータは例外になる', async () => {
	const encrypted = new Uint8Array(fs.readFileSync(ENCRYPTED_PDF));
	await assert.rejects(rotatePdf(encrypted, { angle: 90 }));
	await assert.rejects(
		rotatePdf(new TextEncoder().encode('not a pdf'), { angle: 90 }),
	);
});
