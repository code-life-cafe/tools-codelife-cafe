// 実行方法: npm run test:unit
// 単体実行: node --test tests/unit/pdf-page-copy.test.ts
//
// PDF の分割・結合で写したあとの文書に、選んだページと、そのページが使うものだけが入ることを確かめる（#1120）。
// 試験用の PDF は tests/fixtures/linked-pdf.ts がその場で組み立てる
// （リンク・共有の Resources・複数ページにまたがるフォームの項目を持つ3ページの文書）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDict as Dict, PDFArray, PDFName, PDFStream } from 'pdf-lib';
import { mergePdfs, splitPdf } from '../../src/lib/tools/pdf.ts';
import { collectNameTokens } from '../../src/lib/tools/pdf-page-copy.ts';
import {
	assertOnlyPages,
	bytesOf,
	destinationPageIndex,
	inspect,
	linksOf,
	makeFixture,
} from '../fixtures/linked-pdf.ts';

test('collectNameTokens: 内容に出てくる名前を集める（#xx の書き方も読む）', () => {
	const names = new Set<string>();
	collectNameTokens(
		bytesOf('q /Im1 Do Q /F#31 12 Tf [/A/B]<</C(x)>>/D%c\n/E\t/Im10 Do'),
		names,
	);
	assert.deepEqual(
		[...names].sort(),
		['A', 'B', 'C', 'D', 'E', 'F1', 'Im1', 'Im10'].sort(),
	);
});

test('分割: 1ページだけを取り出したPDFには、そのページの内容だけが入る', async () => {
	const [result] = await splitPdf(await makeFixture(), [[1]]);
	const { doc, dump, pageObjects } = await inspect(result.bytes);
	assert.equal(doc.getPageCount(), 1);
	assert.equal(pageObjects, 1);
	assertOnlyPages(dump, [1]);
});

test('分割: 1ページずつに分けても、それぞれに自分のページの内容だけが入る', async () => {
	const results = await splitPdf(await makeFixture(), [[1], [2], [3]]);
	for (const [i, result] of results.entries()) {
		const { dump, pageObjects } = await inspect(result.bytes);
		assert.equal(pageObjects, 1);
		assertOnlyPages(dump, [i + 1]);
	}
});

test('分割: 同じ元から続けて取り出しても、あとの範囲のページは元のまま写る', async () => {
	const results = await splitPdf(await makeFixture(), [[1], [1, 2, 3], [3]]);
	const all = await inspect(results[1].bytes);
	assert.equal(all.doc.getPageCount(), 3);
	assert.equal(all.pageObjects, 3);
	assertOnlyPages(all.dump, [1, 2, 3]);
	assert.deepEqual(
		linksOf(all.doc, 0).map((l) => destinationPageIndex(all.doc, l)),
		[2, 1],
	);
	assert.deepEqual(
		linksOf(all.doc, 1).map((l) => destinationPageIndex(all.doc, l)),
		[0],
	);
	assertOnlyPages((await inspect(results[2].bytes)).dump, [3]);
});

test('分割: 選んだページ同士のリンクは写したあとのページを指し、選んでいないページへのリンクは外れる', async () => {
	const [result] = await splitPdf(await makeFixture(), [[1, 3]]);
	const { doc, dump, pageObjects } = await inspect(result.bytes);
	assert.equal(pageObjects, 2);
	assertOnlyPages(dump, [1, 3]);
	const links = linksOf(doc, 0);
	assert.equal(links.length, 1);
	assert.equal(destinationPageIndex(doc, links[0]), 1);
});

test('分割: ページの順番を入れ替えて取り出しても、リンクは正しいページを指す', async () => {
	const [result] = await splitPdf(await makeFixture(), [[2, 1]]);
	const { doc, pageObjects } = await inspect(result.bytes);
	assert.equal(pageObjects, 2);
	// 出力の1ページ目（元の2ページ目）→ 元の1ページ目（出力の2ページ目）
	assert.deepEqual(
		linksOf(doc, 0).map((l) => destinationPageIndex(doc, l)),
		[1],
	);
	// 出力の2ページ目（元の1ページ目）: 3ページ目へのリンクは外れ、2ページ目へのリンクが残る
	assert.deepEqual(
		linksOf(doc, 1).map((l) => destinationPageIndex(doc, l)),
		[0],
	);
});

