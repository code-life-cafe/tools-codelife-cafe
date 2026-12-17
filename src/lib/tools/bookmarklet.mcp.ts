import { defineMcpTool } from '../webmcp/define-tool.ts';
import {
	describeLocalTool,
	limitOutput,
	MCP_MAX_OUTPUT_BYTES,
	MCP_MAX_TEXT_LENGTH,
} from '../webmcp/text-tool.ts';
import {
	type Direction,
	decodeBookmarklet,
	detectDirection,
	encodeBookmarklet,
} from './bookmarklet.ts';

const DIRECTIONS = ['auto', 'encode', 'decode'] as const;
type DirectionMode = (typeof DIRECTIONS)[number];

interface BookmarkletInput {
	code: string;
	direction: DirectionMode;
	iife: boolean;
	minify: boolean;
}

interface BookmarkletOutput {
	direction: Direction;
	output: string;
}

export const bookmarkletMcpTool = defineMcpTool<
	BookmarkletInput,
	BookmarkletOutput
>({
	toolId: 'bookmarklet',
	name: 'convert_bookmarklet',
	description: describeLocalTool(
		'Convert JavaScript into a "javascript:" bookmarklet URL, or decode a bookmarklet back into readable JavaScript. The code is only converted as text and is never executed.',
		'JavaScriptを「javascript:」形式のブックマークレットに変換する。ブックマークレットを読みやすいJavaScriptへ戻すこともできる。コードは文字列として変換するだけで実行しない。',
	),
	params: {
		code: {
			type: 'string',
			maxLength: MCP_MAX_TEXT_LENGTH,
			description:
				'JavaScript code, or a bookmarklet starting with "javascript:" / JavaScriptのコード、または javascript: で始まるブックマークレット',
		},
		direction: {
			type: 'string',
			enum: DIRECTIONS,
			required: false,
			default: 'auto',
			description:
				'encode (JS → bookmarklet), decode (bookmarklet → JS) or auto: decode when the input starts with "javascript:" (default: auto) / 変換方向（省略時: auto＝javascript: で始まればデコード、それ以外はエンコード）',
		},
		iife: {
			type: 'boolean',
			required: false,
			default: true,
			description:
				'Wrap the code in an immediately invoked function when encoding (default: true) / エンコード時に即時関数で包む（省略時: true）',
		},
		minify: {
			type: 'boolean',
			required: false,
			default: false,
			description:
				'Remove comments and extra whitespace when encoding (simple minify; default: false) / エンコード時にコメントと余分な空白を取り除く（簡易的な圧縮。省略時: false）',
		},
	},
	returns: {
		direction: {
			type: 'string',
			description: 'Direction actually used: encode or decode / 実際の変換方向',
		},
		output: {
			type: 'string',
			description:
				'Bookmarklet URL (encode) or formatted JavaScript (decode) / ブックマークレット（エンコード時）または整形したJavaScript（デコード時）',
		},
	},
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	handler(input) {
		const direction =
			input.direction === 'auto'
				? detectDirection(input.code)
				: input.direction;
		const result =
			direction === 'encode'
				? encodeBookmarklet(input.code, {
						iife: input.iife,
						minify: input.minify,
					})
				: decodeBookmarklet(input.code, {
						beautify: true,
						// `{` の連続で整形結果が入力の2乗に膨らむため、作りきる前に止める
						maxBeautifiedLength: MCP_MAX_OUTPUT_BYTES,
					});
		if (!result.ok) throw new Error(result.error);
		return limitOutput({ direction, output: result.output });
	},
});
