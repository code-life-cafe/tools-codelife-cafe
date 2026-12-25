import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { renderMermaidSvg } from '../../src/lib/tools/mermaid.ts';
import { drawWithRepair } from '../../src/lib/tools/mermaid-auto-repair.ts';
import { repairMermaidCode } from '../../src/lib/tools/mermaid-repair.ts';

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

describe('囲み忘れや全角の記号を、文字を欠かさずに描く（#1028）', () => {
	/** 図に出ている文字を、図の中の順（線の文字、枠の見出し、箱）に並べる。空白は除く */
	const readText = (svg: string) =>
		svg
			.replace(/<(style|title|desc)\b[\s\S]*?<\/\1>|<[^>]*>|&nbsp;|\s/g, '')
			.replaceAll('&quot;', '"')
			.replaceAll('&amp;', '&');
	const draw = (code: string) => renderMermaidSvg(code, 'repair');

	const assertDrawn = async (cases: [code: string, drawn: string][]) => {
		for (const [code, drawn] of cases) {
			const { repair, drawing, error } = await drawWithRepair(code, true, draw);
			assert.equal(error, undefined, code);
			assert.equal(readText(drawing?.svg ?? ''), drawn, code);
			assert.equal(repair.isModified, true, code);
			// 直したコードをエディタに反映しても、同じ図のまま、それ以上は直さない
			const again = await drawWithRepair(repair.repairedCode, true, draw);
			assert.equal(again.repair.repairedCode, repair.repairedCode, code);
			assert.equal(again.repair.isModified, false, code);
			// 描かずに直しても、もう一度直して変わる所はない
			const { repairedCode } = repairMermaidCode(code);
			assert.equal(repairMermaidCode(repairedCode).repairedCode, repairedCode);
		}
	};

	test('囲んだ文字の中のかっこ', async () => {
		await assertDrawn([
			['flowchart TD\n  受付[受付(窓口)] --> B', '受付(窓口)B'],
			['flowchart TD\n  A --> B{本社(東京)か}', 'A本社(東京)か'],
			[
				'flowchart TD\n  A{承認 (部長) & 確認} --> 判定{{可(仮)}}',
				'承認(部長)&確認可(仮)',
			],
			[
				'flowchart TD\n  A>受付(窓口)] --> 控え>写し(原本) & 控え]',
				'受付(窓口)写し(原本)&控え',
			],
			['flowchart TD\n  A(((中心 (仮)))) --> B', '中心(仮)B'],
			[
				'flowchart TD\n  A[受付(窓口)]&B[審査(担当)] --> C',
				'受付(窓口)審査(担当)C',
			],
		]);
	});

	test('線の文字と、枠の見出しの中のかっこ', async () => {
		await assertDrawn([
			['flowchart TD\n  A -->|確認(目視)| B', '確認(目視)AB'],
			[
				'flowchart TD\n  A[甲] -.->|確認[目視] 済| B -->|"可|否"| C ==>|{仮}| D',
				'確認[目視]済可|否{仮}甲BCD',
			],
			[
				'flowchart TD\n  subgraph 受付(窓口)\n    A --> B\n  end',
				'受付(窓口)AB',
			],
			[
				'flowchart TD\n  subgraph g1 [審査 (担当)]\n    A\n  end\n  subgraph 2階・会議室\n    B\n  end\n  A --> g1',
				'審査(担当)2階・会議室AB',
			],
		]);
	});

	test('枠の見出しと線の文字の、全角の記号はそのまま残す', async () => {
		await assertDrawn([
			[
				'flowchart TD\n  subgraph 1F（受付）：東京→大阪\n    A -->|OK（良い）→次| B[審査(担当)]\n  end',
				'1F（受付）：東京→大阪OK（良い）→次A審査(担当)',
			],
			[
				'flowchart TD\n  subgraph g1［全体（仮）］\n    A → B\n  end',
				'全体（仮）AB',
			],
		]);
	});

	test('囲み忘れた「名前(文字)」の、名前と文字の中の空白と記号', async () => {
		await assertDrawn([
			['flowchart TD\n  Python(上級) --> 数学 (週3回)', '上級数学(週3回)'],
			['flowchart TD\n  Google 広告(50万円) --> B', 'Google広告(50万円)B'],
			['flowchart TD\n  要件・設計(窓口) --> B', '要件・設計(窓口)B'],
			['flowchart TD\n  受付(24" モニター) --> B', '受付(24"モニター)B'],
			[
				'flowchart TD\n  受付([必須]書類) --> 審査(担当者)',
				'受付([必須]書類)審査(担当者)',
			],
			['flowchart TD\n  A(計算 & f(g(x))) --> B', '計算&f(g(x))B'],
			[
				'flowchart TD\n  受付(窓口(仮) --> 審査(担当)',
				'受付(窓口(仮)審査(担当)',
			],
			[
				'flowchart TD\n  受付(窓口(1階)) --> B[計算(f(g(x)))]',
				'受付(窓口(1階))計算(f(g(x)))',
			],
		]);
	});

	test('同じ名前で文字の違う箱は、別の箱にする', async () => {
		await assertDrawn([
			['flowchart TD\n  営業(山田) --> 営業(佐藤)', '営業(山田)営業(佐藤)'],
			[
				'flowchart TD\n  営業(山田) --> 営業(佐藤)\n  営業(佐藤) --> 営業(山田)\n  第１章(概要) --> 第２章(概要)',
				'営業(山田)営業(佐藤)第１章(概要)第２章(概要)',
			],
			// 直したコードをエディタに反映して、続きを書いた図
			[
				'flowchart TD\n  node_営業["営業(山田)"] --> node_営業_2["営業(佐藤)"]\n  営業(佐藤) --> 営業(鈴木)',
				'営業(山田)営業(佐藤)営業(鈴木)',
			],
		]);
	});

	test('全角のかっこと矢印', async () => {
		await assertDrawn([
			['flowchart TD\n  A（（中心）） --> B［［手順］］', '中心手順'],
			[
				'flowchart TD\n  予算(’24年度) → 決算(’25年度)',
				"予算('24年度)決算('25年度)",
			],
			[
				"flowchart TD\n  A['24年度の予算] → B['25年度の決算]",
				"'24年度の予算'25年度の決算",
			],
			[
				'flowchart TD\n  受付(窓口):::重要 → 審査(担当者)',
				'受付(窓口)審査(担当者)',
			],
			[
				'sequenceDiagram\n  客ー＞＞店：注文\n  店ーー＞＞客：お釣り',
				'客客店店注文お釣り',
			],
		]);
	});

	test('行の終わりのコメントは、次の行に分ける', async () => {
		await assertDrawn([
			['flowchart TD\n  A[開始] --> B[終了] %% ここまで(仮)', '開始終了'],
			[
				'flowchart TD\n  A[100%% 達成] --> B[審査(担当)] %% 済',
				'100%%達成審査(担当)',
			],
		]);
		// 箱の中の文字は、コメントが後ろにあっても変えない
		await assertDrawn([
			[
				'flowchart TD\n  A[甲] --> B[注意：確認→完了] %% 注：仮',
				'甲注意：確認→完了',
			],
		]);
		const { repairedCode } = repairMermaidCode(
			'flowchart TD\n  A[開始] --> B[終了] %% ここまで(仮)\n  B --> C',
		);
		assert.equal(
			repairedCode,
			'flowchart TD\n  A[開始] --> B[終了]\n  %% ここまで(仮)\n  B --> C',
		);
	});

	test('ほかの箱を直しても、そのまま描ける箱の形と文字は変えない', async () => {
		const shapes = [
			...['[T]', '([T])', '[[T]]', '[(T)]', '((T))', '(((T)))', '{T}', '{{T}}'],
			...['>T]', '[/T/]', '[\\T\\]', '[/T\\]', '[\\T/]'],
		];
		// 図のIDは、描くたびに変わる
		const readSvg = (svg = '') =>
			svg.replace(/(mermaid-render-\w+)-\d+/g, '$1');
		for (const name of ['A', '受付', '受付1']) {
			for (const shape of shapes) {
				for (const text of ['申請書', '在庫あり？', '申請 書']) {
					const node = name + shape.replace('T', text);
					const code = (other: string) =>
						`flowchart TD\n  ${node} --> B[${other}]`;
					const broken = code('確認(目視)');
					const { drawing } = await drawWithRepair(broken, true, draw);
					const { svg } = await draw(code('"確認(目視)"'));
					assert.equal(readSvg(drawing?.svg), readSvg(svg), node);
				}
			}
		}
		// 斜めの線で始まるだけの文字（パスなど）は、形ではない
		await assertDrawn([
			[
				'flowchart TD\n  A[/api/users] --> B[確認(目視)]',
				'/api/users確認(目視)',
			],
		]);
	});

	test('描かずに直しても、二重の円は二重の円のまま', () => {
		const code = 'flowchart TD\n  A(((文字))) --> B(((a b)))';
		assert.equal(
			repairMermaidCode(code).repairedCode,
			'flowchart TD\n  A(((文字))) --> B((("a b")))',
		);
	});

	describe('日本語の文字だけで書いた箱を、書いたとおりに描く（#1033）', () => {
		test('名前として読めない文字は、文字の箱にする', async () => {
			for (const label of [
				...['受付（申請書）', 'ログイン画面（SP）', 'SNS（広告）運用'],
				...['在庫あり？', '急ぎ！', '確認、承認', '第1章。'],
				...[
					'受付・確認',
					'受付／確認',
					'売上～利益',
					'受付：確認',
					'受付，確認',
				],
				...['「受付」', '【受付】', '（受付）', '★受付', '①受付', '10％'],
				...['Step 1', 'お客 様', '1. 受付', '受付 - 確認', '😀受付'],
				...['担当（SE（社員））', '在庫あり？［可能］', '受付［甲］と審査'],
			]) {
				const code = `flowchart TD\n  ${label} --> 完了`;
				await assertDrawn([[code, `${label.replace(/\s/g, '')}完了`]]);
				// 文字の中の空白も残す
				const { repairedCode } = repairMermaidCode(code);
				assert.ok(repairedCode.includes(`["${label}"] --> 完了`), label);
			}
		});

		test('日本語の名前の後ろの［］と（（））は、箱の囲みとして読む', async () => {
			await assertDrawn([
				['flowchart TD\n  受付［申請書］ --> 完了', '申請書完了'],
				[
					'flowchart TD\n  受付［申請書（控え）］ → 審査（（担当））\n  受付 → 完了',
					'申請書（控え）担当完了',
				],
			]);
		});

		test('並べた箱・色の指定・線の文字・形のある箱と混ぜる', async () => {
			await assertDrawn([
				[
					'flowchart TD\n  お客 様 & 在庫あり？ & 受付 → 出荷、完了',
					'お客様在庫あり？受付出荷、完了',
				],
				[
					'graph LR; 在庫あり？-->出荷; お客 様-->確認、承認;',
					'在庫あり？出荷お客様確認、承認',
				],
				[
					'flowchart TD\n  在庫あり？:::重要 e1@--> 出荷（当日）@{ shape: rounded }\n  classDef 重要 fill:#fdd',
					'在庫あり？出荷（当日）',
				],
				[
					'flowchart TD\n  在庫あり？ -->|はい（即日）| 出荷\n  在庫あり？ -- いいえ・案1（仮） --> 入荷　待ち',
					'はい（即日）いいえ・案1（仮）在庫あり？出荷入荷待ち',
				],
				[
					'flowchart TD\n  A[受付：窓口] --> 在庫あり？ --> B{良い？} --> 東京(本社)',
					'受付：窓口在庫あり？良い？東京(本社)',
				],
			]);
		});

		test('同じ文字は、続きを書き足しても、同じ1つの箱にする', async () => {
			const code =
				'flowchart TD\n  在庫あり？ --> お客 様\n  お客　様 --> 在庫あり？\n  在庫あり！ --> 受付 窓口(1階) --> 受付 窓口(2階)';
			const drawn = '在庫あり？お客様在庫あり！受付窓口(1階)受付窓口(2階)';
			await assertDrawn([[code, drawn]]);
			const { repairedCode } = repairMermaidCode(code);
			await assertDrawn([
				[
					`${repairedCode}\n  在庫あり！ --> お客 様 --> 確認、承認\n  受付 窓口(2階) --> 在庫あり？`,
					`${drawn}確認、承認`,
				],
			]);
			// 直したコードの箱の文字を書き換えても、ほかの箱と混ざらない
			await assertDrawn([
				[
					'flowchart TD\n  node_在庫_[別の箱] --> 在庫？ --> node_確認_["確認した"] --> 確認！',
					'別の箱在庫？確認した確認！',
				],
			]);
		});

		test('文字だけの箱があっても、名前だけで指す箱の読み方は変えない', async () => {
			await assertDrawn([
				[
					'flowchart TD\n  受付(申請書) --> 在庫あり？\n  受付 --> 完了',
					'申請書在庫あり？完了',
				],
				[
					'flowchart TD\n  node_在庫あり_["在庫あり？"] --> 受付(申請書)\n  受付 --> 確認、承認',
					'在庫あり？申請書確認、承認',
				],
				// 「確認 受付」は1つの文字で、受付の箱を指していない
				['flowchart TD\n  受付(窓口) --> 確認 受付', '受付(窓口)確認受付'],
			]);
		});

		test('線の文字は、箱とみなさない', async () => {
			// そのまま描ける図は、書き換えない
			for (const code of [
				'flowchart TD\n  A --在庫、確認→発注、連絡--> B',
				'flowchart TD\n  A --甲→受付［乙］--> B',
				'flowchart TD\n  A -- 甲\n  甲→乙、丙 --> B',
			]) {
				const { repair, drawing } = await drawWithRepair(code, true, draw);
				assert.ok(drawing, code);
				assert.equal(repair.repairedCode, code);
				assert.equal(repair.isModified, false, code);
			}
			// ほかの行を直す図でも、書いたとおりに残す
			await assertDrawn([
				[
					'flowchart TD\n  A --案［仮］→甲、乙--> B\n  C[受付(窓口)] --> お客 様',
					'案［仮］→甲、乙AB受付(窓口)お客様',
				],
				[
					'flowchart TD\n  A -- 甲\n  在庫あり？ --> B\n  C[受付(窓口)] --> お客 様',
					'甲在庫あり？AB受付(窓口)お客様',
				],
			]);
		});

		test('線のない行と、そのまま読める名前は、箱に書き換えない', () => {
			for (const line of [
				'次の図のとおり、進めます。',
				'注意：在庫あり？ -- 出荷',
				'style 在庫あり？ fill:#fdd',
				'direction LR',
				'end',
			]) {
				const code = `flowchart TD\n  subgraph 枠\n  ${line}\n  受付-確認 --> 10%引き & A/B!`;
				const { repairedCode } = repairMermaidCode(`${code}\n  end`);
				assert.ok(!repairedCode.includes('node_'), repairedCode);
			}
		});
	});

	/** 正しく書いた図と同じ絵になるか。描かずに直したコードも、同じ絵になるか */
	const assertSamePicture = async (cases: [code: string, right: string][]) => {
		// 図のIDは、描くたびに変わる
		const readSvg = (svg = '') =>
			svg.replace(/(mermaid-render-\w+)-\d+/g, '$1');
		for (const [code, right] of cases) {
			const { svg } = await draw(right);
			const { drawing, error } = await drawWithRepair(code, true, draw);
			assert.equal(error, undefined, code);
			assert.equal(readSvg(drawing?.svg), readSvg(svg), code);
			const repaired = await draw(repairMermaidCode(code).repairedCode);
			assert.equal(readSvg(repaired.svg), readSvg(svg), code);
		}
	};

	test('全角の混ざった線のあとに、同じ行で別の線があっても直す', async () => {
		const links = [
			['--＞', '-->'],
			['ーー＞', '-->'],
			['-ー>', '--->'],
			['==＞', '==>'],
			['--＞|はい|', '-->|はい|'],
			['--はい--＞', '--はい-->'],
			['-- はい --＞', '-- はい -->'],
			['-.-＞', '-.->'],
			['-. はい .-＞', '-. はい .->'],
			['--はい→', '--はい-->'],
			['-->', '-->'],
			['-- 在庫、確認 -->', '-- 在庫、確認 -->'],
		];
		const cases: [string, string][] = [];
		for (const [wide, link] of links) {
			for (const [nextWide, next] of links) {
				const write = (a: string, b: string, stock = '在庫あり？') => [
					`flowchart LR\n  A[受付] ${a} B{${stock}} ${b} C[出荷]`,
					`flowchart LR\n  A[受付]${a}B{${stock}} & C[出荷]${b}D[完了]`,
					`graph TD;A[受付]${a}B[確認];B${b}C[出荷];`,
					`flowchart LR\n  受付 ${a} 確認 ${b} 出荷`,
					`flowchart LR\n  A[受付]:::重要 ${a} B[確認]:::通常 ${b} C\n  classDef 重要 fill:#fdd\n  classDef 通常 fill:#ddd`,
				];
				const right = write(link, next);
				for (const [i, code] of write(wide, nextWide).entries()) {
					if (code !== right[i]) cases.push([code, right[i]]);
				}
			}
		}
		assert.equal(cases.length, 700);
		await assertSamePicture(cases);
	});

	test('全角と半角が混ざり、かっこの数も合わない箱は、外側の1組を囲みとして描く', async () => {
		await assertDrawn([
			['flowchart TD\n  A（1）受付) --> B[確認]', '1）受付確認'],
			['flowchart TD\n  A[申請] --> B（株）山田)', '申請株）山田'],
			['flowchart TD\n  A（1）受付) →|甲→乙| B[確認]', '甲→乙1）受付確認'],
			['flowchart TD\n  A[申請] --> B（1）受付):::重要', '申請1）受付'],
			['flowchart TD\n  A[申請] -->|はい| B（1）受付)', 'はい申請1）受付'],
			['flowchart TD\n  A（1)受付） --> B[確認]', '1)受付確認'],
			['flowchart TD\n  A（受付(窓口） --> B[確認]', '受付(窓口確認'],
			// かっこの数が合う「SNS（広告）運用（仮）」は、1つの文字
			[
				'flowchart TD\n  SNS（広告）運用（仮） --> B[確認]',
				'SNS（広告）運用（仮）確認',
			],
		]);
	});

	test('全角と半角のかっこが混ざった箱が、1行に2つあっても直す', async () => {
		await assertSamePicture([
			[
				'flowchart TD\n  A［受付] --> B([確認］) --> C[完了]',
				'flowchart TD\n  A[受付] --> B([確認]) --> C[完了]',
			],
			[
				'flowchart TD\n  A［受付] --> B>確認（部長）］ --> C>"50％"］\n  C --> D［出荷］',
				'flowchart TD\n  A[受付] --> B>確認（部長）] --> C>"50％"]\n  C --> D[出荷]',
			],
			[
				'flowchart TD\n  A｛受付} --> B{{確認｝} --> C[完了]',
				'flowchart TD\n  A{受付} --> B{{確認}} --> C[完了]',
			],
		]);
	});

	test('太い線のあとの → と、一方だけが全角の二重のかっこも直す', async () => {
		await assertSamePicture([
			[
				'flowchart LR\n  受付(窓口) ==＞ 完了 →|はい| 報告(月次)',
				'flowchart LR\n  node_受付["受付(窓口)"] ==> 完了 -->|はい| node_報告["報告(月次)"]',
			],
			[
				'flowchart LR\n  A［[受付]] --＞ B[[確認]］ --> C[完了]',
				'flowchart LR\n  A[[受付]] --> B[[確認]] --> C[完了]',
			],
			[
				'flowchart LR\n  A{｛受付}} --＞ B{{確認}｝ --> C（[完了]）',
				'flowchart LR\n  A{{受付}} --> B{{確認}} --> C([完了])',
			],
			[
				'flowchart LR\n  A［受付］ --はい→B｛確認｝:::重要 --> C\n  classDef 重要 fill:#fdd',
				'flowchart LR\n  A[受付] --はい--> B{確認}:::重要 --> C\n  classDef 重要 fill:#fdd',
			],
		]);
	});

	test('半角の記号で囲んだ箱の中の、全角のかっこと ー> は、文字のまま残す', async () => {
		await assertSamePicture([
			[
				'flowchart LR\n  A[甲] → B(（仮）)\n  B --＞ C[［重要］]',
				'flowchart LR\n  A[甲] --> B("（仮）")\n  B --> C["［重要］"]',
			],
			[
				'flowchart LR\n  A[（仮)] --＞ B((（仮）)) --> C[乙]',
				'flowchart LR\n  A["（仮)"] --> B(("（仮）")) --> C[乙]',
			],
			[
				'flowchart LR\n  A>データー>] → B[甲] ー> C>データー>次]',
				'flowchart LR\n  A>"データー>"] --> B[甲] --> C>"データー>次"]',
			],
		]);
		for (const box of ['B(（仮）)', 'B[［重要］]', 'B>データー>]']) {
			const code = `flowchart LR\n  A[甲] --> ${box}`;
			assert.equal(repairMermaidCode(code).repairedCode, code);
		}
	});

	test('読み上げ用の題名と説明は、コロンが全角でも、箱にしない', async () => {
		for (const name of ['accTitle', 'accDescr']) {
			for (const text of [
				'受付→審査の流れ',
				'受付(窓口)の流れ',
				'受付 --> 審査',
			]) {
				const write = (colon: string) =>
					`flowchart LR\n  ${name}${colon}${text}\n  A[受付] --> B[審査]`;
				await assertSamePicture([[write('：'), write(': ')]]);
			}
		}
	});

	test('名前と文字を分けた箱があっても、文字だけで書いた図の「承認(部長)」は欠かさない', async () => {
		await assertDrawn([
			[
				'flowchart TD\n  受付[受付窓口] --> 承認(部長)\n  承認(部長) --> 在庫あり？',
				'受付窓口承認(部長)在庫あり？',
			],
			['flowchart TD\n  受付[受付窓口] --> 承認 (部長)', '受付窓口承認(部長)'],
			[
				'flowchart TD\n  判定{在庫あり？} -->|はい| 出荷(即日)\n  判定 -->|いいえ| 発注、至急\n  発注、至急 --> 出荷(後日)',
				'はいいいえ在庫あり？出荷(即日)発注、至急出荷(後日)',
			],
			// 名前だけで指す行があれば、名前と文字を分けた書き方
			[
				'flowchart TD\n  受付[受付窓口] --> 承認(部長)\n  承認 --> 在庫あり？',
				'受付窓口部長在庫あり？',
			],
			// どの箱も名前と文字を分けた図は、そのまま描ける図と同じに読む
			['flowchart TD\n  受付[受付窓口] → 承認(部長)', '受付窓口部長'],
		]);
	});

	test('線でつないだ箱と同じ文字だけの行は、枠の中でも箱にする', async () => {
		await assertDrawn([
			[
				'flowchart TD\n  subgraph 社内\n    受付（窓口）\n    確認\n    お客　様\n    手順：審査\n  end\n  受付（窓口） --> 確認 --> お客 様 --> 手順：審査',
				'社内受付（窓口）確認お客様手順：審査',
			],
		]);
		// 線につながっていない文字は、箱とは決められない
		const { error } = await drawWithRepair(
			'flowchart TD\n  受付（窓口）\n  上長が確認します。\n  受付（窓口） --> 確認',
			true,
			draw,
		);
		assert.ok(error);
	});

	test('空白のない線でつないだ図でも、反映して続きに書いた箱の文字を欠かさない', async () => {
		for (const link of [
			...['-->', '---', '--x', '--o', '==>', '===', '-.->', '-.-', '~~~'],
			...['<-->', '-->|はい|', '--はい---', '==はい===', '-.はい.-'],
		]) {
			for (const [first, next, labels] of [
				[
					`A${link}東京(本社)`,
					'B --> 大阪(支社)',
					['東京(本社)', '大阪(支社)'],
				],
				[
					`営業(山田)${link}営業(佐藤)`,
					'A --> 営業(鈴木)',
					['営業(山田)', '営業(佐藤)', '営業(鈴木)'],
				],
			] as const) {
				const { repair } = await drawWithRepair(
					`flowchart TD\n  ${first}`,
					true,
					draw,
				);
				const { drawing } = await drawWithRepair(
					`${repair.repairedCode}\n  ${next}`,
					true,
					draw,
				);
				const drawn = readText(drawing?.svg ?? '');
				for (const label of labels) {
					assert.ok(drawn.includes(label), `${first} / ${next}: ${drawn}`);
				}
			}
		}
	});

	test('反映したあとで箱の形を変えても、続きに書いた同じ文字は、同じ箱を指す', async () => {
		for (const shape of ['{"T"}', '(("T"))', '[T]', '{T}', '[/"T"/]']) {
			for (const [name, text] of [
				['node_在庫あり_', '在庫あり？'],
				['node_東京', '東京(本社)'],
			]) {
				const box = name + shape.replace('T', text);
				if (/(?<!")\(本社/.test(box)) continue;
				const write = (next: string) =>
					`flowchart TD\n  ${box} --> 出荷\n  ${next} --> 確認、承認`;
				const { drawing } = await drawWithRepair(write(text), true, draw);
				const right = await drawWithRepair(write(name), true, draw);
				const readSvg = (svg = '') =>
					svg.replace(/(mermaid-render-\w+)-\d+/g, '$1');
				assert.ok(right.drawing, box);
				assert.equal(readSvg(drawing?.svg), readSvg(right.drawing.svg), box);
			}
		}
	});

	test('囲みのない回答の、図の後ろの説明の文は、箱にしない', async () => {
		const chart = 'flowchart TD\n  受付 --> 審査\n  審査 --> 完了';
		for (const note of [
			'この図は、受付 → 審査 → 完了の流れを示しています。',
			'- 受付 → 審査：窓口で確認します。\n- 審査 → 完了：上長が承認します。',
			'※ 審査 → 受付 に戻る場合もあります。',
			'### 補足\n\n1. 受付 → 審査：窓口で確認します。\n\nご不明な点は、お知らせください。',
		]) {
			const code = `以下の図です。\n\n${chart}\n\n${note}`;
			const { repair, drawing } = await drawWithRepair(code, true, draw);
			assert.equal(repair.repairedCode, chart, note);
			assert.equal(repair.isModified, true);
			assert.ok(drawing);
			// 描けるかどうかを見ない repair_mermaid_code は、図の行かもしれない文を消さない
			assert.equal(
				repairMermaidCode(code).repairedCode.split('\n').length,
				`${chart}\n\n${note}`.split('\n').length,
				note,
			);
		}
	});

	test('図の行かもしれない文は、消さない', async () => {
		// 名前で始まる行が多すぎるものは、説明の文とみなさない
		const write = (count: number) => {
			const rows = Array.from({ length: count }, (_, i) => `名${i} → 完了。`);
			return `flowchart TD\n  A --> B\n\n${rows.join('\n')}`;
		};
		assert.equal(
			repairMermaidCode(write(100), 'extract', true).repairedCode,
			'flowchart TD\n  A --> B',
		);
		assert.equal(
			repairMermaidCode(write(101), 'extract', true).repairedCode,
			write(101),
		);
		// そのまま描ける図は、「。」で終わる行があっても変えない
		for (const code of [
			'flowchart TD\n  A --> B\n\naccDescr: 受付から始まります。',
			'flowchart TD\n  A --> B\n\n%% 受付から始まります。',
			'flowchart TD\n  A["1行目\n\n2行目です。"] --> B',
			'sequenceDiagram\n  客->>店: 注文\n\n店->>客: 受け付けました。',
			'mindmap\n  全体\n\n    受付から始まります。',
			// 箱の文字を、線とは別の段落にまとめて書いた図
			'flowchart TD\nA[申請] --> B[承認]\n\nC(承認は部長が行う。)',
			'flowchart LR\nA --> B\n\nA(申請を受け付ける。)\nB((内容を審査する。))',
			'flowchart TD\n  A --> B(受け付ける。\n\n確認する。)',
		]) {
			const { repair, drawing } = await drawWithRepair(code, true, draw);
			assert.ok(drawing, code);
			assert.equal(repair.repairedCode, code);
		}
		// 箱の文字が「。」で終わる図
		await assertDrawn([
			[
				'flowchart TD\n受付する。 → 確認する。\n\n確認する。 → 完了する。',
				'受付する。確認する。完了する。',
			],
			[
				'flowchart TD\n  受付 → 確認する。\n\n  確認する。\n  受付 → 完了する。',
				'受付確認する。完了する。',
			],
			[
				'flowchart LR\nA → B\n\nA（申請を受け付ける。）\nB（内容を審査する。）',
				'申請を受け付ける。内容を審査する。',
			],
			// 直すところが別にあっても、後ろの線と箱は残す
			[
				'graph TD\nA[申請] ーー＞ B{承認？}\n\nB ーー＞ C（承認を記録する。）\nB ーー＞ D（申請者に差し戻す。）',
				'申請承認？承認を記録する。申請者に差し戻す。',
			],
			[
				'flowchart TD\n    A[受付] --> B{承認？}\n    B -->|はい| C[出荷]\n\nB → D（申請者に差し戻す。）',
				'はい受付承認？出荷申請者に差し戻す。',
			],
			[
				'flowchart TD\n    A[受付(窓口)] --> B{承認？}\n\nメモ(承認は部長が行う。)',
				'受付(窓口)承認？メモ(承認は部長が行う。)',
			],
		]);
		// 図の行と見分けられない文は、消さず、箱にもしない
		for (const [chart, note] of [
			['受付 → 審査', 'この図は、受付 → 審査の流れです。'],
			['受付 --> 審査', '審査 → 完了する。'],
			['受付 → 審査', '受付（窓口で確認します。）'],
			// 枠の中だけを字下げした図
			['subgraph 社内\n  受付 → 審査\nend', '審査 → 結果を通知する。'],
			['  受付 → 審査', '審査 → 結果を通知する。'],
			// 消すと、図に何も残らない
			['', '・受付 → 審査\n\n以上の流れで進みます。'],
		]) {
			const code = `flowchart TD\n${chart}\n\n${note}`;
			const { repair, error } = await drawWithRepair(code, true, draw);
			assert.ok(error, code);
			assert.ok(repair.repairedCode.endsWith(note.replace('→', '-->')), code);
		}
	});
});
