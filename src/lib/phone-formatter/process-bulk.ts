/**
 * 複数の電話番号の一括パース。
 * awesome-phonenumber（parse.ts）に依存するため、画面からは最初の変換時に遅延読み込みする（#749）。
 * CSVの読み書き（bulk.ts）はこのファイルに依存しない。
 */
import { parsePhoneNumber } from './parse.ts';
import type { BulkResult, ParseResult } from './types.ts';

export { parsePhoneNumber };

export const MAX_BULK_ITEMS = 10000;

/**
 * 複数の電話番号文字列を一括でパースする
 *
 * @param inputs - 電話番号の配列
 * @param defaultCountry - デフォルト国コード（デフォルト: 'JP'）
 * @returns BulkResult
 * @throws Error - 10,000件超過の場合
 */
export function processBulk(
	inputs: string[],
	defaultCountry: string = 'JP',
): BulkResult {
	if (inputs.length > MAX_BULK_ITEMS) {
		throw new Error(
			`処理できる電話番号の上限は${MAX_BULK_ITEMS.toLocaleString()}件です。件数を減らしてから再度お試しください。`,
		);
	}

	const results: ParseResult[] = inputs
		.filter((input) => input.trim() !== '')
		.map((input) => parsePhoneNumber(input, defaultCountry));

	const validCount = results.filter((r) => r.valid).length;
	const invalidCount = results.filter((r) => !r.valid).length;

	return {
		results,
		summary: {
			total: results.length,
			valid: validCount,
			invalid: invalidCount,
		},
	};
}
