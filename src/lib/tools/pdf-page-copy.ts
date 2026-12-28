// pdf-page-copy.ts — PDF のページを別の文書へ写す（分割・結合の共通処理。#1120）
//
// 写したあとの文書に入るのは、選んだページと、そのページが使うものだけにする。
// - 選んだページ同士のリンクは、写したあとのページを指す。
// - 選んでいないページへのリンクは外す。
// - 名前で行き先を持つリンク（/Dest /名前）は、ページを直接指す形に直して写す。
// - 分割では、選んだページが使っていない画像・フォントを写さない（入れ子の Resources も同じ）。
//   フォームの入力欄は見た目と値だけを写し、アクションはリンクとして働くものだけを写す。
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
	 * 一部のページだけを取り出すとき（分割）は true。出力を、選んだページと、
	 * そのページが使うものだけにする。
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
	'Properties',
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

/** Resources を間引くあいだの控え */
type PruneState = {
	lib: PdfLib;
	undo: UndoLog;
	/** 自分の Resources を間引き終えたストリーム */
	pruned: Set<PDFObject>;
	/** たどれる残りの回数 */
	budget: number;
};

/** 名前を持つ種類のうち、指す先が内容（描く命令）を持つもの */
const CONTENT_CATEGORIES = ['XObject', 'Pattern', 'ExtGState'] as const;

/**
 * Resources の項目が指す、内容を持つストリーム（フォームXObject・タイリングパターン・
 * 透明のマスクの G）を返す。画像など、内容を持たないものは undefined。
 */
function contentStreamOf(
	lib: PdfLib,
	context: PDFDict['context'],
	category: (typeof CONTENT_CATEGORIES)[number],
	value: PDFObject,
): PDFStream | undefined {
	const { PDFDict, PDFName, PDFStream } = lib;
	let target = context.lookup(value);
	if (category === 'ExtGState') {
		const mask =
			target instanceof PDFDict
				? target.lookup(PDFName.of('SMask'))
				: undefined;
		target = mask instanceof PDFDict ? mask.lookup(PDFName.of('G')) : undefined;
	}
	if (!(target instanceof PDFStream)) return undefined;
	if (
		category === 'XObject' &&
		target.dict.lookup(PDFName.of('Subtype')) !== PDFName.of('Form')
	) {
		return undefined;
	}
	return target;
}

/**
 * 内容が使う名前を集める。自分の Resources を持たないフォームXObject・パターン・マスクは、
 * 同じ Resources を使うので、中身もたどって名前を足す。
 * 読めないストリームがあるとき、判定できない作りのときは null（何も外さない）。
 */
