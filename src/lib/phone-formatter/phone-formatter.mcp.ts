import { defineMcpTool } from '../webmcp/define-tool.ts';
import { describeLocalTool } from '../webmcp/text-tool.ts';
import { getNumberTypeLabel } from './classify.ts';
import type { NumberType } from './types.ts';

const MAX_PHONE_INPUT_LENGTH = 50;

interface PhoneInput {
	number: string;
}

interface PhoneOutput {
	e164: string;
	international: string;
	national: string;
	rfc3966: string;
	numberType: NumberType;
	numberTypeLabel: string;
	regionName: string;
	countryCode: string;
}

export const phoneFormatterMcpTool = defineMcpTool<PhoneInput, PhoneOutput>({
	toolId: 'phone-formatter',
	name: 'format_phone_number',
	description: describeLocalTool(
		'Validate a phone number and convert it to E.164, international, national (hyphenated) and RFC 3966 formats. Numbers without a country code are read as Japanese numbers; the result also tells the number type (fixed, mobile, IP phone, toll-free, etc.) and, for Japanese fixed lines, the area.',
		'電話番号を検証し、E.164・国際表記・国内表記（ハイフン付き）・RFC 3966 に変換する。国番号のない番号は日本の番号として読む。番号の種別（固定・携帯・IP電話・フリーダイヤルなど）と、日本の固定電話は地域名も返す。',
	),
	params: {
		number: {
			type: 'string',
			maxLength: MAX_PHONE_INPUT_LENGTH,
			description:
				'Phone number such as 03-1234-5678, 09012345678 or +81 90 1234 5678 (full-width digits are accepted) / 電話番号（例: 03-1234-5678、09012345678、+81 90 1234 5678。全角も可）',
		},
	},
	returns: {
		e164: { type: 'string', description: 'E.164, e.g. +81312345678' },
		international: {
			type: 'string',
			description: 'International format / 国際表記',
		},
		national: {
			type: 'string',
			description: 'National format with hyphens / 国内表記（ハイフン付き）',
		},
		rfc3966: { type: 'string', description: 'RFC 3966 tel: URI' },
		numberType: {
			type: 'string',
			description:
				'fixed, mobile, ip_phone, toll_free, premium, pager or unknown / 番号の種別',
		},
		numberTypeLabel: {
			type: 'string',
			description: 'Number type in Japanese / 種別の日本語名',
		},
		regionName: {
			type: 'string',
			description:
				'Area name for Japanese fixed lines ("" when not available) / 日本の固定電話の地域名（分からないときは空文字）',
		},
		countryCode: {
			type: 'string',
			description: 'Region code such as JP or US / 国・地域コード',
		},
	},
	annotations: { readOnlyHint: true },
	async handler(input) {
		if (input.number.trim() === '') {
			throw new Error('電話番号を入力してください。');
		}
		// 解析ライブラリは画面と同じく、使うときにだけ読み込む（#749）
		const { parsePhoneNumber } = await import('./process-bulk.ts');
		const result = parsePhoneNumber(input.number);
		if (!result.valid || !result.formats) {
			// 画面と同じ固定文。入力した番号はエラー文に含めない
			throw new Error(
				result.error ??
					'有効な電話番号ではありません。正しい形式で入力してください。',
			);
		}
		return {
			...result.formats,
			numberType: result.numberType,
			numberTypeLabel: getNumberTypeLabel(result.numberType),
			regionName: result.regionName ?? '',
			countryCode: result.countryCode,
		};
	},
});
