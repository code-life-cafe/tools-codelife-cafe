/** リポジトリのトップ。ツールごとのリンク先を決められないときの行き先 */
export const REPOSITORY_URL =
	'https://github.com/code-life-cafe/tools-codelife-cafe';

/**
 * ツールの実装として案内する、リポジトリ内のファイルの候補（先のものを優先）。
 * ロジックのファイルがツールと同じ名前でない場合は、ページのファイルを案内する。
 */
function sourceCandidates(toolId: string): string[] {
	return [
		`src/lib/tools/${toolId}.ts`,
		`src/lib/tools/${toolId}`,
		`src/pages/${toolId}.astro`,
	];
}

/**
 * ツールページの「ソースコード」リンクの行き先を返す。
 * @param toolId ツールの slug
 * @param exists リポジトリのルートから見たパスが実在するかを答える関数
 */
export function getToolSourceUrl(
	toolId: string,
	exists: (path: string) => boolean,
): string {
	// slug でない文字が入っていたら、パスを組み立てずにトップへ向ける
	if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(toolId)) return REPOSITORY_URL;
	const path = sourceCandidates(toolId).find(exists);
	if (!path) return REPOSITORY_URL;
	// 拡張子のないものはフォルダ
	const kind = /\.[a-z]+$/.test(path) ? 'blob' : 'tree';
	return `${REPOSITORY_URL}/${kind}/main/${path}`;
}
