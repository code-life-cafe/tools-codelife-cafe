// 分割・結合の確認に使う、試験用の PDF と、出力を調べる道具（#1120）。
// unit（tests/unit/pdf-page-copy.test.ts）と E2E（pdf-split・pdf-merge）で共有する。
import assert from 'node:assert/strict';
import type { PDFDict, PDFDocument, PDFRef } from 'pdf-lib';

const lib = await import('pdf-lib');
const { PDFArray, PDFDict: Dict, PDFName, PDFRawStream, PDFStream } = lib;

const latin1 = (bytes: Uint8Array) => {
	let text = '';
	for (const byte of bytes) text += String.fromCharCode(byte);
	return text;
};
export const bytesOf = (text: string) =>
	Uint8Array.from(text, (ch) => ch.charCodeAt(0));

export type FixtureOptions = {
	/** 1ページ目の内容を、読めない圧縮形式として書く */
	unreadableFirstPage?: boolean;
	/** 1ページ目は、自分の Resources を持たないフォームXObject を通して2枚目の画像を描く */
	nestedForm?: boolean;
	/** リンクの行き先を名前で持つ（dests: カタログの Dests、tree: Names の Dests） */
	namedDestinations?: 'dests' | 'tree';
};

/**
 * 3ページの文書。n ページ目は、文字 TEXT-MARKER-n、画像 IMG-MARKER-n、フォント FONT-MARKER-n、
 * 入力欄の見た目 WIDGET-MARKER-n を持つ。Resources は3ページで1つを共有する。
 * リンク: 1→3（Dest）、1→2（GoTo アクション）、2→1（Dest）。
 */
export async function makeFixture(
	options: FixtureOptions = {},
): Promise<Uint8Array> {
	const doc = await lib.PDFDocument.create();
	const context = doc.context;
	const pages = [1, 2, 3].map(() => doc.addPage([200, 200]));

	const xobjects = context.obj({});
	for (const n of [1, 2, 3]) {
		const data = bytesOf(`IMG-MARKER-${n}`);
		const image = context.stream(data, {
			Type: 'XObject',
			Subtype: 'Image',
			Width: data.length,
			Height: 1,
			BitsPerComponent: 8,
			ColorSpace: 'DeviceGray',
		});
		xobjects.set(PDFName.of(`Im${n}`), context.register(image));
	}
	if (options.nestedForm) {
		const form = context.stream('q 10 0 0 10 0 0 cm /Im2 Do Q', {
			Type: 'XObject',
			Subtype: 'Form',
			BBox: [0, 0, 200, 200],
		});
		xobjects.set(PDFName.of('Fm1'), context.register(form));
	}
	const fonts = context.obj({});
	for (const n of [1, 2, 3]) {
		fonts.set(
			PDFName.of(`F${n}`),
			context.register(
				context.obj({
					Type: 'Font',
					Subtype: 'Type1',
					BaseFont: `FONT-MARKER-${n}`,
				}),
			),
		);
	}
	const resources = context.register(
		context.obj({ Font: fonts, XObject: xobjects }),
	);

	// 名前つきの行き先（p1・p2・p3）
	const named = options.namedDestinations;
	const destination = (index: number, ...rest: (string | number)[]) =>
		named === 'dests'
			? PDFName.of(`p${index + 1}`)
			: named === 'tree'
				? lib.PDFString.of(`p${index + 1}`)
				: context.obj([pages[index].ref, ...rest]);
	if (named === 'dests') {
		doc.catalog.set(
			PDFName.of('Dests'),
			context.obj({
				p1: [pages[0].ref, 'Fit'],
				p2: { D: [pages[1].ref, 'Fit'] },
				p3: [pages[2].ref, 'Fit'],
			}),
		);
	}
	if (named === 'tree') {
		const leaf = context.register(
			context.obj({
				Names: [
					lib.PDFString.of('p1'),
					context.register(context.obj([pages[0].ref, 'Fit'])),
					lib.PDFString.of('p2'),
					[pages[1].ref, 'Fit'],
					lib.PDFString.of('p3'),
					context.register(context.obj({ D: [pages[2].ref, 'Fit'] })),
				],
			}),
		);
		doc.catalog.set(
			PDFName.of('Names'),
			context.obj({ Dests: { Kids: [leaf] } }),
		);
	}

	const field = context.obj({
		FT: 'Btn',
		Ff: 1 << 15,
		T: lib.PDFString.of('q'),
	});
	const fieldRef = context.register(field);
	const kids = context.obj([]);
	field.set(PDFName.of('Kids'), kids);

	const link = (pageRef: PDFRef, entries: Record<string, unknown>) =>
		context.register(
			context.obj({
				Type: 'Annot',
				Subtype: 'Link',
				Rect: [0, 0, 50, 20],
				P: pageRef,
				...entries,
			}),
		);

	pages.forEach((page, i) => {
		const n = i + 1;
		const draw = n === 1 && options.nestedForm ? '/Fm1 Do' : `/Im${n} Do`;
		const body = `BT /F${n} 12 Tf 20 100 Td (TEXT-MARKER-${n}) Tj ET q 10 0 0 10 0 0 cm ${draw} Q`;
		const contents =
			n === 1 && options.unreadableFirstPage
				? context.stream(body, { Filter: 'Crypt' })
				: context.stream(body);
		page.node.set(PDFName.of('Contents'), context.register(contents));
		page.node.set(PDFName.of('Resources'), resources);

		const appearance = context.register(
			context.stream(`BT (WIDGET-MARKER-${n}) Tj ET`, {
				Type: 'XObject',
				Subtype: 'Form',
				BBox: [0, 0, 20, 20],
			}),
		);
		const widget = context.register(
			context.obj({
				Type: 'Annot',
				Subtype: 'Widget',
				Rect: [100, 100, 120, 120],
				P: page.ref,
				Parent: fieldRef,
				AP: { N: appearance },
			}),
		);
		kids.push(widget);

		const annots = context.obj([]);
		if (n === 1) {
			annots.push(link(page.ref, { Dest: destination(2, 'Fit') }));
			annots.push(
				link(page.ref, {
					A: { S: 'GoTo', D: destination(1, 'XYZ', 0, 200, 0) },
				}),
			);
		}
		if (n === 2) {
			annots.push(link(page.ref, { Dest: destination(0, 'Fit') }));
		}
		annots.push(widget);
		page.node.set(PDFName.of('Annots'), annots);
	});

	// 記事のつながり（1ページ目から2ページ目へ続く）
	const bead1 = context.obj({ Type: 'Bead', P: pages[0].ref });
	const bead2 = context.obj({ Type: 'Bead', P: pages[1].ref });
	const bead1Ref = context.register(bead1);
	const bead2Ref = context.register(bead2);
	bead1.set(PDFName.of('N'), bead2Ref);
	bead2.set(PDFName.of('N'), bead1Ref);
	pages[0].node.set(PDFName.of('B'), context.obj([bead1Ref]));
	pages[1].node.set(PDFName.of('B'), context.obj([bead2Ref]));

	doc.catalog.set(PDFName.of('AcroForm'), context.obj({ Fields: [fieldRef] }));
	return doc.save();
}

