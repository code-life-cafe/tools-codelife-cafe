import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { mermaidRenderMcpTool } from '../../src/lib/tools/mermaid.mcp.ts';
import { renderMermaidSvg } from '../../src/lib/tools/mermaid.ts';
import {
	hasMisreadUnderscore,
	removeUndrawableLabelMarkup,
} from '../../src/lib/tools/mermaid-labels.ts';
import { generateWebMcpDescriptor } from '../../src/lib/webmcp/descriptor-generator.ts';

/** 描いた図。id は描くたびに変わる */
async function draw(code: string): Promise<string> {
	const { svg } = await renderMermaidSvg(code, 'labels');
	return svg.replace(/mermaid-render-labels-\d+/g, 'diagram');
}

/** 図に出ている文字。要素の境目を「|」にする */
async function drawnText(code: string): Promise<string> {
	return (await draw(code))
		.replace(/<(style|title|desc)\b[\s\S]*?<\/\1>/g, '')
		.replace(/<[^>]*>/g, '|')
		.replace(/\|+/g, '|')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');
}

/** 書いた図が、描きたい図と同じ絵になるか */
async function assertSameDrawing(written: string, expected: string) {
	assert.notEqual(written, expected);
	assert.equal(await draw(written), await draw(expected), written);
}

/** v12 までが、ラベルを HTML で描いていた図 */
const HTML_LABEL_DIAGRAMS: Record<string, (label: string) => string> = {
	フローチャート: (label) =>
		`flowchart LR\n  A[${label}] -->|${label}| B("${label}")\n  subgraph S["${label}"]\n    A\n  end`,
	スイムレーン: (label) =>
		`swimlane-beta TB\n  subgraph 営業\n    A[${label}] --> B[登録]\n  end`,
	クラス図: (label) =>
		`classDiagram\n  class A["${label}"]\n  note for A "${label}"`,
	状態遷移図: (label) =>
		`stateDiagram-v2\n  s1 : ${label}\n  s1 --> s2 : ${label}\n  state "${label}" as s3`,
	ER図: (label) =>
		`erDiagram\n  A ||--o{ B : "${label}"\n  A {\n    int id PK "${label}"\n  }`,
	マインドマップ: (label) =>
		`mindmap\n  root((中心))\n    ${label}\n      子\n    a["${label}"]`,
	カンバン: (label) => `kanban\n  todo[${label}]\n    t1["${label}"]`,
	ブロック図: (label) => `block-beta\n  a["${label}"] b("${label}")`,
	要求図: (label) =>
		`requirementDiagram\n  requirement r1 {\n    id: 1\n    text: "${label}"\n  }`,
	エージェント図: (label) => `agentflow\n  A["${label}"] --> B["乙"]`,
};

