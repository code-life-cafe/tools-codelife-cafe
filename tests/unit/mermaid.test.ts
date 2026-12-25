import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseColor } from '../../src/lib/tools/color.ts';
import {
	assertMermaidModelNoExternalImages,
	assertMermaidNoExternalImages,
	assertMermaidSvgNoExternalImages,
	MONO_THEME_VARIABLES,
	removeExternalCssUrls,
	renderMermaidSvg,
	SAMPLE_MERMAID_CODES,
} from '../../src/lib/tools/mermaid.ts';
import { contrast } from '../../src/lib/tools/mermaid-background.ts';

const F10_CASES = [
	[
		'単一行ディレクティブ',
		'flowchart TD\n A@%%{wrap}%%{ img: "https://example.com/pixel", label: "x", h: 20 }',
	],
	[
		'複数行ディレクティブ',
		'flowchart TD\n A@%%{wrap:\n true\n}%%{ img: "https://example.com/pixel", label: "x", h: 20 }',
	],
	[
		'画像キーも分割する複数ディレクティブ',
		'flowchart TD\n A@%%{wrap}%%{ i%%{wrap}%%mg: "/pixel" }',
	],
	[
		'単独CRのコメントに続くディレクティブ',
		'flowchart TD\n %% comment\r A@%%{wrap}%%{ img: "/pixel" }',
	],
] as const;

for (const [name, code] of F10_CASES) {
	test(`F10回帰: ${name}を文字列検査で拒否する`, async () => {
		assert.ok(!code.includes('@{'));
		await assert.rejects(assertMermaidNoExternalImages(code), /外部リソース/);
	});
	test(`F10回帰: ${name}をDOM描画前に拒否する`, async () => {
		await assert.rejects(renderMermaidSvg(code, 'f10-test'), /外部リソース/);
	});
}

test('F10回帰: Mermaid本体が解析したimgを文字列検査に依存せず拒否する', async () => {
	const { default: mermaid } = await import('mermaid');
	// v13 は、@ と { の間を分けた書き方を構文エラーにする
	for (const index of [0, 1, 3]) {
		await assert.rejects(mermaid.prepare(F10_CASES[index][1]), {
			code: 'SEMANTIC',
		});
	}
	// キーを分けた書き方は、画像として読む
	for (const code of [
		'flowchart TD\n A@{ i%%{wrap}%%mg: "/pixel" }',
		'flowchart TD\n A@{ img: "https://example.com/pixel" }',
	]) {
		const { diagramType, parse } = await mermaid.prepare(code);
		assert.throws(
			() => assertMermaidModelNoExternalImages(diagramType, parse.model),
			/外部リソース/,
		);
		const { svg } = await mermaid.render('f10', code);
		assert.match(svg, /<image [^>]*pixel/);
		assert.throws(() => assertMermaidSvgNoExternalImages(svg), /外部リソース/);
	}
});

test('描画入口は文字列検査を通った入力も図の中身と出力で検査し、拒否後に回復する', async (t) => {
	const { default: mermaid } = await import('mermaid');
	const safe = 'flowchart TD\n A --> B';
	const dangerous = await mermaid.prepare(
		'flowchart TD\n A@{ img: "https://example.com/pixel" }',
	);
	// Mermaid本体で生成した危険な中身を返し、描画入口と検査の接続を確認する。
	const prepare = t.mock.method(mermaid, 'prepare', async () => dangerous);
	const draw = t.mock.method(mermaid, 'render');
	await assert.rejects(renderMermaidSvg(safe, 'parsed-image'), /外部リソース/);
	assert.equal(draw.mock.callCount(), 0);
	prepare.mock.restore();

	draw.mock.mockImplementationOnce((async () => ({
		svg: '<svg><image x="0" href="https://example.com/pixel"/></svg>',
	})) as unknown as typeof mermaid.render);
	await assert.rejects(renderMermaidSvg(safe, 'drawn-image'), /外部リソース/);

	const { svg } = await renderMermaidSvg(safe, 'safe');
	assert.match(svg, /data-id="A"/);
});

test('描いた図の検査は、埋め込みの画像と文字の中の<image>を許可する', () => {
	for (const svg of [
		'<svg><image width="1" href="data:image/png;base64,AA=="/></svg>',
		'<svg><text>&lt;image href="https://example.com/p"&gt;</text></svg>',
		'<svg><a href="https://example.com/"><text>x</text></a></svg>',
	]) {
		assert.doesNotThrow(() => assertMermaidSvgNoExternalImages(svg));
	}
	for (const href of ['https://example.com/p', '//example.com/p', '/p', 'p']) {
		assert.throws(
			() => assertMermaidSvgNoExternalImages(`<svg><image href="${href}"/>`),
			/外部リソース/,
		);
	}
});

test('flowchartの中身を取得できなければ描画を拒否し、ほかの図種は許可する', () => {
	for (const model of [
		undefined,
		null,
		{},
		{ vertices: { A: { img: '/pixel' } } },
		{ vertices: [null] },
	]) {
		assert.throws(
			() => assertMermaidModelNoExternalImages('flowchart-v2', model),
			/画像検査に失敗/,
		);
	}
	for (const model of [undefined, null, {}]) {
		assert.doesNotThrow(() =>
			assertMermaidModelNoExternalImages('classDiagram', model),
		);
	}
});

test('画像なしの描画はinit、frontmatter、edge、shape、sequenceを許可し、strictのまま描く', async (t) => {
	const { default: mermaid } = await import('mermaid');
	const prepare = t.mock.method(mermaid, 'prepare');
	const cases = [
		[
			'flowchart-v2',
			'%%{init: {"flowchart":{"defaultRenderer":"dagre-d3"}, "securityLevel":"loose", "maxEdges": 9999}}%%\ngraph TD\n A --> B',
		],
		[
			'flowchart-v2',
			'---\nconfig:\n  theme: dark\n  flowchart:\n    defaultRenderer: dagre-d3\n---\ngraph TD\n A --> B',
		],
		['flowchart-v2', 'flowchart TD\n A e1@--> B\n e1@{ animate: true }'],
		[
			'flowchart-v2',
			'flowchart TD\n A@{ shape: rect, label: "通常ノード" } --> B',
		],
		['flowchart-v2', 'flowchart TD\n A@{ icon: "fa:house" }'],
		[
			'sequence',
			'sequenceDiagram\n participant A@{ "type": "boundary" }\n A->>B: 問い合わせ',
		],
	];
	for (const [type, code] of cases) {
		const { svg } = await renderMermaidSvg(code, 'safe-parser');
		assert.match(svg, /^<svg /);
		const prepared = await prepare.mock.calls.at(-1)?.result;
		assert.ok(prepared);
		const { diagramType, config } = prepared;
		assert.equal(diagramType, type);
		assert.equal(config.securityLevel, 'strict');
		assert.equal(config.maxEdges, type === 'sequence' ? 5000 : 500);
	}
	assert.equal(prepare.mock.callCount(), cases.length);
});

