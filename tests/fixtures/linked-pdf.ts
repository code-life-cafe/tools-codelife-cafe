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
	/** 1ページ目は、共有の Resources を自分の Resources として持つフォームXObject を通して1枚目の画像を描く */
	formWithOwnResources?: boolean;
	/** 入力欄の見た目（AP）が、共有の Resources を自分の Resources として持つ */
	appearanceSharesResources?: boolean;
	/**
	 * 1ページ目の注釈に、フォームの項目やほかのページの注釈を指す項目を足す
	 * （アクション、追加のアクション、署名の値、ほかのページの注釈への返信）。
	 * 2ページ目の注釈には NOTE-MARKER-2 が入る。Web サイトへのリンクも1つ足す。
	 */
	annotationReferences?: boolean;
	/** 1ページ目に、ほかのファイルへ移動するリンク（行き先の名前は p3）を足す */
	remoteLink?: boolean;
	/**
	 * 1ページ目のページの辞書に、表示に要らない項目を足す（開いたときのアクションがフォームの項目を指す、
	 * アプリの編集用データが2ページ目の内容を指す）。1ページ目に、2ページ目へ移動するボタン
	 * （見た目は BUTTON-MARKER-1）も足す。
	 */
	pageExtras?: boolean;
	/**
	 * ページの一覧に入っていないページオブジェクト（内容は ORPHAN-MARKER、共有の Resources を使う）を足し、
	 * 1ページ目に、そこを指すリンクを2つ足す（Dest だけのものと、Dest は3ページ目で GoTo がそこを指すもの）。
	 */
	orphanPage?: boolean;
	/** MediaBox と Resources を、各ページではなく親（Pages）に持たせる */
	inheritedAttributes?: boolean;
	/** 1ページ目の Annots を、配列でない形にする */
	malformedAnnots?: boolean;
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
	const ownResourcesForm = options.formWithOwnResources
		? context.stream('q 10 0 0 10 0 0 cm /Im1 Do Q', {
				Type: 'XObject',
				Subtype: 'Form',
				BBox: [0, 0, 200, 200],
			})
		: undefined;
	if (ownResourcesForm) {
		xobjects.set(PDFName.of('Fm1'), context.register(ownResourcesForm));
	}
	const resources = context.register(
		context.obj({ Font: fonts, XObject: xobjects }),
	);
	ownResourcesForm?.dict.set(PDFName.of('Resources'), resources);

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

	let note2: PDFRef | undefined;
	let pendingFirstPageAnnots: ReturnType<typeof context.obj> | undefined;
	pages.forEach((page, i) => {
		const n = i + 1;
		const draw =
			n === 1 && (options.nestedForm || options.formWithOwnResources)
				? '/Fm1 Do'
				: `/Im${n} Do`;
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
				...(options.appearanceSharesResources ? { Resources: resources } : {}),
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
		if (n === 1 && options.pageExtras) {
			annots.push(
				context.register(
					context.obj({
						Type: 'Annot',
						Subtype: 'Widget',
						FT: 'Btn',
						Rect: [60, 0, 110, 20],
						A: { S: 'GoTo', D: [pages[1].ref, 'Fit'] },
						AP: {
							N: context.register(
								context.stream('BT (BUTTON-MARKER-1) Tj ET', {
									Type: 'XObject',
									Subtype: 'Form',
									BBox: [0, 0, 50, 20],
								}),
							),
						},
					}),
				),
			);
		}
		if (n === 1 && options.orphanPage) {
			const orphan = context.register(
				context.obj({
					Type: 'Page',
					MediaBox: [0, 0, 200, 200],
					Resources: resources,
					Contents: context.register(
						context.stream('BT /F2 12 Tf (ORPHAN-MARKER) Tj ET /Im2 Do'),
					),
				}),
			);
			annots.push(link(page.ref, { Dest: [orphan, 'Fit'] }));
			annots.push(
				link(page.ref, {
					Dest: [pages[2].ref, 'Fit'],
					A: { S: 'GoTo', D: [orphan, 'Fit'] },
				}),
			);
		}
		if (n === 1 && options.remoteLink) {
			annots.push(
				link(page.ref, {
					A: {
						S: 'GoToR',
						F: lib.PDFString.of('other.pdf'),
						D: lib.PDFString.of('p3'),
					},
				}),
			);
		}
		if (options.annotationReferences) {
			if (n === 2) {
				note2 = context.register(
					context.obj({
						Type: 'Annot',
						Subtype: 'Text',
						Rect: [150, 150, 170, 170],
						Contents: lib.PDFString.of('NOTE-MARKER-2'),
					}),
				);
				annots.push(note2);
			}
			if (n === 1) pendingFirstPageAnnots = annots;
		}
		page.node.set(
			PDFName.of('Annots'),
			n === 1 && options.malformedAnnots ? context.obj({}) : annots,
		);
	});
	if (options.inheritedAttributes) {
		const parent = pages[0].node.Parent();
		parent?.set(PDFName.of('MediaBox'), context.obj([0, 0, 200, 200]));
		parent?.set(PDFName.of('Resources'), resources);
		for (const page of pages) {
			page.node.delete(PDFName.of('MediaBox'));
			page.node.delete(PDFName.of('Resources'));
		}
	}
	if (options.pageExtras) {
		pages[0].node.set(
			PDFName.of('AA'),
			context.obj({ O: { S: 'Hide', T: fieldRef } }),
		);
		pages[0].node.set(
			PDFName.of('PieceInfo'),
			context.obj({
				App: { Private: pages[1].node.get(PDFName.of('Contents')) },
			}),
		);
	}
	if (pendingFirstPageAnnots && note2) {
		const reset = { S: 'ResetForm', Fields: [fieldRef] };
		const first = pages[0].ref;
		const annot = (entries: Record<string, unknown>) =>
			context.register(
				context.obj({ Type: 'Annot', Rect: [0, 30, 50, 50], ...entries }),
			);
		// ボタン: アクションと追加のアクションが、フォームの項目を指す
		pendingFirstPageAnnots.push(
			annot({
				Subtype: 'Widget',
				FT: 'Btn',
				P: first,
				A: reset,
				AA: { U: { S: 'Hide', T: fieldRef } },
			}),
		);
		// 署名の欄: 値が、文書の全体（カタログ）を指す
		pendingFirstPageAnnots.push(
			annot({
				Subtype: 'Widget',
				FT: 'Sig',
				P: first,
				V: { Type: 'Sig', Reference: [{ Data: doc.catalog }] },
			}),
		);
		// Web サイトへのリンク: 続きのアクションが、フォームの項目を指す
		pendingFirstPageAnnots.push(
			annot({
				Subtype: 'Link',
				P: first,
				A: {
					S: 'URI',
					URI: lib.PDFString.of('https://example.com/'),
					Next: reset,
				},
			}),
		);
		// メモ: 2ページ目のメモへの返信
		pendingFirstPageAnnots.push(
			annot({
				Subtype: 'Text',
				P: first,
				Contents: lib.PDFString.of('NOTE-MARKER-1'),
				IRT: note2,
			}),
		);
	}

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
