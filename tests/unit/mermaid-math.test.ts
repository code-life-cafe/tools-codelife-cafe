import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { describe, test } from 'node:test';
import { mermaidRenderMcpTool } from '../../src/lib/tools/mermaid.mcp.ts';
import { renderMermaidSvg } from '../../src/lib/tools/mermaid.ts';

// 式を組む部品のうち、読み込んだもの
const loadedMathFiles: string[] = [];
registerHooks({
	load(url, context, nextLoad) {
		if (url.includes('/plugin-math/')) loadedMathFiles.push(url);
		return nextLoad(url, context);
	},
});

/** 描いた図。id は描くたびに変わる */
async function draw(code: string): Promise<string> {
	const { svg } = await renderMermaidSvg(code, 'math');
	return svg.replace(/mermaid-render-math-\d+/g, 'diagram');
}

/** 図に出ている文字。要素の境目を「|」にする */
function shownText(svg: string): string {
	return svg
		.replace(/<(style|title|desc)\b[\s\S]*?<\/\1>/g, '')
		.replace(/<[^>]*>/g, '|')
		.replace(/\|+/g, '|');
}

/** 組んだ式。数式用のフォントがなくても見えるよう、線の形（path）で入る */
function mathShapes(svg: string): string[] {
	return svg.match(/<g role="math"[^>]*><path d="[^"]+"/g) ?? [];
}

// ほかのテストが式を描く前に確かめる
test('式のない図と、$$ が1つだけの図では、式を組む部品を読み込まない（#1001）', async () => {
	for (const code of [
		'flowchart LR\n  A["売上 $100"] --> B["単価 $20"]',
		'flowchart LR\n  A["予算 $$100"] --> B[確認]',
		'pie title 予算 $$100 と $$200\n  "甲" : 40\n  "乙" : 60',
	]) {
		assert.deepEqual(mathShapes(await draw(code)), [], code);
		assert.deepEqual(loadedMathFiles, [], code);
	}
});

describe('v12 までと同じ種類の図で、$$…$$ を式に組んで描く（#1001）', () => {
	const formula = '$$x^2$$';
	for (const [name, code, count] of [
		[
			'フローチャート',
			`flowchart LR\n  A["入力 ${formula}"] -->|"${formula}"| B[${formula}]\n  subgraph S["${formula}"]\n    A\n  end`,
			4,
		],
		[
			'シーケンス図',
			`sequenceDiagram\n  A->>B: 計算 ${formula}\n  Note right of B: ${formula}`,
			2,
		],
		[
			'状態遷移図',
			`stateDiagram-v2\n  s1 : 状態 ${formula}\n  s1 --> s2 : ${formula}`,
			2,
		],
		[
			'クラス図',
			`classDiagram\n  class A["${formula}"]\n  A --> B : ${formula}`,
			2,
		],
		['マインドマップ', `mindmap\n  root((計画))\n    ${formula}`, 1],
	] as const) {
		test(name, async () => {
			const svg = await draw(code);
			assert.equal(mathShapes(svg).length, count);
			assert.doesNotMatch(shownText(svg), /\$\$/);
		});
	}
});

test('WebMCP で描く図では、組む時間を抑えられないので、$$…$$ を文字のまま出す（#1001）', async () => {
	for (const text of [
		'flowchart LR\n  A["$$y = ax + b$$"] --> B[結果]',
		'sequenceDiagram\n  A->>B: $$y = ax + b$$',
	]) {
		const { svg } = await mermaidRenderMcpTool.handler({
			text,
			autoRepair: true,
		});
		assert.deepEqual(mathShapes(svg), []);
		assert.ok(shownText(svg).includes('|$$y = ax + b$$|'), shownText(svg));
	}
});

test('$$ が文字のままの図は、式を組んだ図の後でも、文字のまま描く（#1001）', async () => {
	await draw('flowchart LR\n  A["$$x$$"]');
	for (const [code, text] of [
		['flowchart LR\n  A["$$100"] --> B["$$200"]', '|$$100|$$200|'],
		// v12 までが式を組まなかった種類の図
		[
			'pie title 予算 $$100 と $$200\n  "甲" : 40\n  "乙" : 60',
			'|予算 $$100 と $$200|',
		],
	]) {
		const svg = await draw(code);
		assert.deepEqual(mathShapes(svg), [], code);
		assert.ok(shownText(svg).includes(text), shownText(svg));
	}
});

test('書き間違えた式は、書いたとおりの文字で出し、図の残りを描く（#1001）', async () => {
	const svg = await draw(
		'flowchart LR\n  A["$$\\frac{$$"] --> B["正しい $$\\frac{1}{2}$$"]',
	);
	assert.equal(mathShapes(svg).length, 1);
	assert.ok(shownText(svg).includes('|$$\\frac{$$|'), shownText(svg));
});

test('式の中から、リンク・画像・CSS・属性を図に入れられない（#1001）', async () => {
	const url = 'https://example.com/a.png';
	for (const formula of [
		`\\href{${url}}{x}`,
		'\\href{javascript:alert(1)}{x}',
		`\\url{${url}}`,
		`\\includegraphics{${url}}`,
		`\\style{background:url(${url})}{x}`,
		'\\class{a}{x} \\cssId{b}{x}',
		`\\require{html} \\href{${url}}{x}`,
		`\\def\\y{\\href{${url}}{x}} \\y`,
		`\\bbox[background:url(${url})]{x}`,
		`\\color{url(${url})}{x}`,
		`\\colorbox{url(${url})}{x}`,
		`\\text{<image href='${url}'>}`,
		`x <image href='${url}'> y`,
		"x' onload='alert(1)",
	]) {
		// 式に組めた図も、組めずに文字で出た図も調べる
		const svg = await draw(`flowchart LR\n  A["$$${formula}$$"] --> B[次へ]`);
		assert.doesNotMatch(svg, /<(?:a|image|foreignObject|script)\b/, formula);
		const attributes = [...svg.matchAll(/<[a-z][^>]*>/gi)]
			.map(([tag]) => tag.replace(/ aria-label="[^"]*"/, ''))
			.join('');
		assert.doesNotMatch(
			attributes,
			/example\.com|javascript:|url\(|onload/,
			formula,
		);
	}
});
