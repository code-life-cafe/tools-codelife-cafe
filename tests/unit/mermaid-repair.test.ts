import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { describe } from 'node:test';
import {
	autoCloseBlocks,
	extractMermaidCode,
	MAX_REPAIR_INPUT_LENGTH,
	matchHeaderlessSequence,
	normalizeSmartQuotes,
	protectDashedEdgeLabels,
	protectNodeLabelBodies,
	protectQuotedStrings,
	repairMermaidCode,
	replaceSyntaxZenkaku,
	safeQuoteNodeLabels,
} from '../../src/lib/tools/mermaid-repair.ts';

interface CorpusCase {
	id: string;
	title: string;
	category: string;
	diagramType: string;
	input: string;
	expectedError: string;
	labelIntegrity: string[];
}

describe('Mermaid Repair Logic Unit Tests', () => {
	test('extractMermaidCode: Markdownコードフェンスと前後会話文の抽出', () => {
		const input =
			'以下がフローです。\n```mermaid\nflowchart TD\n  A --> B\n```\n以上です。';
		const { code, extracted, fenceRemoved } = extractMermaidCode(input);
		assert.strictEqual(extracted, true);
		assert.strictEqual(fenceRemoved, true);
		assert.strictEqual(code, 'flowchart TD\n  A --> B');
	});

	test('normalizeSmartQuotes: スマートクォートの正規化', () => {
		const input = 'A[“テスト”] --> B[‘完了’]';
		const result = normalizeSmartQuotes(input);
		assert.strictEqual(result, 'A["テスト"] --> B[\'完了\']');
	});

	test('replaceSyntaxZenkaku: 構文位置の全角記号置換（ラベル本文は保持）', () => {
		const input1 = 'A［申請］ ーー＞ B［承認］';
		assert.strictEqual(replaceSyntaxZenkaku(input1), 'A[申請] --> B[承認]');

		const input2 = 'A（丸角） --> B｛ひし形｝';
		assert.strictEqual(replaceSyntaxZenkaku(input2), 'A(丸角) --> B{ひし形}');

		const input3 = 'Client->>Server：要求';
		assert.strictEqual(replaceSyntaxZenkaku(input3), 'Client->>Server: 要求');
	});

	test('safeQuoteNodeLabels: 特殊記号を含むノードラベルの安全なクォート', () => {
		const input = 'A[ユーザー(契約者)] --> B[プラン[プレミアム]]';
		const result = safeQuoteNodeLabels(input);
		assert.strictEqual(
			result,
			'A["ユーザー(契約者)"] --> B["プラン[プレミアム]"]',
		);
	});

	test('autoCloseBlocks: 未完了ブロックの自動補完', () => {
		const lines = ['flowchart TD', 'subgraph グループ', '  A --> B'];
		const { lines: closed, added } = autoCloseBlocks(lines);
		assert.strictEqual(closed[closed.length - 1], '    end');
		assert.strictEqual(added.length, 1);
	});

	test('Claude Review Case 1: 複数コードブロック時にmermaidフェンスを優先抽出', () => {
		const multiBlock = `
参考JSONデータ:
\`\`\`json
{ "status": "ok" }
\`\`\`

生成された図:
\`\`\`mermaid
flowchart TD
  A[開始] --> B[終了]
\`\`\`
`;
		const { code, extracted } = extractMermaidCode(multiBlock);
		assert.strictEqual(extracted, true);
		assert.strictEqual(code, 'flowchart TD\n  A[開始] --> B[終了]');
	});

	test('Claude Review Case 2: 英語散文（graph shows...）との衝突回避', () => {
		const input = `The following graph shows the structure.\nflowchart TD\n  A --> B`;
		const { code } = extractMermaidCode(input);
		assert.strictEqual(code, 'flowchart TD\n  A --> B');
	});

	test('Claude Review Case 3: 終点ノードIDの日本語括弧補正', () => {
		const input = 'ユーザー(仮) --> マイページ(本会員)';
		const result = safeQuoteNodeLabels(input);
		assert.ok(result.includes('node_マイページ["マイページ(本会員)"]'));
	});

	test('PR #374レビュー指摘: 3ノード以上連鎖時の中間ノード括弧補正漏れ', () => {
		const input = '仮登録(未) --> 本登録(済) --> マイページ(本会員)';
		const result = safeQuoteNodeLabels(input);
		assert.ok(result.includes('node_仮登録["仮登録(未)"]'));
		assert.ok(result.includes('node_本登録["本登録(済)"]'));
		assert.ok(result.includes('node_マイページ["マイページ(本会員)"]'));
	});

	test('ラベル内の「→」は保持し、構文位置の「→」だけを「-->」に修復する', () => {
		// 未クォートラベル（角括弧・丸括弧・波括弧）内の「→」は変更しない
		for (const input of [
			'A[東京→大阪] --> B[完了]',
			'A(東京→大阪) --> B{はい→いいえ}',
			'A[東京→大阪]-->B[完了]',
		]) {
			assert.strictEqual(replaceSyntaxZenkaku(input), input, input);
		}
		// クォート付きラベル内の「→」も変更しない
		assert.strictEqual(
			replaceSyntaxZenkaku('A["東京→大阪"] --> B[完了]'),
			'A["東京→大阪"] --> B[完了]',
		);
		// 構文位置の「→」は従来どおり修復する
		assert.strictEqual(
			replaceSyntaxZenkaku('A[東京] → B[大阪]'),
			'A[東京] --> B[大阪]',
		);
		assert.strictEqual(
			replaceSyntaxZenkaku('A[東京→大阪] → B[完了→確認]'),
			'A[東京→大阪] --> B[完了→確認]',
		);
		assert.strictEqual(
			replaceSyntaxZenkaku('A[申請]→B[承認]'),
			'A[申請]-->B[承認]',
		);
		// 全角括弧・全角矢印が混在しても、ラベル内の「→」は保持する
		assert.strictEqual(
			replaceSyntaxZenkaku('A［東京→大阪］ ーー＞ B［完了］'),
			'A[東京→大阪] --> B[完了]',
		);
		// ラベルなしのノード間の「→」は修復する
		assert.strictEqual(replaceSyntaxZenkaku('A → B'), 'A --> B');
	});

	test('インラインクラス（:::）付きノードでもラベル内の「→」を保持する', () => {
		for (const input of [
			'A[東京→大阪]:::accent --> B',
			'A(東京→大阪):::accent --> B',
			'A{東京→大阪}:::a-b_1 --> B[完了]:::x',
			'A[東京→大阪]:::accent',
		]) {
			assert.strictEqual(replaceSyntaxZenkaku(input), input, input);
		}
		// クラス付きノードの後ろの構文位置の「→」は従来どおり修復する
		assert.strictEqual(
			replaceSyntaxZenkaku('A[東京→大阪]:::accent → B[完了]:::done'),
			'A[東京→大阪]:::accent --> B[完了]:::done',
		);
		assert.strictEqual(
			replaceSyntaxZenkaku('A[東京]:::accent → B[大阪→京都]'),
			'A[東京]:::accent --> B[大阪→京都]',
		);
	});

	test('どの接続子の前でもラベル内の「→」を保持する', () => {
		for (const connector of [
			'-->',
			'---',
			'-.->',
			'-.-',
			'==>',
			'===',
			'~~~',
			'<-->',
			'--o',
			'--x',
			'o--o',
			'x--x',
			'-- 経由 -->',
			'---|経由|',
		]) {
			for (const input of [
				`A[東京→大阪] ${connector} B`,
				`A[東京→大阪]${connector}B`,
				`A(東京→大阪) ${connector} B{判定→分岐}`,
			]) {
				assert.strictEqual(replaceSyntaxZenkaku(input), input, input);
			}
		}
		// ラベル内の ] や - を含んでも、後続が接続子でなければ閉じ括弧とみなさない
		assert.strictEqual(
			replaceSyntaxZenkaku('A[配列[0]-1→2] --> B'),
			'A[配列[0]-1→2] --> B',
		);
		// 接続子が全角の矢印でも、ラベル内の「→」は保持する
		assert.strictEqual(
			replaceSyntaxZenkaku('A[東京→大阪] ~~~ B[完了] → C'),
			'A[東京→大阪] ~~~ B[完了] --> C',
		);
	});

	test('エッジラベル |...| 内の「→」も保持し、構文位置の「→」だけ修復する', () => {
		for (const input of [
			'A -->|東京→大阪| B',
			'A[x] -->|東京→大阪| B[y]',
			'A ==>|東京→大阪| B',
			'A -.->|東京→大阪| B',
			'A --o|東京→大阪| B',
		]) {
			assert.strictEqual(replaceSyntaxZenkaku(input), input, input);
		}
		assert.strictEqual(
			replaceSyntaxZenkaku('A[東京→大阪] ーー＞|経由→乗換| B → C'),
			'A[東京→大阪] -->|経由→乗換| B --> C',
		);
	});

	test('A -- text --> B 形式のエッジラベル内の「→」も保持する', () => {
		for (const input of [
			'A -- 東京→大阪 --> B',
			'A -- 東京→大阪 --- B',
			'A -- 東京→大阪 --x B',
			'A -- 東京→大阪 --o B',
			'A == 東京→大阪 ==> B',
			'A == 東京→大阪 === B',
			'A -. 東京→大阪 .-> B',
			'A -. 東京→大阪 .- B',
			'A[x] -- 東京→大阪 --> B[y]',
			'A -- 東京→大阪 --> B -- 大阪→京都 --> C',
		]) {
			assert.strictEqual(replaceSyntaxZenkaku(input), input, input);
		}
		// 構文位置の全角矢印（接続子の閉じ側）は従来どおり修復する
		assert.strictEqual(
			replaceSyntaxZenkaku('A -- 経由 → B'),
			'A -- 経由 --> B',
		);
		assert.strictEqual(
			replaceSyntaxZenkaku('A -- 経由→乗換 ーー＞ B'),
			'A -- 経由→乗換 --> B',
		);
		// 通常の矢印・連鎖は変更しない／全角矢印だけ修復する
		assert.strictEqual(replaceSyntaxZenkaku('A --> B --> C'), 'A --> B --> C');
		assert.strictEqual(replaceSyntaxZenkaku('A → B → C'), 'A --> B --> C');
	});

	test('repairMermaidCode: ラベル内の「→」が修復後のコードにそのまま残る', () => {
		const input = 'flowchart TD\n  A[東京→大阪] --> B[完了]';
		const result = repairMermaidCode(input);
		assert.strictEqual(result.repairedCode, input);
		assert.strictEqual(result.isModified, false);
		assert.strictEqual(result.changes.length, 0);

		const mixed = repairMermaidCode('flowchart TD\n  A[東京→大阪] → B[完了]');
		assert.strictEqual(
			mixed.repairedCode,
			'flowchart TD\n  A[東京→大阪] --> B[完了]',
		);
	});

	test('Claude Review Case 4: クォート内日本語ラベルのコロン保持（制約遵守）', () => {
		const input = 'A["重要：注意点をご確認ください"] --> B["結果：成功"]';
		const result = replaceSyntaxZenkaku(input);
		// ラベル内の全角「：」が書き換えられていないこと
		assert.strictEqual(
			result,
			'A["重要：注意点をご確認ください"] --> B["結果：成功"]',
		);
	});

	test('Review Follow-up 1: 未クォートの日本語ラベル内の全角コロンを完全保護（角括弧・丸括弧・波括弧）', () => {
		const input1 = 'flowchart TD\n  A[注意：確認してください] --> B[完了]';
		const res1 = repairMermaidCode(input1);
		// 未クォートラベル内の全角コロン「：」が半角「:」に改変されず保護されていること
		assert.ok(
			res1.repairedCode.includes('注意：確認してください'),
			`期待: 注意：確認してください, 実際: ${res1.repairedCode}`,
		);

		const input2 =
			'flowchart LR\n  node1(重要：パスワード変更) --> node2{判定：有効？}';
		const res2 = repairMermaidCode(input2);
		assert.ok(
			res2.repairedCode.includes('重要：パスワード変更'),
			`期待: 重要：パスワード変更, 実際: ${res2.repairedCode}`,
		);
		assert.ok(
			res2.repairedCode.includes('判定：有効？'),
			`期待: 判定：有効？, 実際: ${res2.repairedCode}`,
		);
	});

	test('Review Follow-up 2: autoCloseBlocksのネスト・異構文混在時のスタック追跡', () => {
		// ケースA: ネストしたsubgraph（外側のみ閉じ忘れ）
		const nestedLines = [
			'flowchart TD',
			'  subgraph 外側',
			'    subgraph 内側',
			'      A --> B',
			'    end',
		];
		const { lines: resA, added: addedA } = autoCloseBlocks(nestedLines);
		assert.strictEqual(addedA.length, 1);
		assert.strictEqual(resA[resA.length - 1], '  end');

		// ケースB: sequenceDiagramの opt ... end と未終了ブロックの混在
		const seqLines = [
			'sequenceDiagram',
			'  Alice->>Bob: Hello',
			'  opt 条件あり',
			'    Bob->>Alice: OK',
			'  end',
		];
		const { added: addedB } = autoCloseBlocks(seqLines);
		// opt ... end は既に閉じられているため、余分な end は追加されないこと
		assert.strictEqual(addedB.length, 0);

		// ケースC: sequenceDiagramで opt が閉じられていない場合
		const seqUnclosed = [
			'sequenceDiagram',
			'  Alice->>Bob: Hello',
			'  opt 未終了の条件',
			'    Bob->>Alice: 待機中',
		];
		const { lines: resC, added: addedC } = autoCloseBlocks(seqUnclosed);
		assert.strictEqual(addedC.length, 1);
		assert.strictEqual(resC[resC.length - 1], '  end');
	});

	test('32件の再現コーパスに対する自動修復率とラベル保護検証', () => {
		const corpusPath = resolve(
			process.cwd(),
			'tests/fixtures/mermaid-corpus.json',
		);
		const corpusJson = readFileSync(corpusPath, 'utf-8');
		const corpus: CorpusCase[] = JSON.parse(corpusJson);

		assert.ok(
			corpus.length >= 30,
			`コーパス件数は30件以上（実際: ${corpus.length}件）`,
		);

		let repairedCount = 0;
		let labelPreservedCount = 0;

		for (const c of corpus) {
			const res = repairMermaidCode(c.input);

			// 修復または正常認識されているか
			if (
				res.isModified ||
				c.category === '共有URL' ||
				c.category === 'Export'
			) {
				repairedCount++;
			}

			// 日本語ラベルの保持確認（意図しない変更・欠落がないこと）
			let allLabelsFound = true;
			for (const label of c.labelIntegrity) {
				if (!res.repairedCode.includes(label)) {
					allLabelsFound = false;
					break;
				}
			}
			if (allLabelsFound) {
				labelPreservedCount++;
			}
		}

		const successRate = (repairedCount / corpus.length) * 100;
		const integrityRate = (labelPreservedCount / corpus.length) * 100;

		console.log(`コーパス総数: ${corpus.length}`);
		console.log(
			`修復成功件数: ${repairedCount} / ${corpus.length} (${successRate.toFixed(1)}%)`,
		);
		console.log(
			`ラベル保持件数: ${labelPreservedCount} / ${corpus.length} (${integrityRate.toFixed(1)}%)`,
		);

		// 受け入れ基準: 90%以上の修復率、日本語ラベルの意図しない変更0件（100%保持）
		assert.ok(
			successRate >= 90,
			`修復成功率は90%以上（実際: ${successRate}%）`,
		);
		assert.strictEqual(
			labelPreservedCount,
			corpus.length,
			'すべてのケースで日本語ラベルが保持されていること',
		);
	});
});

