import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	assertMermaidModelNoExternalImages,
	assertMermaidNoExternalImages,
	renderMermaidSvg,
} from '../../src/lib/tools/mermaid.ts';

const image = 'https://example.invalid/pixel';
const bypass = `---\ntitle: '%%{wrap:'\n---\nswimlane-beta\nA@%%{wrap}%%{ img: "${image}", h: 20 }`;

test('F11: frontmatterを先に除去し、swimlaneの分割img構文を拒否する', async () => {
	for (const code of [bypass, bypass.replaceAll('\n', '\r\n')]) {
		await assert.rejects(assertMermaidNoExternalImages(code), /外部リソース/);
		await assert.rejects(
			renderMermaidSvg(code, 'swimlane-bypass'),
			/外部リソース/,
		);
	}
});

test('F11: 図種名に依存せずMermaidが解析したswimlaneの中身を検査する', async () => {
	const { default: mermaid } = await import('mermaid');
	// v13 は、@ と { の間を分けた書き方を構文エラーにする
	await assert.rejects(mermaid.prepare(bypass), { code: 'SEMANTIC' });
	const { diagramType, parse } = await mermaid.prepare(
		`swimlane-beta\nA@{ img: "${image}", h: 20 }`,
	);
	assert.equal(diagramType, 'swimlane');
	for (const type of ['swimlane', 'future-flow-diagram']) {
		assert.throws(
			() => assertMermaidModelNoExternalImages(type, parse.model),
			/外部リソース/,
		);
	}
});

test('F12: sequenceのproperties iconは埋め込み識別子以外を拒否する', () => {
	for (const icon of [
		image,
		`  ${image}  `,
		'//example.invalid/pixel',
		'/pixel',
		'./pixel',
		'data:image/png,test',
		'blob:test',
		'',
		123,
		null,
	]) {
		assert.throws(
			() =>
				assertMermaidModelNoExternalImages('sequence', {
					participants: [{ id: 'A', properties: { icon } }],
				}),
			/外部リソース/,
		);
	}
	for (const properties of [
		undefined,
		{},
		{ icon: '@clock' },
		{ icon: '  @clock  ' },
		{ description: 'https://example.invalid/説明' },
	]) {
		assert.doesNotThrow(() =>
			assertMermaidModelNoExternalImages('sequence', {
				participants: [{ id: 'A', properties }],
			}),
		);
	}
});

test('F12: 描画入口でsequenceの中身を検査し、拒否後も正常な描画を続けられる', async () => {
	const draw = (properties: string) =>
		renderMermaidSvg(
			`sequenceDiagram\n participant A\n A->>B: hello\n properties A: ${properties}`,
			'sequence-icon',
		);
	await assert.rejects(draw(`{"icon": "${image}"}`), /外部リソース/);
	const { svg } = await draw('{"icon": "@clock"}');
	assert.match(svg, /hello/);
});

test('F12: sequenceの画像検査に必要な中身を取得できなければ描画を拒否する', () => {
	for (const model of [undefined, null, {}, { participants: new Map() }]) {
		assert.throws(
			() => assertMermaidModelNoExternalImages('sequence', model),
			/画像検査に失敗/,
		);
	}
});

test('画像を持たないswimlane・kanban・sequence metadata・init・shapeを維持する', async () => {
	for (const code of [
		'swimlane-beta\n A --> B',
		"kanban\n todo[未着手]\n  task[作業]@{ ticket: MC-2037, assigned: 'knsv' }",
		'sequenceDiagram\n participant A@{ "type": "boundary" }\n A->>B: 問い合わせ',
		'%%{init: {"theme": "base"}}%%\nflowchart TD\n A --> B',
		'flowchart TD\n A@{ shape: rect } --> B',
	]) {
		const { svg } = await renderMermaidSvg(code, 'no-image');
		assert.match(svg, /^<svg /);
	}
});
