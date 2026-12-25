import mermaid, { createMermaid, type Mermaid } from 'mermaid';

export default mermaid;

/**
 * 式（$$…$$）を組む部品を足した mermaid。足した部品は外せないので、ほかの図に効かないよう、別に作る。
 * 部品（gzip 約690KB）は、ここで初めて読み込む。本体と同じこのファイルから読み込まないと、
 * 部品と共有するコードが別のファイルに分かれ、式のない図で読み込む量も増える
 */
export async function createMathMermaid(): Promise<Mermaid> {
	const { math } = await import('@mermaid-js/plugin-math');
	const mathMermaid = createMermaid();
	await mathMermaid.registerPlugins([math]);
	return mathMermaid;
}
