import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { maskingMcpTool } from '../../src/lib/tools/masking.mcp.ts';
import {
	mermaidMcpTool,
	mermaidRenderMcpTool,
} from '../../src/lib/tools/mermaid.mcp.ts';
import { assertMermaidRenderBudget } from '../../src/lib/tools/mermaid-render-budget.ts';
import {
	MAX_REPAIR_RESPONSE_BYTES,
	serializeRepairOutput,
} from '../../src/lib/tools/mermaid-repair-output.ts';
import { yamlJsonTomlMcpTool } from '../../src/lib/tools/yaml-json-toml.mcp.ts';
import { generateWebMcpDescriptor } from '../../src/lib/webmcp/descriptor-generator.ts';
import { provideToolsFromFactory } from '../../src/lib/webmcp.ts';

const mermaid = generateWebMcpDescriptor(mermaidMcpTool);
const formats = generateWebMcpDescriptor(yamlJsonTomlMcpTool);
const masking = generateWebMcpDescriptor(maskingMcpTool);

test('Mermaid: 大量の修復履歴は総件数付き200件に制限する', async () => {
	const result = await mermaid.run({
		text: String.fromCharCode(0x2192, 10).repeat(50000),
	});
	assert.ok(result.ok);
	assert.equal(result.value.totalChanges, 50000);
	assert.equal(result.value.changes.length, 200);
	assert.equal(result.value.changesTruncated, true);
	assert.ok(
		new TextEncoder().encode(JSON.stringify(result.value)).byteLength <=
			MAX_REPAIR_RESPONSE_BYTES,
	);
});

test('Mermaid: 履歴プレビューは500コードポイント、レスポンスはUTF-8 1MiB', () => {
	const change = {
		lineNumber: 1,
		rule: 'test',
		description: 'test',
		original: '😀'.repeat(501),
		fixed: '😀'.repeat(501),
	};
	const output = JSON.parse(
		serializeRepairOutput({
			originalCode: '',
			repairedCode: 'flowchart TD',
			isModified: true,
			changes: Array(1000).fill(change),
		}),
	);
	assert.equal(output.totalChanges, 1000);
	assert.equal(output.changes.length, 200);
	assert.equal(Array.from(output.changes[0].original).length, 500);
	assert.equal(output.changes[0].originalTruncated, true);
	assert.equal(output.changes[0].fixedTruncated, true);
	assert.throws(
		() =>
			serializeRepairOutput({
				originalCode: '',
				repairedCode: 'あ'.repeat(400000),
				isModified: false,
				changes: [],
			}),
		/1MiB/,
	);
});

test('形式変換: JSON/YAMLの50階層を受理し51階層を拒否する', async () => {
	for (const from of ['json', 'yaml'] as const) {
		for (const [open, close] of from === 'yaml'
			? [
					['[', ']'],
					['{a:', '}'],
				]
			: [
					['[', ']'],
					['{"a":', '}'],
				]) {
			const accepted = await formats.run({
				text: `${open.repeat(50)}0${close.repeat(50)}`,
				from,
				to: 'json',
			});
			assert.ok(accepted.ok, accepted.ok ? undefined : accepted.error);
			const rejected = await formats.run({
				text: `${open.repeat(51)}0${close.repeat(51)}`,
				from,
				to: 'json',
			});
			assert.equal(rejected.ok, false);
		}
	}
});

test('形式変換: JSON/YAMLのちょうど10000要素を受理し10001を拒否する', async () => {
	for (const from of ['json', 'yaml'] as const) {
		const accepted = await formats.run({
			text: JSON.stringify(Array(10000).fill(0)),
			from,
			to: 'json',
		});
		assert.ok(accepted.ok);
		assert.equal(JSON.parse(accepted.value.output).length, 10000);
		assert.equal(
			(
				await formats.run({
					text: JSON.stringify(Array(10001).fill(0)),
					from,
					to: 'json',
				})
			).ok,
			false,
		);
	}
});

test('Mermaid: 異種未閉じブロックの修復履歴は各追加行を示す', async () => {
	const result = await mermaid.run({
		text: 'sequenceDiagram\nopt pending\nclass C {',
	});
	assert.ok(result.ok);
	assert.deepEqual(
		result.value.changes
			.filter((change) => change.rule === 'auto-close')
			.map((change) => ({ line: change.lineNumber, fixed: change.fixed })),
		[
			{ line: 4, fixed: '}' },
			{ line: 5, fixed: '    end' },
		],
	);
});