test('分割: 取り出したページは、使っている画像とフォントを引き続き参照できる', async () => {
	const [result] = await splitPdf(await makeFixture(), [[2]]);
	const { doc } = await inspect(result.bytes);
	const resources = doc.getPage(0).node.Resources();
	assert.ok(resources);
	const xobjects = resources.lookup(PDFName.of('XObject'), Dict);
	assert.deepEqual(
		xobjects.keys().map((key) => key.decodeText()),
		['Im2'],
	);
	assert.deepEqual(
		resources
			.lookup(PDFName.of('Font'), Dict)
			.keys()
			.map((key) => key.decodeText()),
		['F2'],
	);
	const contents = doc.getPage(0).node.Contents();
	assert.ok(contents instanceof PDFStream);
});

test('分割: Resources を持たないフォームXObject が使う画像は残す', async () => {
	const [result] = await splitPdf(await makeFixture({ nestedForm: true }), [
		[1],
	]);
	const { doc, dump } = await inspect(result.bytes);
	const xobjects = doc
		.getPage(0)
		.node.Resources()
		?.lookup(PDFName.of('XObject'), Dict);
	assert.deepEqual(
		xobjects
			?.keys()
			.map((key) => key.decodeText())
			.sort(),
		['Fm1', 'Im2'],
	);
	assert.ok(dump.includes('IMG-MARKER-2'));
	assert.ok(!dump.includes('IMG-MARKER-1'));
	assert.ok(!dump.includes('IMG-MARKER-3'));
	assert.ok(!dump.includes('TEXT-MARKER-2'));
});

test('分割: 内容を読めないページは、表示を壊さないように画像を外さない', async () => {
	const [result] = await splitPdf(
		await makeFixture({ unreadableFirstPage: true }),
		[[1]],
	);
	const { doc, dump, pageObjects } = await inspect(result.bytes);
	assert.equal(pageObjects, 1);
	const xobjects = doc
		.getPage(0)
		.node.Resources()
		?.lookup(PDFName.of('XObject'), Dict);
	assert.equal(xobjects?.keys().length, 3);
	// ほかのページの文字と入力欄は入らない
	assert.ok(!dump.includes('TEXT-MARKER-2'));
	assert.ok(!dump.includes('WIDGET-MARKER-2'));
});

test('結合: 文書の中のリンクは、結合したあとの同じ文書のページを指す', async () => {
	const fixture = await makeFixture();
	const merged = await mergePdfs([
		{ kind: 'pdf', name: 'a.pdf', bytes: fixture },
		{ kind: 'pdf', name: 'b.pdf', bytes: fixture },
	]);
	const { doc, dump, pageObjects } = await inspect(merged);
	assert.equal(doc.getPageCount(), 6);
	assert.equal(pageObjects, 6);
	assertOnlyPages(dump, [1, 2, 3]);
	for (const offset of [0, 3]) {
		assert.deepEqual(
			linksOf(doc, offset).map((l) => destinationPageIndex(doc, l)),
			[offset + 2, offset + 1],
		);
		assert.deepEqual(
			linksOf(doc, offset + 1).map((l) => destinationPageIndex(doc, l)),
			[offset],
		);
	}
});

for (const kind of ['dests', 'tree'] as const) {
	test(`名前で行き先を持つリンク（${kind}）: 分割しても、選んだページ同士のリンクはページを指す`, async () => {
		const fixture = await makeFixture({ namedDestinations: kind });
		const [both, single] = await splitPdf(fixture, [[1, 3], [1]]);
		const two = await inspect(both.bytes);
		assert.equal(two.pageObjects, 2);
		assertOnlyPages(two.dump, [1, 3]);
		const links = linksOf(two.doc, 0);
		assert.equal(links.length, 1);
		assert.equal(destinationPageIndex(two.doc, links[0]), 1);

		const one = await inspect(single.bytes);
		assert.equal(one.pageObjects, 1);
		assertOnlyPages(one.dump, [1]);
		assert.equal(linksOf(one.doc, 0).length, 0);
	});

	test(`名前で行き先を持つリンク（${kind}）: 結合しても、リンクは同じ文書のページを指す`, async () => {
		const fixture = await makeFixture({ namedDestinations: kind });
		const merged = await mergePdfs([
			{ kind: 'pdf', name: 'a.pdf', bytes: await makeFixture() },
			{ kind: 'pdf', name: 'b.pdf', bytes: fixture },
		]);
		const { doc, pageObjects } = await inspect(merged);
		assert.equal(pageObjects, 6);
		assert.deepEqual(
			linksOf(doc, 3).map((l) => destinationPageIndex(doc, l)),
			[5, 4],
		);
		assert.deepEqual(
			linksOf(doc, 4).map((l) => destinationPageIndex(doc, l)),
			[3],
		);
	});
}

