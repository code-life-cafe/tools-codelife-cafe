export function detectLineEnding(
	str: string,
): 'CRLF' | 'LF' | 'CR' | 'MIXED' | 'NONE' {
	const crlfCount = (str.match(/\r\n/g) || []).length;
	// \r or \n that is not part of \r\n
	const lfCount = (str.match(/(?<!\r)\n/g) || []).length;
	const crCount = (str.match(/\r(?!\n)/g) || []).length;

	const counts = [
		{ type: 'CRLF' as const, count: crlfCount },
		{ type: 'LF' as const, count: lfCount },
		{ type: 'CR' as const, count: crCount },
	].filter((c) => c.count > 0);

	if (counts.length === 0) {
		return 'NONE';
	}

	if (counts.length > 1) {
		return 'MIXED';
	}

	return counts[0].type;
}

/**
 * 行数を数える。最後の行が改行で終わっていても、その後ろの空の行は数えない
 * （3行のファイルは、最後に改行があってもなくても 3）。空の文字列は 1。
 */
export function countLines(str: string): number {
	const breaks = (str.match(/\r\n|\r|\n/g) || []).length;
	const endsWithBreak = str.endsWith('\n') || str.endsWith('\r');
	return endsWithBreak ? Math.max(breaks, 1) : breaks + 1;
}