test('Mermaid: 100000文字の未完構文8種と、空行の続く設定を5秒以内に修復する（隔離プロセス）', () => {
	const tool = new URL('../../src/lib/tools/mermaid.mcp.ts', import.meta.url)
		.href;
	const generator = new URL(
		'../../src/lib/webmcp/descriptor-generator.ts',
		import.meta.url,
	).href;
	const script = `import { mermaidMcpTool } from ${JSON.stringify(tool)}; import { generateWebMcpDescriptor } from ${JSON.stringify(generator)}; const d=generateWebMcpDescriptor(mermaidMcpTool); for (const text of ['A［'.repeat(50000), 'A（'.repeat(50000), 'A｛'.repeat(50000), '｛'.repeat(100000), 'A'+'　'.repeat(99998)+'B', 'ー'.repeat(100000), String.fromCharCode(92,34).repeat(50000), 'erDiagram'+String.fromCharCode(10)+'A ||--o{ B :'+' '.repeat(99900)+String.fromCharCode(34), '%%{init: {'+String.fromCharCode(10).repeat(99900)+'}}%%'+String.fromCharCode(10)+'flowchart TD']) { const r=await d.run({text}); if (!r.ok) process.exit(1); }`;
	execFileSync(process.execPath, ['--input-type=module', '-e', script], {
		timeout: 5000,
	});
});

test('形式変換: ソート時も予約名キーをデータとして保持する', async () => {
	const text =
		'{"__proto__":{"polluted":true},"constructor":2,"prototype":3,"a":{"__proto__":4}}';
	const result = await formats.run({
		text,
		from: 'json',
		to: 'json',
		sortKeys: true,
	});
	assert.ok(result.ok);
	assert.deepEqual(JSON.parse(result.value.output), JSON.parse(text));
	assert.equal(
		Object.hasOwn(JSON.parse(result.value.output), '__proto__'),
		true,
	);
	assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
});

test('Mermaid: ラベルの&と比較文字は許可し並列リンクとHTMLは拒否する', () => {
	for (const text of [
		'flowchart TD\nA[研究開発 R&D] --> B[完了]',
		'flowchart TD\nA[x < y] --> B[z]',
		'flowchart TD\nA["R&D"] --> B[完了]',
		'sequenceDiagram\nA->>B:研究開発 R&D',
		'flowchart TD\nA -->|R&D| B',
		'flowchart TD\nA -- R&D --> B',
		'sequenceDiagram\nparticipant A as R&D\nA->>B:x',
		'sequenceDiagram\nalt R&D\nA->>B:x\nend',
		`sequenceDiagram\nalt ${'->'.repeat(51)}\nA->>B:x\nend`,
		`flowchart TD\n%% R&D ${'-->'.repeat(51)}\nA --> B`,
		'flowchart TD\nA --> B %% R&D <img src="x"> @{ ![ `',
		'flowchart TD\nA["%% R&D"] --> B',
		'flowchart TD\nA>研究開発 R&D] --> B',
		'flowchart TD\nA["user@{home} ![literal]"] --> B',
	])
		assert.doesNotThrow(() => assertMermaidRenderBudget(text));
	for (const text of [
		'flowchart TD\nA & B --> C',
		'flowchart TD\nA[<img src="x">]',
		'flowchart TD\nA@{shape: rect}',
	])
		assert.throws(() => assertMermaidRenderBudget(text));
});

test('F6回帰: 描画予算検査は単独CRのコメント後にある画像を拒否する', () => {
	assert.throws(
		() =>
			assertMermaidRenderBudget(
				'flowchart TD\n %% c\r A@{ img: "https://example.com/p" }',
			),
		/拡張シェイプ・画像/,
	);
	for (const newline of ['\r', '\r\n']) {
		assert.doesNotThrow(() =>
			assertMermaidRenderBudget(
				`flowchart TD${newline} %% A@{ img: /pixel }${newline} A --> B`,
			),
		);
	}
});