describe('v13 が描けないラベルの書き方は、図に文字のまま出さない（#1001）', () => {
	for (const [name, diagram] of Object.entries(HTML_LABEL_DIAGRAMS)) {
		test(`${name}: 文字の飾りのタグと、アイコンの指定を外す`, async () => {
			for (const [written, expected] of [
				['注文<br/><small>補足</small>', '注文<br/>補足'],
				["<font color='red' size=4>赤</font>い", '赤い'],
				["<span style='color:red'>前</span> <big>後</big>", '前 後'],
				['<code>npm</code>と<kbd>Ctrl</kbd><mark>C</mark>', 'npmとCtrlC'],
				['fa:fa-car 車', '車'],
				['fab:fa-github 履歴 fas:fa-user', '履歴'],
			]) {
				await assertSameDrawing(diagram(written), diagram(expected));
			}
		});

		test(`${name}: 行を分けるタグは、改行にする`, async () => {
			for (const [written, expected] of [
				["<div style='text-align:left'>前</div>", '前'],
				['<div>前</div><div>後</div>', '前<br>後'],
				['<center><b>前</b></center>後', '<b>前</b><br>後'],
				['前<hr/>後', '前<br>後'],
				['<h3>前</h3><p>中</p>後', '前<br>中<br>後'],
				['前<ul><li>中</li><li>後</li></ul>', '前<br>中<br>後'],
				["<img src='x.png' width='40'/><br/>前", '前'],
				['前<br/><div>後</div>', '前<br/>後'],
				['前</br>後', '前<br>後'],
			]) {
				await assertSameDrawing(diagram(written), diagram(expected));
			}
		});
	}

	test('アイコンだけのラベルは、空のラベルとして描く', async () => {
		for (const diagram of Object.values(HTML_LABEL_DIAGRAMS)) {
			await assertSameDrawing(diagram('fa:fa-car'), diagram('#160;'));
		}
		await assertSameDrawing(
			"flowchart LR\n  A((fa:fa-car)) -- fa:fa-user --> B[/<img src='x.png'>/]",
			'flowchart LR\n  A((#160;)) -- #160; --> B[/#160;/]',
		);
	});

	test('旗・雲・爆発の形と subgraph の見出しも、アイコンやタグだけなら空にする', async () => {
		for (const [written, expected] of [
			[
				'flowchart TD\n  A>fa:fa-flag] --> B><small></small>]',
				'flowchart TD\n  A>#160;] --> B>#160;]',
			],
			[
				'mindmap\n  root((計画))\n    a)fa:fa-cloud(\n    b))fa:fa-bolt((',
				'mindmap\n  root((計画))\n    a)#160;(\n    b))#160;((',
			],
			[
				'flowchart TD\n  subgraph fa:fa-home\n    A --> B\n  end',
				'flowchart TD\n  subgraph "#160;"\n    A --> B\n  end',
			],
			// 文字の前後で改行しない
			['flowchart TD\n  A><div>旗</div>]', 'flowchart TD\n  A>旗]'],
			[
				'mindmap\n  root((計画))\n    a)<div>雲</div>(',
				'mindmap\n  root((計画))\n    a)雲(',
			],
			// 文字の中のかっこと「>」は、形の囲みではない
			[
				'flowchart TD\n  A["受注(EC)<p>詳細</p>(仮)"] --> B["甲 -><p>乙</p>"]',
				'flowchart TD\n  A["受注(EC)<br>詳細<br>(仮)"] --> B["甲 -><br>乙"]',
			],
		]) {
			await assertSameDrawing(written, expected);
		}
	});

	test('箱の名前が link などの行と、「icon:」で始まる文字のタグも外す', async () => {
		for (const [written, expected] of [
			[
				'flowchart TD\n  link --> C["<small>小さい字</small>"]\n  callback -- <small>線</small> --> C\n  link & D --> E[<small>戊</small>]',
				'flowchart TD\n  link --> C["小さい字"]\n  callback -- 線 --> C\n  link & D --> E[戊]',
			],
			[
				'stateDiagram-v2\n  link --> 次 : <small>移る</small>\n  link : <small>説明</small>',
				'stateDiagram-v2\n  link --> 次 : 移る\n  link : 説明',
			],
			[
				'mindmap\n  root((中心))\n    link building<small>（外部）</small>',
				'mindmap\n  root((中心))\n    link building（外部）',
			],
			[
				'erDiagram\n  link ||--o{ B : "<small>持つ</small>"',
				'erDiagram\n  link ||--o{ B : "持つ"',
			],
			[
				'flowchart TD\n  A["icon: <small>小</small>"] --> B["icon: fa:fa-car 車"]',
				'flowchart TD\n  A["icon: 小"] --> B["icon: 車"]',
			],
		]) {
			await assertSameDrawing(written, expected);
		}
	});

	test('マインドマップとカンバンの ::icon(…) は、文字や「?」を出さない', async () => {
		await assertSameDrawing(
			'mindmap\n  root((読書))\n    小説\n      ::icon(fa fa-book)\n    図鑑\n　　::icon(mdi mdi-leaf)',
			'mindmap\n  root((読書))\n    小説\n    図鑑',
		);
		await assertSameDrawing(
			'kanban\n  todo[未着手]\n    t1[調査]\n    ::icon(fa fa-book)',
			'kanban\n  todo[未着手]\n    t1[調査]',
		);
	});

	test('引用符の中で行を分けて書いたタグも外す', async () => {
		await assertSameDrawing(
			'flowchart LR\n  A["<div style="text-align:left">\n    <b>前</b>\n    中<small>（仮）</small>\n  </div>"] --> B',
			'flowchart LR\n  A["\n    <b>前</b>\n    中（仮）\n  "] --> B',
		);
	});

	test('日本語の隣の「_」は、強調の記号と読み違えずに描く', async () => {
		for (const name of ['T_受注_明細', '売上_2026_04', 'ユーザー_ID_一覧']) {
			for (const code of [
				`erDiagram\n  ${name} {\n    int ${name}\n  }`,
				`stateDiagram-v2\n  [*] --> ${name}`,
				`mindmap\n  root((中心))\n    ${name}`,
				`kanban\n  todo[${name}]`,
				`architecture-beta\n  service db(database)[${name}]`,
				`requirementDiagram\n  requirement r1 {\n    id: 1\n    text: "${name}"\n  }`,
			]) {
				// 長い名前は、箱の幅で折り返される
				const text = (await drawnText(code)).replaceAll('|', '');
				assert.ok(text.includes(name), code);
			}
		}
	});
});

