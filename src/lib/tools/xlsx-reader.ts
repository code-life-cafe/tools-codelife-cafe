export type SheetData = { name: string; rows: string[][] };
export type XlsxParseResult = { sheets: SheetData[]; activeSheet: number };

export function isDecompressionStreamSupported(): boolean {
	return typeof DecompressionStream !== 'undefined';
}

export function excelSerialToDate(
	serial: number,
	is1904: boolean = false,
): Date {
	if (is1904) {
		const epoch = Date.UTC(1904, 0, 1);
		return new Date(epoch + Math.round(serial * 86400000));
	}
	let adjusted = serial;
	if (serial > 60) {
		adjusted -= 1;
	}
	const epoch = Date.UTC(1899, 11, 31);
	return new Date(epoch + Math.round(adjusted * 86400000));
}

function formatDateISO(date: Date): string {
	const y = date.getUTCFullYear();
	const m = String(date.getUTCMonth() + 1).padStart(2, '0');
	const d = String(date.getUTCDate()).padStart(2, '0');
	const hh = date.getUTCHours();
	const mm = date.getUTCMinutes();
	const ss = date.getUTCSeconds();
	if (hh === 0 && mm === 0 && ss === 0) {
		return `${y}-${m}-${d}`;
	}
	return `${y}-${m}-${d} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

// 軽量 XML Node インターフェース
export interface SimpleXmlNode {
	tagName: string;
	getAttribute(name: string): string | null;
	textContent: string;
	querySelector(selector: string): SimpleXmlNode | null;
	querySelectorAll(selector: string): SimpleXmlNode[];
}

/**
 * 環境に応じた XML パース（DOMParser またはフォールバック）
 */
export function parseXmlString(xmlText: string): SimpleXmlNode {
	if (typeof DOMParser !== 'undefined') {
		const parser = new DOMParser();
		const doc = parser.parseFromString(xmlText, 'text/xml');
		const wrapDomNode = (node: Element): SimpleXmlNode => ({
			tagName: node.tagName,
			getAttribute: (name) => node.getAttribute(name),
			textContent: node.textContent ?? '',
			querySelector: (sel) => {
				const el = node.querySelector(sel);
				return el ? wrapDomNode(el) : null;
			},
			querySelectorAll: (sel) => {
				const els = Array.from(node.querySelectorAll(sel));
				return els.map(wrapDomNode);
			},
		});
		return wrapDomNode(doc.documentElement);
	}

	// 軽量フォールバック XML パーサー (DOMParser が利用できない環境用)
	return createFallbackXmlTree(xmlText);
}

/** 展開後の1エントリあたりの上限（20MB）。Zip Bomb対策。 */
export const MAX_ENTRY_DECOMPRESSED_BYTES = 20 * 1024 * 1024;
/** 展開後の全エントリ合計上限（60MB）。Zip Bomb対策。 */
export const MAX_TOTAL_DECOMPRESSED_BYTES = 60 * 1024 * 1024;
/** パース可能な最大行数（100,000行）。Sparse座標による巨大配列確保防止。 */
export const MAX_PARSE_ROWS = 100_000;
/** パース可能な最大列数（1,000列）。 */
export const MAX_PARSE_COLS = 1_000;
/** パース可能な最大総セル数（2,000,000セル）。 */
export const MAX_TOTAL_CELLS = 2_000_000;

function escapeRegExp(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** DOMParserと同様に、属性中の引用符などの文字参照を1回だけ復元する。 */
function decodeXmlAttribute(value: string): string {
	const entities: Record<string, string> = {
		quot: '"',
		apos: "'",
		amp: '&',
		lt: '<',
		gt: '>',
	};
	return value.replace(
		/&(#x[0-9a-f]+|#\d+|quot|apos|amp|lt|gt);/gi,
		(match, entity: string) => {
			if (!entity.startsWith('#')) return entities[entity] ?? match;
			const codePoint =
				entity[1].toLowerCase() === 'x'
					? Number.parseInt(entity.slice(2), 16)
					: Number.parseInt(entity.slice(1), 10);
			return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
		},
	);
}

type DateFormatKind = 'none' | 'date' | 'time';

/**
 * 表示用リテラル、色・条件・ロケールを除き、日付/時刻トークンを検出する。
 * 年・日のトークンがなく、時・秒（または経過時間）を持つ書式は 'time'（時刻だけ）とする。
 * 「m」は月と分のどちらにもなるが、時・秒と一緒なら分、単独なら月として扱う。
 */
function classifyDateFormat(code: string): DateFormatKind {
	let quoted = false;
	let hasDatePart = false;
	let hasTimePart = false;
	let hasMonthOrMinute = false;
	for (let i = 0; i < code.length; i++) {
		const char = code[i];
		if (char === '\\') {
			i++;
		} else if (char === '"') {
			quoted = !quoted;
		} else if (quoted) {
			// 引用された文字列は日付・時刻トークンとして扱わない。
		} else if (char === '_' || char === '*') {
			i++;
		} else if (char === '[') {
			const end = code.indexOf(']', i + 1);
			if (end === -1) break;
			// [h]/[mm]/[ss]は経過時間なので、他の角括弧指定と区別する。
			if (/^(h+|m+|s+)$/i.test(code.slice(i + 1, end))) hasTimePart = true;
			i = end;
		} else if (/[yd]/i.test(char)) {
			hasDatePart = true;
		} else if (/[hs]/i.test(char)) {
			hasTimePart = true;
		} else if (/m/i.test(char)) {
			hasMonthOrMinute = true;
		}
	}
	if (hasDatePart) return 'date';
	if (hasTimePart) return 'time';
	return hasMonthOrMinute ? 'date' : 'none';
}

/**
 * 組み込みの書式番号を日付・時刻に分類する。
 * 27〜36・50〜58 は日本語環境の組み込み書式（ECMA-376 Part 1, 18.8.30）で、
 * 32・33（h"時"mm"分" など）だけが時刻、ほかは日付。
 */
function classifyBuiltInFormat(numFmtId: number): DateFormatKind {
	if (
		(numFmtId >= 18 && numFmtId <= 21) ||
		(numFmtId >= 45 && numFmtId <= 47) ||
		numFmtId === 32 ||
		numFmtId === 33
	)
		return 'time';
	if (
		(numFmtId >= 14 && numFmtId <= 22) ||
		(numFmtId >= 27 && numFmtId <= 36) ||
		(numFmtId >= 50 && numFmtId <= 58)
	)
		return 'date';
	return 'none';
}

/** 1日未満のシリアル値（時刻だけの値）を HH:MM:SS にする。 */
function formatTimeOfDay(serial: number): string {
	// 23:59:59.5 以上は、Excel の表示と同じく 00:00:00 に繰り上げる。
	const totalSeconds = Math.round(serial * 86400) % 86400;
	const hh = Math.floor(totalSeconds / 3600);
	const mm = Math.floor((totalSeconds % 3600) / 60);
	const ss = totalSeconds % 60;
	return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/**
 * ふりがな（rPh）を取り除く。日本語入力で打ったセルには Excel がふりがなを保存していて、
 * その中にも t 要素があるため、残したままだと本文に読みがなが混ざる。
 * 閉じタグのない rPh が並んだ入力でも時間が2乗にならないよう、indexOf で1回だけ走査する。
 */
export function stripPhoneticRuns(xml: string): string {
	let from = xml.indexOf('<rPh');
	if (from === -1) return xml;
	let out = '';
	let copied = 0;
	while (from !== -1) {
		const next = xml[from + 4];
		const isRPhTag =
			next === '>' || next === '/' || (next !== undefined && /\s/.test(next));
		if (!isRPhTag) {
			from = xml.indexOf('<rPh', from + 4);
			continue;
		}
		const tagEnd = xml.indexOf('>', from);
		if (tagEnd === -1) break;
		let end: number;
		if (xml[tagEnd - 1] === '/') {
			end = tagEnd + 1;
		} else {
			const close = xml.indexOf('</rPh>', tagEnd);
			if (close === -1) break;
			end = close + 6;
		}
		out += xml.slice(copied, from);
		copied = end;
		from = xml.indexOf('<rPh', end);
	}
	return out + xml.slice(copied);
}

function createFallbackXmlTree(xml: string): SimpleXmlNode {
	// タグを洗出し、簡易なノード木を構築する
	function parseElement(str: string): SimpleXmlNode {
		const tagMatch = str.match(/^<([^\s/>]+)/);
		const tagName = tagMatch ? tagMatch[1] : '';

		const getAttribute = (name: string): string | null => {
			const escapedName = escapeRegExp(name);
			const attrRegex = new RegExp(`${escapedName}=(?:"([^"]*)"|'([^']*)')`);
			const m = str.match(attrRegex);
			if (m) return decodeXmlAttribute(m[1] ?? m[2] ?? '');
			return null;
		};

		// textContent 抽出
		const textContent = str.replace(/<[^>]+>/g, '').trim();

		const querySelectorAll = (selector: string): SimpleXmlNode[] => {
			const results: SimpleXmlNode[] = [];
			const escapedSelector = escapeRegExp(selector);
			const regex = new RegExp(
				`<${escapedSelector}(\\s[^>]*)?>([\\s\\S]*?)</${escapedSelector}>|<${escapedSelector}(\\s[^>]*)?/>`,
				'g',
			);
			let match: RegExpExecArray | null = null;
			// biome-ignore lint/suspicious/noAssignInExpressions: regex exec loop
			while ((match = regex.exec(str)) !== null) {
				results.push(parseElement(match[0]));
			}
			return results;
		};

		const querySelector = (selector: string): SimpleXmlNode | null => {
			const list = querySelectorAll(selector);
			return list.length > 0 ? list[0] : null;
		};

		return {
			tagName,
			getAttribute,
			textContent,
			querySelector,
			querySelectorAll,
		};
	}

	return parseElement(xml.trim());
}

