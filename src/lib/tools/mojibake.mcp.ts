import { defineMcpTool } from '../webmcp/define-tool.ts';
import { describeLocalTool, limitOutput } from '../webmcp/text-tool.ts';
import {
	analyzeMojibake,
	MAX_MOJIBAKE_CANDIDATES,
	MAX_MOJIBAKE_INPUT_LENGTH,
	MOJIBAKE_ENCODING_LABELS,
	MOJIBAKE_REASON_MESSAGES,
} from './mojibake.ts';

interface MojibakeInput {
	text: string;
}

interface MojibakeOutput {
	found: boolean;
	candidates: {
		text: string;
		actualEncoding: string;
		shownAsEncoding: string;
		times: number;
		description: string;
		lostCount: number;
	}[];
	notes: string[];
}

export const mojibakeMcpTool = defineMcpTool<MojibakeInput, MojibakeOutput>({
	toolId: 'mojibake',
	name: 'restore_mojibake',
	description: describeLocalTool(
		`Restore garbled Japanese text (mojibake) caused by reading text in the wrong character encoding, e.g. "縺薙ｓ縺ｫ縺｡縺ｯ" (UTF-8 read as Shift_JIS) or "ã“ã‚“ã«ã¡ã¯" (UTF-8 read as Windows-1252). Returns up to ${MAX_MOJIBAKE_CANDIDATES} candidates, most natural Japanese first, each with the encodings that were mixed up. Characters whose data was already lost are shown as "�" and cannot be restored.`,
		`文字コードの取り違えで文字化けした日本語のテキスト（例: UTF-8 を Shift_JIS として読んだ「縺薙ｓ縺ｫ縺｡縺ｯ」、Windows-1252 として読んだ「ã“ã‚“ã«ã¡ã¯」）を元の文に戻す。日本語として自然な順に最大${MAX_MOJIBAKE_CANDIDATES}件の候補と、取り違えた文字コードを返す。すでにデータが失われた文字は「�」で示し、復元できない。`,
	),
	params: {
		text: {
			type: 'string',
			maxLength: MAX_MOJIBAKE_INPUT_LENGTH,
			description: `Garbled text as displayed, up to ${MAX_MOJIBAKE_INPUT_LENGTH.toLocaleString('en-US')} characters / 文字化けして表示されているテキスト（${MAX_MOJIBAKE_INPUT_LENGTH.toLocaleString('ja-JP')}文字まで）`,
		},
	},
	returns: {
		found: {
			type: 'boolean',
			description:
				'False when no candidate was found / 候補が見つからなければ false',
		},
		candidates: {
			type: 'array',
			description:
				'Candidates as {text, actualEncoding, shownAsEncoding, times, description, lostCount}. lostCount is the number of places that could not be restored (shown as "�") / 候補（復元した文・本来の文字コード・読み違えた文字コード・取り違えが重なった回数・説明・復元できなかった箇所の数）',
		},
		notes: {
			type: 'array',
			description:
				'Notes in Japanese on why nothing was found or why a candidate is incomplete / 候補がない理由や、候補が不完全な理由（日本語）',
		},
	},
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	handler(input) {
		const result = analyzeMojibake(input.text);
		if (result.reasons.includes('empty')) {
			throw new Error('文字化けしたテキストを入力してください。');
		}
		if (result.reasons.includes('too-long')) {
			throw new Error(MOJIBAKE_REASON_MESSAGES['too-long']);
		}
		return limitOutput({
			found: result.candidates.length > 0,
			candidates: result.candidates.map((candidate) => ({
				text: candidate.text,
				actualEncoding: MOJIBAKE_ENCODING_LABELS[candidate.actual],
				shownAsEncoding: MOJIBAKE_ENCODING_LABELS[candidate.shownAs],
				times: candidate.times,
				description: candidate.description,
				lostCount: candidate.lostCount,
			})),
			notes: result.reasons.map((reason) => MOJIBAKE_REASON_MESSAGES[reason]),
		});
	},
});