test('上限を超えた図のエラーは、上限の数を入れた日本語にする（#1001）', async () => {
	const arrows = (count: number) =>
		`flowchart TD\n${' A --> B\n'.repeat(count)}`;
	const messages = (count: number) =>
		`sequenceDiagram\n${'A->>B:依頼\n'.repeat(count)}`;
	const comments = (count: number) =>
		`flowchart TD\n A\n%%${'あ'.repeat(count)}`;
	const { svg } = await renderMermaidSvg(arrows(500), 'limit');
	assert.match(svg, /^<svg /);

	const webMcp = { maxEdges: 50, maxTextSize: 10_000 };
	for (const [code, limit, limits] of [
		[arrows(501), '線や矢印の数が、上限（500本）'],
		// Mermaid が先に自分の既定の上限（5,000本）と比べる数でも、このツールの上限を伝える
		[arrows(5001), '線や矢印の数が、上限（500本）'],
		[messages(5001), '線や矢印の数が、上限（5,000本）'],
		[comments(50_000), 'コードの長さが、上限（50,000文字）'],
		[arrows(51), '線や矢印の数が、上限（50本）', webMcp],
		[messages(51), '線や矢印の数が、上限（50本）', webMcp],
		[comments(10_000), 'コードの長さが、上限（10,000文字）', webMcp],
	] as const) {
		await assert.rejects(
			renderMermaidSvg(code, 'limit', 'default', undefined, limits),
			{ message: `${limit}を超えています。図を分けてください。` },
		);
	}
	const nested = Array.from({ length: 200 }, (_, i) => ' '.repeat(i) + i);
	await assert.rejects(
		renderMermaidSvg(`mindmap\n${nested.join('\n')}`, 'limit'),
		{ message: '図が大きすぎるか、入れ子が深すぎます。図を分けてください。' },
	);
	// 描き終わってから分かる、SVG の大きさの上限
	await assert.rejects(
		renderMermaidSvg('packet-beta\n 0-9999999: "予約"', 'limit'),
		{ message: '図が大きすぎるか、入れ子が深すぎます。図を分けてください。' },
	);
	// 書き間違いは、行と原因が分かる Mermaid の文のまま
	await assert.rejects(
		renderMermaidSvg('flowchart TD\n A[開始 --> B', 'limit'),
		/^MermaidError: Error at line 2\b/,
	);
});

test('矢印500本の上限は、v12 と同じく、フローチャートの仲間だけに効かせる（#1001）', async () => {
	const draw = (start: string, line: string) =>
		renderMermaidSvg(`${start}\n${`${line}\n`.repeat(501)}`, 'limit');
	for (const [start, line] of [
		['classDiagram', 'A --> B'],
		['sequenceDiagram', 'A->>B: 依頼'],
		['stateDiagram-v2', 'A --> B'],
		['erDiagram', 'A ||--o{ B : 持つ'],
		['block-beta\nA B', 'A --> B'],
		['requirementDiagram\nelement A {\n}\nelement B {\n}', 'A - copies -> B'],
		['C4Context\nPerson(A, "甲")\nPerson(B, "乙")', 'Rel(A, B, "依頼")'],
		['usecase-beta\nactor A', 'A --> B'],
		['sankey-beta', 'A,B,1'],
	]) {
		const { svg } = await draw(start, line);
		assert.match(svg, /^<svg /, start);
	}
	for (const start of [
		'graph TD',
		'flowchart-elk TD',
		'swimlane-beta TB',
		'agentflow',
		// 図の中から、上限は変えられない
		'---\nconfig:\n  maxEdges: 9999\n---\nflowchart TD',
		'%%{init: {"maxEdges": 9999}}%%\nflowchart TD',
	]) {
		await assert.rejects(
			draw(start, 'A --> B'),
			/線や矢印の数が、上限（500本）を超えています/,
			start,
		);
	}
});

test('図の中でテーマを指定したときだけ、画面側の色を混ぜない、その背景色を返す（#990）', async () => {
	for (const [config, expected, nodeFill] of [
		['fontSize: 16', undefined, '#123456'],
		['theme: dark', '#333333', '#1f2020'],
		// 知らない名前は、「標準」の配色で描かれる
		['theme: dark-mode', '#ffffff', '#ececff'],
		[
			`theme: base\n  themeVariables:\n    background: '#111827'`,
			'#111827',
			'#fff4dd',
		],
		// 文字列でないテーマ名は、Mermaid が読み飛ばす。画面側の配色で描く
		['theme: 123', undefined, '#123456'],
		// 図の種類の欄のテーマ。ほかの種類の欄は、この図には使われない
		['flowchart:\n    theme: dark', '#333333', '#1f2020'],
		['sequence:\n    theme: dark', undefined, '#123456'],
	] as const) {
		const { svg, ownBackground } = await renderMermaidSvg(
			`---\nconfig:\n  ${config}\n---\nflowchart TD\n A --> B`,
			'own-background',
			'base',
			{ background: '#fafafa', mainBkg: '#123456' },
		);
		assert.equal(ownBackground, expected, config);
		assert.match(svg, new RegExp(`fill="${nodeFill}"`), config);
	}
});

// ガントチャートの棒の状態。どれも、リンクのないもの（0）とあるもの（1）を描く
const GANTT_STATES = [
	'',
	'active',
	'done',
	'crit',
	'active, crit',
	'done, crit',
];

/** ガントチャートを描き、状態ごとの、棒の色・名前の色・名前が棒の外に出たかを読む */
async function drawGantt(
	days: number,
	theme: 'default' | 'dark' | 'forest' | 'base',
	themeVariables?: Record<string, string>,
	init = '',
) {
	const tasks = GANTT_STATES.flatMap((state, i) =>
		[0, 1].map(
			(link) =>
				` タスクの名前 :${state && `${state}, `}t${i}${link}, 2026-01-05, ${days}d`,
		),
	);
	const { svg } = await renderMermaidSvg(
		`${init}gantt\n dateFormat YYYY-MM-DD\n section S\n 目盛りを広げる棒 :base, 2026-01-01, 40d\n${tasks.join('\n')}\n click ${GANTT_STATES.map((_, i) => `t${i}1`).join(',')} href "https://example.com"`,
		'gantt',
		theme,
		themeVariables,
	);
	return GANTT_STATES.map((state, i) => {
		const [plain, linked] = [0, 1].map((link) => {
			const tag = (name: string) =>
				svg.match(
					new RegExp(`<${name} [^>]*data-id="t${i}${link}"[^>]*>`),
				)?.[0];
			const fill = (name: string) => tag(name)?.match(/ fill="([^"]*)"/)?.[1];
			return {
				bar: fill('rect'),
				name: fill('text'),
				outside: tag('text')?.includes('taskTextOutside'),
			};
		});
		return { state, plain, linked };
	});
}

test('ガントチャートの棒を、v12 までと同じ色で塗る（#1001）', async () => {
	for (const [theme, plain, active, done, crit] of [
		['default', '#8a90dd', '#bfc7ff', 'lightgrey', 'red'],
		['dark', '#595c5c', '#81b1db', 'lightgrey', '#e83737'],
		['forest', '#487e3a', '#cde498', 'lightgrey', 'red'],
	] as const) {
		const states = await drawGantt(20, theme);
		assert.deepEqual(
			states.map((state) => state.plain.bar),
			[plain, active, done, crit, active, done],
			theme,
		);
	}
});

