import { defineMcpTool } from '../webmcp/define-tool.ts';
import { decodeJwt } from './jwt-decoder.ts';

interface JwtDecoderInput {
	jwt: string;
}

interface JwtDecoderOutput {
	header: unknown;
	payload: unknown;
	warnings: string[];
	/** デコードの前に外したもの。何も外していなければ空の配列 */
	notices: string[];
}

export const jwtDecoderMcpTool = defineMcpTool<
	JwtDecoderInput,
	JwtDecoderOutput
>({
	toolId: 'jwt-decoder',
	name: 'decode_jwt',
	description:
		'Decode a JWT and return its Header and Payload as JSON, with warnings for an expired (exp) or not-yet-valid (nbf) token. Does not verify the signature. Runs entirely in the browser; no data is sent externally. / JWTのHeaderおよびPayloadをJSONとしてデコードする。有効期限（exp）・有効開始時刻（nbf）の警告を含む。署名検証は行わない。処理はブラウザ内で完結し、外部送信は行わない。',
	params: {
		jwt: {
			type: 'string',
			description:
				'JWT token string. A leading "Authorization:" or "Bearer", surrounding quotes and line breaks are stripped. When other text surrounds the token (header lines after it, a curl command, a JSON value, a URL), only the JWT part is read. / JWTトークン文字列。先頭の「Authorization:」「Bearer」、前後の引用符、改行は外して読む。前後に別の文字があるとき（後ろに続くヘッダーの行、curl のコマンド、JSON の値、URL など）は、JWT の部分だけを取り出して読む',
		},
	},
	returns: {
		header: {
			type: 'object',
			description: 'Decoded JWT header / デコードされたJWTヘッダー',
		},
		payload: {
			type: 'object',
			description: 'Decoded JWT payload / デコードされたJWTペイロード',
		},
		warnings: {
			type: 'array',
			description:
				'Validity warnings (exp/nbf) / 有効性に関する警告（exp/nbf）',
		},
		notices: {
			type: 'array',
			description:
				'What was stripped from the pasted value before decoding (Authorization:, Bearer, quotes, line breaks, surrounding text). Empty when nothing was stripped. / デコードの前に外したもの（Authorization:、Bearer、引用符、改行、前後の文字）。何も外していなければ空',
		},
	},
	annotations: { readOnlyHint: true },
	handler(input) {
		const result = decodeJwt(input.jwt);
		if (!result.valid || !result.header || !result.payload) {
			throw new Error(result.error ?? 'JWTのデコードに失敗しました。');
		}
		return {
			header: result.header.json,
			payload: result.payload.json,
			warnings: result.warnings,
			// 読み替えがなければ空の配列（出力の型では必須の項目）
			notices: result.notices,
		};
	},
});