/**
 * セル参照 (例: "A1", "BC12") を行・列の 0-indexed インデックスに変換
 */

export function cellRefToCoords(ref: string): { row: number; col: number } {
	const match = ref.match(/^([A-Z]+)(\d+)$/);
	if (!match) return { row: 0, col: 0 };
	const colStr = match[1];
	const rowStr = match[2];
	let col = 0;
	for (let i = 0; i < colStr.length; i++) {
		col = col * 26 + (colStr.charCodeAt(i) - 64);
	}
	return { row: Number(rowStr) - 1, col: col - 1 };
}

/**
 * ZIP構造からエントリを取り出して解凍する純TS実装
 */
async function unzipXlsx(buffer: ArrayBuffer): Promise<Map<string, string>> {
	const view = new DataView(buffer);
	const bytes = new Uint8Array(buffer);
	const len = buffer.byteLength;

	// EOCD (End of Central Directory) 検索
	let eocdOffset = -1;
	for (let i = len - 22; i >= 0; i--) {
		if (view.getUint32(i, true) === 0x06054b50) {
			eocdOffset = i;
			break;
		}
	}
	if (eocdOffset === -1) {
		throw new Error(
			'ファイルが破損しているか、有効な .xlsx (ZIP) ファイルではありません。',
		);
	}

	const cdRecords = view.getUint16(eocdOffset + 10, true);
	const cdOffset = view.getUint32(eocdOffset + 16, true);

	const entries = new Map<string, string>();
	const textDecoder = new TextDecoder('utf-8');
	let totalDecompressedBytes = 0;

	let currCd = cdOffset;
	for (let i = 0; i < cdRecords; i++) {
		if (currCd + 46 > len || view.getUint32(currCd, true) !== 0x02014b50) {
			break;
		}
		const method = view.getUint16(currCd + 10, true);
		const compSize = view.getUint32(currCd + 20, true);
		const nameLen = view.getUint16(currCd + 28, true);
		const extraLen = view.getUint16(currCd + 30, true);
		const commentLen = view.getUint16(currCd + 32, true);
		const localOffset = view.getUint32(currCd + 42, true);

		const nameBytes = bytes.subarray(currCd + 46, currCd + 46 + nameLen);
		const fileName = textDecoder.decode(nameBytes);

		currCd += 46 + nameLen + extraLen + commentLen;

		if (
			localOffset + 30 > len ||
			view.getUint32(localOffset, true) !== 0x04034b50
		) {
			continue;
		}

		// XLSXのパースに必要な関連ファイルのみを展開対象とする（Zip Bomb / 不要展開対策）
		const isTargetFile =
			fileName === '[Content_Types].xml' ||
			fileName.startsWith('_rels/') ||
			fileName.startsWith('xl/');
		if (!isTargetFile) {
			continue;
		}

		const localNameLen = view.getUint16(localOffset + 26, true);
		const localExtraLen = view.getUint16(localOffset + 28, true);
		const dataStart = localOffset + 30 + localNameLen + localExtraLen;

		const compBytes = bytes.subarray(dataStart, dataStart + compSize);

		let decompressedBytes: Uint8Array;
		if (method === 0) {
			// stored
			if (
				compBytes.byteLength > MAX_ENTRY_DECOMPRESSED_BYTES ||
				totalDecompressedBytes + compBytes.byteLength >
					MAX_TOTAL_DECOMPRESSED_BYTES
			) {
				throw new Error(
					`.xlsx ファイルの展開後サイズが安全上限を超えています (${fileName})。`,
				);
			}
			totalDecompressedBytes += compBytes.byteLength;
			decompressedBytes = compBytes;
		} else if (method === 8) {
			// deflate
			if (!isDecompressionStreamSupported()) {
				throw new Error(
					'お使いのブラウザは .xlsx ファイルの直接読み込みに対応していません。Excel で CSV としてエクスポートしてからお試しください。Chrome / Edge / Safari の最新版であれば直接読み込めます。',
				);
			}
			try {
				const ds = new DecompressionStream('deflate-raw');
				const writer = ds.writable.getWriter();
				// 上限超過で読み取りを中断すると書き込み側がrejectするため、未処理rejectionにしない
				writer.write(compBytes).catch(() => {});
				writer.close().catch(() => {});
				const reader = ds.readable.getReader();
				const chunks: Uint8Array[] = [];
				let entryBytes = 0;
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					entryBytes += value.byteLength;
					if (
						entryBytes > MAX_ENTRY_DECOMPRESSED_BYTES ||
						totalDecompressedBytes + entryBytes > MAX_TOTAL_DECOMPRESSED_BYTES
					) {
						await reader.cancel();
						throw new Error(
							`.xlsx ファイルの展開後サイズが安全上限を超えています (${fileName})。`,
						);
					}
					chunks.push(value);
				}
				totalDecompressedBytes += entryBytes;
				const merged = new Uint8Array(entryBytes);
				let offset = 0;
				for (const chunk of chunks) {
					merged.set(chunk, offset);
					offset += chunk.byteLength;
				}
				decompressedBytes = merged;
			} catch (err) {
				throw new Error(
					`.xlsx ファイルの解凍に失敗しました (${fileName}): ${err instanceof Error ? err.message : String(err)}`,
				);
			}
		} else {
			throw new Error(`未対応の圧縮形式 (${method}) が使用されています。`);
		}

		entries.set(fileName, textDecoder.decode(decompressedBytes));
	}

	return entries;
}

