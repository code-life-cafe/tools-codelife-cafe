/**
 * 一括処理モジュール
 * 複数の電話番号をCSV形式で入力・変換・出力する
 */
import Papa from 'papaparse';
import { neutralizeCsvFormula } from '../tools/csv-formula.ts';
import { getNumberTypeLabel } from './classify.ts';
import type { ParseResult } from './types.ts';

/** 電話番号らしいセルか（市外局番の0が消えた9桁から、国際番号の最大15桁まで） */
function looksLikePhoneNumber(cell: string): boolean {
	const value = cell
		.normalize('NFKC')
		.trim()
		.replace(/^(?:tel|phone|電話(?:番号)?)\s*:?\s*/i, '');
	if (!/^[+(]?\d[\d\s().\-‐‑‒–—―−ー]*$/.test(value)) return false;
	const digits = value.replace(/\D/g, '').length;
	return digits >= 9 && digits <= 15;
}

/**
 * CSVの1行目から、見出しの行かどうかと、電話番号の列を見分ける（#1160）
 * 1行目に電話番号らしいセルがあれば、見出しではなくデータの行とみなす。
 *
 * @param firstRow - CSVの1行目
 */
export function detectCsvLayout(firstRow: string[]): {
	hasHeader: boolean;
	column: number;
} {
	const phoneColumn = firstRow.findIndex(looksLikePhoneNumber);
	if (phoneColumn >= 0) return { hasHeader: false, column: phoneColumn };
	const labelColumn = firstRow.findIndex((cell) =>
		/電話|tel|phone|番号/i.test(cell),
	);
	return { hasHeader: true, column: Math.max(labelColumn, 0) };
}

/**
 * CSVテキストから特定カラムの電話番号を抽出する
 *
 * @param csvText - CSVのテキスト内容
 * @param columnIndex - 対象カラムのインデックス（0始まり）
 * @param hasHeader - ヘッダー行があるか
 * @returns 電話番号文字列の配列
 */
export function parseCsvColumn(
	csvText: string,
	columnIndex: number,
	hasHeader: boolean,
): string[] {
	const result = Papa.parse<string[]>(csvText, {
		header: false,
		skipEmptyLines: true,
	});

	const rows = result.data as string[][];
	const startRow = hasHeader ? 1 : 0;

	return rows
		.slice(startRow)
		.map((row) => row[columnIndex] ?? '')
		.filter((val) => val.trim() !== '');
}

/**
 * ParseResultの配列からCSV文字列を生成する
 * UTF-8 BOM付き（Excel対応）
 *
 * @param results - ParseResultの配列
 * @param includeColumns - 含めるカラム名の配列
 * @returns CSV文字列（BOM付きUTF-8）
 */
export function generateCsvOutput(
	results: ParseResult[],
	includeColumns: string[],
): string {
	type Row = Record<string, string>;

	const columnLabels: Record<string, string> = {
		input: '入力',
		e164: 'E.164',
		international: '国際表記',
		national: '国内表記',
		rfc3966: 'RFC3966',
		type: '種別',
		region: '地域',
		valid: '有効',
	};

	// ヘッダー行
	const headers = includeColumns.map((col) => columnLabels[col] ?? col);

	// データ行
	const rows = results.map((result): Row => {
		const row: Row = {};

		for (const col of includeColumns) {
			switch (col) {
				case 'input':
					row[columnLabels[col]] = neutralizeCsvFormula(result.input);
					break;
				case 'e164':
					row[columnLabels[col]] = result.formats?.e164 ?? '';
					break;
				case 'international':
					row[columnLabels[col]] = result.formats?.international ?? '';
					break;
				case 'national':
					row[columnLabels[col]] = result.formats?.national ?? '';
					break;
				case 'rfc3966':
					row[columnLabels[col]] = result.formats?.rfc3966 ?? '';
					break;
				case 'type':
					row[columnLabels[col]] = getNumberTypeLabel(result.numberType);
					break;
				case 'region':
					row[columnLabels[col]] = result.regionName ?? '';
					break;
				case 'valid':
					row[columnLabels[col]] = result.valid ? '有効' : '無効';
					break;
				default:
					row[columnLabels[col]] = '';
			}
		}

		return row;
	});

	// BOM付きCSV生成
	const csv = Papa.unparse({
		fields: headers,
		data: rows.map((row) => headers.map((h) => row[h] ?? '')),
	});
	return `\uFEFF${csv}`; // UTF-8 BOM
}
