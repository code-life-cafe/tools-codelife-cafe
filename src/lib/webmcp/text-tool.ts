/** WebMCPツールが受け取るテキスト入力の標準上限（Unicodeコードポイント数）。 */
export const MCP_MAX_TEXT_LENGTH = 100_000;

const LOCAL_ONLY_NOTE_EN =
	'Runs entirely in the browser; no data is sent externally.';
const LOCAL_ONLY_NOTE_JA = '処理はブラウザ内で完結し、外部送信は行わない。';

/** 説明文の末尾に付ける「ブラウザ内完結」の定型文を英語・日本語併記で組み立てる。 */
export function describeLocalTool(english: string, japanese: string): string {
	return `${english} ${LOCAL_ONLY_NOTE_EN} / ${japanese}${LOCAL_ONLY_NOTE_JA}`;
}