test('リンク付きのタスク名を、棒の中でも、暗い背景に出ても読める色で描く（#987）', async () => {
	const dark = MONO_THEME_VARIABLES.dark;
	for (const [theme, themeVariables, init, outside] of [
		['dark', undefined, '', 'lightgrey'],
		['default', undefined, "%%{init: {'theme': 'dark'}}%%\n", 'lightgrey'],
		['base', dark, '', dark.textColor],
	] as const) {
		for (const { state, plain, linked } of await drawGantt(
			1,
			theme,
			themeVariables,
			init,
		)) {
			assert.ok(plain.outside && linked.outside);
			assert.equal(plain.name, outside, `${theme} ${state}`);
			assert.equal(linked.name, outside, `${theme} ${state}・リンク`);
		}
	}
	// 明るい背景に出た名前は、v12 までと同じ色のまま。節目の名前は、ひし形に重なることがある
	for (const { state, plain, linked } of await drawGantt(1, 'default')) {
		const done = state.includes('done');
		assert.equal(plain.name, 'black', state);
		assert.equal(linked.name, done ? 'black' : '#003163', `${state}・リンク`);
	}
	// 図の中で棒の色を指定した図。濃い紺（v13 のリンクの色）で読める棒では、その色のまま
	for (const [bar, name] of [
		['#1d4ed8', 'white'],
		['#ef4444', 'black'],
		['red', 'black'],
		['hsl(220, 90%, 20%)', 'white'],
		['#e0f2fe', '#003163'],
		// 半透明の棒は、後ろの明るい背景が透ける
		['rgba(0, 0, 0, 0.1)', '#003163'],
	]) {
		const [{ linked }] = await drawGantt(
			20,
			'default',
			undefined,
			`%%{init: ${JSON.stringify({ themeVariables: { taskBkgColor: bar } })}}%%\n`,
		);
		assert.deepEqual(linked, { bar, name, outside: false });
	}
});

const COLOR_NAMES: Record<string, string> = {
	black: '#000000',
	white: '#ffffff',
};
const attribute = (tag: string, name: string) =>
	tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1];

function readRgb(color: string): number[] {
	const rgb = parseColor(COLOR_NAMES[color] ?? color)?.rgb;
	assert.ok(rgb, `色を読めません: ${color}`);
	return [rgb.r, rgb.g, rgb.b];
}

/** 描いた図の、textClass の文字ごとに、文字の色と、後ろの箱の色（なければ背景）との比を読む */
function readLabels(svg: string, textClass: RegExp, background = '#ffffff') {
	const root = attribute(svg.match(/<svg [^>]*>/)?.[0] ?? '', 'fill');
	const labels: { text: string; ink: string; box: string; ratio: number }[] =
		[];
	let box = background;
	let page = readRgb(background);
	// ツリーマップの箱は半透明で、親の箱の上に重なる
	const sections = new Map<string, number[]>();
	for (const [tag, name, text] of svg.matchAll(
		/<(rect|path|circle|text)\b[^>]*>(?:<tspan[^>]*>)?([^<]*)/g,
	)) {
		const className = attribute(tag, 'class') ?? '';
		const fill = attribute(tag, 'fill') ?? root ?? '';
		if (name === 'text') {
			if (!textClass.test(className)) continue;
			const id = attribute(tag, 'data-id') ?? '';
			const behind = sections.get(id) ?? page;
			labels.push({
				text,
				ink: fill,
				box,
				ratio: contrast(readRgb(fill), behind),
			});
		} else if (className.startsWith('treemapSection section')) {
			const id = attribute(tag, 'data-id') ?? '';
			const parent = sections.get(id.replace(/\/[^/]*$/, ''));
			const below = (id.includes('/') && parent) || readRgb(background);
			const alpha = Number(attribute(tag, 'fill-opacity') ?? 1);
			sections.set(
				id,
				readRgb(fill).map((c, i) => c * alpha + below[i] * (1 - alpha)),
			);
		} else if (/branchLabelBkg|node-bkg|label-container/.test(className)) {
			box = fill;
			page = readRgb(fill);
		}
	}
	return labels;
}

type Theme = Parameters<typeof renderMermaidSvg>[2];
const drawIn = async (
	code: string,
	theme: Theme,
	themeVariables?: Record<string, string>,
) => (await renderMermaidSvg(code, 'color', theme, themeVariables)).svg;

const numbers = (count: number) => Array.from({ length: count }, (_, i) => i);
const GIT_CODE = `gitGraph\n commit\n${numbers(7)
	.map((i) => ` branch b${i}\n commit`)
	.join('\n')}`;
const TREEMAP_CODE = `treemap-beta\n${numbers(6)
	.map((i) => `"親${i}"\n  "子${i}"\n    "葉${i}": 5`)
	.join('\n')}`;
const MINDMAP_CODE = `mindmap\n root((中心))\n${numbers(12)
	.map((i) => `  枝${i}`)
	.join('\n')}`;
const TIMELINE_CODE = `timeline\n${numbers(12)
	.map((i) => ` section 時期${i}\n  年${i} : 出来事${i}`)
	.join('\n')}`;
const { dark: MONO_DARK, light: MONO_LIGHT } = MONO_THEME_VARIABLES;
const SCREEN_THEMES = {
	標準: ['default'],
	フォレスト: ['forest'],
	ダーク: ['dark', undefined, '#171717'],
	'モノクロ（明るい画面）': ['base', MONO_LIGHT],
	'モノクロ（暗い画面）': ['base', MONO_DARK, '#171717'],
} as const;

for (const [name, code, textClass, count] of [
	['Gitグラフのブランチの名前', GIT_CODE, /branch-label/, 8],
	['マインドマップの中心と枝の名前', MINDMAP_CODE, /mindmap-node-label/, 13],
	['年表の時期の名前と出来事', TIMELINE_CODE, /^$/, 36],
	['ツリーマップの分類の名前と数', TREEMAP_CODE, /treemapSection/, 24],
] as const) {
	test(`${name}を、箱の色の上で読める色で描く（#1031）`, async () => {
		for (const [screen, [theme, colors, background]] of Object.entries(
			SCREEN_THEMES,
		)) {
			const svg = await drawIn(code, theme, colors);
			const labels = readLabels(svg, textClass, background);
			assert.equal(labels.length, count, screen);
			// 時期と出来事は、文字の色が同じで、箱の明るさが違う。ダークの8番目は、白でも黒でも、どちらかが 4.5 に届かない。
			// 12番目の文字の色は、年表の横軸と点線にも使われるので、替えない
			const limit = (text: string) =>
				screen === 'ダーク' && /^(?:出来事7|(?:時期|年)11)$/.test(text)
					? 4
					: 4.5;
			assert.deepEqual(
				labels.filter(({ text, ratio }) => ratio < limit(text)),
				[],
				screen,
			);
		}
	});
}

test('年表の横軸・点線・矢じりの色は、文字の色を替えても変わらない（#1031）', async () => {
	const svg = await drawIn(TIMELINE_CODE, 'dark');
	const colors = [
		...svg.matchAll(/<(?:line x1|path class="arrowhead")[^>]*>/g),
	].map(([tag]) => attribute(tag, tag.startsWith('<line') ? 'stroke' : 'fill'));
	// 時期ごとの点線12本と、横軸。それぞれに矢じりが付く
	assert.deepEqual(colors, Array(26).fill('#d3d3d3'));
});

test('ダークのツリーマップの、もともと読める文字の色は変えない（#1031）', async () => {
	const code = `treemap-beta\n${numbers(12)
		.map((i) => `"分類${i}"\n  "項目${i}": 5`)
		.join('\n')}`;
	const labels = readLabels(
		await drawIn(code, 'dark'),
		/treemapSection/,
		'#171717',
	);
	assert.equal(labels.length, 24);
	assert.deepEqual(
		labels.filter(({ ink, ratio }) => ink !== '#d3d3d3' || ratio < 4.5),
		[],
	);
});

