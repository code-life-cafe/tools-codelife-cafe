import type { MermaidError } from 'mermaid';

/** 上限を超えた図の、Mermaid の英語のエラーを日本語に替える。ほかのエラーは、そのまま投げ直す */
export function explainMermaidLimit(
	error: MermaidError,
	limits: { maxEdges: number; maxTextSize: number },
): never {
	if (error.code !== 'LIMIT') throw error;
	// 数をエラーの文から取らないのは、Mermaid が先に自分の既定の上限と比べ、その数を書くことがあるため
	const excess =
		error.limit === 'maxEdges'
			? `線や矢印の数が、上限（${limits.maxEdges.toLocaleString('ja-JP')}本）を超えています`
			: error.limit === 'maxSourceLength'
				? `コードの長さが、上限（${limits.maxTextSize.toLocaleString('ja-JP')}文字）を超えています`
				: '図が大きすぎるか、入れ子が深すぎます';
	throw new Error(`${excess}。図を分けてください。`);
}
