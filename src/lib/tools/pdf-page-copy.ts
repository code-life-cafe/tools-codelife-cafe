// pdf-page-copy.ts — PDF のページを別の文書へ写す（分割・結合の共通処理。#1120）
//
// 写したあとの文書に入るのは、選んだページと、そのページが使うものだけにする。
// - 選んだページ同士のリンクは、写したあとのページを指す。
// - 選んでいないページへのリンクは外す。
// - 名前で行き先を持つリンク（/Dest /名前）は、ページを直接指す形に直して写す。
// - 分割では、選んだページが使っていない画像・フォントを写さない。フォームの入力欄は見た目だけを写す。
//
// 写すあいだだけ元の文書を書き換え、終わったら元に戻す（1つの元から何度も写せるようにするため）。

import type {
	PDFArray,
	PDFDict,
	PDFDocument,
	PDFName,
	PDFObject,
	PDFPage,
	PDFRef,
	PDFStream,
} from 'pdf-lib';

type PdfLib = typeof import('pdf-lib');

export type CopyPagesOptions = {
	/**
	 * 一部のページだけを取り出すとき（分割）は true。選んでいないページと、
	 * 選んだページが使わない画像・フォームの項目を、写す対象から外す。
	 */
	isolate: boolean;
};

type UndoLog = Array<() => void>;

/** リンクの行き先を、写したあとのページへ付け替えるための控え */
type LinkFixup = {
	annotIndex: number;
	via: 'Dest' | 'A';
	/** 行き先のページの、元の文書での参照 */
	target: PDFRef;
};

/** フォームXObject・パターンをたどる回数の上限（入れ子が深い PDF で止まらないようにする） */
const MAX_NESTED_STREAMS = 2000;

/** 名前の一覧（行き先）をたどる節の数の上限 */
const MAX_NAME_TREE_NODES = 100_000;

/**
 * Resources のうち、内容に名前が出てこないものを外す種類。
 * ColorSpace は、名前を書かずに使われるもの（DefaultRGB など）があるので外さない。
 */
const PRUNED_CATEGORIES = new Set([
	'XObject',
	'Pattern',
	'Font',
	'ExtGState',
	'Shading',
]);

function setEntry(
	undo: UndoLog,
	dict: PDFDict,
	key: PDFName,
	value: PDFObject | undefined,
): void {
	const previous = dict.get(key);
	if (value === undefined) dict.delete(key);
	else dict.set(key, value);
	undo.push(() => {
		if (previous === undefined) dict.delete(key);
		else dict.set(key, previous);
	});
}

function latin1(bytes: Uint8Array): string {
	let text = '';
	for (const byte of bytes) text += String.fromCharCode(byte);
	return text;
}

const NAME_END = new Set(
	[0, 9, 10, 12, 13, 32, ...'()<>[]{}/%'].map((c) =>
		typeof c === 'number' ? c : c.charCodeAt(0),
	),
);

function hexValue(code: number): number {
	if (code >= 0x30 && code <= 0x39) return code - 0x30;
	if (code >= 0x41 && code <= 0x46) return code - 0x37;
	if (code >= 0x61 && code <= 0x66) return code - 0x57;
	return -1;
}

/**
 * 内容ストリームに出てくる名前（/Im1 など）を集める。
 * 文字列や埋め込み画像の中の「/」も拾うので、実際に使う名前より多くなることはあるが、
 * 少なくなることはない（使っている画像を外さないことを優先する）。
 */
export function collectNameTokens(bytes: Uint8Array, into: Set<string>): void {
	for (let i = 0; i < bytes.length; i++) {
		if (bytes[i] !== 0x2f) continue;
		let name = '';
		let j = i + 1;
		for (; j < bytes.length && !NAME_END.has(bytes[j]); j++) {
			const hi = bytes[j] === 0x23 ? hexValue(bytes[j + 1] ?? -1) : -1;
			const lo = hi >= 0 ? hexValue(bytes[j + 2] ?? -1) : -1;
			if (lo >= 0) {
				name += String.fromCharCode(hi * 16 + lo);
				j += 2;
			} else {
				name += String.fromCharCode(bytes[j]);
			}
		}
		into.add(name);
		i = j - 1;
	}
}

function decodeStream(lib: PdfLib, stream: PDFStream): Uint8Array | null {
	try {
		if (stream instanceof lib.PDFRawStream) {
			return lib.decodePDFRawStream(stream).decode();
		}
		const own = stream as PDFStream & {
			getUnencodedContents?: () => Uint8Array;
		};
		return own.getUnencodedContents ? own.getUnencodedContents() : null;
	} catch {
		return null;
	}
}