test('replaceSyntaxZenkaku: sequenceメッセージとNoteの本文を保持する', () => {
	for (const input of [
		'Alice->>Bob: 東京→大阪',
		'Alice-->>Bob: 東京→大阪',
		'Note over Alice,Bob: 東京→大阪',
	]) {
		assert.equal(replaceSyntaxZenkaku(input), input);
	}
});

test('replaceSyntaxZenkaku: エッジIDと長い点線リンクのラベルを保持する', () => {
	for (const input of [
		'A[東京→大阪] e1@--> B',
		'A[東京→大阪]:::accent e1@--> B',
		'A -. 東京→大阪 -..-> B',
		'A -. 東京→大阪 -...-> B',
	]) {
		assert.equal(replaceSyntaxZenkaku(input), input);
	}
});

test('replaceSyntaxZenkaku: 内部マーカーに似たユーザーIDを変更しない', () => {
	for (const input of [
		'A -- foo --> __MERMAID_EDGE_0__',
		'A[x] --> __MERMAID_LABEL_0__',
		'A["x"] --> __MERMAID_STR_0__',
		'A -- __MERMAID_EDGE_0__ --> B',
	]) {
		assert.equal(replaceSyntaxZenkaku(input), input);
	}
});

test('replaceSyntaxZenkaku: sequenceのactivation・central・cross・circle矢印も本文を保持する', () => {
	for (const arrow of [
		'->>+',
		'-->>-',
		'<<->>',
		'-<<',
		'--<<',
		'-x',
		'--x',
		'-o',
		'--o',
		'-)',
		'--)',
	]) {
		const input = `Alice${arrow}Bob: 東京→大阪`;
		assert.equal(replaceSyntaxZenkaku(input), input);
	}
});

test('replaceSyntaxZenkaku: sequenceのセミコロン後の構文も修復して各本文を保持する', () => {
	assert.equal(
		replaceSyntaxZenkaku('Alice->>Bob: 東京→大阪; Bob → Alice: 大阪→東京'),
		'Alice->>Bob: 東京→大阪; Bob --> Alice: 大阪→東京',
	);
	assert.equal(
		replaceSyntaxZenkaku(
			'Note over Alice,Bob: 東京#59;大阪→京都; Alice → Bob: 京都→東京',
		),
		'Note over Alice,Bob: 東京#59;大阪→京都; Alice --> Bob: 京都→東京',
	);
	assert.equal(
		replaceSyntaxZenkaku('Alice->>Bob: "東京;大阪→京都"; Bob → Alice: 戻る'),
		'Alice->>Bob: "東京;大阪→京都"; Bob --> Alice: 戻る',
	);
});

test('replaceSyntaxZenkaku: Mermaid 11の全half-arrow形式でも本文を保持する', () => {
	for (const arrow of [
		'-|\\',
		'-|/',
		'-\\\\',
		'-//',
		'/|-',
		'\\|-',
		'//-',
		'\\\\-',
		'--|\\',
		'--|/',
		'--\\\\',
		'--//',
		'/|--',
		'\\|--',
		'//--',
		'\\\\--',
	]) {
		for (const activation of ['', '+', '-']) {
			const input = `Alice${arrow}${activation}Bob: 東京→大阪`;
			assert.equal(replaceSyntaxZenkaku(input), input);
		}
	}
});

test('replaceSyntaxZenkaku: sender/receiver/両側のcentral connectionとUnicode actorを保持する', () => {
	for (const arrow of ['->>', '-->>', '-|/', '/|-']) {
		for (const [sender, receiver] of [
			['Alice()', 'John'],
			['Alice', '()John'],
			['Alice()', '()John'],
			['送信者()', '()受信者'],
		]) {
			const input = `${sender}${arrow}${receiver}: 東京→大阪`;
			assert.equal(replaceSyntaxZenkaku(input), input);
		}
	}
});

test('repairMermaidCode: flowchartのclass指定後の接続子をsequence本文として保護しない', () => {
	assert.equal(
		repairMermaidCode('flowchart LR\nA --> B:::accent → C').repairedCode,
		'flowchart LR\nA --> B:::accent --> C',
	);
	assert.equal(
		repairMermaidCode('sequenceDiagram\nAlice->>Bob::: 東京→大阪').repairedCode,
		'sequenceDiagram\nAlice->>Bob::: 東京→大阪',
	);
});

test('replaceSyntaxZenkaku: asymmetricを含む従来のflowchart全ノード形状を保持する', () => {
	for (const [open, close] of [
		['[', ']'],
		['(', ')'],
		['([', '])'],
		['[[', ']]'],
		['[(', ')]'],
		['((', '))'],
		['>', ']'],
		['{', '}'],
		['{{', '}}'],
		['[/', '/]'],
		['[\\', '\\]'],
		['[/', '\\]'],
		['[\\', '/]'],
		['(((', ')))'],
	]) {
		for (const suffix of [' --> B', ':::accent e1@--> B', '']) {
			const input = `A${open}東京→大阪${close}${suffix}`;
			assert.equal(replaceSyntaxZenkaku(input), input);
		}
	}
});

test('sequence: actor IDの空白・Unicode記号で本文保護を迂回しない', () => {
	assert.equal(
		replaceSyntaxZenkaku('Alice Smith->>Bob Jones: 東京→大阪'),
		'Alice Smith->>Bob Jones: 東京→大阪',
	);
	for (const message of [
		'Alice Smith->>Bob Jones: 東京→大阪',
		'Alice 🦊->>Bob 🐱: 東京→大阪',
		'Alice Smith->>Bob Jones: 東京→大阪; Bob 🐱 → Alice 🦊: 大阪→東京',
	]) {
		const input = `sequenceDiagram\n${message}`;
		assert.equal(
			repairMermaidCode(input).repairedCode,
			input.replace('Bob 🐱 → Alice 🦊:', 'Bob 🐱 --> Alice 🦊:'),
		);
	}
});

// ============================================================
// 回帰: 長いアンダースコア列でのマーカー再走査・巨大RegExp生成
// ============================================================

test('replaceSyntaxZenkaku: 4万個のアンダースコア+文字列リテラルでも例外なく本文を保持する', () => {
	const line = `A${'_'.repeat(40_000)}MERMAID_STR_ --> B["a：b"]`;
	const result = replaceSyntaxZenkaku(line);
	assert.equal(result, line);
	const quoted = `${'_'.repeat(40_000)}MERMAID_STR_ "x：y" → B`;
	assert.equal(replaceSyntaxZenkaku(quoted), quoted.replace('→', '-->'));
});

test('replaceSyntaxZenkaku: 4万アンダースコア+1万個の引用リテラルでも例外なく完了し出力が膨張しない', () => {
	const literals = Array.from({ length: 10_000 }, (_, i) => `"a：${i}"`).join(
		' ',
	);
	const line = `${'_'.repeat(40_000)}MERMAID_STR_ ${literals} → B`;
	const result = replaceSyntaxZenkaku(line);
	assert.equal(result, line.replace('→', '-->'));
	assert.ok(result.length < line.length + 10);
});

test('replaceSyntaxZenkaku: マーカー風テキストと実リテラルが衝突しても復元を取り違えない', () => {
	const nonceFakes = '__MERMAID_STR_0_0__ __MERMAID_STR_1_0__ __MERMAID_STR_2_';
	assert.equal(
		replaceSyntaxZenkaku(`A["本文：1"] --> ${nonceFakes} → "x：y"`),
		`A["本文：1"] --> ${nonceFakes} --> "x：y"`,
	);
	for (const n of [1, 2, 3, 10]) {
		const fake = `${'_'.repeat(n)}MERMAID_STR_0__`;
		const line = `A["本文：1"] --> ${fake} → "x：y"`;
		assert.equal(
			replaceSyntaxZenkaku(line),
			`A["本文：1"] --> ${fake} --> "x：y"`,
		);
	}
});