const C4_KINDS = ['System', 'Container', 'Component'].flatMap((kind) =>
	['', 'Db', 'Queue'].flatMap((shape) => [
		`${kind}${shape}`,
		`${kind}${shape}_Ext`,
	]),
);
const C4_CODE = `C4Component
 title 題
 Boundary(b, "境界", "種類") {
${['Person', 'Person_Ext', ...C4_KINDS].map((kind) => `  ${kind}(${kind}, "${kind}", "説明", "説明")`).join('\n')}
 }`;

test('C4 の箱の中の文字を、どの配色でも、箱の色の上で読める色で描く（#1031）', async () => {
	for (const [screen, [theme, themeVariables]] of Object.entries(
		SCREEN_THEMES,
	)) {
		const svg = await drawIn(C4_CODE, theme, themeVariables);
		const labels = readLabels(svg, /^c4-(?:name|type|descr)$/);
		assert.ok(labels.length >= 20 * 2, screen);
		assert.deepEqual(
			labels.filter(({ ratio }) => ratio < 4.5),
			[],
			screen,
		);
		// 箱の色は、v12 までと同じ。白い文字で読める箱の文字は、白のまま
		const colors = Object.fromEntries(
			labels.map(({ text, box, ink }) => [text, [box, ink]]),
		);
		assert.deepEqual(colors.Person, ['#08427B', '#FFFFFF']);
		assert.deepEqual(colors.Person_Ext, ['#686868', '#FFFFFF']);
		assert.deepEqual(colors.System, ['#1168BD', '#FFFFFF']);
		assert.equal(colors.ContainerDb[0], '#438DD5');
		assert.equal(colors.Component[0], '#85BBF0');
		assert.equal(colors.SystemQueue_Ext[0], '#999999');
		assert.equal(colors.Container_Ext[0], '#B3B3B3');
		assert.equal(colors.Component_Ext[0], '#CCCCCC');
	}
});

test('暗いモノクロの背景に載る、C4 の境界の名前とパケット図の題・番号を、読める色で描く（#1031）', async () => {
	const c4 = await drawIn(C4_CODE, 'base', MONO_DARK);
	const boundary = readLabels(c4, /^c4-boundary/, MONO_DARK.background);
	assert.deepEqual(
		boundary.map(({ text }) => text),
		['境界', '[種類]'],
	);
	const packet = readLabels(
		await drawIn(
			'packet-beta\n title 題\n 0-15: "a"\n 16-31: "b"',
			'base',
			MONO_DARK,
		),
		/^packet(?:Title|Byte)/,
		MONO_DARK.background,
	);
	assert.deepEqual(packet.map(({ text }) => text).sort(), [
		'0',
		'15',
		'16',
		'31',
		'題',
	]);
	assert.deepEqual(
		[...boundary, ...packet].filter(({ ratio }) => ratio < 4.5),
		[],
	);
	// 境界の線の色は、変えない
	assert.match(c4, /<rect [^>]* stroke="#444444"[^>]* stroke-dasharray/);

	// 境界の色を図の本文で指定した図は、Mermaid が選んだ文字の色のまま。配置図の箱も、境界として描かれる
	const deployment = `C4Deployment
 Deployment_Node(b, "境界", "種類") {
  Node(inner, "内側", "種類") {
   Container(web, "Web", "説明")
  }
 }`;
	for (const code of [C4_CODE, deployment]) {
		const painted = await drawIn(
			`${code}\n UpdateElementStyle(b, $bgColor="#ffffff")`,
			'base',
			MONO_DARK,
		);
		const names = readLabels(painted, /^c4-boundary/);
		assert.ok(names.length >= 2);
		for (const { text, ink } of names) assert.equal(ink, '#444444', text);
	}
});

test('図の本文で塗った C4 の箱の文字も、塗った色の上で読める色で描く（#1031）', async () => {
	// 文字の色は書いていないので、塗った色に合う色が選ばれる
	const code = `${C4_CODE}
 UpdateElementStyle(Person, $bgColor="#4a148c")
 UpdateElementStyle(Component, $bgColor="#fff9c4")`;
	for (const [screen, [theme, themeVariables]] of Object.entries(
		SCREEN_THEMES,
	)) {
		const labels = readLabels(
			await drawIn(code, theme, themeVariables),
			/^c4-(?:name|type|descr)$/,
		);
		for (const box of ['#4a148c', '#fff9c4']) {
			const painted = labels.filter((label) => label.box === box);
			assert.ok(painted.length >= 2, `${screen} ${box}`);
			assert.deepEqual(
				painted.filter(({ ratio }) => ratio < 4.5),
				[],
				`${screen} ${box}`,
			);
		}
	}
});

test('C4 の境界の一部を塗った図でも、背景に載る境界の名前を読める色で描く（#1031）', async () => {
	const svg = await drawIn(
		`C4Context
 Boundary(before, "前の境界", "背景") {
  System(s1, "勤怠")
 }
 Boundary(painted, "塗った境界", "塗った色") {
  System(s2, "打刻")
  Boundary(inner, "中の境界", "塗った色") {
   System(s3, "休暇")
  }
 }
 Boundary(outer, "外の境界", "背景") {
  Boundary(child, "塗った子", "塗った色") {
   System(s4, "給与")
  }
  Boundary(next, "となりの子", "背景") {
   System(s5, "明細")
  }
 }
 UpdateElementStyle(painted, $bgColor="#e3f2fd")
 UpdateElementStyle(child, $bgColor="#e3f2fd")`,
		'base',
		MONO_DARK,
	);
	const names = readLabels(svg, /^c4-boundary/, MONO_DARK.background);
	const read = (group: string[]) =>
		names.filter(({ text }) => group.includes(text));
	const onPage = read(['前の境界', '外の境界', 'となりの子', '[背景]']);
	assert.equal(onPage.length, 6);
	assert.deepEqual(
		onPage.filter(({ ratio }) => ratio < 4.5),
		[],
	);
	// 塗った境界と、その中の境界の名前は、塗った色の上に載るので、Mermaid が選んだ色のまま
	const onPaint = read(['塗った境界', '中の境界', '塗った子', '[塗った色]']);
	assert.equal(onPaint.length, 6);
	for (const { text, ink } of onPaint) assert.equal(ink, '#444444', text);
});

test('図の中で色を指定した図には、画面の配色に合わせた文字の色を混ぜない（#1031）', async () => {
	const own = (themeVariables: object, code: string) =>
		drawIn(
			`%%{init: ${JSON.stringify({ themeVariables })}}%%\n${code}`,
			'default',
		);
	// 箱の色だけを暗く変えた図の白い文字を、黒にしない
	const first = readLabels(
		await own({ cScale0: '#003366' }, TIMELINE_CODE),
		/^$/,
	).find(({ text }) => text === '時期0');
	assert.deepEqual([first?.box, first?.ink], ['#003366', '#ffffff']);
	const branches = readLabels(
		await own({ git3: '#001a33' }, GIT_CODE),
		/branch-label/,
	);
	assert.equal(branches[3].ink, 'white');
	// 文字の色を指定した図は、その色
	const [root] = readLabels(
		await own({ gitBranchLabel0: '#ff00ff' }, MINDMAP_CODE),
		/mindmap-node-label/,
	);
	assert.equal(root.ink, '#ff00ff');
	// テーマの名前だけを指定した図は、画面でそのテーマを選んだときと同じ色
	const inks = (svg: string) =>
		readLabels(svg, /branch-label/).map(({ ink }) => ink);
	assert.deepEqual(
		inks(
			await drawIn(`%%{init: {'theme': 'forest'}}%%\n${GIT_CODE}`, 'default'),
		),
		inks(await drawIn(GIT_CODE, 'forest')),
	);
	// パケット図の色は、v12 までの書き方（packet の欄）でも指定できる
	const [title] = readLabels(
		await drawIn(
			`%%{init: {'themeVariables': {'packet': {'titleColor': '#ff0000'}}}}%%\npacket-beta\n title 題\n 0-15: "a"`,
			'base',
			MONO_DARK,
		),
		/^packetTitle/,
	);
	assert.equal(title.ink, '#ff0000');
	// C4 の箱の色と文字の色
	const container = readLabels(
		await own(
			{ c4ContainerBgColor: '#ffeecc', c4ElementTextColor: '#112233' },
			C4_CODE,
		),
		/^c4-name$/,
	).find(({ text }) => text === 'Container');
	assert.deepEqual([container?.box, container?.ink], ['#ffeecc', '#112233']);
});