/**
 * ページの内容が使う名前を集める。読めないストリームがあるとき、
 * 判定できない作りのときは null（何も外さない）。
 */
function collectUsedNames(
	lib: PdfLib,
	page: PDFPage,
	resources: PDFDict,
): Set<string> | null {
	const { PDFArray, PDFDict, PDFName, PDFStream } = lib;
	const context = page.doc.context;
	const names = new Set<string>();

	const contents = page.node.Contents();
	const streams: PDFStream[] = [];
	if (contents instanceof PDFStream) {
		streams.push(contents);
	} else if (contents instanceof PDFArray) {
		for (let i = 0; i < contents.size(); i++) {
			const item = contents.lookup(i);
			if (!(item instanceof PDFStream)) return null;
			streams.push(item);
		}
	} else if (contents !== undefined) {
		return null;
	}
	for (const stream of streams) {
		const bytes = decodeStream(lib, stream);
		if (!bytes) return null;
		collectNameTokens(bytes, names);
	}

	// Type3 フォントが自分の Resources を持たないときは、ページの Resources を使う。
	// 文字の形の中で使う名前までは追わないので、何も外さない。
	const fonts = resources.lookup(PDFName.of('Font'));
	if (fonts instanceof PDFDict) {
		for (const [, value] of fonts.entries()) {
			const font = context.lookup(value);
			if (
				font instanceof PDFDict &&
				font.lookup(PDFName.of('Subtype')) === PDFName.of('Type3') &&
				!font.has(PDFName.of('Resources'))
			) {
				return null;
			}
		}
	}

	// 自分の Resources を持たないフォームXObject・パターンは、ページの Resources を使う。
	// 使われているものの中身もたどって、名前を足す。
	const visited = new Set<PDFObject>();
	let budget = MAX_NESTED_STREAMS;
	let grew = true;
	while (grew) {
		grew = false;
		for (const category of ['XObject', 'Pattern', 'ExtGState']) {
			const dict = resources.lookup(PDFName.of(category));
			if (!(dict instanceof PDFDict)) continue;
			for (const [key, value] of dict.entries()) {
				if (!names.has(latin1(key.asBytes()))) continue;
				let target = context.lookup(value);
				if (category === 'ExtGState') {
					// 透明のマスク（SMask の G）は、フォームXObject と同じ扱いにする
					const mask =
						target instanceof PDFDict
							? target.lookup(PDFName.of('SMask'))
							: undefined;
					target =
						mask instanceof PDFDict ? mask.lookup(PDFName.of('G')) : undefined;
				}
				if (!(target instanceof PDFStream) || visited.has(target)) continue;
				visited.add(target);
				if (target.dict.has(PDFName.of('Resources'))) continue;
				const subtype = target.dict.lookup(PDFName.of('Subtype'));
				if (category === 'XObject' && subtype !== PDFName.of('Form')) continue;
				if (category === 'Pattern' && target.dict.has(PDFName.of('Shading')))
					continue;
				if (--budget < 0) return null;
				const bytes = decodeStream(lib, target);
				if (!bytes) return null;
				const before = names.size;
				collectNameTokens(bytes, names);
				if (names.size > before) grew = true;
			}
		}
	}
	return names;
}

/**
 * ページの Resources から、内容に名前が出てこない画像・フォームXObject・パターン・フォントなどを外した写しを作る。
 * 外すものがないとき、判定できないときは null（元のまま写す）。
 */
function buildPrunedResources(lib: PdfLib, page: PDFPage): PDFDict | null {
	const { PDFDict } = lib;
	const context = page.doc.context;
	const resources = page.node.Resources();
	if (!(resources instanceof PDFDict)) return null;
	const used = collectUsedNames(lib, page, resources);
	if (!used) return null;

	let removed = false;
	const pruned = PDFDict.withContext(context);
	for (const [key, value] of resources.entries()) {
		const category = latin1(key.asBytes());
		const dict = PRUNED_CATEGORIES.has(category)
			? context.lookup(value)
			: undefined;
		if (!(dict instanceof PDFDict)) {
			pruned.set(key, value);
			continue;
		}
		const kept = PDFDict.withContext(context);
		for (const [name, entry] of dict.entries()) {
			if (used.has(latin1(name.asBytes()))) kept.set(name, entry);
			else removed = true;
		}
		pruned.set(key, kept);
	}
	return removed ? pruned : null;
}

type NamedDestinations = Map<string, PDFArray>;

const namedDestinationsCache = new WeakMap<PDFDocument, NamedDestinations>();

/** 名前や文字列のオブジェクトを、照合用の文字列にする（名前と文字列以外は null） */
function destinationKey(lib: PdfLib, object: unknown): string | null {
	if (object instanceof lib.PDFName) return latin1(object.asBytes());
	if (object instanceof lib.PDFString || object instanceof lib.PDFHexString) {
		return latin1(object.asBytes());
	}
	return null;
}