test('分割: 自分の Resources を持つフォームXObject の中も、使う画像だけにする', async () => {
	const [result] = await splitPdf(
		await makeFixture({ formWithOwnResources: true }),
		[[1]],
	);
	const { doc, dump, pageObjects } = await inspect(result.bytes);
	assert.equal(pageObjects, 1);
	assertOnlyPages(dump, [1]);
	const form = doc
		.getPage(0)
		.node.Resources()
		?.lookup(PDFName.of('XObject'), Dict)
		.lookup(PDFName.of('Fm1'), PDFStream);
	assert.deepEqual(
		form?.dict
			.lookup(PDFName.of('Resources'), Dict)
			.lookup(PDFName.of('XObject'), Dict)
			.keys()
			.map((key) => key.decodeText()),
		['Im1'],
	);
});

test('分割: 入力欄の見た目が持つ Resources も、使うものだけにする', async () => {
	const results = await splitPdf(
		await makeFixture({ appearanceSharesResources: true }),
		[[1], [3]],
	);
	assertOnlyPages((await inspect(results[0].bytes)).dump, [1]);
	assertOnlyPages((await inspect(results[1].bytes)).dump, [3]);
});

test('分割: 注釈は選んだページの中で閉じる（アクションはリンクとして働くものだけ、入力欄は見た目と値だけ）', async () => {
	const fixture = await makeFixture({ annotationReferences: true });
	const [first, both] = await splitPdf(fixture, [[1], [1, 2]]);
	const one = await inspect(first.bytes);
	assert.equal(one.pageObjects, 1);
	assertOnlyPages(one.dump, [1]);
	assert.ok(one.dump.includes('NOTE-MARKER-1'));
	assert.ok(!one.dump.includes('NOTE-MARKER-2'));
	assert.ok(!one.dump.includes('ResetForm'));
	assert.ok(!one.dump.includes('/Hide'));
	assert.ok(!one.dump.includes('/AcroForm'));
	// Web サイトへのリンクは残る
	const web = linksOf(one.doc, 0).map((l) =>
		l.lookupMaybe(PDFName.of('A'), Dict)?.lookup(PDFName.of('URI'))?.toString(),
	);
	assert.ok(web.includes('(https://example.com/)'));

	// 返信先のメモがあるページも選んだときは、返信のつながりを保つ
	const two = await inspect(both.bytes);
	assert.equal(two.pageObjects, 2);
	assertOnlyPages(two.dump, [1, 2]);
	assert.ok(two.dump.includes('NOTE-MARKER-2'));
	assert.ok(two.dump.includes('/IRT'));
});

test('ほかのファイルへ移動するリンクは、行き先の名前が同じでもそのまま残す', async () => {
	const fixture = await makeFixture({
		remoteLink: true,
		namedDestinations: 'tree',
	});
	const [split] = await splitPdf(fixture, [[1]]);
	const merged = await mergePdfs([
		{ kind: 'pdf', name: 'a.pdf', bytes: fixture },
		{ kind: 'pdf', name: 'b.pdf', bytes: fixture },
	]);
	for (const bytes of [split.bytes, merged]) {
		const { doc } = await inspect(bytes);
		const remote = linksOf(doc, 0)
			.map((l) => l.lookupMaybe(PDFName.of('A'), Dict))
			.filter((a) => a?.lookup(PDFName.of('S')) === PDFName.of('GoToR'));
		assert.equal(remote.length, 1);
		assert.equal(remote[0]?.lookup(PDFName.of('D'))?.toString(), '(p3)');
		assert.equal(remote[0]?.lookup(PDFName.of('F'))?.toString(), '(other.pdf)');
	}
});