test('文字の大きさや書体だけを指定した図も、読める色で描く（#1031）', async () => {
	const FONT = { fontSize: '18px', fontFamily: 'serif', strokeWidth: '2px' };
	const init = (themeVariables: object) =>
		`%%{init: ${JSON.stringify({ themeVariables })}}%%\n`;
	for (const setting of [
		...Object.entries(FONT).map(([key, value]) => init({ [key]: value })),
		init(FONT),
		'---\nconfig:\n  themeVariables:\n    fontSize: 18px\n---\n',
	]) {
		for (const [code, textClass, theme, colors] of [
			[GIT_CODE, /branch-label/, 'default'],
			[GIT_CODE, /branch-label/, 'dark'],
			[MINDMAP_CODE, /mindmap-node-label/, 'default'],
			[C4_CODE, /^c4-(?:name|type|descr)$/, 'default'],
			[C4_CODE, /^c4-boundary/, 'base', MONO_DARK],
		] as const) {
			const labels = readLabels(
				await drawIn(setting + code, theme, colors),
				textClass,
				colors?.background,
			);
			assert.ok(labels.length >= 2);
			assert.deepEqual(
				labels.filter(({ ratio }) => ratio < 4.5),
				[],
				`${theme} ${setting}`,
			);
		}
	}
	// 色の指定が1つでもある図と、色を変えるかもしれない指定のある図は、Mermaid が選んだ色のまま
	for (const own of [
		{ ...FONT, git3: '#001a33' },
		{ ...FONT, darkMode: false },
		{ ...FONT, packet: { titleColor: '#ff0000' } },
		{ ...FONT, gitBranchLabel: 'white' },
	]) {
		const branches = readLabels(
			await drawIn(init(own) + GIT_CODE, 'default'),
			/branch-label/,
		);
		assert.equal(branches[3].ink, 'white', JSON.stringify(own));
	}
});

// 枝の線と、Gitグラフの点。どちらも、名前の箱と同じ色で描かれる
const LINES =
	/<path [^>]*class="(?:arrow|edge) [^>]*>|<circle class="commit commit\d+"[^>]*>/g;
const strokes = (svg: string) =>
	(svg.match(LINES) ?? []).map((tag) => attribute(tag, 'stroke') ?? '');
const ratio = (color: string) =>
	contrast(readRgb(color), readRgb(MONO_DARK.background));
const own = (config: object, code: string) =>
	`%%{init: ${JSON.stringify(config)}}%%\n${code}`;

test('暗い配色では、Gitグラフとマインドマップの見えない線だけを、見える色で描く（#1036）', async () => {
	const rest = (svg: string) =>
		svg.replace(LINES, '').replace(/mermaid-render-color-\d+/g, '');
	const git = `${GIT_CODE}
 commit type: HIGHLIGHT
 commit type: REVERSE tag: "v1"
 commit id: "pick"
 checkout main
 merge b0
 cherry-pick id: "pick"`;
	for (const [code, count] of [
		[git, 25],
		[MINDMAP_CODE, 12],
	] as const) {
		for (const [config, theme, colors] of [
			// 文字の色は、画面の配色のときだけ替えている番号のもの
			[
				{
					theme: 'dark',
					themeVariables: {
						gitBranchLabel0: 'black',
						gitBranchLabel2: 'black',
						gitBranchLabel3: 'white',
						gitBranchLabel4: 'white',
						gitBranchLabel6: 'black',
						gitBranchLabel7: 'black',
						cScaleLabel7: 'white',
						cScaleLabel11: 'white',
					},
				},
				'dark',
			],
			[
				{
					theme: 'base',
					themeVariables: { ...MONO_DARK, cScaleLabel8: 'black' },
				},
				'base',
				MONO_DARK,
			],
		] as const) {
			// 図の中で色を指定した図は、Mermaid が選んだ線の色のまま
			const original = await drawIn(own(config, code), theme, colors);
			const before = strokes(original);
			assert.equal(before.length, count);
			assert.ok(before.some((color) => ratio(color) < 1.6));

			const drawn = await drawIn(code, theme, colors);
			const after = strokes(drawn);
			assert.deepEqual(
				after.filter((color) => ratio(color) < 3),
				[],
				theme,
			);
			// もともと見える線の色と、線のほか（箱・文字・印）は変わらない
			for (const [i, color] of before.entries()) {
				if (ratio(color) >= 3) assert.equal(after[i], color);
			}
			assert.equal(rest(drawn), rest(original));
		}
		// 明るい配色の線は、色が薄くても、そのまま
		for (const theme of ['default', 'forest'] as const) {
			assert.deepEqual(
				strokes(await drawIn(code, theme)),
				strokes(await drawIn(own({ theme }, code), theme)),
			);
		}
	}
	const painted = strokes(
		await drawIn(own({ themeVariables: { git1: '#1a1a1a' } }, git), 'dark'),
	);
	assert.ok(painted.includes('#1a1a1a') && painted.includes('#65007b'));
});

test('図の中に暗いテーマの名前だけを書いた図も、Gitグラフとマインドマップの線を見える色で描く（#1036）', async () => {
	for (const [code, section, count] of [
		[GIT_CODE, 'gitGraph', 15],
		[MINDMAP_CODE, 'mindmap', 12],
	] as const) {
		const screen = strokes(await drawIn(code, 'dark'));
		for (const theme of [
			'dark',
			'classic-dark',
			'neo-dark',
			'redux-dark',
			'redux-dark-color',
		]) {
			for (const config of [
				{ theme },
				{ [section]: { theme } },
				{ theme, themeVariables: { fontSize: '18px' } },
			]) {
				const lines = strokes(await drawIn(own(config, code), 'default'));
				const name = JSON.stringify(config);
				assert.equal(lines.length, count, name);
				assert.deepEqual(
					lines.filter((color) => ratio(color) < 3),
					[],
					name,
				);
				// 画面で「ダーク」を選んだときと同じ色
				if (/^(?:classic-)?dark$/.test(theme)) {
					assert.deepEqual(lines, screen, name);
				}
			}
		}
	}
});

