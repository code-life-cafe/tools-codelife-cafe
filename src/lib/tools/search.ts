import { type ToolCatalogItem, toolCatalog } from './catalog.ts';

// マッチ箇所ごとの重み（大きいほど優先）
const SCORE_TITLE_PREFIX = 100;
const SCORE_TITLE_PARTIAL = 80;
const SCORE_KEYWORD = 60;
const SCORE_CATEGORY_DESCRIPTION = 40;

/**
 * 検索用にテキストを正規化する。
 * NFKCで全角英数字→半角、半角カナ（濁点付き含む）→全角カナを吸収したうえで
 * 小文字化し、ひらがなをカタカナに変換することで
 * 「かうんと」→「カウント」、「ＪＳＯＮ」→「json」のような表記ゆれを吸収する。
 */
export function normalizeSearchText(text: string): string {
	return text
		.normalize('NFKC')
		.toLowerCase()
		.replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

/**
 * 区切りの記号と空白を取り除く。「SHA-256」と「sha256」、「snake_case」と「snakecase」のように、
 * 区切りの有無だけが違う語を同じものとして照合するために使う。
 */
function compactSearchText(normalized: string): string {
	return normalized.replace(/[\s\-_‐‑–—・/.]+/g, '');
}

/** 正規化済みの文字列に検索語が含まれるか。区切りの有無の違いは無視する。 */
function fieldIncludes(
	field: string,
	term: string,
	compactTerm: string,
): boolean {
	if (field.includes(term)) return true;
	// 記号だけの語（区切りを除くと空になる語）は、そのままの照合だけにする
	return (
		compactTerm.length > 0 && compactSearchText(field).includes(compactTerm)
	);
}

/**
 * 正規化済みの単一検索語に対するツール1件のスコアを返す（0 = 不一致）。
 * 優先順: タイトル前方一致 > タイトル部分一致 > キーワード一致 > カテゴリ・説明文一致
 * 題名とキーワードは、区切り（ハイフン・空白・アンダースコアなど）の有無を無視して照合する。
 */
function scoreSingleTerm(tool: ToolCatalogItem, term: string): number {
	const compactTerm = compactSearchText(term);
	const title = normalizeSearchText(tool.title);
	if (title.startsWith(term)) return SCORE_TITLE_PREFIX;
	if (fieldIncludes(title, term, compactTerm)) return SCORE_TITLE_PARTIAL;

	if (
		tool.keywords.some((keyword) =>
			fieldIncludes(normalizeSearchText(keyword), term, compactTerm),
		)
	) {
		return SCORE_KEYWORD;
	}

	const rest = normalizeSearchText(
		`${tool.categories.join(' ')} ${tool.description}`,
	);
	if (rest.includes(term)) return SCORE_CATEGORY_DESCRIPTION;

	return 0;
}

/**
 * クエリを空白（半角・全角）区切りで検索語に分割し、それぞれを正規化する。
 */
function splitQueryTerms(query: string): string[] {
	return query
		.split(/[\s　]+/)
		.map((term) => normalizeSearchText(term.trim()))
		.filter((term) => term.length > 0);
}

/**
 * ツール1件に対するクエリの関連度スコアを返す（0 = 不一致）。
 *
 * クエリが空白区切りの複数語を含む場合は AND セマンティクスで評価する:
 * すべての検索語がいずれかのフィールド（タイトル / キーワード /
 * カテゴリ・説明文）にマッチした場合のみスコアを返し、各語の最良マッチの
 * 重みを合算する。1語でも一致しなければ 0（不一致）。
 *
 * 優先順: タイトル前方一致 > タイトル部分一致 > キーワード一致 > カテゴリ・説明文一致
 */
export function scoreToolMatch(tool: ToolCatalogItem, query: string): number {
	const terms = splitQueryTerms(query);
	if (terms.length === 0) return 0;

	let total = 0;
	for (const term of terms) {
		const termScore = scoreSingleTerm(tool, term);
		if (termScore === 0) return 0; // 1語でも不一致なら全体を不一致とする
		total += termScore;
	}
	return total;
}

/**
 * クエリに一致するツールを関連度の降順で返す。
 * 同スコアの場合はカタログ定義順を維持する（安定ソート）。
 * クエリが空の場合はカタログ全件をそのまま返す。
 */
export function searchTools(
	query: string,
	catalog: readonly ToolCatalogItem[] = toolCatalog,
): readonly ToolCatalogItem[] {
	const trimmed = query.trim();
	if (!trimmed) return catalog;

	return catalog
		.map((tool, index) => ({
			tool,
			index,
			score: scoreToolMatch(tool, trimmed),
		}))
		.filter((entry) => entry.score > 0)
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.map((entry) => entry.tool);
}
