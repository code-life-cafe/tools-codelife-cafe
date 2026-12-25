import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { renderMermaidSvg } from '../../src/lib/tools/mermaid.ts';
import { drawWithRepair } from '../../src/lib/tools/mermaid-auto-repair.ts';

/** コードごとに決めた図を返す。決めていないコードは描けない */
function createCanvas(diagrams: Record<string, string>) {
	const drawn: string[] = [];
	const draw = async (code: string) => {
		drawn.push(code);
		if (!(code in diagrams)) throw new Error(`描けません: ${code}`);
		const id = `diagram-${drawn.length}`;
		return {
			svg: `<svg id="${id}"><style>#${id} { fill: red }</style>${diagrams[code]}</svg>`,
		};
	};
	return { drawn, draw };
}

const text = (...labels: string[]) =>
	labels.map((label) => `<g class="→"><text>${label}</text></g>`).join('\n ');

describe('描いてみて、必要なときだけ直す（#1011）', () => {
	test('直すところのない図は、1回だけ描く', async () => {
		const code = 'flowchart TD\n  A[甲] --> B[乙]';
		const { drawn, draw } = createCanvas({ [code]: text('甲', '乙') });
		const { repair, drawing } = await drawWithRepair(code, true, draw);
		assert.deepEqual(drawn, [code]);
		assert.equal(repair.isModified, false);
		assert.match(drawing?.svg ?? '', /甲/);
	});

	test('そのまま描けて、直しても文字の中の記号しか変わらない図は、直さない', async () => {
		for (const [label, repaired] of [
			['東京：大阪', '東京: 大阪'],
			['東京 → 大阪', '東京 --&gt; 大阪'],
			['サーバー→DB', 'サーバー--&gt;DB'],
			['ユーザー → サーバー', 'ユーザー --&gt; サーバー'],
			['りんご，みかん', 'りんご, みかん'],
			['OK（良い）', 'OK(良い)'],
			['It’s', "It's"],
		]) {
			const code = `stateDiagram-v2\n  a : ${label}`;
			const fixed = `stateDiagram-v2\n  a : ${repaired.replace('&gt;', '>')}`;
			const { drawn, draw } = createCanvas({
				[code]: text('a', label),
				[fixed]: text('a', repaired),
			});
			const { repair, drawing } = await drawWithRepair(code, true, draw);
			assert.deepEqual(drawn, [code, fixed]);
			assert.equal(repair.repairedCode, code);
			assert.deepEqual(repair.changes, []);
			assert.ok(drawing?.svg.includes(label));
		}

		// 長い文は、折り返す所に「-」が入る
		const code = 'stateDiagram-v2\n  a : 在庫なし：入荷待ち';
		const { draw } = createCanvas({
			[code]: text('a', '在庫なし：入荷-', '待ち'),
			[code.replace('：', ': ')]: text('a', '在庫なし: 入荷待ち'),
		});
		const { repair } = await drawWithRepair(code, true, draw);
		assert.equal(repair.repairedCode, code);
	});

	test('Mermaid が実際に描いた図でも、引用符の書き方しか変わらない図は直さない（#1001）', async () => {
		for (const code of [
			'sequenceDiagram\n  A->>B: “引用”',
			'classDiagram\n  class 注文 {\n    +String “引用”\n  }',
			'pie title “引用”\n  "甲" : 40',
		]) {
			const { repair } = await drawWithRepair(code, true, (repaired) =>
				renderMermaidSvg(repaired, 'quotes'),
			);
			assert.equal(repair.repairedCode, code);
		}
	});

	test('そのまま描けても、直すと線や箱に変わる図は直す', async () => {
		for (const [code, before, fixed, after] of [
			[
				'stateDiagram-v2\n  待機 → 処理中',
				text('待機', '→', '処理中'),
				'stateDiagram-v2\n  待機 --> 処理中',
				text('待機', '処理中'),
			],
			[
				'mindmap\n  root\n　　a\n    b',
				text('root', 'a', 'b'),
				'mindmap\n  root\n    a\n    b',
				`${text('root', 'a', 'b')}<path d="M0 0"/>`,
			],
		]) {
			const { draw } = createCanvas({ [code]: before, [fixed]: after });
			const { repair, drawing } = await drawWithRepair(code, true, draw);
			assert.equal(repair.repairedCode, fixed);
			assert.equal(repair.isModified, true);
			assert.ok(drawing?.svg.includes(after));
		}
	});

	test('線の文字だった所が箱に戻って、ラベルに引用符が要る図は、ラベルも囲む', async () => {
		for (const [arrow, drawnArrow] of [
			['→', '→'],
			['ーー>', 'ーー&gt;'],
		]) {
			const [code, quoted] = [
				`flowchart LR\n  A[受付] -- 提出 ${arrow} B[審査(担当)]\n  B --> C[完了]`,
				'flowchart LR\n  A[受付] -- 提出 --> B["審査(担当)"]\n  B --> C[完了]',
			];
			const { drawn, draw } = createCanvas({
				[code]: text(`提出 ${drawnArrow} B[審査(担当)]\n  B`, '受付', '完了'),
				[quoted]: text('提出', '受付', '審査(担当)', '完了'),
			});
			const { repair } = await drawWithRepair(code, true, draw);
			assert.equal(drawn.length, 3);
			assert.equal(repair.repairedCode, quoted);
		}
	});

	test('全角の記号が図に出ていなければ、ラベルを囲んでまでは直さない', async () => {
		const code = 'flowchart LR\n  A[東京/大阪] -- 往復：片道 --> B[乙]';
		const { drawn, draw } = createCanvas({
			[code]: text('往復：片道', '東京/大阪', '乙'),
		});
		const { repair } = await drawWithRepair(code, true, draw);
		assert.equal(drawn.length, 2);
		assert.equal(repair.repairedCode, code);
	});

	test('字下げを直すと枝のつながり方が変わる図は、字下げだけを直す', async () => {
		const [code, indented, symbols] = [
			'mindmap\n  root\n    a\n　　　“b”',
			'mindmap\n  root\n    a\n      “b”',
			'mindmap\n  root\n    a\n      "b"',
		];
		const branch = '<path d="M0 0"/>';
		const { draw } = createCanvas({
			[code]: text('root', 'a', '“b”'),
			[indented]: `${text('root', 'a', '“b”')}${branch}`,
			[symbols]: `${text('root', 'a', '"b"')}${branch}`,
		});
		const { repair } = await drawWithRepair(code, true, draw);
		assert.equal(repair.repairedCode, indented);
		assert.deepEqual(
			repair.changes.map(({ lineNumber, rule }) => [lineNumber, rule]),
			[[4, 'zenkaku-syntax']],
		);
	});

	test('直しても絵が同じ図は、直さない', async () => {
		const code = 'flowchart TD\n　　A[甲] --> B[乙]';
		const { draw } = createCanvas({
			[code]: text('甲', '乙'),
			[code.replace('　　', '    ')]: text('甲', '乙'),
		});
		const { repair } = await drawWithRepair(code, true, draw);
		assert.equal(repair.repairedCode, code);
		assert.equal(repair.isModified, false);
	});

	test('そのまま描けた図は、閉じ忘れとみなさない', async () => {
		const code = 'sequenceDiagram\n  loop 毎朝\n  A->>B: 依頼';
		const { drawn, draw } = createCanvas({ [code]: text('毎朝', '依頼') });
		const { repair } = await drawWithRepair(code, true, draw);
		assert.deepEqual(drawn, [code]);
		assert.equal(repair.isModified, false);
	});

	test('そのまま描けて、直すと描けなくなる図は、直さない', async () => {
		const code = 'stateDiagram-v2\n  a : 東京：大阪';
		const { draw } = createCanvas({ [code]: text('a', '東京：大阪') });
		const { repair, drawing } = await drawWithRepair(code, true, draw);
		assert.equal(repair.isModified, false);
		assert.ok(drawing);
	});

	test('会話文と囲みは、そのまま描ける図でも取り除いて知らせる', async () => {
		const code = 'flowchart TD\n  A[甲] --> B[乙]';
		const { drawn, draw } = createCanvas({ [code]: text('甲', '乙') });
		const input = `こちらです。\n\`\`\`mermaid\n${code}\n\`\`\``;
		const { repair } = await drawWithRepair(input, true, draw);
		assert.deepEqual(drawn, [code]);
		assert.equal(repair.originalCode, input);
		assert.equal(repair.isModified, true);
		assert.deepEqual(
			repair.changes.map(({ rule }) => rule),
			['extract-diagram'],
		);
	});

	test('記号を直せば描ける図は、ラベルを引用符で囲まない', async () => {
		const fixed = 'flowchart TD\n  A[東京/大阪] --> B';
		const { draw } = createCanvas({ [fixed]: text('東京/大阪', 'B') });
		const { repair } = await drawWithRepair(
			'flowchart TD\n  A[東京/大阪] → B',
			true,
			draw,
		);
		assert.equal(repair.repairedCode, fixed);
		assert.deepEqual(
			repair.changes.map(({ rule }) => rule),
			['zenkaku-syntax'],
		);
	});

	test('記号を直しても描けない図は、ラベルも引用符で囲む', async () => {
		const quoted = 'flowchart TD\n  A["東京(本社)"] --> B';
		const { drawn, draw } = createCanvas({ [quoted]: text('東京(本社)', 'B') });
		const { repair, drawing } = await drawWithRepair(
			'flowchart TD\n  A[東京(本社)] → B',
			true,
			draw,
		);
		assert.equal(drawn.length, 3);
		assert.equal(repair.repairedCode, quoted);
		assert.ok(drawing);
	});

	test('どれも描けないときは、すべて直したコードと、そのエラーを返す', async () => {
		const { draw } = createCanvas({});
		const { repair, drawing, error } = await drawWithRepair(
			'flowchart TD\n  A[東京(本社)] → B',
			true,
			draw,
		);
		assert.equal(drawing, undefined);
		assert.equal(repair.repairedCode, 'flowchart TD\n  A["東京(本社)"] --> B');
		assert.match(String(error), /A\["東京\(本社\)"\] --> B/);
	});

	test('自動修復がオフなら、入力をそのまま描く', async () => {
		const input = '```mermaid\nflowchart TD\n  A → B\n```';
		const { drawn, draw } = createCanvas({});
		const { repair, drawing } = await drawWithRepair(input, false, draw);
		assert.deepEqual(drawn, [input]);
		assert.equal(repair.repairedCode, input);
		assert.equal(repair.isModified, false);
		assert.equal(drawing, undefined);
	});
});