test('F6回帰: render_mermaid_svgはautoRepair:falseでも単独CRの後の画像を拒否する', async () => {
	const result = await generateWebMcpDescriptor(mermaidRenderMcpTool).run({
		text: 'flowchart TD\n %% c\r A@{ img: "https://example.com/p" }',
		autoRepair: false,
	});
	assert.equal(result.ok, false);
	if (!result.ok) assert.match(result.error, /拡張シェイプ・画像/);
});

test('F10回帰: render_mermaid_svgはautoRepair:falseでも行途中の画像ディレクティブを拒否する', async () => {
	for (const directive of ['%%{wrap}%%', '%%{wrap:\n true\n}%%']) {
		const result = await generateWebMcpDescriptor(mermaidRenderMcpTool).run({
			text: `flowchart TD\n A@${directive}{ img: "https://example.com/pixel", label: "x", h: 20 }`,
			autoRepair: false,
		});
		assert.equal(result.ok, false);
		if (!result.ok) assert.match(result.error, /ディレクティブ/);
	}
});

test('Mermaid: フェンス除去・全角矢印修復と形状保持', async () => {
	const result = await mermaid.run({
		text: '```mermaid\nflowchart TD\nA((開始)) → B[[処理]]\n```',
	});
	assert.ok(result.ok);
	assert.match(result.value.code, /A\(\(開始\)\) --> B\[\[処理\]\]/);
	assert.equal(result.value.modified, true);
	assert.equal(result.value.svg, '');
	assert.ok(result.value.changes.length > 0);
});
test('Mermaid: 修復のみは構文検証を装わない', async () => {
	const result = await mermaid.run({ text: 'not a diagram' });
	assert.ok(result.ok);
	assert.equal(result.value.code, 'not a diagram');
	assert.equal(result.value.modified, false);
});
test('形式変換: 全6方向で値を維持、既定値とキーソート', async () => {
	const sources = {
		yaml: 'b: 2\na: 日本語',
		json: '{"b":2,"a":"日本語"}',
		toml: 'b = 2\na = "日本語"',
	};
	for (const from of ['yaml', 'json', 'toml'] as const) {
		for (const to of ['yaml', 'json', 'toml'] as const) {
			const result = await formats.run({
				text: sources[from],
				from,
				to,
				sortKeys: true,
			});
			assert.ok(result.ok);
			const back = await formats.run({
				text: result.value.output,
				from: to,
				to: 'json',
				indent: '0',
			});
			assert.ok(back.ok);
			assert.equal(back.value.output, '{"a":"日本語","b":2}');
		}
	}
});
test('形式変換: 構文エラー・TOMLのnullと配列制約', async () => {
	for (const text of ['{', '{"a":null}', '[1,2]']) {
		const result = await formats.run({ text, from: 'json', to: 'toml' });
		assert.equal(result.ok, false);
	}
	const result = await formats.run({
		text: 'a = 1',
		from: 'toml',
		to: 'toml',
		indent: '0',
	});
	assert.ok(result.ok);
	assert.match(result.value.note, /コンパクト/);
});
test('マスキング: 既定は全体伏字、元データを結果に含めない', async () => {
	const result = await masking.run({
		text: 'mail: alice@example.com 電話: 090-1234-5678',
	});
	assert.ok(result.ok);
	assert.doesNotMatch(JSON.stringify(result.value), /alice|example|090-1234/);
	assert.equal(result.value.counts.email, 1);
	assert.equal(result.value.counts.phone, 1);
	assert.match(result.value.warning, /漏れ/);
});
test('マスキング: 対象選択・部分伏字・黒丸', async () => {
	const result = await masking.run({
		text: 'alice@example.com 090-1234-5678',
		email: false,
		strength: 'partial',
		maskChar: '●',
	});
	assert.ok(result.ok);
	assert.equal(result.value.maskedText, 'alice@example.com 090-●●●●-5678');
	assert.equal(result.value.counts.email, 0);
});
test('3件: 必須値・型・列挙値・入力上限を拒否', async () => {
	for (const tool of [mermaid, formats, masking]) {
		assert.equal((await tool.run({})).ok, false);
		assert.equal((await tool.run({ text: 123 })).ok, false);
		assert.equal(
			(await tool.run({ text: 'a'.repeat(100_001), from: 'json', to: 'yaml' }))
				.ok,
			false,
		);
	}
	assert.equal(
		(
			await generateWebMcpDescriptor(mermaidRenderMcpTool).run({
				text: 'x',
				autoRepair: 'yes',
			})
		).ok,
		false,
	);
	assert.equal(
		(await formats.run({ text: '{}', from: 'json', to: 'yaml', indent: '3' }))
			.ok,
		false,
	);
	assert.equal((await masking.run({ text: 'x', strength: 'safe' })).ok, false);
	assert.equal((await masking.run({ text: 'x', email: 'true' })).ok, false);
	assert.equal((await mermaid.run({ text: ' ' })).ok, false);
});