// ============================================================
// 回帰: エッジラベル保護の単一パス化（未対応の開始 `--` ごとの後続再走査を廃止）
// ============================================================

// 置換前の実装(正規表現)。単一パス版と同じ結果を返すことの基準にする
function referenceProtect(s: string, protect: (l: string) => string): string {
	return s.replace(
		/(?<![-=.>])((?:--|==|-\.)\s+)([^\n]*?)(\s+)(?=(?:-{2,}[>xo]?|={2,}[>xo]?|-?\.+->[xo]?|\.-|→|ー+[>＞]))/g,
		(_m, open, text, space) => `${open}${protect(text)}${space}`,
	);
}

function runProtect(
	fn: typeof referenceProtect,
	s: string,
): { out: string; labels: string[] } {
	const labels: string[] = [];
	const out = fn(s, (l) => {
		labels.push(l);
		return `<${labels.length - 1}>`;
	});
	return { out, labels };
}

test('protectDashedEdgeLabels: 従来の正規表現と同一の結果を返す(決定的ランダム入力)', () => {
	const tokens = [
		'--',
		'==',
		'-.',
		'-->',
		'==>',
		'-.->',
		'.-',
		'→',
		'ーー>',
		'ー＞',
		'---',
		'--x',
		' ',
		'  ',
		'\t',
		'\n',
		'A',
		'x',
		'日本語',
		'.',
		'-',
		'=',
		'>',
		'|',
	];
	let seed = 12345;
	const rand = () => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed;
	};
	for (let n = 0; n < 4000; n++) {
		let s = '';
		const len = 1 + (rand() % 14);
		for (let k = 0; k < len; k++) s += tokens[rand() % tokens.length];
		assert.deepEqual(
			runProtect(protectDashedEdgeLabels, s),
			runProtect(referenceProtect, s),
			JSON.stringify(s),
		);
	}
});

test('protectDashedEdgeLabels: 対応する終端で本文を保護し、前後の空白を保持する', () => {
	const cases: [string, string, string[]][] = [
		['A --  日本語→文字  --> B', 'A --  <0>  --> B', ['日本語→文字']],
		['A == yes ==> B', 'A == <0> ==> B', ['yes']],
		['A -. maybe -.-> B', 'A -. <0> -.-> B', ['maybe']],
		['A -- x --> B -- y --> C', 'A -- <0> --> B -- <1> --> C', ['x', 'y']],
		['A -- x ==> B', 'A -- <0> ==> B', ['x']],
	];
	for (const [input, expected, labels] of cases) {
		assert.deepEqual(runProtect(protectDashedEdgeLabels, input), {
			out: expected,
			labels,
		});
		assert.deepEqual(runProtect(referenceProtect, input), {
			out: expected,
			labels,
		});
	}
});

test('replaceSyntaxZenkaku/repairMermaidCode: 対応する終端が無い `A -- x` の大量繰り返しでも本文不変', () => {
	for (const count of [40_000, 80_000]) {
		// `-.` は開始にはなるが終端コネクタではないため、どの開始も対応する終端を持たない
		const body = 'A -. x '.repeat(count).trimEnd();
		assert.ok(body.length <= MAX_REPAIR_INPUT_LENGTH * 6);
		const result = runProtect(protectDashedEdgeLabels, body);
		assert.equal(result.out, body);
		assert.deepEqual(result.labels, []);
	}
	const input = `flowchart TD\n${'A -. x '.repeat(14_000).trimEnd()}`;
	assert.ok(input.length <= MAX_REPAIR_INPUT_LENGTH);
	const repaired = repairMermaidCode(input);
	assert.equal(repaired.repairedCode, input);
	assert.equal(repaired.error, undefined);
});

test('repairMermaidCode: flowchartの `A -- x` 40k/80k回の繰り返しでも本文を保持する', () => {
	for (const count of [40_000, 80_000]) {
		const body = 'A -- x '.repeat(count).trimEnd();
		const result = replaceSyntaxZenkaku(body, 'other');
		assert.equal(result, body);
	}
	// repairMermaidCode は100k文字の入力上限内(14,000回)で本文を保持する
	const input = `flowchart TD\n${'A -- x '.repeat(14_000).trimEnd()}`;
	assert.ok(input.length <= MAX_REPAIR_INPUT_LENGTH);
	const repaired = repairMermaidCode(input);
	assert.equal(repaired.error, undefined);
	assert.equal(repaired.repairedCode, input);
	// 上限超過(80k回)は修復せず本文をそのまま返す
	const huge = `flowchart TD\n${'A -- x '.repeat(80_000).trimEnd()}`;
	const rejected = repairMermaidCode(huge);
	assert.equal(rejected.repairedCode, huge);
	assert.match(rejected.error ?? '', /入力が大きすぎる/);
});

test('protectDashedEdgeLabels: `A -- x` の連鎖は隣り合う開始/終端で対にして従来結果と一致する', () => {
	const chain = 'A -- x '.repeat(2_000).trimEnd();
	assert.deepEqual(
		runProtect(protectDashedEdgeLabels, chain),
		runProtect(referenceProtect, chain),
	);
	const mixed = 'A -- x --> B == y ==> C -. z -.-> D .- w → E ';
	assert.deepEqual(
		runProtect(protectDashedEdgeLabels, mixed),
		runProtect(referenceProtect, mixed),
	);
});

// ============================================================
// 回帰: ノード定義ラベル保護の単一パス化（未対応の開き括弧ごとの後続再走査を廃止）
// ============================================================

// 置換前の実装(正規表現)。単一パス版が同じ結果を返すことの仕様参照にする
function referenceNodeLabels(
	s: string,
	protect: (content: string) => string,
): string {
	return s.replace(
		/(\b[A-Za-z0-9_]+|[^\s\->|;:[({]+)(\[{1,2}|\({1,2}|\{{1,2}|\[\([/\\<]|>)([\s\S]*?)(\]{1,2}|\){1,2}|\}{1,2}|[/\\>]\)\])(?=(?::::[\w-]+)?\s*(?:[\w-]+@\s*)?(?:-{2}|-\.|={2}|~{3}|<[-=]|[ox](?:-{2}|={2})|→|ー+[>＞]|&|;|$))/g,
		(_m, id, open, content, close) => `${id}${open}${protect(content)}${close}`,
	);
}

function runNodeLabels(
	fn: typeof referenceNodeLabels,
	s: string,
): { out: string; labels: string[] } {
	const labels: string[] = [];
	const out = fn(s, (c) => {
		labels.push(c);
		return `<${labels.length - 1}>`;
	});
	return { out, labels };
}

test('protectNodeLabelBodies: 従来の正規表現と同一の結果を返す(決定的ランダム入力)', () => {
	const tokens = [
		'A',
		'node1',
		'日本語',
		'_',
		'[',
		'[[',
		'(',
		'((',
		'{',
		'{{',
		'>',
		'[(',
		'[(/',
		']',
		']]',
		')',
		'))',
		'}',
		'}}',
		'/)]',
		'\\)]',
		'>)]',
		'/',
		' ',
		'  ',
		'\n',
		'-->',
		'--',
		'-.',
		'==',
		'~~~',
		'<-',
		'<=',
		'o--',
		'x==',
		'→',
		'ー>',
		'ーー＞',
		'&',
		';',
		':::cls',
		':::c-1',
		':::',
		'id@',
		'e1@',
		'-',
		':',
		'|',
		'ラベル',
		'#',
	];
	let seed = 424242;
	const rand = () => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed;
	};
	for (let n = 0; n < 6000; n++) {
		let s = '';
		const len = 1 + (rand() % 12);
		for (let k = 0; k < len; k++) s += tokens[rand() % tokens.length];
		assert.deepEqual(
			runNodeLabels(protectNodeLabelBodies, s),
			runNodeLabels(referenceNodeLabels, s),
			JSON.stringify(s),
		);
	}
});

test('protectNodeLabelBodies: 各ノード形状・日本語ラベル・クラス・エッジIDを従来どおり保護する', () => {
	const cases: [string, string, string[]][] = [
		['A[日本語ラベル] --> B', 'A[<0>] --> B', ['日本語ラベル']],
		[
			'A((円：ラベル)) --> B(丸) --> C{判断}',
			'A((<0>)) --> B(<1>) --> C{<2>}',
			['円：ラベル', '丸', '判断'],
		],
		['A>非対称] --> B', 'A>[<0>] --> B', ['非対称']],
		[
			'A[(DB)] --> B[/平行/] --> C[\\逆\\]',
			'A[(<0>)] --> B[/<1>/] --> C[\\<2>\\]',
			['DB', '平行', '逆'],
		],
		['A[ラベル]:::cls e1@--> B', 'A[<0>]:::cls e1@--> B', ['ラベル']],
		['A{{六角形}}  ==> B', 'A{{<0>}}  ==> B', ['六角形']],
	];
	for (const [input, , labels] of cases) {
		const actual = runNodeLabels(protectNodeLabelBodies, input);
		const expected = runNodeLabels(referenceNodeLabels, input);
		assert.deepEqual(actual, expected, input);
		assert.ok(actual.labels.length > 0, input);
		assert.ok(actual.labels.join('').includes(labels[0]), input);
	}
});

test('replaceSyntaxZenkaku/repairMermaidCode: 閉じ括弧の無い A> / A[ / A( を大量に繰り返しても本文不変', () => {
	for (const unit of ['A>', 'A[', 'A(', 'A{', 'A[(']) {
		for (const count of [40_000, 80_000]) {
			const body = unit.repeat(count);
			const result = runNodeLabels(protectNodeLabelBodies, body);
			assert.equal(result.out, body, unit);
			assert.deepEqual(result.labels, [], unit);
			assert.equal(replaceSyntaxZenkaku(body, 'other'), body, unit);
		}
	}
	// 長いID連続(開き括弧なし)でも二乗にならず本文不変
	const longId = 'A'.repeat(80_000);
	assert.equal(replaceSyntaxZenkaku(longId, 'other'), longId);
	assert.equal(
		replaceSyntaxZenkaku('日'.repeat(80_000), 'other'),
		'日'.repeat(80_000),
	);
	// repairMermaidCode は100k文字の入力上限内(80013文字)で本文を保持する
	const input = `flowchart TD\n${'A>'.repeat(40_000)}`;
	assert.ok(input.length <= MAX_REPAIR_INPUT_LENGTH);
	const repaired = repairMermaidCode(input);
	assert.equal(repaired.error, undefined);
	assert.equal(repaired.repairedCode, input);
});

test('protectNodeLabelBodies: 未対応の開き括弧が大量にあっても後方の対応する閉じ括弧を保護する', () => {
	const prefix = 'A>'.repeat(20_000);
	const input = `${prefix} B[日本語：ラベル] --> C`;
	const actual = runNodeLabels(protectNodeLabelBodies, input);
	// 最初の `>` から対応する閉じ括弧まで(日本語ラベル含む)を1つの本文として保護する
	assert.deepEqual(actual, runNodeLabels(referenceNodeLabels, input));
	assert.equal(actual.labels.length, 1);
	assert.ok(actual.labels[0].endsWith('日本語：ラベル'));
});

// ============================================================
// 回帰: safeQuoteNodeLabels の ID[...] / ID(...) 照合の単一パス化
// ============================================================

// 置換前の実装(正規表現)。単一パス版が同じ結果を返すことの仕様参照にする
function referenceSafeQuoteNodeLabels(line: string): string {
	let res = line;
	res = res.replace(
		/(\b[A-Za-z0-9_]+)\[([\s\S]*?)\](?=\s*(?:-->|---|==>|-\.->|--|==|&|;|$))/g,
		(_match, id, content) => {
			const trimmed = content.trim();
			if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
				return `${id}[${content}]`;
			}
			if (/[();/:,\s[\]]/.test(trimmed)) {
				return `${id}["${trimmed.replace(/"/g, "'")}"]`;
			}
			return `${id}[${content}]`;
		},
	);
	res = res.replace(
		/(\b[A-Za-z0-9_]+)\(([\s\S]*?)\)(?=\s*(?:-->|---|==>|-\.->|--|==|&|;|$))/g,
		(_match, id, content) => {
			const trimmed = content.trim();
			if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
				return `${id}(${content})`;
			}
			if (/[();/:,\s]/.test(trimmed)) {
				return `${id}("${trimmed.replace(/"/g, "'")}")`;
			}
			return `${id}(${content})`;
		},
	);
	// 3〜5 は未変更のため、ID[...] / ID(...) を含まない入力でのみ比較に使う
	return res;
}

