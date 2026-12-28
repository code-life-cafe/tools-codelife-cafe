import { defineMcpTool } from '../webmcp/define-tool.ts';
import {
	describeLocalTool,
	limitOutput,
	MCP_MAX_TEXT_LENGTH,
} from '../webmcp/text-tool.ts';
import {
	convertKana,
	DEFAULT_KANA_SETTINGS,
	KANA_MODES,
	type KanaSettings,
	LONG_VOWEL_STYLES,
	ROMAJI_SYSTEMS,
} from './kana-converter.ts';

interface KanaConverterInput extends KanaSettings {
	text: string;
}

interface KanaConverterOutput {
	result: string;
}

export const kanaConverterMcpTool = defineMcpTool<
	KanaConverterInput,
	KanaConverterOutput
>({
	toolId: 'kana-converter',
	name: 'convert_kana',
	description: describeLocalTool(
		'Convert between hiragana, katakana and romaji. Kanji readings are not handled; characters that cannot be converted are kept as they are. In romaji-to-kana, a word containing an upper-case letter is converted only when the whole word can be written in kana (NHK, iPhone and the like are kept as they are).',
		'ひらがな・カタカナ・ローマ字を相互に変換する。漢字の読みは扱わず、変換できない文字はそのまま残す。ローマ字→かなでは、大文字を含む語は、語の全体をかなにできるときだけ変換する（NHK・iPhone などはそのまま残す）。',
	),
	params: {
		text: {
			type: 'string',
			maxLength: MCP_MAX_TEXT_LENGTH,
			description: 'Text to convert / 変換対象の文字列',
		},
		mode: {
			type: 'string',
			enum: KANA_MODES,
			description:
				'hira-to-kata, kata-to-hira, kana-to-romaji, romaji-to-hira or romaji-to-kata / ひらがな→カタカナ、カタカナ→ひらがな、かな→ローマ字、ローマ字→ひらがな、ローマ字→カタカナ',
		},
		system: {
			type: 'string',
			enum: ROMAJI_SYSTEMS,
			required: false,
			default: DEFAULT_KANA_SETTINGS.system,
			description:
				'Romanization system for kana-to-romaji (default: hepburn) / かな→ローマ字の方式（省略時: hepburn＝ヘボン式、kunrei＝訓令式）',
		},
		longVowel: {
			type: 'string',
			enum: LONG_VOWEL_STYLES,
			required: false,
			default: DEFAULT_KANA_SETTINGS.longVowel,
			description:
				'How to write the long vowel mark "ー" in kana-to-romaji: hyphen, repeat (the vowel) or macron (default: hyphen) / かな→ローマ字での長音「ー」の書き方（省略時: hyphen）',
		},
		upperCase: {
			type: 'boolean',
			required: false,
			default: DEFAULT_KANA_SETTINGS.upperCase,
			description:
				'Output romaji in upper case for kana-to-romaji (default: false) / かな→ローマ字を大文字で出力する（省略時: false）',
		},
		halfWidth: {
			type: 'boolean',
			required: false,
			default: DEFAULT_KANA_SETTINGS.halfWidth,
			description:
				'Also convert half-width katakana in kata-to-hira (default: true) / カタカナ→ひらがなで半角カタカナも変換する（省略時: true）',
		},
	},
	returns: {
		result: { type: 'string', description: 'Converted text / 変換後の文字列' },
	},
	annotations: { readOnlyHint: true },
	handler(input) {
		const { text, ...settings } = input;
		return limitOutput({ result: convertKana(text, settings) });
	},
});