test('ガントチャートの右端の節目の名前が、ひし形に重ならない（#1031）', async () => {
	const names = [
		'公開',
		'最終公開',
		'一般公開の開始',
		'一般公開とサポートの開始',
	];
	// 名前が左と右のどちらに出るかの境目を、日付をずらして通る
	const milestones = names.flatMap((name, n) =>
		numbers(30).map(
			(day) =>
				` ${name} :milestone, crit, m${n}-${day}, 2026-04-${String(day + 1).padStart(2, '0')}, 0d`,
		),
	);
	const svg = await drawIn(
		`gantt\n dateFormat YYYY-MM-DD\n section S\n 全体 :t, 2026-01-01, 2026-04-30\n${milestones.join('\n')}`,
		'dark',
	);
	const sides = { Left: 0, Right: 0 };
	for (const [tag, side] of svg.matchAll(
		/<text class="taskTextOutside(Left|Right) [^>]*>/g,
	)) {
		const id = attribute(tag, 'data-id');
		const bar = svg.match(new RegExp(`<rect [^>]*data-id="${id}"[^>]*>`))?.[0];
		assert.ok(bar);
		const left = Number(attribute(bar, 'x'));
		const right = left + Number(attribute(bar, 'width'));
		const x = Number(attribute(tag, 'x'));
		sides[side as 'Left' | 'Right']++;
		if (side === 'Left') assert.ok(x < left, `${id}: ${x} < ${left}`);
		else assert.ok(x > right, `${id}: ${x} > ${right}`);
	}
	assert.ok(sides.Left > 10 && sides.Right > 10, JSON.stringify(sides));
});

test('知らないテーマ名を書いた図は、v12 までと同じく「標準」の配色で描く（#990・#1001）', async () => {
	const draw = async (theme: string) => {
		const { svg, ownBackground } = await renderMermaidSvg(
			`%%{init: {"theme": "${theme}"}}%%\nflowchart TD\n subgraph G\n A --> B\n end`,
			'unknown',
			'dark',
		);
		return [svg.replace(/mermaid-render-unknown-\d+/g, ''), ownBackground];
	};
	const standard = await draw('default');
	// auto は v13 だけの名前。constructor は、名前の表を引くときに、表にない値が見つかる名前
	for (const theme of ['dark-mode', 'Dark', 'null', 'auto', 'constructor']) {
		assert.deepEqual(await draw(theme), standard, theme);
	}
	for (const theme of ['dark', 'forest', 'neutral', 'base', 'neo', 'redux']) {
		assert.notDeepEqual(await draw(theme), standard, theme);
	}
});

test('線は曲線で描き、マインドマップの枝は中心の下に並べる（#1001）', async () => {
	const { svg: flowchart } = await renderMermaidSvg(
		'flowchart TD\n A --> B & C',
		'layout',
	);
	const lines = [...flowchart.matchAll(/<path d="([^"]*)" fill="none"/g)];
	assert.equal(lines.length, 2);
	for (const [, line] of lines) assert.match(line, /^M[\d.,]+C/);

	const { svg: mindmap } = await renderMermaidSvg(
		'mindmap\n root((計画))\n  準備\n  実行\n  確認',
		'layout',
	);
	const [root, ...branches] = [
		...mindmap.matchAll(/<text [^>]* y="([\d.]+)"/g),
	].map(([, y]) => Number(y));
	assert.equal(branches.length, 3);
	assert.equal(new Set(branches).size, 1);
	assert.ok(branches[0] > root);
});

test('ER図の線の端に付く印が、直角に曲がる線から離れない（#1001）', async () => {
	const { svg } = await renderMermaidSvg(
		SAMPLE_MERMAID_CODES.erDiagram.code,
		'er',
	);
	const lines = [...svg.matchAll(/relationshipLine[^>]*><path d="([^"]*)"/g)];
	assert.equal(lines.length, 3);
	for (const [, line] of lines) {
		// 最後に曲がってから、箱に届くまで
		const [turn, end] = [...line.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].slice(-2);
		const length = Math.hypot(
			Number(end[1]) - Number(turn[1]),
			Number(end[2]) - Number(turn[2]),
		);
		// 「1つ以上」の縦棒は、箱から 24 の所に付く
		assert.ok(length >= 24, `${length} ${line}`);
	}
});

test('描いた図に、読み上げに使う名前を付ける（#1001）', async () => {
	const root = async (code: string) =>
		(await renderMermaidSvg(code, 'name')).svg.match(/^<svg [^>]*>/)?.[0] ?? '';
	const plain = await root('flowchart TD\n A --> B');
	// 画像（img）とみなされると、中の文字とリンクが読み上げに出ない
	assert.match(plain, / role="graphics-document document"/);
	assert.match(plain, / aria-label="Mermaidの図"/);
	// 図の中で名前を付けた図は、その名前のまま
	const named = await root('flowchart TD\n accTitle: 受付の流れ\n A --> B');
	assert.match(named, / role="graphics-document document"/);
	assert.match(named, / aria-labelledby="[^"]+"/);
	assert.doesNotMatch(named, / aria-label=/);
});