describe('ラベルの書き方を外しても、ほかの所は変えない（#1001）', () => {
	test('render_mermaid_svg は、書いたとおりのコードと、指定を外した図を返す', async () => {
		const text = 'flowchart TD\n  A[fa:fa-user 利用者] --> B[受付]';
		const result = await generateWebMcpDescriptor(mermaidRenderMcpTool).run({
			text,
		});
		assert.ok(result.ok);
		assert.equal(result.value.code, text);
		assert.equal(result.value.modified, false);
		assert.match(result.value.svg, /利用者/);
		assert.doesNotMatch(result.value.svg, /fa-user/);
	});

	test('指定を外すと描けなくなる図は、書いたとおりの本文で描く', async () => {
		// 5万文字以内でも、改行のタグに替えると上限を超える
		const long = `flowchart TD\n  A["${'<p>x'.repeat(12_000)}"]`;
		assert.match(await draw(long), /&lt;p&gt;x/);
		// 名前だけの箱は、名前がなくなると読めない
		const named = 'flowchart TD\n  A[<small>甲</small>] --> fa:fa-car';
		assert.match(await drawnText(named), /<small>甲[\s\S]*fa:fa-car/);
	});

	test('外す前に画像がある図も、外すと画像が現れる図も拒否する', async () => {
		for (const code of [
			'flowchart LR\n  A@{ img: "https://example.com/<small>a</small>.png" }',
			'flowchart LR\n  A["@<small></small>{ img: /pixel }"]',
			'flowchart LR\n  A["@<small></small>{ img: /pixel }"] --> fa:fa-car',
		]) {
			await assert.rejects(draw(code), /外部リソース/);
		}
	});

	test('クラス図の種類と型・不等号・矢印・名前の入る場所は、そのまま出る', async () => {
		for (const [code, ...texts] of [
			[
				'classDiagram\n  class 注文 {\n    <<interface>>\n    +List~T~ 明細\n    +Map<Table, Code> 表\n  }\n  class users {\n    <<table>>\n  }\n  注文 <|-- 定期注文 : List<Table>',
				'«interface»',
				'+List<T> 明細',
				'+Map<Table, Code> 表',
				'«table»',
				'List<Table>',
			],
			[
				'flowchart LR\n  A[x < y] <--> B[a<b]\n  B <-- 戻る --> C[HTTP <ID>]\n  C --> D[&lt;small&gt;]',
				'x < y',
				'a<b',
				'戻る',
				'HTTP <ID>',
				'<small>',
			],
			[
				'stateDiagram-v2\n  state 分岐 <<choice>>\n  [*] --> 分岐\n  分岐 --> a : n <p && p> 0',
				'n <p && p> 0',
			],
		]) {
			const text = await drawnText(code);
			for (const expected of texts) assert.ok(text.includes(expected), text);
		}
	});

	test('v12 でも文字のまま出ていた図は、変えない', async () => {
		for (const [code, expected] of [
			[
				'sequenceDiagram\n  甲->>乙: <small>補足</small> fa:fa-car',
				'<small>補足</small> fa:fa-car',
			],
			[
				'gantt\n  dateFormat YYYY-MM-DD\n  <small>設計</small> :a1, 2026-03-02, 30d',
				'<small>設計</small>',
			],
		]) {
			assert.ok((await drawnText(code)).includes(expected), code);
		}
	});
});

