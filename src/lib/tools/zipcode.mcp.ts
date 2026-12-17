import { defineMcpTool } from '../webmcp/define-tool.ts';
import { createZipLookup, formatAddress, normalizeZip } from './zipcode.ts';
import { fetchZipChunk } from './zipcode-chunk.ts';

const MAX_ZIP_INPUT_LENGTH = 20;

interface ZipcodeInput {
	zipcode: string;
}

interface ZipcodeOutput {
	zipcode: string;
	found: boolean;
	addresses: {
		prefecture: string;
		city: string;
		town: string;
		address: string;
	}[];
}

// 取得した上2桁のデータはページを開いている間だけメモリに持つ（画面の検索と同じ）
const zipLookup = createZipLookup(fetchZipChunk);

export const zipcodeMcpTool = defineMcpTool<ZipcodeInput, ZipcodeOutput>({
	toolId: 'zipcode',
	name: 'lookup_zipcode',
	// このツールだけは、このサイト自身の静的データを読み込む。定型の「外部送信なし」ではなく実際の動きを書く
	description:
		'Look up the Japanese address (prefecture, city, town) for a 7-digit postal code. The address data is a static file on this site, downloaded by the first two digits of the code; the full postal code is not sent anywhere and the lookup runs in the browser. / 日本の7桁の郵便番号から住所（都道府県・市区町村・町域）を調べる。住所データはこのサイト上の静的ファイルで、郵便番号の上2桁ごとのファイルを読み込む。郵便番号の全桁はどこにも送信せず、検索はブラウザ内で行う。',
	params: {
		zipcode: {
			type: 'string',
			maxLength: MAX_ZIP_INPUT_LENGTH,
			description:
				'7-digit postal code such as 100-0001 or 1000001 (hyphen, 〒 and full-width digits are accepted) / 7桁の郵便番号（例: 100-0001、1000001。ハイフン・〒・全角数字も可）',
		},
	},
	returns: {
		zipcode: {
			type: 'string',
			description: 'Normalized 7 digits / 正規化した7桁の郵便番号',
		},
		found: {
			type: 'boolean',
			description:
				'False when no address is registered for the code / 該当する住所がないときは false',
		},
		addresses: {
			type: 'array',
			description:
				'Matching addresses as {prefecture, city, town, address}. One postal code can cover several towns / 該当する住所（都道府県・市区町村・町域・連結した住所）。1つの郵便番号に複数の町域が該当することがある',
		},
	},
	annotations: { readOnlyHint: true },
	async handler(input) {
		const zipcode = normalizeZip(input.zipcode);
		if (!zipcode) {
			throw new Error(
				'郵便番号は7桁の数字で指定してください（例: 100-0001）。',
			);
		}
		let records: Awaited<ReturnType<typeof zipLookup.lookup>>;
		try {
			records = await zipLookup.lookup(zipcode);
		} catch {
			throw new Error(
				'住所データを読み込めませんでした。通信状態を確認して、もう一度お試しください。',
			);
		}
		return {
			zipcode,
			found: records.length > 0,
			addresses: records.map((record) => ({
				prefecture: record[1],
				city: record[2],
				town: record[3],
				address: formatAddress(record),
			})),
		};
	},
});