test('ガントチャートだけを、ページの幅で組む（#1001）', async (t) => {
	const widthOf = async (code: string) => {
		const { svg } = await renderMermaidSvg(code, 'width');
		return Number(svg.match(/ viewBox="0 0 (\S+)/)?.[1]);
	};
	const gantt = SAMPLE_MERMAID_CODES.gantt.code;
	const wideFlow = `flowchart LR\n ${[...'ABCDEFGHIJ'].join(' --> ')}`;
	const flowWidth = await widthOf(wideFlow);
	assert.ok(flowWidth > 390);

	t.after(() => Reflect.deleteProperty(globalThis, 'document'));
	for (const clientWidth of [390, 1600]) {
		Object.defineProperty(globalThis, 'document', {
			configurable: true,
			value: { body: { clientWidth } },
		});
		assert.equal(await widthOf(gantt), clientWidth);
		// 図の中で幅を指定した図は、その幅のまま
		assert.equal(
			await widthOf(`---\nconfig:\n  gantt:\n    useWidth: 800\n---\n${gantt}`),
			800,
		);
		// 幅を渡すと、横に長いフローチャートは縦に組み替わる
		assert.equal(await widthOf(wideFlow), flowWidth);
	}
});

test('C4 の図は、画面の幅に入る数だけ箱を横に並べる（#1001）', async (t) => {
	const code = `C4Context\n${['A', 'B', 'C', 'D', 'E'].map((name) => ` System(${name}, "${name}")`).join('\n')}`;
	const widthOf = async (source: string) => {
		const { svg } = await renderMermaidSvg(source, 'c4');
		return Number(svg.match(/ viewBox="0 0 (\S+)/)?.[1]);
	};
	const fourInRow = await widthOf(code);

	t.after(() => Reflect.deleteProperty(globalThis, 'screen'));
	const widthOn = (availWidth: number, source = code) => {
		Object.defineProperty(globalThis, 'screen', {
			configurable: true,
			value: { availWidth },
		});
		return widthOf(source);
	};
	assert.ok((await widthOn(390)) <= 390);
	assert.ok((await widthOn(768)) <= 768);
	// 広い画面でも、4つまで
	assert.equal(await widthOn(1920), fourInRow);
	// 図の中で数を指定した図は、その数のまま
	const twoInRow = ' UpdateLayoutConfig($c4ShapeInRow="2")';
	assert.equal(
		await widthOn(390, `${code}\n${twoInRow}`),
		await widthOn(1920, `${code}\n${twoInRow}`),
	);
	const config = '---\nconfig:\n  c4:\n    c4ShapeInRow: 3\n---\n';
	assert.equal(
		await widthOn(390, config + code),
		await widthOn(1920, config + code),
	);
});

test('ブロック図の円柱の文字が、ふたの線に重ならない（#1001）', async () => {
	const { svg } = await renderMermaidSvg(
		// 円柱は、列のいちばん長い名前の幅まで広がり、ふたも深くなる
		'block-beta\n columns 1\n a["認証サービス"]\n db[("会員DB")]',
		'block',
	);
	// ふたの手前の線は、左右の端の高さから、楕円の縦の半径だけ下がる
	const lid = svg.match(/ d="M\S+?,(\S+?)A\S+?,(\S+) 0 0,0 /);
	const baseline = svg.match(/ y="(\S+)" text-anchor="middle">会員/);
	assert.ok(lid && baseline);
	const fontSize = 16;
	assert.ok(Number(baseline[1]) - fontSize >= Number(lid[1]) + Number(lid[2]));
});

test('「フォレスト」のパケット図の箱は、緑で塗る（#1001）', async () => {
	const { svg } = await renderMermaidSvg(
		'packet-beta\n 0-15: "送信元"',
		'packet',
		'forest',
	);
	assert.match(svg, /class="packetBlock"[^>]* fill="#cde498"/);
});

test('同じ図は、何度描いても同じ絵になる（#1001）', async () => {
	for (const code of [
		'flowchart TD\n A(受付) --> B([確認])',
		'cynefin-beta\n complex\n  "調べる"\n clear\n  "手順どおり"',
	]) {
		const [first, second] = await Promise.all(
			['first', 'second'].map(async (containerId) => {
				const { svg } = await renderMermaidSvg(code, containerId);
				// id は描くたびに変わる
				const id = svg.match(/ id="([^"]+)"/)?.[1];
				assert.ok(id);
				return svg.replaceAll(id, '');
			}),
		);
		assert.equal(first === second, true, code);
	}
});

test('同時に描いても、設定が混ざらない', async () => {
	const draw = (theme: 'default' | 'dark', code: string) =>
		renderMermaidSvg(code, 'parallel', theme).then(({ svg }) =>
			// 描いた時刻が入る id を除いて比べる
			svg.replace(/mermaid-render-parallel-\d+/g, ''),
		);
	const light = 'flowchart TD\n A --> B';
	const dark = 'sequenceDiagram\n A->>B: x';
	const alone = [await draw('default', light), await draw('dark', dark)];
	assert.deepEqual(
		await Promise.all([draw('default', light), draw('dark', dark)]),
		alone,
	);
});

test('imgとiconの外部URLは図の中身と文字列検査の両方で拒否する', async () => {
	const { default: mermaid } = await import('mermaid');
	for (const key of ['img', 'icon']) {
		for (const url of [
			'https://example.com/pixel',
			'//example.com/pixel',
			'/pixel',
			'./pixel',
			'pixel.png',
			'https:pixel',
			'data:image/svg+xml,test',
		]) {
			const code = `flowchart TD\n A@{ ${key}: "${url}" }`;
			await assert.rejects(assertMermaidNoExternalImages(code), /外部リソース/);
			const { diagramType, parse } = await mermaid.prepare(code);
			assert.throws(
				() => assertMermaidModelNoExternalImages(diagramType, parse.model),
				/外部リソース/,
			);
		}
	}
});

for (const source of [
	'https://example.com/pixel?customer=DEMO',
	'//example.com/pixel?customer=DEMO',
	'/pixel?customer=DEMO',
]) {
	test(`renderMermaidSvg: 画像構文をDOM描画前に拒否する (${source})`, async () => {
		await assert.rejects(
			renderMermaidSvg(
				`flowchart TD\n A@{ img: "${source}", label: "x", h: 20 }`,
				'privacy-test',
			),
			/外部リソース/,
		);
	});
}

for (const [name, code] of [
	[
		'行途中の %% の後にある画像',
		'flowchart TD\n A[100%%] --- B@{ img: "https://example.com/p", h: 20 }',
	],
	[
		'前行の閉じていない引用符の後にある画像',
		'flowchart TD\n accTitle: x"\n A@{ img: https://example.com/p }\n B["y"]',
	],
]) {
	test(`F1回帰: ${name}を拒否する`, async () => {
		await assert.rejects(assertMermaidNoExternalImages(code), /外部リソース/);
		// 自動修復を挟まない描画経路でも、MermaidのDOM処理より先に拒否する。
		await assert.rejects(renderMermaidSvg(code, 'f1-test'), /外部リソース/);
	});
}

for (const [name, code] of [
	[
		'単独CRでコメント行の後に現れる画像',
		'flowchart TD\n %% c\r A@{ img: "https://example.com/p" }',
	],
	[
		'タグ属性の引用符変換で現れる画像',
		'flowchart TD\n A@{ label: \'x <a b=", img: /pixel, z: "> \' }',
	],
	[
		'正規化後はラベルに隠れる生コードの画像',
		'flowchart TD\n A@{ label: "x <a b=", img: /pixel, z: "> " }',
	],
]) {
	test(`F6回帰: 事前検査で${name}を拒否する`, async () => {
		await assert.rejects(assertMermaidNoExternalImages(code), /外部リソース/);
	});
	test(`F6回帰: 描画経路で${name}をDOM処理前に拒否する`, async () => {
		await assert.rejects(renderMermaidSvg(code, 'f6-test'), /外部リソース/);
	});
}

test('F6回帰: 画像のない各図種のメタデータとCRLFコメントを許可する', async () => {
	for (const code of [
		"kanban\n todo[未着手]\n  task[作業]@{ ticket: MC-2037, assigned: 'knsv' }",
		'sequenceDiagram\n participant A@{ "type": "boundary" }\n A->>B: 問い合わせ',
		'flowchart TD\n A e1@--> B\n e1@{ animate: true }',
		'flowchart TD\r\n %% A@{ img: /pixel }\r\n A --> B',
		'flowchart TD\n A@{ shape: rect, label: "通常ノード" } --> B',
	]) {
		await assert.doesNotReject(assertMermaidNoExternalImages(code));
	}
});

test('画像キーの引用・エスケープ・複数行でも描画前に拒否する', async () => {
	for (const code of [
		'flowchart TD\n A@{ "img": "https://example.com/pixel" }',
		"flowchart TD\n A@{ 'img': '//example.com/pixel' }",
		'flowchart TD\n A@{ "\\x69mg": "https://example.com/pixel" }',
		'flowchart TD\n A@{ "\\u0069mg": "https://example.com/pixel" }',
		'flowchart TD\n A@{ "\\U00000069mg": "https://example.com/pixel" }',
		'flowchart TD\n A@{\n img: /pixel\n label: x\n }',
		'flowchart TD\n A@{ label: "}", img: /pixel }',
		'flowchart TD\n A@{ label: "行1\n行2", img: /pixel }',
		'flowchart TD\n A@{ shape: rect }\n B@{ img: /pixel }',
	]) {
		await assert.rejects(assertMermaidNoExternalImages(code), /外部リソース/);
		await assert.rejects(
			renderMermaidSvg(code, 'quoted-image'),
			/外部リソース/,
		);
	}
});

test('引用ラベル・説明文内でも画像構文を拒否する', async () => {
	for (const code of [
		'flowchart TD\n A["記法 @{img: /pixel} の説明"] --> B',
		'flowchart TD\n accTitle: "@{ \'img\': /pixel }"',
		'flowchart TD\n accDescr { @{ "\\x69mg": /pixel } }',
		'flowchart TD\n %%{init: {"note": "@{img: /pixel}"}}%%',
		'flowchart TD\r\n accTitle: x"\r\n A@{ img: /pixel }\r\n B["y"]',
		'flowchart TD\n A[100%%] --- B@{ "\\u0069mg": /pixel }',
	]) {
		await assert.rejects(assertMermaidNoExternalImages(code), /外部リソース/);
		await assert.rejects(renderMermaidSvg(code, 'label-image'), /外部リソース/);
	}
});

test('サンプル図・画像のない拡張ノード・ラベル内のURLを許可する', async () => {
	for (const code of [
		...Object.values(SAMPLE_MERMAID_CODES).map((sample) => sample.code),
		'',
		'flowchart TD\n A@{ shape: rect, label: "通常ノード" } --> B',
		'flowchart TD\n A@{ shape: rect, label: "行1\n行2" } --> B',
		'flowchart TD\n A@{ shape: rect, label: "閉じ括弧 } とURL https://example.com/p" }',
		'flowchart TD\n A@{\n shape: rect\n label: "通常ノード"\n } --> B',
		'flowchart TD\n A@{ label: "img" } --> B@{ shape: circle }',
		'flowchart TD\n A[100%%] --- B@{ shape: rect }',
		'flowchart TD\n A["https://example.com/pixel"] --> B',
		'flowchart TD\n %% A@{img: /pixel}\n A --> B',
		'flowchart TD\r\n\t%% A@{img: /pixel}\r\n A --> B',
		'flowchart TD\n\n  \n \t%% A@{img: /pixel}\n A@{ shape: rect }',
		'flowchart TD\n A --> B\n %% A@{ img: /pixel }',
		'flowchart TD\n %%{init: {"theme": "base"}}%%\n A --> B',
	]) {
		await assert.doesNotReject(assertMermaidNoExternalImages(code));
	}
});

test('拡張ノードの不正なYAML・未閉鎖・入れ子を安全側に拒否する', async () => {
	for (const code of [
		'flowchart TD\n A@{ label: [ }',
		'flowchart TD\n A@{ img: /pixel',
		'flowchart TD\n A@{ label: "未閉鎖 }',
		'flowchart TD\n A@{ label: "@{ img: /pixel }" }',
		'flowchart TD\n A@{ label: "未閉鎖\n B@{ img: /pixel }',
	]) {
		await assert.rejects(
			assertMermaidNoExternalImages(code),
			/拡張ノードの構文/,
		);
	}
});

test('F2回帰: 未閉鎖の拡張ノードを含む100000文字を短時間で拒否する', async (t) => {
	for (const code of ['@{'.repeat(50_000), `@{${'x'.repeat(99_998)}`]) {
		assert.equal(code.length, 100_000);
		const start = performance.now();
		await assert.rejects(
			assertMermaidNoExternalImages(code),
			/拡張ノードの構文/,
		);
		const elapsed = performance.now() - start;
		t.diagnostic(`100000文字の未閉鎖入力: ${elapsed.toFixed(2)}ms`);
		assert.ok(elapsed < 1000, `検査に${elapsed.toFixed(2)}msかかった`);
	}
});

test('コメントのない大量の空行も線形走査で処理する', async (t) => {
	for (const newline of ['\n', '\r', '\u2028', '\u2029']) {
		const code = ` ${newline}`.repeat(50_000);
		const start = performance.now();
		await assert.doesNotReject(assertMermaidNoExternalImages(code));
		const elapsed = performance.now() - start;
		t.diagnostic(`100000文字の空行: ${elapsed.toFixed(2)}ms`);
		assert.ok(elapsed < 1000, `検査に${elapsed.toFixed(2)}msかかった`);
	}
});

test('CSSの外部のファイルへの参照だけを取り除く（#979）', () => {
	for (const [css, expected] of [
		['fill:url(https://example.com/a.svg#p) red', 'fill:none red'],
		['background:URL( "//example.com/a.png" ) red', 'background:none red'],
		["background:url('a.png'),url(#g)", 'background:none,url(#g)'],
		['background:url(a.png),url(b.png)', 'background:none,none'],
		// エスケープで書いた url(。エスケープした引用符は、文字列の始まりにならない
		['background:\\75 rl(https://example.com/a.png)', 'background:none'],
		['background:u\\72l(\\22 #a) red', 'background:none red'],
		// 閉じないまま終わっても、ブラウザは読み込む
		['background:url(https://example.com/a.png', 'background:none'],
		['background:url("https://example.com/a.png', 'background:none'],
		['background:\\75\r\nrl( https://example.com/a.png )', 'background:none'],
		// 文字列だけで参照できる書き方
		['background:image-set("a.png" 1x) red', 'background:none red'],
		['background:-webkit-image-set(url(a.png) 1x)', 'background:none'],
		// 参照のほかは、エスケープも元のまま残す
		[
			'content:"\\"注\\"\\A 上";background:url(a.png)',
			'content:"\\"注\\"\\A 上";background:none',
		],
		// 保存するときに消える制御文字が途中にあっても、消えた後の形で探す
		['background:u\u0001rl(https://example.com/a.png)', 'background:none'],
		['background:\\7\uffff5rl(https://example.com/a.png)', 'background:none'],
		// U+10023 と U+FFFFFF（範囲外）を、# と読み違えない
		['background:url(\\10023 a.png)', 'background:none'],
		['background:url(\\ffffff a.png)', 'background:none'],
		// 途中に空白やかっこがある url( は、そのままならブラウザも読まない。
		// 中の image-set( だけを外すと読める形に戻るので、まるごと外す
		['background:url(a.pngimage-set(x', 'background:none'],
		['fill:url(https !important;stroke:red', 'fill:none'],
		// 埋め込んだSVGの一部分（#…）。Firefox は、その中に書かれた外部のファイルも読み込む
		[
			'filter:url("data:image/svg+xml,%3Csvg xmlns=\'x\'/%3E#f") red',
			'filter:none red',
		],
		[`mask:url( 'data:image/svg+xml,(")\\23 m' )`, 'mask:none'],
		['fill:url(data:image/svg+xml;base64,AAAA#p', 'fill:none'],
		// 参照の中に別の参照がある書き方。中だけを外すと、残りがつながって別の参照になる
		['filter:url("data:,url(x" ) #f")', 'filter:none #f")'],
		[`/*url("data:*/fill:url('a.svg')/*")*/`, '/*none*/'],
		// 外部のCSSを読み込む規則は、名前を替えて、ブラウザが無視する規則にする
		["@layer a;@import 'a.css';", "@layer a;@none 'a.css';"],
		['@IMPORT url(a.css) print;', '@none none print;'],
		['@\\69mport "a.css"', '@none "a.css"'],
		[`/*url("data:*/@import 'a.css';/*")*/`, '/*none*/'],
	]) {
		assert.equal(removeExternalCssUrls(css), expected);
	}
	for (const css of [
		'fill:url(#grad)',
		"marker-end:url( '#arrow' )",
		'background:url("data:image/png;base64,AAAA")',
		'background:url("data:image/png;base64,AA\\\nAA")',
		// 埋め込んだSVG画像の中の参照
		'background:url("data:image/svg+xml,%3Csvg%3E%3Crect fill=%22url(%23g)%22/%3E%3C/svg%3E")',
		"content:'\\201C url'",
		'',
	]) {
		assert.equal(removeExternalCssUrls(css), css);
	}
});