function collectUsedNames(
	state: PruneState,
	contents: readonly PDFStream[],
	resources: PDFDict,
): Set<string> | null {
	const { lib } = state;
	const { PDFDict, PDFName } = lib;
	const context = resources.context;
	const names = new Set<string>();
	for (const stream of contents) {
		const bytes = decodeStream(lib, stream);
		if (!bytes) return null;
		collectNameTokens(bytes, names);
	}

	const visited = new Set<PDFObject>();
	let grew = true;
	while (grew) {
		grew = false;
		for (const category of CONTENT_CATEGORIES) {
			const dict = resources.lookup(PDFName.of(category));
			if (!(dict instanceof PDFDict)) continue;
			for (const [key, value] of dict.entries()) {
				if (!names.has(latin1(key.asBytes()))) continue;
				const target = contentStreamOf(lib, context, category, value);
				if (!target || visited.has(target)) continue;
				visited.add(target);
				if (target.dict.has(PDFName.of('Resources'))) continue;
				if (--state.budget < 0) return null;
				const bytes = decodeStream(lib, target);
				if (!bytes) return null;
				const before = names.size;
				collectNameTokens(bytes, names);
				if (names.size > before) grew = true;
			}
		}
	}

	// 使っている Type3 フォントが自分の Resources を持たないときは、同じ Resources を使う。
	// 文字の形の中で使う名前までは追わないので、何も外さない。
	const fonts = resources.lookup(PDFName.of('Font'));
	if (fonts instanceof PDFDict) {
		for (const [key, value] of fonts.entries()) {
			if (!names.has(latin1(key.asBytes()))) continue;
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
	return names;
}

/**
 * Resources から、内容に名前が出てこない画像・フォームXObject・パターン・フォントなどを外した写しを作る。
 * 残したもののうち、自分の Resources を持つものは、その中も同じに間引く。
 * 外すものがないとき、判定できないときは null（元のまま写す）。
 */
function pruneResources(
	state: PruneState,
	contents: readonly PDFStream[],
	resources: PDFDict,
): PDFDict | null {
	const { lib } = state;
	const { PDFDict, PDFName } = lib;
	const context = resources.context;
	const used = collectUsedNames(state, contents, resources);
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

	for (const category of CONTENT_CATEGORIES) {
		const dict = pruned.lookup(PDFName.of(category));
		if (!(dict instanceof PDFDict)) continue;
		for (const [, value] of dict.entries()) {
			const target = contentStreamOf(lib, context, category, value);
			if (target) pruneStreamResources(state, target);
		}
	}
	return removed ? pruned : null;
}

/** 内容を持つストリーム（フォームXObject など）が自分の Resources を持つとき、その中を間引く */
function pruneStreamResources(state: PruneState, stream: PDFStream): void {
	const { PDFDict, PDFName } = state.lib;
	if (state.pruned.has(stream)) return;
	state.pruned.add(stream);
	if (--state.budget < 0) return;
	const own = stream.dict.lookup(PDFName.of('Resources'));
	if (!(own instanceof PDFDict)) return;
	const pruned = pruneResources(state, [stream], own);
	if (pruned) {
		setEntry(state.undo, stream.dict, PDFName.of('Resources'), pruned);
	}
}

/** ページの Resources と、注釈の見た目（AP）の Resources を間引く */
function prunePageResources(
	state: PruneState,
	page: PDFPage,
	annots: readonly PDFDict[],
): void {
	const { PDFArray, PDFDict, PDFName, PDFStream } = state.lib;
	const context = page.doc.context;
	// たどる回数の上限は、ページごとに数える
	state.budget = MAX_NESTED_STREAMS;

	const resources = lookupOrUndefined(() => page.node.Resources());
	const contents = context.lookup(page.node.get(PDFName.of('Contents')));
	const streams: PDFStream[] = [];
	let readable = true;
	if (contents instanceof PDFStream) {
		streams.push(contents);
	} else if (contents instanceof PDFArray) {
		for (let i = 0; i < contents.size(); i++) {
			const item = contents.lookup(i);
			if (item instanceof PDFStream) streams.push(item);
			else readable = false;
		}
	} else if (contents !== undefined) {
		readable = false;
	}
	if (resources instanceof PDFDict && readable) {
		const pruned = pruneResources(state, streams, resources);
		if (pruned) {
			setEntry(state.undo, page.node, PDFName.of('Resources'), pruned);
		}
	}

	for (const annot of annots) {
		const appearance = annot.lookup(PDFName.of('AP'));
		if (!(appearance instanceof PDFDict)) continue;
		for (const [, value] of appearance.entries()) {
			const target = context.lookup(value);
			if (target instanceof PDFStream) {
				pruneStreamResources(state, target);
			} else if (target instanceof PDFDict) {
				for (const [, inner] of target.entries()) {
					const stream = context.lookup(inner);
					if (stream instanceof PDFStream) pruneStreamResources(state, stream);
				}
			}
		}
	}
}

/** pdf-lib の読み出しは、型の合わない PDF で例外を投げる。そのときは undefined として扱う */
function lookupOrUndefined<T>(read: () => T): T | undefined {
	try {
		return read();
	} catch {
		return undefined;
	}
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

type PageDestination = {
	holder: PDFDict;
	key: PDFName;
	array: PDFArray;
	via: 'Dest' | 'A';
	/** 行き先のページオブジェクトへの参照（元の文書のページの一覧にあるとは限らない） */
	target: PDFRef;
};

/**
 * 注釈が持つ、この文書の中の行き先（[ページ /XYZ …] の形）をすべて返す（Dest と、GoTo アクションの D）。
 * 名前で持つ行き先は、名前の一覧から配列を引く。
 */
function findPageDestinations(
	lib: PdfLib,
	annot: PDFDict,
	named: NamedDestinations,
): PageDestination[] {
	const { PDFArray, PDFDict, PDFName, PDFRef } = lib;
	const context = annot.context;
	const candidates: Array<{
		holder: PDFDict;
		key: PDFName;
		via: 'Dest' | 'A';
	}> = [{ holder: annot, key: PDFName.of('Dest'), via: 'Dest' }];
	// アクションは、この文書の中へ移動するもの（GoTo）だけを扱う。
	// ほかのファイルへ移動するもの（GoToR など）の D は、この文書の行き先ではない
	const action = context.lookup(annot.get(PDFName.of('A')));
	if (
		action instanceof PDFDict &&
		action.lookup(PDFName.of('S')) === PDFName.of('GoTo')
	) {
		candidates.push({ holder: action, key: PDFName.of('D'), via: 'A' });
	}
	const found: PageDestination[] = [];
	for (const { holder, key, via } of candidates) {
		const value = context.lookup(holder.get(key));
		const name = destinationKey(lib, value);
		const array = name === null ? value : named.get(name);
		if (!(array instanceof PDFArray) || array.size() === 0) continue;
		const target = array.get(0);
		if (target instanceof PDFRef) {
			found.push({ holder, key, array, via, target });
		}
	}
	return found;
}

const pageObjectsCache = new WeakMap<PDFDocument, PDFDict[]>();

/** 文書にあるページオブジェクトをすべて返す（ページの一覧に入っていないものも含む） */
function allPageObjects(lib: PdfLib, doc: PDFDocument): PDFDict[] {
	const cached = pageObjectsCache.get(doc);
	if (cached) return cached;
	const { PDFDict, PDFName, PDFPageLeaf } = lib;
	const found: PDFDict[] = [];
	for (const [, object] of doc.context.enumerateIndirectObjects()) {
		if (!(object instanceof PDFDict)) continue;
		const type = lookupOrUndefined(() => object.lookup(PDFName.of('Type')));
		if (object instanceof PDFPageLeaf || type === PDFName.of('Page')) {
			found.push(object);
		}
	}
	pageObjectsCache.set(doc, found);
	return found;
}

/**
 * 分割のあとも残す、ページの項目。表示に要るものだけにする
 * （ページを開いたときのアクション、アプリの編集用データ、サムネイルなどは持っていかない）。
 */
const PAGE_KEYS = new Set([
	'Type',
	'Parent',
	'MediaBox',
	'CropBox',
	'BleedBox',
	'TrimBox',
	'ArtBox',
	'Rotate',
	'UserUnit',
	'Contents',
	'Resources',
	'Annots',
	'Group',
	'Tabs',
	'StructParents',
	'LastModified',
]);

/** 分割のあとも残す、入力欄（Widget）の項目。見た目と、その場で読める値だけにする */
const WIDGET_KEYS = new Set([
	'Type',
	'Subtype',
	'Rect',
	'AP',
	'AS',
	'F',
	'Border',
	'BS',
	'MK',
	'C',
	'H',
	'Contents',
	'NM',
	'M',
	'OC',
	'StructParent',
	'FT',
	'T',
	'TU',
	'TM',
	'Ff',
	'V',
	'DV',
	'DA',
	'Q',
	'MaxLen',
	'Opt',
	'A',
]);

/** 分割のあとも残すアクションの種類（リンクとして働くもの） */
const KEPT_ACTIONS = new Set([
	'URI',
	'GoTo',
	'GoToR',
	'GoToE',
	'Named',
	'Launch',
]);

/** ほかの注釈を指す項目。指す先が、選んだページの注釈でなければ外す */
const ANNOTATION_LINK_KEYS = ['Popup', 'IRT', 'Parent'];

/**
 * 分割で写す注釈を、選んだページの中で閉じたものにする。
 * 入力欄は見た目と値だけを残し、アクションはリンクとして働くものだけを残す。
 */
function isolateAnnotation(
	lib: PdfLib,
	annot: PDFDict,
	selectedAnnots: Set<PDFObject>,
	undo: UndoLog,
): void {
	const { PDFDict, PDFName, PDFRef, PDFStream } = lib;
	const context = annot.context;
	const remove = (dict: PDFDict, key: string) => {
		if (dict.has(PDFName.of(key)))
			setEntry(undo, dict, PDFName.of(key), undefined);
	};

	if (annot.lookup(PDFName.of('Subtype')) === PDFName.of('Widget')) {
		for (const [key] of annot.entries()) {
			if (!WIDGET_KEYS.has(latin1(key.asBytes()))) {
				setEntry(undo, annot, key, undefined);
			}
		}
		for (const key of ['V', 'DV']) {
			const value = context.lookup(annot.get(PDFName.of(key)));
			if (value instanceof PDFDict || value instanceof PDFStream) {
				remove(annot, key);
			}
		}
	} else {
		for (const key of ANNOTATION_LINK_KEYS) {
			const value = annot.get(PDFName.of(key));
			if (value instanceof PDFRef && !selectedAnnots.has(value)) {
				remove(annot, key);
			}
		}
	}

	remove(annot, 'AA');
	const action = context.lookup(annot.get(PDFName.of('A')));
	if (action instanceof PDFDict) {
		const kind = action.lookup(PDFName.of('S'));
		if (kind instanceof PDFName && KEPT_ACTIONS.has(latin1(kind.asBytes()))) {
			remove(action, 'Next');
			remove(action, 'SD');
		} else {
			remove(annot, 'A');
		}
	} else if (action !== undefined) {
		remove(annot, 'A');
	}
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
	selectedAnnots: Set<PDFObject>,
	named: NamedDestinations,
	options: CopyPagesOptions,
	prune: PruneState,
): LinkFixup[] {
	const { PDFArray, PDFDict, PDFName, PDFNull } = lib;
	const { undo } = prune;
	const context = page.doc.context;
	const fixups: LinkFixup[] = [];
	const keptAnnots: PDFDict[] = [];

	// 記事のつながり（ページをまたぐ読み順）は、写したあとの文書には持っていかない
	if (page.node.has(PDFName.of('B'))) {
		setEntry(undo, page.node, PDFName.of('B'), undefined);
	}
	if (options.isolate) {
		for (const [key] of page.node.entries()) {
			if (!PAGE_KEYS.has(latin1(key.asBytes()))) {
				setEntry(undo, page.node, key, undefined);
			}
		}
	}

	const annots = context.lookup(page.node.get(PDFName.of('Annots')));
	if (annots instanceof PDFArray) {
		const kept = PDFArray.withContext(context);
		for (let i = 0; i < annots.size(); i++) {
			const entry = annots.get(i);
			const annot = context.lookup(entry);
			if (!(annot instanceof PDFDict)) {
				// 分割では、形の分からない項目は持っていかない
				if (!options.isolate) kept.push(entry);
				continue;
			}
			// 注釈からページへの参照は、なくてもよい項目。写したあとのページの Annots から分かる
			if (annot.has(PDFName.of('P'))) {
				setEntry(undo, annot, PDFName.of('P'), undefined);
			}
			if (options.isolate) {
				isolateAnnotation(lib, annot, selectedAnnots, undo);
			}
			let dropped = false;
			const annotFixups: LinkFixup[] = [];
			for (const destination of findPageDestinations(lib, annot, named)) {
				if (selected.has(destination.target)) {
					// 行き先は、写したあとで新しいページに付け替える。それまでは null を置く
					const placeholder = PDFArray.withContext(context);
					placeholder.push(PDFNull);
					for (let j = 1; j < destination.array.size(); j++) {
						placeholder.push(destination.array.get(j));
					}
					setEntry(undo, destination.holder, destination.key, placeholder);
					annotFixups.push({
						annotIndex: kept.size(),
						via: destination.via,
						target: destination.target,
					});
					continue;
				}
				// 結合では全ページを選ぶ。ページの一覧にない行き先は、そのままにする
				if (!options.isolate && !pageRefs.has(destination.target)) continue;
				// 選んだページ以外への行き先は、写しても行き先がないので外す
				// （元の文書のページの一覧に入っていないページオブジェクトも同じ）。
				// リンクは注釈ごと外し、リンク以外（ボタンなど）は見た目を残して行き先だけを外す
				if (annot.lookup(PDFName.of('Subtype')) === PDFName.of('Link')) {
					dropped = true;
					break;
				}
				setEntry(
					undo,
					annot,
					PDFName.of(destination.via === 'Dest' ? 'Dest' : 'A'),
					undefined,
				);
			}
			if (dropped) continue;
			fixups.push(...annotFixups);
			kept.push(entry);
			keptAnnots.push(annot);
		}
		setEntry(undo, page.node, PDFName.of('Annots'), kept);
	} else if (annots !== undefined && options.isolate) {
		setEntry(undo, page.node, PDFName.of('Annots'), undefined);
	}

	if (options.isolate) prunePageResources(prune, page, keptAnnots);
	return fixups;
}

/**
 * src の indices（0始まり）のページを out へ写して返す（out への追加は呼び出し側）。
 * 写す前に、選んだページを、その中で閉じたものにする（リンクの行き先・注釈・Resources）。
 * 写し終えたら、リンクの行き先を新しいページへ付け替え、元の文書を元に戻す。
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
	const prune: PruneState = {
		lib,
		undo,
		pruned: new Set(),
		budget: MAX_NESTED_STREAMS,
	};
	const fixupsBySource = new Map<number, LinkFixup[]>();

	try {
		if (options.isolate) {
			// 選んでいないページは、写すあいだだけ中身のない殻にする
			// （元の文書のページの一覧に入っていないページオブジェクトも含める）
			const selectedNodes = new Set<PDFDict>(
				indices.map((index) => srcPages[index].node),
			);
			const others = new Set<PDFDict>([
				...srcPages.map((page) => page.node),
				...allPageObjects(lib, src),
			]);
			for (const node of others) {
				if (selectedNodes.has(node)) continue;
				for (const [key] of node.entries()) {
					setEntry(undo, node, key, undefined);
				}
			}
		}
		// 選んだページの注釈（ほかの注釈を指す項目が、この中に収まっているかを見るため）
		const selectedAnnots = new Set<PDFObject>();
		for (const index of new Set(indices)) {
			const annots = src.context.lookup(
				srcPages[index].node.get(PDFName.of('Annots')),
			);
			if (!(annots instanceof PDFArray)) continue;
			for (let i = 0; i < annots.size(); i++) selectedAnnots.add(annots.get(i));
		}
		for (const index of new Set(indices)) {
			fixupsBySource.set(
				index,
				prepareSelectedPage(
					lib,
					srcPages[index],
					pageRefs,
					selected,
					selectedAnnots,
					named,
					options,
					prune,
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
			const annots = lookupOrUndefined(() => copied[outIndex].node.Annots());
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
