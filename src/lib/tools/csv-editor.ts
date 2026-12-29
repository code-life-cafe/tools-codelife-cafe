import Papa from 'papaparse';

export interface CsvData {
	rows: string[][];
	colCount: number;
}

export type CsvTextEncoding = 'utf-8' | 'shift-jis' | 'utf-16le' | 'utf-16be';

/** 保存するときの文字コード。Shift_JIS は表せない文字があるため、保存の前に確かめる。 */
export type CsvSaveEncoding = 'utf8-bom' | 'utf8' | 'sjis';

/** 貼り付けたテキストや Excel から作るときの初期値。Excel でそのまま開ける。 */
export const DEFAULT_CSV_SAVE_ENCODING: CsvSaveEncoding = 'utf8-bom';

export const CSV_SAVE_ENCODING_LABEL: Record<CsvSaveEncoding, string> = {
	'utf8-bom': 'UTF-8（BOM付き・Excel向け）',
	utf8: 'UTF-8（BOMなし）',
	sjis: 'Shift_JIS',
};

export interface DecodedCsv {
	text: string;
	/** 読み込んだファイルと同じ形で保存するための文字コード */
	saveEncoding: CsvSaveEncoding;
}

/**
 * BOMを優先し、BOMなしでは厳密UTF-8、Shift-JISの順に試し、両方不正ならnullを返す。
 * 保存の文字コードは、読み込んだファイルに合わせる（UTF-16 は BOM 付きの UTF-8 にする）。
 */
export function decodeCsvFile(
	bytes: Uint8Array,
	encoding: CsvTextEncoding | 'auto' = 'auto',
): DecodedCsv | null {
	const decode = (label: CsvTextEncoding) => {
		try {
			return new TextDecoder(label, { fatal: true }).decode(bytes);
		} catch {
			throw new Error(
				'指定した文字コードで読み込めません。文字コードまたはファイルを確認してください。',
			);
		}
	};
	const hasUtf8Bom =
		bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
	const saveEncodingOf = (label: CsvTextEncoding): CsvSaveEncoding => {
		if (label === 'shift-jis') return 'sjis';
		if (label === 'utf-8') return hasUtf8Bom ? 'utf8-bom' : 'utf8';
		return 'utf8-bom';
	};
	const decoded = (label: CsvTextEncoding): DecodedCsv => ({
		text: decode(label),
		saveEncoding: saveEncodingOf(label),
	});
	if (encoding !== 'auto') return decoded(encoding);
	if (hasUtf8Bom) return decoded('utf-8');
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return decoded('utf-16le');
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return decoded('utf-16be');

	for (const label of ['utf-8', 'shift-jis'] as const) {
		try {
			return decoded(label);
		} catch {
			// 不正なバイトを置換文字へ変換せず、次の文字コードを試す。
		}
	}
	return null;
}

/** BOMを優先し、BOMなしでは厳密UTF-8、Shift-JISの順に試し、両方不正ならnullを返す。 */
export function decodeCsvBytes(
	bytes: Uint8Array,
	encoding: CsvTextEncoding | 'auto' = 'auto',
): string | null {
	return decodeCsvFile(bytes, encoding)?.text ?? null;
}

/**
 * 保存するファイル名。読み込んだファイルの名前に _edited を付け、拡張子は区切り文字に合わせる。
 * ファイルから読み込んでいないとき（貼り付けたテキスト）は edited.csv / edited.tsv。
 */
export function editedFileName(
	sourceName: string | null,
	delimiter: string,
): string {
	const ext = delimiter === '\t' ? 'tsv' : 'csv';
	if (!sourceName) return `edited.${ext}`;
	const dot = sourceName.lastIndexOf('.');
	const base = dot > 0 ? sourceName.slice(0, dot) : sourceName;
	return `${base}_edited.${ext}`;
}

export function exportCsvJson(data: CsvData, hasHeader: boolean): string {
	if (hasHeader && data.rows.length > 1) {
		const headers = data.rows[0].map((h, i) => h || `Column${i + 1}`);
		if (new Set(headers).size !== headers.length) {
			throw new Error(
				'ヘッダーが重複しているためJSONを保存できません。列名を変更するか、CSVで保存してください。',
			);
		}
		const jsonArray = data.rows
			.slice(1)
			.map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
		return JSON.stringify(jsonArray, null, 2);
	}
	return JSON.stringify(data.rows, null, 2);
}

const VALID_DELIMITERS = [',', '\t', ';', '|'];

export interface CsvEditorSettings {
	delimiter: string;
	hasHeader: boolean;
}

// 共有URL/localStorage経由の復元値を検証し、不正値はデフォルトへフォールバックする
export function sanitizeCsvEditorSettings(
	value: unknown,
	defaults: CsvEditorSettings,
): CsvEditorSettings {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		return defaults;
	}
	const v = value as Record<string, unknown>;
	const delimiter =
		typeof v.delimiter === 'string' && VALID_DELIMITERS.includes(v.delimiter)
			? v.delimiter
			: defaults.delimiter;
	const hasHeader =
		typeof v.hasHeader === 'boolean' ? v.hasHeader : defaults.hasHeader;
	return { delimiter, hasHeader };
}

// Excel-style column labels (A, B, ..., Z, AA, AB...)
export function getColumnLabel(index: number): string {
	let label = '';
	let i = index;
	while (i >= 0) {
		label = String.fromCharCode(65 + (i % 26)) + label;
		i = Math.floor(i / 26) - 1;
	}
	return label;
}

export function parseCsv(
	text: string,
	delimiter: string = ',',
): { data: CsvData; error?: string } {
	if (!text.trim()) {
		return { data: { rows: [], colCount: 0 } };
	}

	try {
		const results = Papa.parse<string[]>(text, {
			delimiter: delimiter,
			header: false,
			skipEmptyLines: false, // Keep all data
		});

		if (results.errors.length > 0 && results.data.length === 0) {
			return {
				data: { rows: [], colCount: 0 },
				error: results.errors[0].message,
			};
		}

		const rows = results.data;
		// 最後の改行は行の終わりの印で、次の空の行ではない。Papa が足す空の行を1つだけ外す（#1131）
		const last = rows[rows.length - 1];
		if (/[\r\n]$/.test(text) && last?.length === 1 && last[0] === '') {
			rows.pop();
		}
		const maxCols = Math.max(...rows.map((r) => r.length), 1);

		// Normalize all rows to have exactly `maxCols` elements
		const normalizedRows = rows.map((r) => {
			if (r.length < maxCols) {
				return [...r, ...Array(maxCols - r.length).fill('')];
			}
			return r.slice(0, maxCols);
		});

		return {
			data: {
				rows: normalizedRows,
				colCount: maxCols,
			},
		};
	} catch (err: unknown) {
		return {
			data: { rows: [], colCount: 0 },
			error:
				err instanceof Error
					? err.message
					: String(err) || 'CSVの解析に失敗しました。',
		};
	}
}

export function exportCsv(data: CsvData, delimiter: string = ','): string {
	if (data.rows.length === 0) return '';
	const text = Papa.unparse(data.rows, { delimiter });
	// 1列の表の最後が空の行だと、改行で終わる。読み直すと最後の改行と区別できず行が消えるので、"" と書く（#1131）
	return /[\r\n]$/.test(text) ? `${text}""` : text;
}
