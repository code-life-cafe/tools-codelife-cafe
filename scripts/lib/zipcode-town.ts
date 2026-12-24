/**
 * 町域名を正規化する。
 * - 丸括弧内の補足（番地・ビル名・除外条件など）を除去
 * - 「以下に掲載がない場合」「○○の次に番地がくる場合」等の特殊表記 → 空文字
 * - 「○○一円」 → 空文字（市区町村全域を指す）。
 *   町域名そのものが「一円」の場合（滋賀県多賀町一円）は残す
 */
export function normalizeTown(rawTown: string): string {
	const town = rawTown.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '');
	if (town.includes('以下に掲載がない場合')) return '';
	if (town.includes('場合')) return '';
	if (/.一円$/.test(town)) return '';
	return town.trim();
}