export type Inspection = {
	doc: PDFDocument;
	/** 文書に入っているすべてのオブジェクト（ストリームは展開した中身も）をつないだ文字列 */
	dump: string;
	/** ページとして書かれたオブジェクトの数（ページの一覧に入っていないものも数える） */
	pageObjects: number;
};

export async function inspect(bytes: Uint8Array): Promise<Inspection> {
	const doc = await lib.PDFDocument.load(bytes, { updateMetadata: false });
	let dump = '';
	let pageObjects = 0;
	for (const [, object] of doc.context.enumerateIndirectObjects()) {
		dump += `${object.toString()}\n`;
		if (object instanceof PDFStream) {
			const hasFilter = object.dict.has(PDFName.of('Filter'));
			try {
				const contents =
					object instanceof PDFRawStream
						? hasFilter
							? lib.decodePDFRawStream(object).decode()
							: object.contents
						: object.getContents();
				dump += `${latin1(contents)}\n`;
			} catch {
				dump += `${latin1(object.getContents())}\n`;
			}
		}
		const dict = object instanceof Dict ? object : undefined;
		if (dict?.lookup(PDFName.of('Type')) === PDFName.of('Page')) {
			pageObjects++;
		}
	}
	return { doc, dump, pageObjects };
}

const MARKERS = ['TEXT-MARKER', 'IMG-MARKER', 'FONT-MARKER', 'WIDGET-MARKER'];

export function assertOnlyPages(dump: string, present: number[]): void {
	for (const n of [1, 2, 3]) {
		for (const marker of MARKERS) {
			assert.equal(
				dump.includes(`${marker}-${n}`),
				present.includes(n),
				`${marker}-${n} は${present.includes(n) ? '入っている' : '入っていない'}はず`,
			);
		}
	}
}

/** ページの注釈のうち、リンクだけを辞書で返す */
export function linksOf(doc: PDFDocument, pageIndex: number): PDFDict[] {
	const annots = doc.getPage(pageIndex).node.Annots();
	if (!(annots instanceof PDFArray)) return [];
	const links: PDFDict[] = [];
	for (let i = 0; i < annots.size(); i++) {
		const annot = annots.lookup(i, Dict);
		if (annot.lookup(PDFName.of('Subtype')) === PDFName.of('Link')) {
			links.push(annot);
		}
	}
	return links;
}

/** リンクの行き先のページ（文書の中の何ページ目か。0始まり。一覧にないページは -1） */
export function destinationPageIndex(
	doc: PDFDocument,
	linkDict: PDFDict,
): number {
	const action = linkDict.lookupMaybe(PDFName.of('A'), Dict);
	const array = action
		? action.lookup(PDFName.of('D'), PDFArray)
		: linkDict.lookup(PDFName.of('Dest'), PDFArray);
	const target = array.get(0);
	return doc.getPages().findIndex((page) => page.ref === target);
}