test('Annots が配列でないページがあっても、分割・結合できる', async () => {
	const fixture = await makeFixture({ malformedAnnots: true });
	const results = await splitPdf(fixture, [[1], [2, 1]]);
	const one = await inspect(results[0].bytes);
	assert.equal(one.pageObjects, 1);
	assert.ok(one.dump.includes('TEXT-MARKER-1'));
	assert.ok(!one.dump.includes('MARKER-2'));
	assert.ok(!one.dump.includes('MARKER-3'));
	assert.equal((await inspect(results[1].bytes)).doc.getPageCount(), 2);
	const merged = await mergePdfs([
		{ kind: 'pdf', name: 'a.pdf', bytes: fixture },
		{ kind: 'pdf', name: 'b.pdf', bytes: fixture },
	]);
	assert.equal((await inspect(merged)).doc.getPageCount(), 6);
});

test('分割: ページの項目は表示に要るものだけを写し、ボタンは見た目を残して行き先だけを外す', async () => {
	const fixture = await makeFixture({ pageExtras: true });
	const [first, both] = await splitPdf(fixture, [[1], [1, 2]]);
	const one = await inspect(first.bytes);
	assert.equal(one.pageObjects, 1);
	assertOnlyPages(one.dump, [1]);
	assert.ok(!one.dump.includes('/Hide'));
	assert.ok(!one.dump.includes('/PieceInfo'));
	assert.ok(!one.dump.includes('/AcroForm'));
	// 2ページ目へ移動するボタンは、見た目だけが残る
	assert.ok(one.dump.includes('BUTTON-MARKER-1'));
	assert.ok(!one.dump.includes('/GoTo'));
	assert.ok(one.doc.getPage(0).node.has(PDFName.of('MediaBox')));

	// 行き先のページも選んだときは、ボタンの行き先を保つ
	const two = await inspect(both.bytes);
	assert.equal(two.pageObjects, 2);
	assertOnlyPages(two.dump, [1, 2]);
	assert.ok(two.dump.includes('BUTTON-MARKER-1'));
	const annots = two.doc.getPage(0).node.Annots();
	const targets: number[] = [];
	for (let i = 0; i < (annots?.size() ?? 0); i++) {
		const action = annots?.lookup(i, Dict).lookupMaybe(PDFName.of('A'), Dict);
		if (action?.lookup(PDFName.of('S')) !== PDFName.of('GoTo')) continue;
		const target = action.lookup(PDFName.of('D'), PDFArray).get(0);
		targets.push(two.doc.getPages().findIndex((p) => p.ref === target));
	}
	// 2ページ目へのリンク（GoTo）と、2ページ目へのボタン
	assert.deepEqual(targets, [1, 1]);
});

test('分割: ページの一覧にないページオブジェクトへのリンクも、選んでいないページへのリンクと同じに扱う', async () => {
	const fixture = await makeFixture({ orphanPage: true });
	const [first, pair] = await splitPdf(fixture, [[1], [1, 3]]);
	const one = await inspect(first.bytes);
	assert.equal(one.pageObjects, 1);
	assertOnlyPages(one.dump, [1]);
	assert.ok(!one.dump.includes('ORPHAN-MARKER'));
	assert.equal(linksOf(one.doc, 0).length, 0);

	const two = await inspect(pair.bytes);
	assert.equal(two.pageObjects, 2);
	assertOnlyPages(two.dump, [1, 3]);
	assert.ok(!two.dump.includes('ORPHAN-MARKER'));
	// 3ページ目へのリンクだけが残る
	assert.deepEqual(
		linksOf(two.doc, 0).map((l) => destinationPageIndex(two.doc, l)),
		[1],
	);
});

test('分割: 親から引き継ぐ MediaBox と Resources を持つページも、同じ大きさで、使うものだけを写す', async () => {
	const fixture = await makeFixture({ inheritedAttributes: true });
	const [result] = await splitPdf(fixture, [[2]]);
	const { doc, dump, pageObjects } = await inspect(result.bytes);
	assert.equal(pageObjects, 1);
	assertOnlyPages(dump, [2]);
	assert.deepEqual(doc.getPage(0).getSize(), { width: 200, height: 200 });
	assert.deepEqual(
		doc
			.getPage(0)
			.node.Resources()
			?.lookup(PDFName.of('XObject'), Dict)
			.keys()
			.map((key) => key.decodeText()),
		['Im2'],
	);
});
