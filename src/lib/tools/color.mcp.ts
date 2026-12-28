import { defineMcpTool } from '../webmcp/define-tool.ts';
import { describeLocalTool } from '../webmcp/text-tool.ts';
import {
	formatCmyk,
	formatHex,
	formatHsl,
	formatRgb,
	parsePastedColor,
	rgbToCmyk,
	rgbToHsl,
} from './color.ts';

const MAX_COLOR_LENGTH = 100;

interface ColorInput {
	color: string;
}

interface ColorOutput {
	inputFormat: string;
	hex: string;
	rgb: string;
	hsl: string;
	cmyk: string;
}

export const colorMcpTool = defineMcpTool<ColorInput, ColorOutput>({
	toolId: 'color',
	name: 'convert_color',
	description: describeLocalTool(
		'Convert a color code between HEX, RGB, HSL and CMYK. The input format is detected automatically. CMYK is a simple calculation without a color profile.',
		'カラーコードを HEX・RGB・HSL・CMYK に相互変換する。入力の形式は自動で判定する。CMYK はカラープロファイルを使わない単純な計算値。',
	),
	params: {
		color: {
			type: 'string',
			maxLength: MAX_COLOR_LENGTH,
			description:
				'Color such as #0d9488, 0d9488, #fff, rgb(13, 148, 136), rgb(13 148 136 / 50%), rgba(13, 148, 136, 0.5), hsl(175, 84%, 32%), hsl(175deg 84% 32%), cmyk(91%, 0%, 8%, 42%) or a CSS color name such as teal / 色の指定（HEX は # の有無・3/4/6/8桁、rgb()・rgba()・hsl()・hsla() はカンマ区切りと空白区切り、cmyk()、CSS の色名）',
		},
	},
	returns: {
		inputFormat: {
			type: 'string',
			description:
				'Detected input format: hex, rgb, hsl, cmyk or name (CSS color name) / 判定した入力形式（name は CSS の色名）',
		},
		hex: { type: 'string', description: 'HEX (lower case) / HEX（小文字）' },
		rgb: { type: 'string', description: 'rgb() or rgba() / rgb()・rgba()' },
		hsl: { type: 'string', description: 'hsl() or hsla() / hsl()・hsla()' },
		cmyk: {
			type: 'string',
			description:
				'cmyk() (alpha is not included) / cmyk()（透明度は含まない）',
		},
	},
	annotations: { readOnlyHint: true },
	handler(input) {
		const parsed = parsePastedColor(input.color);
		if (!parsed) {
			throw new Error(
				'色として読み取れませんでした。#0d9488、rgb(13, 148, 136)、hsl(175, 84%, 32%)、cmyk(91%, 0%, 8%, 42%)、CSS の色名（teal など）のいずれかの形式で指定してください。',
			);
		}
		return {
			inputFormat: parsed.format,
			hex: formatHex(parsed.rgb),
			rgb: formatRgb(parsed.rgb),
			hsl: formatHsl(rgbToHsl(parsed.rgb)),
			cmyk: formatCmyk(rgbToCmyk(parsed.rgb)),
		};
	},
});
