import { defineMcpTool } from '../webmcp/define-tool.ts';
import { describeLocalTool, limitOutput } from '../webmcp/text-tool.ts';
import {
	defaultOptions,
	type ErrorCorrectionLevel,
	generateQRSvg,
} from './qr-generator.ts';

/** QRコードに入る最大は数字だけの7,089文字。これを超える入力は必ず入らない。 */
export const MAX_QR_TEXT_LENGTH = 7_089;

const ERROR_CORRECTION_LEVELS = ['L', 'M', 'Q', 'H'] as const;

interface GenerateQrInput {
	text: string;
	errorCorrection: ErrorCorrectionLevel;
}

interface GenerateQrOutput {
	svg: string;
}

export const qrGeneratorMcpTool = defineMcpTool<
	GenerateQrInput,
	GenerateQrOutput
>({
	toolId: 'qr-generator',
	name: 'generate_qr_code',
	description: describeLocalTool(
		'Generate a QR code from text or a URL and return it as an SVG string (black on white, 400 px, 2-module quiet zone). Higher error correction makes the code more robust but holds less data; long text may not fit.',
		'テキストやURLからQRコードを作り、SVG文字列で返す（白地に黒、400px、余白2セル）。誤り訂正を高くすると汚れに強くなる代わりに入る量が減り、長いテキストは入らない場合がある。',
	),
	params: {
		text: {
			type: 'string',
			maxLength: MAX_QR_TEXT_LENGTH,
			description:
				'Text or URL to encode. Japanese text fits about 900 characters at most / QRコードにするテキストやURL（日本語は最大で約900文字）',
		},
		errorCorrection: {
			type: 'string',
			enum: ERROR_CORRECTION_LEVELS,
			required: false,
			default: 'M',
			description:
				'Error correction level: L (7%), M (15%), Q (25%), H (30%) / 誤り訂正レベル（L 7%・M 15%・Q 25%・H 30%）',
		},
	},
	returns: {
		svg: {
			type: 'string',
			description: 'QR code as an SVG document / QRコードのSVG',
		},
	},
	annotations: { readOnlyHint: true },
	async handler(input) {
		if (!input.text.trim()) {
			throw new Error('QRコードにするテキストを入力してください。');
		}
		let svg: string;
		try {
			svg = await generateQRSvg(input.text, {
				...defaultOptions,
				errorCorrection: input.errorCorrection,
			});
		} catch {
			throw new Error(
				'QRコードに入りきりません。テキストを短くするか、誤り訂正レベルを下げてください。',
			);
		}
		return limitOutput({ svg });
	},
});
