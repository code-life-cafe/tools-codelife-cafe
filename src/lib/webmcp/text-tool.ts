/** WebMCPツールが受け取るテキスト入力の標準上限（Unicodeコードポイント数）。 */
export const MCP_MAX_TEXT_LENGTH = 100_000;

const LOCAL_ONLY_NOTE_EN =
	'Runs entirely in the browser; no data is sent externally.';
const LOCAL_ONLY_NOTE_JA = '処理はブラウザ内で完結し、外部送信は行わない。';

/** 説明文の末尾に付ける「ブラウザ内完結」の定型文を英語・日本語併記で組み立てる。 */
export function describeLocalTool(english: string, japanese: string): string {
	return `${english} ${LOCAL_ONLY_NOTE_EN} / ${japanese}${LOCAL_ONLY_NOTE_JA}`;
}

/** WebMCPツールが返す結果の標準上限（JSONにしたときのUTF-8バイト数）。 */
export const MCP_MAX_OUTPUT_BYTES = 1024 * 1024;

const OUTPUT_LIMIT_MESSAGE =
	'The result exceeds the 1 MiB limit; reduce the input / 結果が大きすぎます（上限1MiB）。入力を小さくしてください。';

/** UTF-8 のバイト数。上限を超えた時点で数えるのをやめる。 */
function exceedsUtf8Bytes(text: string, limit: number): boolean {
	// UTF-16 の1単位は UTF-8 で最大3バイト
	if (text.length * 3 <= limit) return false;
	if (text.length > limit) return true;
	return new TextEncoder().encode(text).byteLength > limit;
}

/**
 * 結果が上限を超えていたら、省略した結果を返さずエラーにする。
 * 入力の上限だけでは、深い入れ子のインデントや長いパスの繰り返しで結果が数百倍になるのを防げない。
 */
export function limitOutput<T>(value: T): T {
	if (exceedsUtf8Bytes(JSON.stringify(value), MCP_MAX_OUTPUT_BYTES)) {
		throw new Error(OUTPUT_LIMIT_MESSAGE);
	}
	return value;
}

/** テキストを1件ずつ足しながら、合計が上限を超えた時点でエラーにする（巨大な文字列を作りきらない）。 */
export function joinWithinLimit(
	parts: Iterable<string>,
	separator: string,
): string {
	const chunks: string[] = [];
	let length = 0;
	for (const part of parts) {
		length += part.length + separator.length;
		if (length > MCP_MAX_OUTPUT_BYTES) throw new Error(OUTPUT_LIMIT_MESSAGE);
		chunks.push(part);
	}
	return chunks.join(separator);
}

/** エラー文の標準上限（Unicodeコードポイント数）。 */
export const MCP_MAX_ERROR_LENGTH = 300;

/** 入力由来の長い名前などを含むエラー文を、上限までに切り詰める。 */
export function shortenError(message: string): string {
	const chars = Array.from(message);
	if (chars.length <= MCP_MAX_ERROR_LENGTH) return message;
	return `${chars.slice(0, MCP_MAX_ERROR_LENGTH).join('')}…`;
}