/**
 * ArrayBuffer または File から .xlsx をパースする
 */
export async function parseXlsx(
	file: File | ArrayBuffer,
): Promise<XlsxParseResult> {
	const byteLength = file instanceof File ? file.size : file.byteLength;
	if (byteLength > 20 * 1024 * 1024) {
		throw new Error('ファイルサイズが制限（20MB）を超えています。');
	}

	const buffer = file instanceof File ? await file.arrayBuffer() : file;
	const entries = await unzipXlsx(buffer);

	const workbookXml = entries.get('xl/workbook.xml');
	if (!workbookXml) {
		throw new Error(
			'有効な Excel ファイル構造が見つかりません (xl/workbook.xml 欠落)。',
		);
	}

	const wbDoc = parseXmlString(workbookXml);

	// 日付系設定 (1904)
	const wbPr = wbDoc.querySelector('workbookPr');
	const is1904 =
		wbPr?.getAttribute('date1904') === '1' ||
		wbPr?.getAttribute('date1904') === 'true';

	// シート一覧と rId
	const sheetNodes = wbDoc.querySelectorAll('sheet');
	const sheetList: { name: string; rId: string }[] = [];
	for (const sNode of sheetNodes) {
		const name = sNode.getAttribute('name') ?? 'Sheet';
		const rId = sNode.getAttribute('r:id') ?? sNode.getAttribute('id') ?? '';
		sheetList.push({ name, rId });
	}

	// rId -> sheetPath マッピング (xl/_rels/workbook.xml.rels)
	const relsPathMap = new Map<string, string>();
	const relsXml = entries.get('xl/_rels/workbook.xml.rels');
	if (relsXml) {
		const relsDoc = parseXmlString(relsXml);
		const relNodes = relsDoc.querySelectorAll('Relationship');
		for (const rNode of relNodes) {
			const id = rNode.getAttribute('Id');
			const target = rNode.getAttribute('Target');
			if (id && target) {
				const normalizedTarget = target.replace(/^\//, '');
				const fullPath = normalizedTarget.startsWith('xl/')
					? normalizedTarget
					: `xl/${normalizedTarget}`;
				relsPathMap.set(id, fullPath);
			}
		}
	}

	// Shared Strings 解析 (xl/sharedStrings.xml)
	const sharedStrings: string[] = [];
	const sstXml = entries.get('xl/sharedStrings.xml');
	if (sstXml) {
		const sstDoc = parseXmlString(stripPhoneticRuns(sstXml));
		const siNodes = sstDoc.querySelectorAll('si');
		for (const si of siNodes) {
			const tNodes = si.querySelectorAll('t');
			const str = tNodes.map((t) => t.textContent).join('');
			sharedStrings.push(str);
		}
	}

	// Styles 解析 (xl/styles.xml) - 日付判定
	const dateStyles = new Map<number, 'date' | 'time'>();
	const stylesXml = entries.get('xl/styles.xml');
	if (stylesXml) {
		const stylesDoc = parseXmlString(stylesXml);
		const customDateFmts = new Map<number, DateFormatKind>();
		const numFmtNodes = stylesDoc.querySelectorAll('numFmt');
		for (const nf of numFmtNodes) {
			const id = Number(nf.getAttribute('numFmtId'));
			const code = nf.getAttribute('formatCode') ?? '';
			customDateFmts.set(id, classifyDateFormat(code));
		}

		const cellXfsNode = stylesDoc.querySelector('cellXfs');
		const xfNodes = cellXfsNode ? cellXfsNode.querySelectorAll('xf') : [];
		let styleIdx = 0;
		for (const xf of xfNodes) {
			const numFmtId = Number(xf.getAttribute('numFmtId') ?? 0);
			const custom = customDateFmts.get(numFmtId) ?? 'none';
			const kind = custom !== 'none' ? custom : classifyBuiltInFormat(numFmtId);
			if (kind !== 'none') dateStyles.set(styleIdx, kind);
			styleIdx++;
		}
	}

	// 各シートのパース
	const sheets: SheetData[] = [];
	for (let idx = 0; idx < sheetList.length; idx++) {
		const info = sheetList[idx];
		const sheetPath =
			relsPathMap.get(info.rId) ?? `xl/worksheets/sheet${idx + 1}.xml`;
		const sheetXml = entries.get(sheetPath);

		if (!sheetXml) {
			sheets.push({ name: info.name, rows: [] });
			continue;
		}

		const sheetDoc = parseXmlString(stripPhoneticRuns(sheetXml));
		const cNodes = sheetDoc.querySelectorAll('c');

		let maxRow = 0;
		let maxCol = 0;
		const cellMap = new Map<string, string>();

		for (const cNode of cNodes) {
			const ref = cNode.getAttribute('r');
			if (!ref) continue;
			const { row, col } = cellRefToCoords(ref);
			if (row >= MAX_PARSE_ROWS || col >= MAX_PARSE_COLS) {
				throw new Error(
					'シートの行数または列数が多すぎるため表示できません（最大100,000行・1,000列）。',
				);
			}
			if (row > maxRow) maxRow = row;
			if (col > maxCol) maxCol = col;
			if ((maxRow + 1) * (maxCol + 1) > MAX_TOTAL_CELLS) {
				throw new Error(
					'シートのセル総数が多すぎるため表示できません（最大2,000,000セル）。',
				);
			}

			const type = cNode.getAttribute('t');
			const styleIdx = Number(cNode.getAttribute('s') ?? -1);
			const vNode = cNode.querySelector('v');
			const rawVal = vNode ? vNode.textContent : '';

			let cellVal = '';
			if (type === 's') {
				const ssIdx = Number(rawVal);
				cellVal = sharedStrings[ssIdx] ?? '';
			} else if (type === 'inlineStr') {
				const tNodes = cNode.querySelectorAll('t');
				cellVal = tNodes.map((t) => t.textContent).join('');
			} else if (type === 'b') {
				cellVal = rawVal === '1' ? 'TRUE' : 'FALSE';
			} else if (type === 'str' || type === 'e') {
				cellVal = rawVal;
			} else {
				// 数値または日付
				if (rawVal !== '') {
					const num = Number(rawVal);
					const dateKind = dateStyles.get(styleIdx);
					if (
						!Number.isNaN(num) &&
						dateKind === 'time' &&
						num >= 0 &&
						num < 1
					) {
						// 時刻だけの書式で、値も1日未満なら、日付（1899-12-31）を付けない。
						cellVal = formatTimeOfDay(num);
					} else if (!Number.isNaN(num) && dateKind !== undefined) {
						cellVal = formatDateISO(excelSerialToDate(num, is1904));
					} else {
						cellVal = rawVal;
					}
				}
			}

			cellMap.set(`${row},${col}`, cellVal);
		}

		const rows: string[][] = [];
		for (let r = 0; r <= maxRow; r++) {
			const rowData: string[] = [];
			for (let c = 0; c <= maxCol; c++) {
				rowData.push(cellMap.get(`${r},${c}`) ?? '');
			}
			rows.push(rowData);
		}

		sheets.push({ name: info.name, rows });
	}

	return {
		sheets,
		activeSheet: 0,
	};
}