/** 文書の、名前つきの行き先（カタログの Dests と、Names の Dests）を読む */
function readNamedDestinations(
	lib: PdfLib,
	doc: PDFDocument,
): NamedDestinations {
	const cached = namedDestinationsCache.get(doc);
	if (cached) return cached;
	const { PDFArray, PDFDict, PDFName } = lib;
	const context = doc.context;
	const found: NamedDestinations = new Map();
	const add = (key: string | null, value: unknown) => {
		const target = context.lookup(value as PDFObject | undefined);
		const array =
			target instanceof PDFDict ? target.lookup(PDFName.of('D')) : target;
		if (key !== null && array instanceof PDFArray && !found.has(key)) {
			found.set(key, array);
		}
	};
	try {
		const dests = doc.catalog.lookup(PDFName.of('Dests'));
		if (dests instanceof PDFDict) {
			for (const [key, value] of dests.entries()) {
				add(latin1(key.asBytes()), value);
			}
		}
		const names = doc.catalog.lookup(PDFName.of('Names'));
		const root =
			names instanceof PDFDict ? names.lookup(PDFName.of('Dests')) : undefined;
		const queue: PDFObject[] = root instanceof PDFDict ? [root] : [];
		const visited = new Set<PDFObject>();
		while (queue.length > 0 && visited.size < MAX_NAME_TREE_NODES) {
			const node = queue.pop();
			if (!(node instanceof PDFDict) || visited.has(node)) continue;
			visited.add(node);
			const pairs = node.lookup(PDFName.of('Names'));
			if (pairs instanceof PDFArray) {
				for (let i = 0; i + 1 < pairs.size(); i += 2) {
					add(destinationKey(lib, pairs.lookup(i)), pairs.get(i + 1));
				}
			}
			const kids = node.lookup(PDFName.of('Kids'));
			if (kids instanceof PDFArray) {
				for (let i = 0; i < kids.size(); i++) {
					const kid = kids.lookup(i);
					if (kid) queue.push(kid);
				}
			}
		}
	} catch {
		// 読めない一覧は、読めたところまでを使う
	}
	namedDestinationsCache.set(doc, found);
	return found;
}

/**
 * リンクの行き先（[ページ /XYZ …] の形）の配列と、それを持つ辞書を返す。
 * 名前で持つ行き先は、名前の一覧から配列を引く。
 */
function findPageDestination(
	lib: PdfLib,
	annot: PDFDict,
	pageRefs: Set<PDFRef>,
	named: NamedDestinations,
): {
	holder: PDFDict;
	key: PDFName;
	array: PDFArray;
	via: 'Dest' | 'A';
	target: PDFRef;
} | null {
	const { PDFArray, PDFDict, PDFName, PDFRef } = lib;
	const context = annot.context;
	const candidates: Array<{
		holder: PDFDict;
		key: PDFName;
		via: 'Dest' | 'A';
	}> = [{ holder: annot, key: PDFName.of('Dest'), via: 'Dest' }];
	const action = context.lookup(annot.get(PDFName.of('A')));
	if (action instanceof PDFDict) {
		candidates.push({ holder: action, key: PDFName.of('D'), via: 'A' });
	}
	for (const { holder, key, via } of candidates) {
		const value = context.lookup(holder.get(key));
		const name = destinationKey(lib, value);
		const array = name === null ? value : named.get(name);
		if (!(array instanceof PDFArray) || array.size() === 0) continue;
		const target = array.get(0);
		if (target instanceof PDFRef && pageRefs.has(target)) {
			return { holder, key, array, via, target };
		}
	}
	return null;
}

/**
 * 選んだページを写す前の準備。リンクの付け替えの控えを返す。
 * 元の文書への書き換えは、すべて undo に積む。
 */