test('safeQuoteNodeLabels: ID[...] / ID(...) の引用は従来の正規表現と同一(決定的ランダム入力)', () => {
	const tokens = [
		'A',
		'node1',
		'_x',
		'日本語',
		'[',
		']',
		'(',
		')',
		'"',
		"'",
		' ',
		'  ',
		'\n',
		'\t',
		';',
		'/',
		':',
		',',
		'&',
		'-->',
		'---',
		'==>',
		'-.->',
		'--',
		'==',
		'->',
		'ラベル',
		'#',
	];
	let seed = 20260101;
	const rand = () => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed;
	};
	for (let n = 0; n < 8000; n++) {
		let s = '';
		const len = 1 + (rand() % 12);
		for (let k = 0; k < len; k++) s += tokens[rand() % tokens.length];
		// ルール3〜5の対象外(日本語曜日・ER記号・日本語括弧ID)に当たらない入力のみを比較する
		const expected = referenceSafeQuoteNodeLabels(s);
		const actual = safeQuoteNodeLabels(s);
		if (/[|}{]|\d{4}-\d{2}-\d{2}/.test(s)) continue;
		// ルール5は ASCII/underscore 以外のID + (...) を補正するため、その形を含む入力は除外する
		if (/[^\s\->[({;]*[^\sA-Za-z0-9_\->[({;]\(/.test(s)) continue;
		assert.equal(actual, expected, JSON.stringify(s));
	}
});

test('safeQuoteNodeLabels: 未対応の ID[ / ID( を大量に繰り返しても本文不変で、後方の対応する括弧は引用する', () => {
	for (const unit of ['A[', 'A(', 'A[(']) {
		for (const count of [40_000, 80_000]) {
			const body = unit.repeat(count);
			assert.equal(safeQuoteNodeLabels(body), body, unit);
		}
	}
	const longId = 'A'.repeat(80_000);
	assert.equal(safeQuoteNodeLabels(longId), longId);
	const manyOpeners = `${'A['.repeat(2_000)} B[日本語 ラベル] --> C`;
	assert.equal(
		safeQuoteNodeLabels(manyOpeners),
		referenceSafeQuoteNodeLabels(manyOpeners),
	);
	// 先頭の `A[` が最初の対応する `]` まで1つの本文になる(従来と同じ最左・最短の照合)
	const input = `${'A['.repeat(5)} B[a b] --> C`;
	assert.equal(safeQuoteNodeLabels(input), referenceSafeQuoteNodeLabels(input));
	assert.equal(
		safeQuoteNodeLabels('X[日本語 ラベル] --> Y(a b) --> Z'),
		'X["日本語 ラベル"] --> Y("a b") --> Z',
	);
	// repairMermaidCode は100k文字の入力上限内で本文を保持する
	for (const unit of ['A[', 'A(', 'A[(']) {
		const input = `flowchart TD\n${unit.repeat(Math.floor(80_000 / unit.length))}`;
		assert.ok(input.length <= MAX_REPAIR_INPUT_LENGTH);
		const repaired = repairMermaidCode(input);
		assert.equal(repaired.error, undefined);
		assert.equal(repaired.repairedCode, input, unit);
	}
});

// ============================================================
// 回帰: 図種不明の単一行に対するsequence推測の線形化
// ============================================================

// 置換前の実装(正規表現)。matchHeaderlessSequence が同じ結果を返すことの仕様参照にする
function referenceHeaderlessSequence(
	line: string,
): [string, string, string] | null {
	const m = line.match(
		/^(\s*(?:[\p{L}\p{N}\p{M}_. -]+\s*(?:[-</\\(][-><x)o+(|/\\]+|→|ー+[>＞])\s*[\p{L}\p{N}\p{M}_. -]+|Note\s+(?:left of|right of|over)\s+[^:：]+)\s*[:：])([\s\S]+)$/iu,
	);
	return m ? [m[0], m[1], m[2]] : null;
}

test('matchHeaderlessSequence: 従来の正規表現と同一の結果(決定的ランダム入力)', () => {
	const tokens = [
		'A',
		'Bob',
		'x',
		'X',
		'o',
		'O',
		'日本語',
		'é',
		'é',
		'𝒜',
		'😀',
		'\ud800',
		'1',
		'_',
		'.',
		'-',
		' ',
		'  ',
		'\t',
		'\n',
		'　',
		' ',
		'->',
		'-->',
		'->>',
		'-->>',
		'-)',
		'--)',
		'-x',
		'--x',
		'<<-',
		'<',
		'/',
		'\\',
		'(',
		'()',
		')',
		'+',
		'|',
		'>',
		'＞',
		'→',
		'ー',
		'ーー>',
		'ー＞',
		'Note',
		'NOTE',
		'Note over',
		'note left of',
		'Note right of',
		'left of',
		'over',
		':',
		'：',
		'"',
		';',
		'本文',
	];
	let seed = 777;
	const rand = () => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed;
	};
	let matches = 0;
	for (let n = 0; n < 20000; n++) {
		let s = '';
		const len = 1 + (rand() % 9);
		for (let k = 0; k < len; k++) s += tokens[rand() % tokens.length];
		const expected = referenceHeaderlessSequence(s);
		if (expected) matches++;
		assert.deepEqual(matchHeaderlessSequence(s), expected, JSON.stringify(s));
	}
	// 一致しやすい構造(actor 矢印 actor コロン 本文 / Note句)に1トークンの変異を加えた入力も比較する
	const actors = ['A', 'Bob ', ' 日本', 'é', '𝒜', 'x o', 'a-b', 'Z.1'];
	const arrows = [
		'->',
		'-->>',
		'-x',
		'--)',
		'→',
		'ー>',
		'ーー＞',
		'<<-',
		'-(',
		'/',
	];
	const spaces = ['', ' ', '  ', '\t', '　'];
	const notes = ['Note left of ', 'note RIGHT of\t', 'Note over  '];
	let structured = 0;
	for (let n = 0; n < 8000; n++) {
		const pick = <T>(xs: T[]): T => xs[rand() % xs.length];
		const head =
			rand() % 4 === 0
				? `${pick(spaces)}${pick(notes)}${pick(actors)}`
				: `${pick(spaces)}${pick(actors)}${pick(spaces)}${pick(arrows)}${pick(spaces)}${pick(actors)}`;
		const colon = pick([':', '：', ' :', '']);
		let s = `${head}${pick(spaces)}${colon}${pick(['', '本文', ' x：y'])}`;
		if (rand() % 3 === 0) {
			const at = rand() % (s.length + 1);
			s = s.slice(0, at) + pick(tokens) + s.slice(at);
		}
		const expected = referenceHeaderlessSequence(s);
		if (expected) structured++;
		assert.deepEqual(matchHeaderlessSequence(s), expected, JSON.stringify(s));
	}
	// 一致と不一致の両方を十分に含む入力生成であること
	assert.ok(matches > 50 && matches < 19_900, `matches=${matches}`);
	assert.ok(
		structured > 1_000 && structured < 7_900,
		`structured=${structured}`,
	);
});

test('matchHeaderlessSequence: 代表的な形式(Unicode actor・矢印・Note・空本文・コロン位置)', () => {
	const cases = [
		'Alice->>Bob: こんにちは',
		'Alice->>Bob：こんにちは',
		'日本 太郎 --> 東京: メッセージ',
		'école -x 𝒜: 本文',
		'A ー> B: 本文',
		'A ーー＞ B: 本文',
		'A → B: 本文',
		'Note left of Alice: メモ',
		'note OVER Alice,Bob: メモ',
		'Note right of  Alice : メモ',
		'Note over: メモ',
		'Note over A:',
		'Alice->>Bob:',
		'Alice->>Bob: ',
		'Alice->>Bob',
		': 本文',
		'  A->B  :本文: さらに: 続く',
		'A->B;C->D: 本文',
		'A -> B ->',
		'A  \t -> \n B: 本文',
		'A->B: "引用: 内部"; C-->D: 本文',
		'graph TD: x',
		'A-->B[ラベル]: x',
	];
	for (const line of cases) {
		assert.deepEqual(
			matchHeaderlessSequence(line),
			referenceHeaderlessSequence(line),
			JSON.stringify(line),
		);
	}
	assert.deepEqual(matchHeaderlessSequence('Alice->>Bob: こんにちは'), [
		'Alice->>Bob: こんにちは',
		'Alice->>Bob:',
		' こんにちは',
	]);
	assert.equal(matchHeaderlessSequence('Alice->>Bob:'), null);
});

test('matchHeaderlessSequence/replaceSyntaxZenkaku: 巨大actor・矢印なし・Note・不正形式でも結果が従来と同じ', () => {
	const big = 80_000;
	const inputs = [
		// actorのみ(矢印なし)で最後に別文字
		`A${'_'.repeat(big)}MERMAID_STR_ --> B["a：b"]`,
		`${'A'.repeat(big)}:`,
		`${'A'.repeat(big)}: 本文`,
		`${'A '.repeat(big / 2)}-> B: 本文`,
		`${'日'.repeat(big)} -> ${'b'.repeat(big)}: 本文`,
		`${'-'.repeat(big)}: 本文`,
		`${'-'.repeat(big)}>${'x'.repeat(big)}: 本文`,
		`Note over ${'A'.repeat(big)}: 本文`,
		`Note over${' '.repeat(big)}`,
		`Note${' '.repeat(big)}over${' '.repeat(big)}A: 本文`,
		`${' '.repeat(big)}A->B: 本文`,
		`A->${'B'.repeat(big)}`,
		`${'ー'.repeat(big)}`,
		`${'A'.repeat(big)} ->`,
	];
	for (const line of inputs) {
		// 旧実装は巨大入力で非常に遅くなる場合があるため、比較は途中で打ち切れる小さな縮小版でも行う
		const result = matchHeaderlessSequence(line);
		// 戻り値の形だけを検証する(巨大入力の旧実装との比較は下の縮小版で行う)
		assert.ok(result === null || result[0] === line);
	}
	// 本文保護の結果(headerless推測): 矢印が無い巨大actorでは本文を変更しない
	const noArrow = `${'A'.repeat(big)}: x：y`;
	assert.equal(matchHeaderlessSequence(noArrow), null);
	assert.equal(
		replaceSyntaxZenkaku(noArrow),
		replaceSyntaxZenkaku(noArrow, 'other'),
	);
	const msg = `${'A'.repeat(1_000)}->B: x：y`;
	assert.equal(replaceSyntaxZenkaku(msg), msg);
	const underscores = `A${'_'.repeat(big)}MERMAID_STR_ --> B["a：b"]`;
	assert.equal(replaceSyntaxZenkaku(underscores), underscores);
	assert.equal(replaceSyntaxZenkaku(underscores, 'other'), underscores);
	// 縮小版では旧実装と同じ結果になる
	for (const line of [
		`A${'_'.repeat(300)}MERMAID_STR_ --> B["a：b"]`,
		`${'A '.repeat(150)}-> B: 本文`,
		`Note over ${'A'.repeat(300)}: 本文`,
		`Note${' '.repeat(300)}over${' '.repeat(300)}A: 本文`,
		`${'ー'.repeat(300)}>B: 本文`,
	]) {
		assert.deepEqual(
			matchHeaderlessSequence(line),
			referenceHeaderlessSequence(line),
			line.slice(0, 40),
		);
	}
});

test('repairMermaidCode: 上限超過の入力は修復せずerrorを返す', () => {
	const input = `flowchart TD\n${'A --> B\n'.repeat(15_000)}`;
	assert.ok(input.length > MAX_REPAIR_INPUT_LENGTH);
	const result = repairMermaidCode(input);
	assert.equal(result.isModified, false);
	assert.equal(result.repairedCode, input);
	assert.deepEqual(result.changes, []);
	assert.match(result.error ?? '', /入力が大きすぎる/);
	assert.equal(repairMermaidCode('flowchart TD\nA --> B').error, undefined);
});

describe('複合括弧の形状（円・サブルーチン等）の保持', () => {
	test('正常な円 ((開始)) とサブルーチン [[処理]] は修復で変化しない', () => {
		const input = 'A((開始)) --> B[[処理]]';
		assert.equal(safeQuoteNodeLabels(input), input);
		const result = repairMermaidCode(`flowchart TD\n${input}`);
		assert.ok(result.repairedCode.includes(input));
		assert.ok(!result.repairedCode.includes('"(開始)"'));
		assert.ok(!result.repairedCode.includes('"[処理]"'));
	});

	test('スタジアム ([x]) と円柱 [(x)] の形状も保持する', () => {
		const input = 'A([開始]) --> B[(DB)]';
		assert.equal(safeQuoteNodeLabels(input), input);
	});

	test('複合括弧でも内側の特殊記号は本文だけを二重引用符で囲む', () => {
		assert.equal(
			safeQuoteNodeLabels('A((a b)) --> B[[c; d]]'),
			'A(("a b")) --> B[["c; d"]]',
		);
		const quoted = 'A(("a b")) --> B[["c d"]]';
		assert.equal(safeQuoteNodeLabels(quoted), quoted);
	});

	test('引用符付き本文が形状と同種の括弧を含んでも複合形状を保持する', () => {
		const input =
			'A(("a (b)")) --> B[["x[y]"]] --> C(["p (q)"]) --> D[("r [s]")]';
		assert.equal(safeQuoteNodeLabels(input), input);
	});

	for (const connector of ['-->', '---', '==>', '-.->', '--', '==', '&', ';']) {
		test(`引用符内の閉じ括弧と ${connector} はノード終端にしない`, () => {
			for (const [open, close, innerClose] of [
				['((', '))', ')'],
				['[[', ']]', ']'],
				['(', ')', ')'],
				['[', ']', ']'],
				['([', '])', ')'],
				['([', '])', ']'],
				['[(', ')]', ')'],
				['[(', ')]', ']'],
			]) {
				const node = `A${open}"left ${innerClose} ${connector} right"${close}`;
				const input = `${node} --> B[完了]`;
				assert.equal(safeQuoteNodeLabels(input), input);
				assert.equal(
					repairMermaidCode(`flowchart TD\n${input}`).repairedCode,
					`flowchart TD\n${input}`,
				);
			}
		});
	}

	test('引用符が未閉じの場合は従来の終端判定を維持する', () => {
		assert.equal(safeQuoteNodeLabels('A((a"b))'), 'A(("a\'b"))');
		assert.equal(safeQuoteNodeLabels('B[[a"b]]'), 'B[["a\'b"]]');
		assert.equal(
			safeQuoteNodeLabels('A("left ) --> B[完了]'),
			'A("left ) --> B[完了]',
		);
		assert.equal(
			safeQuoteNodeLabels('A((a"b)) --> B[["ok"]]'),
			'A(("a\'b")) --> B[["ok"]]',
		);
		assert.equal(
			safeQuoteNodeLabels('A((a"b)) --> B(("ok"))'),
			'A(("a\'b")) --> B(("ok"))',
		);
	});

	for (const [open, close] of [
		['[', ']'],
		['(', ')'],
		['[[', ']]'],
		['((', '))'],
		['([', '])'],
		['[(', ')]'],
	]) {
		test(`偶数個の非対引用符を別ノードの引用符と組み合わせない: ${open}${close}`, () => {
			const input = `A${open}5" disk${close} --> B${open}3.5" disk${close}`;
			const expected = `A${open}"5' disk"${close} --> B${open}"3.5' disk"${close}`;
			assert.equal(safeQuoteNodeLabels(input), expected);
			assert.equal(
				repairMermaidCode(`flowchart TD\n${input}`).repairedCode,
				`flowchart TD\n${expected}`,
			);
		});
	}

	test('4ノードにある非対引用符と異なる接続記号でも従来の修復結果を維持する', () => {
		const input = 'A[5" disk] & B[3" disk]; C(2" disk) ==> D(1" disk)';
		const expected =
			'A["5\' disk"] & B["3\' disk"]; C("2\' disk") ==> D("1\' disk")';
		assert.equal(safeQuoteNodeLabels(input), expected);
	});

	test('本文先頭の未閉じ引用符を次のノードの開始引用符と組み合わせない', () => {
		const input = 'A["left side] --> B["right side]';
		assert.equal(
			safeQuoteNodeLabels(input),
			'A["\'left side"] --> B["\'right side"]',
		);
	});

	test('他ノードに非対引用符があっても空白付きの正常な引用符内の終端を保護する', () => {
		for (const [open, close, innerClose] of [
			['[', ']', ']'],
			['(', ')', ')'],
			['[[', ']]', ']'],
			['((', '))', ')'],
			['([', '])', ')'],
			['[(', ')]', ']'],
		]) {
			const node = `A${open}  "left ${innerClose} --> right"  ${close}`;
			const input = `${node} --> B[5" disk]`;
			const expected = `${node} --> B["5' disk"]`;
			assert.equal(safeQuoteNodeLabels(input), expected);
			assert.equal(
				repairMermaidCode(`flowchart TD\n${input}`).repairedCode,
				`flowchart TD\n${expected}`,
			);
		}
	});

	test('内部に生の引用符を含む不正な複合ラベルは引用符を正規化する', () => {
		assert.equal(
			safeQuoteNodeLabels('A(("He said "hello"")) --> B[["x "y" z"]]'),
			'A(("He said \'hello\'")) --> B[["x \'y\' z"]]',
		);
	});

	test('複合ラベルの対になっていない引用符・先頭ハイフンは本文ごとクォートする', () => {
		assert.equal(safeQuoteNodeLabels('A((a"b))'), 'A(("a\'b"))');
		assert.equal(safeQuoteNodeLabels('B[[a"b]]'), 'B[["a\'b"]]');
		assert.equal(safeQuoteNodeLabels('A((-a))'), 'A(("-a"))');
		assert.equal(safeQuoteNodeLabels('B[[-x]]'), 'B[["-x"]]');
	});

	test('複合ラベルの予約語・先頭記号は本文ごとクォートし形状を保持する', () => {
		assert.equal(safeQuoteNodeLabels('A((end))'), 'A(("end"))');
		assert.equal(safeQuoteNodeLabels('B[[End]]'), 'B[["End"]]');
		assert.equal(safeQuoteNodeLabels('C([subgraph])'), 'C(["subgraph"])');
		assert.equal(safeQuoteNodeLabels('D[(class)]'), 'D[("class")]');
		assert.equal(safeQuoteNodeLabels('E((.x))'), 'E((".x"))');
	});

	test('複合ラベルの安全な本文（日本語・英数字）は素通しする', () => {
		const input = 'A((開始)) --> B[[処理_1]] --> C([ok]) --> D[(DB2)]';
		assert.equal(safeQuoteNodeLabels(input), input);
	});

	test('複合ラベルの対にならないバッククォートは実体参照にして形状を保持する', () => {
		assert.equal(safeQuoteNodeLabels('A((`))'), 'A(("#96;"))');
		assert.equal(safeQuoteNodeLabels('B[[`]]'), 'B[["#96;"]]');
		assert.equal(safeQuoteNodeLabels('C([a`b])'), 'C(["a#96;b"])');
		assert.equal(safeQuoteNodeLabels('D[("`")]'), 'D[("#96;")]');
	});

	test('複合ラベルのMarkdown文字列（対になる``）は保持する', () => {
		const input = 'A(("`bold`")) --> B[["`x`"]]';
		assert.equal(safeQuoteNodeLabels(input), input);
	});

	test('従来の単一括弧の修復は維持される', () => {
		assert.equal(
			safeQuoteNodeLabels('A[a (b)] --> B(c d)'),
			'A["a (b)"] --> B("c d")',
		);
	});
});

test('全角括弧の線形修復は短い乱数入力400件で、規則どおりの範囲だけを直す', () => {
	// 1文字ずつ数え直す、遅いが読みやすい実装
	const isEnclosed = (text: string, at: number) =>
		['[]', '()', '{}'].some(([open, close]) => {
			const opened: number[] = [];
			return [...text].some((char, index) => {
				if (char === open) opened.push(index);
				const start = char === close ? opened.pop() : undefined;
				return start !== undefined && start < at && at < index;
			});
		});
	const replaceByRule = (
		input: string,
		[open, close]: string,
		[opening, closing]: string,
		requireId: boolean,
	) => {
		let text = input;
		for (
			let at = text.indexOf(open);
			at >= 0 && text.includes(close, at);
			at = text.indexOf(open, at + 1)
		) {
			const before = text[at - 1] ?? '';
			if (requireId && !/[A-Za-z0-9_]/.test(before)) continue;
			// 半角のかっこの中にあるものは文字。「{｛甲｝}」の内側は、六角形の囲み
			if (isEnclosed(text, at) && before !== opening) continue;
			const end = text.indexOf(close, at);
			const label = text.slice(at + 1, end);
			text = `${text.slice(0, at)}${opening}${label}${closing}${text.slice(end + 1)}`;
			at = end;
		}
		return text;
	};
	let seed = 42;
	const alphabet = 'Aa12_文［］（）｛｝';
	for (let sample = 0; sample < 400; sample++) {
		let input = '';
		for (let i = 0; i < 80; i++) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			input += alphabet[seed % alphabet.length];
		}
		let expected = replaceByRule(input, '［］', '[]', true);
		expected = replaceByRule(expected, '（）', '()', true);
		expected = replaceByRule(expected, '｛｝', '{}', true);
		expected = replaceByRule(expected, '｛｝', '{}', false);
		assert.equal(replaceSyntaxZenkaku(input, 'other'), expected);
	}
});

test('長い全角空白・長音の線形修復は矢印直前だけを従来どおり置換する', () => {
	for (const run of ['　', '　'.repeat(40)]) {
		assert.equal(replaceSyntaxZenkaku(`A${run}B`, 'other'), `A${run}B`);
		for (const arrow of ['-->', '---', '==>', '-.->', '--', '==']) {
			assert.equal(
				replaceSyntaxZenkaku(`A${run}${arrow} B`, 'other'),
				`A ${arrow} B`,
			);
		}
	}
	for (let n = 1; n <= 40; n++) {
		const input = `A ${'ー'.repeat(n)}> B`;
		const expected = input
			.replace(/ーー＞/g, '-->')
			.replace(/ーー>>/g, '-->>')
			.replace(/ー+>/g, '-->');
		assert.equal(replaceSyntaxZenkaku(input, 'other'), expected);
		const plain = `A ${'ー'.repeat(n)} B`;
		assert.equal(replaceSyntaxZenkaku(plain, 'other'), plain);
	}
});

test('引用文字列の線形保護は乱数1000件で従来のregexと一致する', () => {
	let seed = 19;
	const alphabet = [65, 0x6587, 34, 39, 92, 10, 13, 0x2028, 0x2029].map(
		(code) => String.fromCharCode(code),
	);
	for (let sample = 0; sample < 1000; sample++) {
		let input = '';
		for (let i = 0; i < 80; i++) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			input += alphabet[seed % alphabet.length];
		}
		let oldIndex = 0;
		let newIndex = 0;
		const expected = input.replace(
			/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g,
			() => `L${oldIndex++}`,
		);
		const actual = protectQuotedStrings(input, () => `L${newIndex++}`);
		assert.equal(actual, expected, `sample ${sample}`);
	}
});

test('未対応の閉じブロック10万文字を3回処理して2秒以内に完了する（隔離）', () => {
	const url = new URL('../../src/lib/tools/mermaid-repair.ts', import.meta.url)
		.href;
	const script = `import {autoCloseBlocks} from ${JSON.stringify(url)}; const lines=('opt\\n'.repeat(12500)+'}\\n'.repeat(25000)).split('\\n'); for(let i=0;i<3;i++){const r=autoCloseBlocks(lines);if(r.added.length!==12500)process.exit(1);}`;
	execFileSync(process.execPath, ['--input-type=module', '-e', script], {
		timeout: 2000,
	});
});

describe('YAML frontmatter の保持', () => {
	const fm = '---\ntitle: 東京→大阪 “計画”\n---\n';
	const body = 'flowchart TD\n  A[開始] --> B[終了]';

	test('extractMermaidCode: 会話文＋frontmatter付き図でfrontmatterを残す', () => {
		const { code, extracted } = extractMermaidCode(
			`こちらです。\n${fm}${body}\n以上です`,
		);
		assert.equal(code, `${fm}${body}`);
		assert.equal(extracted, true);
	});

	test('extractMermaidCode: ```mermaid フェンス内のfrontmatterを残す', () => {
		const { code } = extractMermaidCode(`\`\`\`mermaid\n${fm}${body}\n\`\`\``);
		assert.equal(code, `${fm}${body}`);
	});

	test('extractMermaidCode: 言語指定なしフェンスでもfrontmatter付き図を検出する', () => {
		const { code, fenceRemoved } = extractMermaidCode(
			`説明\n\`\`\`\n${fm}${body}\n\`\`\``,
		);
		assert.equal(code, `${fm}${body}`);
		assert.equal(fenceRemoved, true);
	});

	test('extractMermaidCode: 図と無関係な --- 区切りは従来どおり除去する', () => {
		const { code } = extractMermaidCode(`説明\n---\n補足\n---\n${body}`);
		assert.equal(code, body);
	});

	test('repairMermaidCode: frontmatterを削除・改変せず本文だけ修復する', () => {
		const result = repairMermaidCode(`${fm}flowchart TD\n  A → B`);
		assert.ok(result.repairedCode.startsWith(fm));
		assert.match(result.repairedCode, /A --> B/);
		assert.ok(result.repairedCode.includes('title: 東京→大阪 “計画”'));
	});

	test('repairMermaidCode: 正常なfrontmatter付き図は変更なし', () => {
		const input = `${fm}${body}`;
		const result = repairMermaidCode(input);
		assert.equal(result.repairedCode, input);
		assert.equal(result.isModified, false);
	});

	test('extractMermaidCode: 引用符付きYAMLキーのfrontmatterも残す', () => {
		for (const key of ['"title"', "'title'"]) {
			const quoted = `---\n${key}: 東京大阪ルート\n---\n`;
			const { code } = extractMermaidCode(`説明です\n${quoted}${body}`);
			assert.equal(code, `${quoted}${body}`);
		}
	});

	test('repairMermaidCode: 引用符付きキーのfrontmatter付き図は変更なし', () => {
		const input = `---\n"title": 東京→大阪\n---\n${body}`;
		const result = repairMermaidCode(input);
		assert.equal(result.repairedCode, input);
		assert.equal(result.isModified, false);
	});

	test('extractMermaidCode: frontmatterと宣言の間の%%コメントを跨いで保持する', () => {
		const withComment = `---\ntitle: 図\n---\n%% 説明\n\n`;
		const { code } = extractMermaidCode(`説明です\n${withComment}${body}`);
		assert.equal(code, `${withComment}${body}`);
	});

	test('repairMermaidCode: %%コメント付きfrontmatterは変更なし', () => {
		const input = `---\ntitle: 図\n---\n%% 説明\n${body}`;
		const result = repairMermaidCode(input);
		assert.equal(result.repairedCode, input);
		assert.equal(result.isModified, false);
	});

	test('repairMermaidCode: 複数行titleのsubgraph風テキストで余計なendを足さない', () => {
		const input = `---\ntitle: |\n  subgraph Heading\n---\n${body}`;
		const result = repairMermaidCode(input);
		assert.equal(result.repairedCode, input);
		assert.ok(!result.changes.some((c) => c.rule === 'auto-close'));
	});

	test('repairMermaidCode: frontmatter付きでも図本文の未閉じブロックは補完する', () => {
		const result = repairMermaidCode(
			`${fm}flowchart TD\n  subgraph S\n    A --> B`,
		);
		assert.ok(result.repairedCode.startsWith(fm));
		assert.ok(result.repairedCode.trimEnd().endsWith('end'));
		assert.equal(
			result.changes.filter((c) => c.rule === 'auto-close').length,
			1,
		);
	});

	test('extractMermaidCode/repairMermaidCode: インデント付きYAMLキーのfrontmatterも保持する', () => {
		const indented = `---\n  title: 東京大阪ルート\n---\n`;
		const { code } = extractMermaidCode(`説明です\n${indented}${body}`);
		assert.equal(code, `${indented}${body}`);
		const result = repairMermaidCode(`${indented}${body}`);
		assert.equal(result.repairedCode, `${indented}${body}`);
		assert.equal(result.isModified, false);
	});

	test('extractMermaidCode: key:風の行を含む非YAMLの会話文はfrontmatterとして保持しない', () => {
		const prose =
			'---\nNote: 次の図です\nこれはYAMLではない説明文です。\n---\n';
		const { code } = extractMermaidCode(`${prose}${body}`);
		assert.equal(code, body);
	});

	test('extractMermaidCode: Mermaidが解釈しないキーだけのブロックは保持しない', () => {
		const other = '---\nauthor: 太郎\n---\n';
		const { code } = extractMermaidCode(`説明\n${other}${body}`);
		assert.equal(code, body);
	});

	test('extractMermaidCode: title/config/displayModeと入れ子のconfigは保持する', () => {
		const rich =
			'---\ntitle: 図\nconfig:\n  theme: dark\n  flowchart:\n    curve: basis\ndisplayMode: compact\n---\n';
		const { code } = extractMermaidCode(`説明\n${rich}${body}`);
		assert.equal(code, `${rich}${body}`);
	});

	test('extractMermaidCode: 有効なキーの後に会話文が混ざるブロックは保持しない', () => {
		const mixed = '---\ntitle: 図\nこれは説明です\n---\n';
		const { code } = extractMermaidCode(`${mixed}${body}`);
		assert.equal(code, body);
	});
});

describe('図の先頭の設定とコメントの保持（#990）', () => {
	const body = 'flowchart TD\n  A[開始] --> B[終了]';
	const init =
		'%%{init: {"theme": "base", "fontFamily": "游ゴシック、Meiryo"}}%%\n';
	const multiline = `%%{
  init: {
    'theme': 'base',
    'themeVariables': {
      'primaryColor': '#BB2528'
    }
  }
}%%
`;
	const preambles = [
		init,
		multiline,
		`%% 説明（A → B）\n${init}\n${multiline}`,
		'%% 説明\n%% \n\n',
		// Mermaid は、設定と同じ行のコメントも、コメントの中の設定も読む
		`${init.trimEnd()} %% 配色\n%% 例: ${init}`,
		`---\ntitle: 図\n---\n${multiline}`,
	];

	test('正しい図は、設定とコメントを含めてそのまま返す', () => {
		for (const preamble of preambles) {
			const input = `${preamble}${body}`;
			const result = repairMermaidCode(input);
			assert.equal(result.repairedCode, input);
			assert.equal(result.isModified, false);
			assert.deepEqual(result.changes, []);
		}
	});

	test('会話文とコードフェンスだけを取り除く', () => {
		for (const preamble of preambles) {
			const diagram = `${preamble}${body}`;
			for (const text of [
				`こちらです。\n${diagram}\n以上です`,
				`こちらです。\n\`\`\`mermaid\n${diagram}\n\`\`\`\n補足です。`,
				`こちらです。\n\`\`\`\n${diagram}\n\`\`\`\n補足です。`,
			]) {
				assert.equal(extractMermaidCode(text).code, diagram);
			}
		}
	});

	test('設定は変えずに、本文だけを修復する', () => {
		for (const preamble of preambles) {
			const result = repairMermaidCode(
				`${preamble}flowchart TD\n  A[開始] → B[終了]`,
			);
			assert.equal(result.repairedCode, `${preamble}${body}`);
			assert.equal(result.isModified, true);
		}
	});

	test('Mermaid が読み飛ばせない設定の行は、会話文として取り除く', () => {
		for (const text of [
			'設定の終わりは }%%',
			'%% 説明\nこちらです。\n}%%',
			'%%{init: {"theme": "dark"}}',
			'%%{init: {\n  "theme": "dark"\n}}',
			'%%{init: {"theme": "dark"}}%%;',
			'%%{init: {"theme": "dark"}}%% を先頭に付けると、暗い配色になります。',
			'%%{init: dark mode}%%',
			'%%{ 設定 }%%',
			'%% 以前の設定は %%{init: {"theme": "dark"}} でした',
			// 設定を除いた残りが「%%」だけになる
			'%%%%{init: {"theme": "dark"}}%%',
			'%%{init: {"theme": "dark"}}%% %%',
			// 次の行まで、設定として読まれる
			'%% 設定の始まりは %%{',
			`${init}こちらです。`,
		]) {
			assert.equal(extractMermaidCode(`${text}\n${body}`).code, body, text);
		}
	});

	test('Mermaid がコメントと読まない「%%」だけの行は、空行にする', () => {
		const result = repairMermaidCode(`%% 説明\n%%\n%% 2026年版\n${body}`);
		assert.equal(result.repairedCode, `%% 説明\n\n%% 2026年版\n${body}`);
		assert.deepEqual(
			result.changes.map(({ lineNumber, rule }) => ({ lineNumber, rule })),
			[{ lineNumber: 2, rule: 'empty-comment' }],
		);
	});
});

describe('正しい図を書き換えない（#1011）', () => {
	const assertUntouched = (codes: string[]) => {
		for (const code of codes) {
			const { repairedCode, changes } = repairMermaidCode(code);
			assert.equal(repairedCode, code);
			assert.deepEqual(changes, []);
		}
	};

	test('フローチャートの箱と似た、ほかの書き方はそのまま返す', () => {
		assertUntouched([
			'C4Context\n  Person(customer, "顧客", "サービスを使う人")',
			'C4Container\n  Container(app, "画面", "React", "注文を受ける")',
			'sequenceDiagram\n  rect rgba(255,200,0,0.3)\n  A->>B: 依頼\n  end',
			'mindmap\n  root((読書))\n    小説\n      ::icon(fa fa-book)',
			'block-beta\n  a["甲"] b(("乙")) c[("丙")] x<["API(v2 まで)"]>(right)\n  style a fill:#fdd,stroke:rgb(255,200,0)',
			'flowchart LR\n  A[/"入力(手動)"/] --> B[\\"出力(自動)"\\]',
			// コメントの中の、書きかけの引用符
			'flowchart LR\n  %% 前の案: A["受付\n  A["受付(窓口)"] --> B["審査"]',
			'classDiagram\n  class Order {\n    +total(tax, fee) int\n  }',
			'flowchart TD\n  A --> B\n  style A fill:rgb(255, 200, 0)',
			// 引用符の中と、線の文字の中
			'flowchart LR\n  A["設計 & 実装(Java) & テスト"] --> B["API(v2 まで)"] --> C(完了)',
			'flowchart LR\n  A{確認} -- はい(承認) --> B[完了]\n  A -. 差し戻し(再提出) .-> C[修正]',
			'flowchart LR\n  A[受付] -- "API(v2 まで)" --> B(完了)\n  A -- OK(承認 済) --> C(保留)',
			'erDiagram\n  CUSTOMER ||--o{ ORDER : "FK(customer_id, id)"\n  ORDER {\n    price decimal(10,2)\n  }',
			// 英数字だけの名前は、箱に付ける名前
			'mindmap\n  root((計画))\n    n1(準備)\n    user-auth(認証)',
		]);
	});

	test('日本語のIDに続く形は、IDの一部とみなさない', () => {
		assertUntouched([
			'flowchart TD\n  開始([開始]) --> 終了([終了])',
			'flowchart TD\n  確認("内容を確認") --> 完了("完了")',
			// ほかの行がIDだけで指す箱。名前を変えると、線が別の箱につながる
			'flowchart TD\n  確認(内容を確認) --> 完了[完了]\n  完了 -->|やり直す| 確認',
		]);
	});

	test('フローチャートで名前と文字を分けて書いた「受付(書類を預かる)」は、そのまま返す', () => {
		assertUntouched([
			// ほかの行が名前だけで指す。線の文字に記号があっても見分ける
			...[
				'-. 差し戻し .->',
				'== 差し戻し ==>',
				'-->|NG→やり直し|',
				'-->|1,000円以上|',
				'-->|A & B|',
			].map(
				(edge) =>
					`flowchart TD\n  受付(書類を預かる) --> 審査[審査]\n  審査 ${edge} 受付`,
			),
			// 文字のほうにも、名前が書いてある
			'flowchart TD\n  受付(受付を開始) --> 審査(書類を見る)',
			'flowchart TD\n  受付(受付) --> 審査(書類を見る)\n  審査 --> 完了(完了)',
			// 名前と文字を分けて書いた、ほかの形がある
			'flowchart TD\n  受付(書類を預かる) --> 判定{OK?}\n  判定 --> 審査(書類を見る)',
			'flowchart TD\n  1.1(要件定義) --> 1.2(設計)',
			// 空白にはさまれていない & は、名前の一部
			'flowchart TD\n  R&D(研究開発) --> 製造\n  販売 --> R&D',
		]);
	});

	test('行の先頭がほかの図の構文と同じ語でも、閉じ忘れとみなさない', () => {
		assertUntouched([
			'stateDiagram-v2\n  [*] --> work\n  work --> break\n  break --> work',
			'mindmap\n  root((制御構文))\n    if\n    loop\n    break',
			'flowchart TD\n  loop[繰り返し] --> B',
		]);
	});

	test('種類の名前で始まる行を、図の宣言と読まない', () => {
		assertUntouched([
			'journey\n  section 朝\n    準備: 5: 私\n    Kanban を更新: 3: 私',
			'xychart-beta\n  title "売上"\n  x-axis [1月, 2月]\n  bar [10, 20]',
		]);
		const flowchart = 'flowchart TD\n  A --> B';
		assert.equal(
			extractMermaidCode(`Architecture\n${flowchart}`).code,
			flowchart,
		);
	});

	test('frontmatter の設定にある図の種類の名前を、図の宣言と読まない', () => {
		const configs = '---\nconfig:\n  gantt:\n    barHeight: 30\n---\n';
		const gantt = `${configs}gantt\n  設計 :a1, 2026-03-02, 3d`;
		const kanban =
			'---\nconfig:\n  kanban:\n    sectionWidth: 300\n---\nkanban\n  todo[未着手]';
		assertUntouched([gantt, kanban]);
		for (const code of [gantt, kanban]) {
			for (const text of [
				`こちらです。\n${code}`,
				`\`\`\`mermaid\n${code}\n\`\`\``,
			]) {
				assert.equal(extractMermaidCode(text).code, code);
			}
		}
	});

	test('本文とコメントの全角記号はそのまま返す', () => {
		assertUntouched([
			'gantt\n  title 2026-03-01(日) の作業\n  10：30 設計→実装（仮） :a1, 2026-03-02, 3d',
			'gantt\n  title 進捗：2026-03-01(日)\n  section “春”の2026-03-02(月)\n  “設計”（仮） :a1, 2026-03-02, 3d',
			'gantt\n  Section 2026-03-02(月)\n  設計：案1:14d',
			'timeline\n  2020 : 設立（東京）：3人 : 東京→大阪',
			'timeline\n  Title 沿革：前半\n  Section 成長期：海外展開\n    2022 : 上場',
			'journey\n  Title 旅行：前半\n  Section 朝：準備\n    起きる: 3: 私',
			'timeline\n  title “沿革”：国内\n  section 成長期：海外展開\n    2022 : 上場',
			'journey\n  title 朝：平日\n  section 食事：朝\n    朝食：和食（魚）: 5: 私, 家族',
			'mindmap\n  root((施策))\n    SNS（広告）\n    設計→実装：確認，修正',
			'kanban\n  todo[未着手]\n    API（外部）の調査',
			'flowchart TD\n  A["彼は“はい”と言う"] --> B',
			'flowchart TD\n  %% 東京→大阪（仮）\n  A --> B',
			'flowchart TD\n  accTitle: 東京(本社) --> 大阪(支社)\n  accDescr {\n    東京(本社)\n  }\n  A --> B',
			// 名前の（）を半角にすると、色を読めなくなる
			'sequenceDiagram\n  box rgb(230, 240, 255) 社内（東京）\n    participant A\n  end\n  A->>A: 確認',
			'sequenceDiagram\n  alt 在庫あり：3個（以上）\n    A->>B: 発送\n  else 在庫なし→入荷待ち\n    B->>A: 保留\n  end',
		]);
	});

	test('構文の位置の全角記号と、囲み忘れたラベルは、図の種類に合わせて直す', () => {
		for (const [input, expected] of [
			[
				'gantt\n  設計：前半 :a1, 2026-03-02 10：00, 3h\n  実装 ：a2, 2026-03-03(火), 3d',
				'gantt\n  設計：前半 :a1, 2026-03-02 10: 00, 3h\n  実装: a2, 2026-03-03, 3d',
			],
			[
				'gantt\n  dateFormat YYYY-MM-DD HH:mm\n  実装 ：a2, 2026-03-03(火) 10:00, 3h',
				'gantt\n  dateFormat YYYY-MM-DD HH:mm\n  実装: a2, 2026-03-03 10:00, 3h',
			],
			[
				'gantt\n  設計→実装 ：a1，2026-03-02（月），3d',
				'gantt\n  設計→実装: a1, 2026-03-02, 3d',
			],
			['timeline\n  2020：設立', 'timeline\n  2020: 設立'],
			['journey\n  朝食：和食：5：私', 'journey\n  朝食：和食: 5: 私'],
			[
				'mindmap\n　root［施策］\n　　販売（店舗）\n　　a[東京(本社)]',
				'mindmap\n  root[施策]\n    販売（店舗）\n    a["東京(本社)"]',
			],
			[
				'C4Context\n  Person（customer, "顧客"）',
				'C4Context\n  Person(customer, "顧客")',
			],
			[
				'block-beta\n  a[東京(本社)] b["大阪"]',
				'block-beta\n  a["東京(本社)"] b["大阪"]',
			],
			[
				'flowchart TD\n  A{2026-03-01(日)} --> B[2026-03-02(月)]',
				'flowchart TD\n  A{2026-03-01} --> B["2026-03-02(月)"]',
			],
			[
				'block-beta\n  受付(窓口)\n  a[処理] b[\\"台形"\\]',
				'block-beta\n  node_受付["受付(窓口)"]\n  a["処理"] b[\\"台形"\\]',
			],
			[
				'classDiagram\n  class Order[注文 (仮)] {\n    +total(tax) int\n  }\n  顧客“1” --> “0..*”Order ：出す',
				'classDiagram\n  class Order["注文 (仮)"] {\n    +total(tax) int\n  }\n  顧客"1" --> "0..*"Order: 出す',
			],
			[
				'flowchart LR\n  A[“1行目\n  2行目”] --> B[“終了”]',
				'flowchart LR\n  A["1行目\n  2行目"] --> B["終了"]',
			],
			[
				'flowchart LR\n  A[“受付(窓口)\n  担当者”] -- “書類\n  提出” --> B[終了]',
				'flowchart LR\n  A["受付(窓口)\n  担当者"] -- "書類\n  提出" --> B[終了]',
			],
			// 引用符の中にある「担当者(部長)」と「完了」は、箱ではない
			[
				'flowchart LR\n  A[“受付(窓口)\n  担当者(部長)\n  完了”] --> 完了(通知)',
				'flowchart LR\n  A["受付(窓口)\n  担当者(部長)\n  完了"] --> node_完了["完了(通知)"]',
			],
			// 引用符を閉じ忘れたまま、箱が同じ行で終わる
			['flowchart LR\n  A[“受付] --> B', 'flowchart LR\n  A[“受付] --> B'],
			[
				'flowchart LR\n  A[審査(担当)] <--> B[承認(部長)]:::blue -.- C[完了(通知)]',
				'flowchart LR\n  A["審査(担当)"] <--> B["承認(部長)"]:::blue -.- C["完了(通知)"]',
			],
			// かっこの中の & は、箱を並べる記号ではない
			[
				'flowchart LR\n  A[受付(窓口) & 担当(部長)] --> 完了(通知)',
				'flowchart LR\n  A["受付(窓口) & 担当(部長)"] --> node_完了["完了(通知)"]',
			],
			[
				'flowchart LR\n  A[売上[万円] & 利益] --> B(部長 (仮) & 課長)',
				'flowchart LR\n  A["売上[万円] & 利益"] --> B("部長 (仮) & 課長")',
			],
			['mindmap\n  確認([確認])', 'mindmap\n  node_確認["確認([確認])"]'],
			// 名前と文字を分けて書いた図では、かっこのある文字だけを囲む
			[
				'flowchart TD\n  受付(書類[原本]を預かる) --> 審査([審査])\n  審査 --> A(入力[必須]) --> 受付',
				'flowchart TD\n  受付("書類[原本]を預かる") --> 審査([審査])\n  審査 --> A("入力[必須]") --> 受付',
			],
			// 線の文字の引用符の中の | と、箱の後ろの形や線の名前の指定
			[
				'flowchart LR\n  A{判定} -->|"可|否"| B[審査(担当)] --> C["完了"]',
				'flowchart LR\n  A{判定} -->|"可|否"| B["審査(担当)"] --> C["完了"]',
			],
			[
				'flowchart LR\n  A[受付(窓口)]@{ shape: rounded } --> B[審査(担当)] e1@--> C[完了(通知)]',
				'flowchart LR\n  A["受付(窓口)"]@{ shape: rounded } --> B["審査(担当)"] e1@--> C["完了(通知)"]',
			],
			// ブロック図は、引用符のない文字を描けない
			[
				'block-beta\n  columns 2\n  営業(国内 & 海外) a(受付 (窓口) 1F)\n  確認([確認]) 受付(受付):2',
				'block-beta\n  columns 2\n  node_営業["営業(国内 & 海外)"] a("受付 (窓口) 1F")\n  node_確認["確認([確認])"] node_受付["受付(受付)"]:2',
			],
			[
				'block-beta\n  CI/CD(自動化)\n  A[画面] B[API] C[(DB)]',
				'block-beta\n  node_CI/CD["CI/CD(自動化)"]\n  A["画面"] B["API"] C[("DB")]',
			],
			[
				'erDiagram\n  CUSTOMER[顧客 情報]\n  CUSTOMER ||--o{ ORDER : 出す',
				'erDiagram\n  CUSTOMER["顧客 情報"]\n  CUSTOMER ||--o{ ORDER : "出す"',
			],
			[
				'erDiagram\n  ORDER }|--|| CUSTOMER : FK(customer_id, id)',
				'erDiagram\n  ORDER }|--|| CUSTOMER : "FK(customer_id, id)"',
			],
			// 宣言に向きがない図と、宣言のない図
			[
				'---\ntitle: 全体\n---\nflowchart\n  A[東京(本社)] --> B',
				'---\ntitle: 全体\n---\nflowchart\n  A["東京(本社)"] --> B',
			],
			['A --> B[東京(本社)]', 'A --> B["東京(本社)"]'],
		]) {
			assert.equal(repairMermaidCode(input).repairedCode, expected);
			// 反映したコードを、もう一度直しても変わらない
			assert.equal(repairMermaidCode(expected).repairedCode, expected);
		}
	});

	test('引用符の中で改行した図でも、もとのコードの行番号で知らせる', () => {
		const { changes } = repairMermaidCode(
			'flowchart LR\n  A[“1行目\n  2行目”] → B[審査(担当)]\n  subgraph 全体\n  B → C',
		);
		assert.deepEqual(
			changes.map(({ lineNumber, rule }) => [lineNumber, rule]),
			[
				[2, 'smart-quotes'],
				[3, 'zenkaku-syntax'],
				[3, 'safe-quotes'],
				[5, 'zenkaku-syntax'],
				[6, 'auto-close'],
			],
		);
	});

	test('かっこを閉じ忘れた行に箱がいくつ続いても、時間が倍々にならない', () => {
		const url = new URL(
			'../../src/lib/tools/mermaid-repair.ts',
			import.meta.url,
		).href;
		const boxes = Array.from({ length: 60 }, (_, i) => `B${i}["審査"]`);
		for (const box of ['A[受付', 'A(受付', 'A{受付']) {
			const code = `graph TD; ${[box, ...boxes].join(' --> ')}`;
			const script = `import {repairMermaidCode} from ${JSON.stringify(url)}; repairMermaidCode(${JSON.stringify(code)});`;
			execFileSync(process.execPath, ['--input-type=module', '-e', script], {
				timeout: 10_000,
			});
		}
	});

	test('書きかけの10万字の図でも、直す時間が長さに比例する（#1028・#1033）', () => {
		const url = new URL(
			'../../src/lib/tools/mermaid-repair.ts',
			import.meta.url,
		).href;
		// 閉じ忘れと入れ子のかっこ・引用符・空白・線・コメントの並び
		const units = [
			...['受付(', 'A((', 'A{', 'A[受付(', '受付 (', '受付(a) ', '受付)', 'A>'],
			...['受付("', '受付[" ', 'A["b" ', '"', "'24", '（（', '（（）', '）'],
			...[' ', 'A  ', '　', '名 ', 'A -->|(', 'A -- ', 'A & ', ']&', ' %% ('],
			...['受付(窓口) --> ', '営業(山田) & ', 'ー＞', ':::重要', '@{'],
		];
		const chart = 'flowchart TD\n  ';
		const fill = (before: string, unit: string, after: string) =>
			before + unit.repeat(Math.floor(99_800 / unit.length)) + after;
		const codes = units.flatMap((unit) => [
			fill(chart, unit, ''),
			fill(`${chart}受付(`, unit, ') --> B'),
			fill(`${chart}A[`, unit, '] --> B'),
			fill(`${chart}subgraph `, unit, '('),
		]);
		// 独立レビューで見つかった、時間が長さの2乗になった形
		const nested = '（'.repeat(49_900) + '）'.repeat(49_900);
		codes.push(
			`${chart}受付${nested}`,
			fill(`${chart}A --> B\n\n受`, '（', '。'),
			fill(chart, "\\'", "('"),
			fill(`${chart}A--a`, '=', '-->B'),
			fill(`${chart}A--`, '→a（', '-->B'),
			fill(`${chart}在庫あり？:::`, 'a', ' b --> C'),
			fill(`${chart}A{確認}:`, '1', ' y --> B'),
		);
		const script = `import { readFileSync } from 'node:fs';
			import { repairMermaidCode } from ${JSON.stringify(url)};
			for (const code of JSON.parse(readFileSync(0, 'utf8'))) {
				const start = performance.now();
				repairMermaidCode(code);
				const time = performance.now() - start;
				// 長さに比例すれば1秒ほど。2乗になると10秒を超える
				if (time > 5000) throw new Error(code.slice(0, 40) + ' ' + time);
			}`;
		execFileSync(process.execPath, ['--input-type=module', '-e', script], {
			input: JSON.stringify(codes),
			timeout: 180_000,
		});
	});

	test('そのまま描けても、文字が欠けるか余分な箱が出る書き方は、全角の記号と一緒に直す', () => {
		for (const [input, expected] of [
			[
				'flowchart LR\n  受付(窓口) → 審査(担当者)\n  審査(担当者) → B［ステップ2（確認）］',
				'flowchart LR\n  node_受付["受付(窓口)"] --> node_審査["審査(担当者)"]\n  node_審査["審査(担当者)"] --> B[ステップ2（確認）]',
			],
			[
				'mindmap\n  root（学習計画）\n    数学(週3回)\n    関数(アロー関数)\n    開始(開始)',
				'mindmap\n  root(学習計画)\n    node_数学["数学(週3回)"]\n    node_関数["関数(アロー関数)"]\n    開始(開始)',
			],
			[
				'kanban\n  未着手\n    見積り(A社)\n    t1［API1（認証）を作る］',
				'kanban\n  未着手\n    node_見積り["見積り(A社)"]\n    t1[API1（認証）を作る]',
			],
			// 記号の入った英数字も、図に出す文字
			[
				'mindmap\n  root((Web開発))\n    HTML/CSS(基礎)\n    Q&A(よくある質問)\n    2.1(文法)\n      ::icon(fa fa-book)',
				'mindmap\n  root((Web開発))\n    node_HTML/CSS["HTML/CSS(基礎)"]\n    node_Q&A["Q&A(よくある質問)"]\n    node_2.1["2.1(文法)"]\n      ::icon(fa fa-book)',
			],
			[
				'flowchart LR\n  CI/CD(自動化) --> 本番(デプロイ)\n  A -->|はい| 出荷(商品を送る)',
				'flowchart LR\n  node_CI/CD["CI/CD(自動化)"] --> node_本番["本番(デプロイ)"]\n  A -->|はい| node_出荷["出荷(商品を送る)"]',
			],
			// どの線の前後でも、色を付けても、同じ箱は同じ名前にする
			[
				'flowchart LR\n  受付(窓口):::blue -. 連絡 .-> 審査(担当者) & 控え(保管)\n  審査(担当者) <--> 受付(窓口)\n  classDef blue fill:#ddf',
				'flowchart LR\n  node_受付["受付(窓口)"]:::blue -. 連絡 .-> node_審査["審査(担当者)"] & node_控え["控え(保管)"]\n  node_審査["審査(担当者)"] <--> node_受付["受付(窓口)"]\n  classDef blue fill:#ddf',
			],
			[
				'flowchart LR\n  受付(窓口):::重要 e1@--> 審査(担当者)@{ shape: rounded }\n  審査(担当者) -.連絡(電話).-> 受付(窓口)\n  classDef 重要 fill:#fdd',
				'flowchart LR\n  node_受付["受付(窓口)"]:::重要 e1@--> node_審査["審査(担当者)"]@{ shape: rounded }\n  node_審査["審査(担当者)"] -.連絡(電話).-> node_受付["受付(窓口)"]\n  classDef 重要 fill:#fdd',
			],
			// かっこの中の記号は、線や区切りではない
			[
				'flowchart LR\n  審査(書類 & 面接) --> 承認(部長; 課長)\n  承認(部長; 課長) --> 予算(’24年度 -- ’25年度)',
				'flowchart LR\n  node_審査["審査(書類 & 面接)"] --> node_承認["承認(部長; 課長)"]\n  node_承認["承認(部長; 課長)"] --> node_予算["予算(\'24年度 -- \'25年度)"]',
			],
			// 箱と同じ語が、色の組の名前と説明にあっても、名前だけで箱を指した図とみなさない
			[
				'flowchart TD\n  accDescr {\n    受付 から 完了 まで\n  }\n  受付(窓口) --> 完了(通知)\n  A> 受付 ] --> B[差戻し]:::完了\n  class A 完了\n  classDef 完了 fill:#dfd',
				'flowchart TD\n  accDescr {\n    受付 から 完了 まで\n  }\n  node_受付["受付(窓口)"] --> node_完了["完了(通知)"]\n  A> 受付 ] --> B[差戻し]:::完了\n  class A 完了\n  classDef 完了 fill:#dfd',
			],
			// 直したコードをエディタに反映して、続きを書いた図
			[
				'flowchart TD\n  node_受付["受付(窓口)"] --> node_審査["審査(担当者)"]\n  審査(担当者) --> 完了(通知) --> 保管[控えを残す]',
				'flowchart TD\n  node_受付["受付(窓口)"] --> node_審査["審査(担当者)"]\n  node_審査["審査(担当者)"] --> node_完了["完了(通知)"] --> 保管[控えを残す]',
			],
			// 箱の後ろの ：：： は直し、箱の中のものは残す
			[
				'flowchart LR\n  A[受付]：：：blue → B[審査(仮) ：：： 至急]\n  classDef blue fill:#ddf',
				'flowchart LR\n  A[受付]:::blue --> B[審査(仮) ：：： 至急]\n  classDef blue fill:#ddf',
			],
			[
				'erDiagram\n  CUSTOMER:::vip ||--o{ ORDER ：注文',
				'erDiagram\n  CUSTOMER:::vip ||--o{ ORDER: 注文',
			],
			// 箱に付けた色の後ろが、線の名前
			[
				'erDiagram\n  CUSTOMER ||--o{ ORDER:::vip : 注文',
				'erDiagram\n  CUSTOMER ||--o{ ORDER:::vip : 注文',
			],
			[
				'erDiagram\n  CUSTOMER ||--o{ ORDER:::vip ：注文 する',
				'erDiagram\n  CUSTOMER ||--o{ ORDER:::vip : "注文 する"',
			],
			[
				'erDiagram\n  CUSTOMER ||--o{ ORDER : 注文 する\n  ORDER ||--|| INVOICE : 請求',
				'erDiagram\n  CUSTOMER ||--o{ ORDER : "注文 する"\n  ORDER ||--|| INVOICE : 請求',
			],
		]) {
			assert.equal(repairMermaidCode(input, 'symbols').repairedCode, expected);
			assert.equal(
				repairMermaidCode(expected, 'symbols').repairedCode,
				expected,
			);
		}
	});
});