describe('描く直前の本文の書き換え（#1001）', () => {
	test('設定・コメント・リンク先・図形のアイコンの欄と、v13 が読める書き方は変えない', () => {
		for (const code of [
			'---\ntitle: <small>題</small>\n---\nflowchart LR\n  A[甲]',
			'%%{init: {"themeVariables":\n {"x": "<small>fa:fa-car"}}}%%\nflowchart LR\n  A[甲]',
			'flowchart LR\n  %% <small>メモ</small> fa:fa-car\n  A[甲]',
			'flowchart LR\n  A[甲]\n  click A "https://example.com/?q=<small>&i=fa:fa-car" "<small>題</small>"',
			'classDiagram\n  class 注文\n  link 注文 "https://example.com/?q=<small>" "<small>題</small>"\n  callback 注文 "open" "<small>題</small>"',
			'flowchart LR\n  o--x\n  click o-1 href "https://example.com/?q=<small>"\n  click 受付 call open("<small>")',
			'flowchart LR\n  A@{ shape: icon, icon: "fa:fa-car", label: "車" }',
			'flowchart LR\n  A@{ "icon" : \'fa:fa-car\' }\n  B@{\n    icon: fa:fa-car\n    label: 車\n  }',
			'flowchart LR\n  A[前<br/><br/>後] --> B[<b>太字</b><sub>2</sub>]',
			'flowchart LR\n  A[&lt;small&gt;] --> B[#lt;div#gt;]',
			'flowchart LR\n  A[x <p ] --> B[y> z]',
		]) {
			assert.equal(removeUndrawableLabelMarkup(code, 'flowchart-v2'), code);
		}
	});

	test('改行のタグと空白は、文字の間のものだけを残す', () => {
		for (const [label, expected] of [
			['前</small><br/><br/><small>後', '前<br/><br/>後'],
			['前</div> <br/> <div>後', '前<br>後'],
			['<small>前</small> <small>後</small>', '前 後'],
			['fa:fa-car   車', '車'],
			['fa:fa-car　車', '車'],
			['<b>fa:fa-car 車</b>', '<b>車</b>'],
		]) {
			assert.equal(
				removeUndrawableLabelMarkup(`flowchart\n A[${label}]`, 'flowchart-v2'),
				`flowchart\n A[${expected}]`,
			);
		}
		// 字下げが変わると、マインドマップの枝のつながり方が変わる
		assert.equal(
			removeUndrawableLabelMarkup(
				'mindmap\n  中心\n    fa:fa-car 車\n    fa:fa-bus\n      子',
				'mindmap',
			),
			'mindmap\n  中心\n    車\n    #160;\n      子',
		);
	});

	test('日本語の隣の「_」が、同じ行に別の「_」とあるときだけ、読み違えるとみなす', () => {
		for (const [code, expected] of [
			['erDiagram\n  T_受注_明細', true],
			['mindmap\n  売上_2026_04', true],
			['mindmap\n  _x 顧客_ID', true],
			['erDiagram\n  顧客_ID\n  商品_ID', false],
			['erDiagram\n  user_id_name', false],
			['mindmap\n  _強調_', false],
		] as const) {
			assert.equal(hasMisreadUnderscore(code), expected, code);
		}
	});

	test('5万文字の入力でも、すぐに終わる', () => {
		for (const part of [
			'<small>',
			'</div> ',
			'<p a="',
			'fa:fa-a ',
			'>fa:fa-a',
			')<small>',
			' ',
			'　',
			'あ_',
		]) {
			for (const start of ['[<p fa:fa-a', '>']) {
				const code = `flowchart LR\n  A${start}${part.repeat(50_000 / part.length)}`;
				const started = performance.now();
				removeUndrawableLabelMarkup(code, 'flowchart-v2');
				hasMisreadUnderscore(code);
				const elapsed = performance.now() - started;
				assert.ok(elapsed < 1000, `${code.slice(0, 40)}: ${elapsed}ms`);
			}
		}
	});
});