for (const api of ['document', 'navigator'] as const) {
	test(`3件: ${api}登録経路で実行し、解除する`, async () => {
		const keys = ['window', 'document', 'navigator'] as const;
		const descriptors = keys.map((key) =>
			Object.getOwnPropertyDescriptor(globalThis, key),
		);
		const tools: {
			name: string;
			execute: (input: unknown) => Promise<unknown>;
		}[] = [];
		let disposed = false;
		try {
			Object.defineProperty(globalThis, 'window', {
				configurable: true,
				value: {},
			});
			Object.defineProperty(globalThis, 'document', {
				configurable: true,
				value:
					api === 'document'
						? {
								modelContext: {
									registerTool(
										tool: (typeof tools)[number],
										options: { signal: AbortSignal },
									) {
										tools.push(tool);
										options.signal.addEventListener('abort', () => {
											disposed = true;
										});
										return Promise.resolve();
									},
								},
							}
						: {},
			});
			Object.defineProperty(globalThis, 'navigator', {
				configurable: true,
				value:
					api === 'navigator'
						? {
								modelContext: {
									provideContext(context: { tools: typeof tools }) {
										tools.push(...context.tools);
										return {
											dispose() {
												disposed = true;
											},
										};
									},
								},
							}
						: {},
			});
			const cleanup = provideToolsFromFactory([mermaid, formats, masking]);
			assert.equal(tools.length, 3);
			const mask = tools.find(
				(tool) => tool.name === 'mask_personal_information',
			);
			assert.ok(mask);
			const result = (await mask.execute({ text: 'alice@example.com' })) as {
				maskedText: string;
			};
			assert.equal(result.maskedText, '*'.repeat(17));
			const error = (await mask.execute({ text: 1 })) as { isError: boolean };
			assert.equal(error.isError, true);
			cleanup();
			assert.equal(disposed, true);
		} finally {
			for (const [index, key] of keys.entries()) {
				const descriptor = descriptors[index];
				if (descriptor) Object.defineProperty(globalThis, key, descriptor);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});
}

test('3件の公開スキーマ: 100000文字上限と全省略値を明示する', () => {
	for (const [definition, descriptor] of [
		[mermaidMcpTool, mermaid],
		[yamlJsonTomlMcpTool, formats],
		[maskingMcpTool, masking],
	] as const) {
		const properties = descriptor.inputSchema.properties as Record<
			string,
			Record<string, unknown>
		>;
		assert.equal(properties.text.maxLength, 100_000);
		for (const [key, param] of Object.entries(definition.params)) {
			if (param.required === false)
				assert.equal(properties[key].default, param.default);
		}
	}
});

test('3件: astral文字も1文字として100000文字まで受理し超過を拒否', async () => {
	const limit = 100_000;
	const diagramPrefix = 'flowchart TD\nA["';
	const diagramSuffix = '"]';
	const jsonPrefix = '{"text":"';
	const jsonSuffix = '"}';
	const diagram =
		diagramPrefix +
		'😀'.repeat(limit - diagramPrefix.length - diagramSuffix.length) +
		diagramSuffix;
	const json =
		jsonPrefix +
		'😀'.repeat(limit - jsonPrefix.length - jsonSuffix.length) +
		jsonSuffix;
	const repaired = await mermaid.run({ text: diagram });
	assert.ok(repaired.ok);
	assert.equal(repaired.value.code, diagram);
	const converted = await formats.run({
		text: json,
		from: 'json',
		to: 'json',
		indent: '0',
	});
	assert.ok(converted.ok);
	assert.equal(converted.value.output, json);
	const masked = await masking.run({ text: '😀'.repeat(limit) });
	assert.ok(masked.ok);
	assert.equal(masked.value.maskedText, '😀'.repeat(limit));
	for (const tool of [mermaid, formats, masking]) {
		const rejected = await tool.run({
			text: '😀'.repeat(limit + 1),
			from: 'json',
			to: 'json',
		});
		assert.equal(rejected.ok, false);
	}
});

test('形式変換: YAML alias増幅・循環をシリアライズ前に拒否しリテラルは許可', async () => {
	const aliases = 'a: &a [x, x, x]\nb: &b [*a, *a, *a]\nc: [*b, *b, *b]';
	for (const text of [aliases, 'a: &a [*a]']) {
		const result = await formats.run({ text, from: 'yaml', to: 'json' });
		assert.equal(result.ok, false);
	}
	const literal = await formats.run({
		text: 'text: "*a"',
		from: 'yaml',
		to: 'json',
	});
	assert.ok(literal.ok);
	assert.deepEqual(JSON.parse(literal.value.output), { text: '*a' });
});
test('形式変換: ノード数と深さをシリアライズ前に制限する', async () => {
	const result = await formats.run({
		text: JSON.stringify(Array(10_001).fill(0)),
		from: 'json',
		to: 'yaml',
	});
	assert.equal(result.ok, false);
	const deep = `${'{"a":'.repeat(52)}0${'}'.repeat(52)}`;
	assert.equal(
		(await formats.run({ text: deep, from: 'json', to: 'json' })).ok,
		false,
	);
});
test('マスキング: 100000文字の非メール入力を5秒以内に処理する（隔離プロセス）', () => {
	const url = new URL('../../src/lib/tools/masking.mcp.ts', import.meta.url)
		.href;
	const generator = new URL(
		'../../src/lib/webmcp/descriptor-generator.ts',
		import.meta.url,
	).href;
	const script = `import { maskingMcpTool } from ${JSON.stringify(url)}; import { generateWebMcpDescriptor } from ${JSON.stringify(generator)}; const text = 'a'.repeat(100000); const result = await generateWebMcpDescriptor(maskingMcpTool).run({text}); if (!result.ok || result.value.maskedText !== text || result.value.counts.email !== 0) process.exit(1);`;
	execFileSync(process.execPath, ['--input-type=module', '-e', script], {
		timeout: 5000,
	});
});

test('形式変換: 深いYAMLブロック文字列の巨大出力を生成前に拒否', async () => {
	const text = `${'{"a":'.repeat(40)}${JSON.stringify('\n'.repeat(40_000))}${'}'.repeat(40)}`;
	const result = await formats.run({
		text,
		from: 'json',
		to: 'yaml',
		indent: '4',
	});
	assert.equal(result.ok, false);
	if (!result.ok) assert.match(result.error, /出力見積もり/);
	const normal = await formats.run({
		text: JSON.stringify({ text: 'a\nb\nc' }),
		from: 'json',
		to: 'yaml',
	});
	assert.ok(normal.ok);
});

test('Mermaid: 描画は別スキーマで5000文字に限定し大きなsequenceを拒否', async () => {
	const renderer = generateWebMcpDescriptor(mermaidRenderMcpTool);
	const properties = renderer.inputSchema.properties as Record<
		string,
		Record<string, unknown>
	>;
	assert.equal(properties.text.maxLength, 5000);
	const big = `sequenceDiagram\n${'A->>B:x\n'.repeat(6247)}`;
	assert.equal((await renderer.run({ text: big })).ok, false);
	const many = `sequenceDiagram\n${'A->>B:x\n'.repeat(51)}`;
	assert.equal((await renderer.run({ text: many })).ok, false);
	assert.ok((await mermaid.run({ text: big })).ok);
});
test('Mermaid: 50文を超えるインライン図と予算回避の設定・並列記法を拒否', async () => {
	const renderer = generateWebMcpDescriptor(mermaidRenderMcpTool);
	for (const text of [
		`graph TD;${'A-->B;'.repeat(51)}`,
		'%%{init: {"maxEdges":99999}}%%\ngraph TD\nA-->B',
		'graph TD\nA & B --> C & D',
		'graph TD\nA[<img src="x">]',
	]) {
		assert.equal((await renderer.run({ text })).ok, false);
	}
});

test('Mermaid: 宣言の前のコメントは受け付け、設定は理由を示して拒否する（#990）', () => {
	for (const comment of ['%% 説明\n', '%% 説明\n\n  %% A → B\r\n']) {
		for (const body of ['flowchart TD\nA-->B', 'sequenceDiagram\nA->>B: x']) {
			assert.doesNotThrow(() => assertMermaidRenderBudget(comment + body));
		}
	}
	for (const config of [
		'%%{init: {"theme":"dark"}}%%\n',
		'%%{\n  init: {"theme":"dark"}\n}%%\n',
		'---\ntitle: 図\n---\n',
	]) {
		assert.throws(
			() => assertMermaidRenderBudget(`${config}flowchart TD\nA-->B`),
			/設定ディレクティブ・frontmatter/,
		);
	}
	// U+2028 は、Mermaid ではコメントを終わらせない
	assert.throws(
		() =>
			assertMermaidRenderBudget(
				'%% 説明\u2028sequenceDiagram\nflowchart TD\nA & B --> C',
			),
		/並列リンク/,
	);
});

test('Mermaid: 1文内のエッジ過多も描画器に入る前に拒否', async () => {
	assert.throws(
		() =>
			assertMermaidRenderBudget(
				`flowchart TD\n${Array.from({ length: 52 }, (_, i) => `A${i}[x]`).join('-->')}`,
			),
		/50エッジ/,
	);
	assert.throws(
		() =>
			assertMermaidRenderBudget(
				`flowchart TD\nA -- ${`${'x'.repeat(95)}#59;`.repeat(48)} --> B`,
			),
		/200文字/,
	);
	assert.doesNotThrow(() =>
		assertMermaidRenderBudget(`flowchart TD\nA["${'項目;'.repeat(50)}"]`),
	);
	assert.throws(
		() =>
			assertMermaidRenderBudget(`flowchart TD\nA["${'項目;'.repeat(100)}"]`),
		/200文字/,
	);
	assert.doesNotThrow(() =>
		assertMermaidRenderBudget(
			`flowchart TD\n${Array.from({ length: 26 }, (_, i) => `A${i}[left-->right and up-->down]`).join('\n')}`,
		),
	);
	const chain = Array.from({ length: 52 }, (_, index) => `A${index}`).join(
		'-->',
	);
	const result = await generateWebMcpDescriptor(mermaidRenderMcpTool).run({
		text: `graph TD\n${chain}`,
	});
	assert.equal(result.ok, false);
	if (!result.ok) assert.match(result.error, /50エッジ/);
});

test('Mermaid: 1行で大量展開するtimelineと長い1文を描画前に拒否', async () => {
	const renderer = generateWebMcpDescriptor(mermaidRenderMcpTool);
	const entityMessage = await renderer.run({
		text: `sequenceDiagram\nA->>B: ${`${'x'.repeat(95)}#59;`.repeat(48)}`,
	});
	assert.equal(entityMessage.ok, false);
	if (!entityMessage.ok) assert.match(entityMessage.error, /200文字/);
	const text = `timeline\n2020 ${': a '.repeat(1000)}`;
	assert.ok(text.length < 5000);
	const result = await renderer.run({ text });
	assert.equal(result.ok, false);
	if (!result.ok) assert.match(result.error, /フローチャート/);
	const longLabel = await renderer.run({
		text: `graph TD\nA[${'a'.repeat(201)}]`,
	});
	assert.equal(longLabel.ok, false);
});

test('YAML/JSON/TOML: 桁が変わる整数は、JSON・TOML 入力でも画面と同じ理由で止める（#1107）', async () => {
	const cases = [
		{ from: 'json', to: 'yaml', text: '{"id": 12345678901234567890}' },
		{ from: 'json', to: 'toml', text: '{"id": 9007199254740993}' },
		{ from: 'toml', to: 'json', text: 'id = 9007199254740993' },
		{ from: 'yaml', to: 'json', text: 'id: 12345678901234567890' },
	];
	for (const input of cases) {
		const result = await formats.run(input);
		assert.equal(result.ok, false, JSON.stringify(input));
		if (!result.ok)
			assert.match(
				result.error,
				/範囲（±9007199254740991）を超える整数があり、変換すると値が変わるため変換を中止しました: id。/,
			);
	}
	const ok = await formats.run({
		from: 'json',
		to: 'yaml',
		text: '{"id": 9007199254740991}',
	});
	assert.ok(ok.ok);
	assert.equal(ok.value.output, 'id: 9007199254740991\n');
});