function prepareSelectedPage(
	lib: PdfLib,
	page: PDFPage,
	pageRefs: Set<PDFRef>,
	selected: Set<PDFRef>,
	named: NamedDestinations,
	options: CopyPagesOptions,
	undo: UndoLog,
): LinkFixup[] {
	const { PDFArray, PDFDict, PDFName, PDFNull } = lib;
	const context = page.doc.context;
	const fixups: LinkFixup[] = [];

	// 記事のつながり（ほかのページへ続く）は、写したあとの文書では使えないので外す
	if (page.node.has(PDFName.of('B'))) {
		setEntry(undo, page.node, PDFName.of('B'), undefined);
	}

	const annots = page.node.Annots();
	if (annots instanceof PDFArray) {
		const kept = PDFArray.withContext(context);
		for (let i = 0; i < annots.size(); i++) {
			const entry = annots.get(i);
			const annot = context.lookup(entry);
			if (!(annot instanceof PDFDict)) {
				kept.push(entry);
				continue;
			}
			// 注釈から元のページへの参照は、たどるとページをもう一度写してしまう。なくてもよい項目
			if (annot.has(PDFName.of('P'))) {
				setEntry(undo, annot, PDFName.of('P'), undefined);
			}
			// フォームの項目は、親をたどるとほかのページの入力欄まで写る。見た目だけを写す
			if (
				options.isolate &&
				annot.lookup(PDFName.of('Subtype')) === PDFName.of('Widget') &&
				annot.has(PDFName.of('Parent'))
			) {
				setEntry(undo, annot, PDFName.of('Parent'), undefined);
			}
			const destination = findPageDestination(lib, annot, pageRefs, named);
			if (destination) {
				// 選んでいないページへのリンクは、写しても行き先がないので外す
				if (!selected.has(destination.target)) continue;
				// 行き先は、写したあとで新しいページに付け替える。それまでは null を置く
				const placeholder = PDFArray.withContext(context);
				placeholder.push(PDFNull);
				for (let j = 1; j < destination.array.size(); j++) {
					placeholder.push(destination.array.get(j));
				}
				setEntry(undo, destination.holder, destination.key, placeholder);
				fixups.push({
					annotIndex: kept.size(),
					via: destination.via,
					target: destination.target,
				});
			}
			kept.push(entry);
		}
		setEntry(undo, page.node, PDFName.of('Annots'), kept);
	}

	if (options.isolate) {
		const pruned = buildPrunedResources(lib, page);
		if (pruned) setEntry(undo, page.node, PDFName.of('Resources'), pruned);
	}
	return fixups;
}

/**
 * src の indices（0始まり）のページを out へ写して返す（out への追加は呼び出し側）。
 * pdf-lib の copyPages は、ページからたどれるものをすべて写す。そのままだと、リンクの行き先や
 * 共有の Resources を通じて、選んでいないページの中身まで写るので、写す前に切り離す。
 */
export async function copyPagesIsolated(
	lib: PdfLib,
	out: PDFDocument,
	src: PDFDocument,
	indices: readonly number[],
	options: CopyPagesOptions,
): Promise<PDFPage[]> {
	const { PDFArray, PDFDict, PDFName } = lib;
	const srcPages = src.getPages();
	const pageRefs = new Set(srcPages.map((page) => page.ref));
	const selected = new Set(indices.map((index) => srcPages[index].ref));
	const named = readNamedDestinations(lib, src);
	const undo: UndoLog = [];
	const fixupsBySource = new Map<number, LinkFixup[]>();

	try {
		if (options.isolate) {
			// 選んでいないページは、中身のない殻にする。どこかからたどられて写っても、中身は入らない
			for (const page of srcPages) {
				if (selected.has(page.ref)) continue;
				for (const [key] of page.node.entries()) {
					setEntry(undo, page.node, key, undefined);
				}
			}
		}
		for (const index of new Set(indices)) {
			fixupsBySource.set(
				index,
				prepareSelectedPage(
					lib,
					srcPages[index],
					pageRefs,
					selected,
					named,
					options,
					undo,
				),
			);
		}

		const copied = await out.copyPages(src, [...indices]);

		// 行き先のページ（元の参照）→ 写したあとのページ（同じページを2回選んだときは最初のもの）
		const newRefBySource = new Map<PDFRef, PDFRef>();
		indices.forEach((index, outIndex) => {
			const sourceRef = srcPages[index].ref;
			if (!newRefBySource.has(sourceRef)) {
				newRefBySource.set(sourceRef, copied[outIndex].ref);
			}
		});
		indices.forEach((index, outIndex) => {
			const annots = copied[outIndex].node.Annots();
			if (!(annots instanceof PDFArray)) return;
			for (const fixup of fixupsBySource.get(index) ?? []) {
				const annot = annots.lookup(fixup.annotIndex);
				if (!(annot instanceof PDFDict)) continue;
				const holder =
					fixup.via === 'Dest' ? annot : annot.lookup(PDFName.of('A'));
				if (!(holder instanceof PDFDict)) continue;
				const array = holder.lookup(
					PDFName.of(fixup.via === 'Dest' ? 'Dest' : 'D'),
				);
				const target = newRefBySource.get(fixup.target);
				if (array instanceof PDFArray && array.size() > 0 && target) {
					array.set(0, target);
				}
			}
		});
		return copied;
	} finally {
		for (let i = undo.length - 1; i >= 0; i--) undo[i]();
	}
}
