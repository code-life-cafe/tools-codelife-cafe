import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import sharp from 'sharp';
import { expect, test } from './fixtures/base.ts';

// Mermaid・グラフ・ワードクラウドの画像保存（共通処理 src/lib/svg-export.ts、#880 候補2）。
// ボタンを押して保存したファイルの中身で確かめる。

async function save(page: Page, button: string) {
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: button }).click();
	return readFile(await (await download).path());
}

async function savePng(page: Page, button: string) {
	const { data, info } = await sharp(await save(page, button))
		.ensureAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });
	return { width: info.width, height: info.height, rgba: data };
}

/** 保存した SVG を、ファイルとして開いたときと同じく XML として読む */
async function saveAndOpenSvg(page: Page, button: string) {
	const svg = (await save(page, button)).toString('utf-8');
	return page.evaluate((text) => {
		const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
		return {
			broken: doc.querySelector('parsererror') !== null,
			text: doc.documentElement.textContent,
		};
	}, svg);
}

const mermaidPreview = (page: Page) =>
	page.locator('[aria-label^="Mermaidダイアグラムのプレビュー"]');

/** プレビューの枠の背景色（RGBA） */
const previewColor = (page: Page) =>
	mermaidPreview(page).evaluate((el) => {
		const ctx = document.createElement('canvas').getContext('2d');
		if (!ctx) throw new Error('Canvasを作成できません');
		ctx.fillStyle = getComputedStyle(el).backgroundColor;
		ctx.fillRect(0, 0, 1, 1);
		return [...ctx.getImageData(0, 0, 1, 1).data];
	});

async function selectMermaidTheme(page: Page, name: string) {
	await page.getByRole('combobox', { name: 'テーマ' }).click();
	await page.getByRole('option', { name, exact: true }).click();
}

/** 背景色が透けない2色の、WCAG のコントラスト比 */
function contrast(a: Iterable<number>, b: Iterable<number>) {
	const luminance = (color: Iterable<number>) => {
		const [red, green, blue] = Array.from(color, (value) => {
			const c = value / 255;
			return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
	};
	const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
	return (light + 0.05) / (dark + 0.05);
}

type Png = Awaited<ReturnType<typeof savePng>>;

/** 図の中の文字と、その後ろの色とのコントラスト比（画面の文字色と、保存した PNG の画素） */
async function measureText(text: Locator, png: Png) {
	const { color, area } = await text.evaluate((el) => {
		const box = el.getBoundingClientRect();
		const whole = el.closest('svg')?.getBoundingClientRect();
		if (!whole) throw new Error('図がありません');
		const style = getComputedStyle(el);
		const color = el instanceof SVGElement ? style.fill : style.color;
		return {
			color: color.match(/\d+/g)?.map(Number) ?? [],
			// 図全体に対する割合
			area: {
				left: (box.left - whole.left) / whole.width,
				right: (box.right - whole.left) / whole.width,
				top: (box.top - whole.top) / whole.height,
				bottom: (box.bottom - whole.top) / whole.height,
			},
		};
	});
	const pixel = (x: number, y: number) => {
		const start = (y * png.width + x) * 4;
		return png.rgba.subarray(start, start + 3);
	};
	const [left, right] = [area.left, area.right].map((r) =>
		Math.round(r * png.width),
	);
	const [top, bottom] = [area.top, area.bottom].map((r) =>
		Math.round(r * png.height),
	);
	const background = pixel(left, top);
	let strongest = 1;
	for (let y = top; y < bottom; y++) {
		for (let x = left; x < right; x++) {
			strongest = Math.max(strongest, contrast(pixel(x, y), background));
		}
	}
	return { screen: contrast(color, background), png: strongest };
}

async function drawMermaid(page: Page, code: string, label: string) {
	await page.locator('textarea').fill(code);
	const svg = mermaidPreview(page).locator('svg');
	await expect(svg).toContainText(label, { timeout: 15_000 });
	return svg;
}

async function drawChart(page: Page, csv: string) {
	await page.getByRole('textbox').first().fill(csv);
	await page.getByRole('button', { name: 'パースして編集へ' }).click();
	await page.getByRole('tab', { name: /グラフ/ }).click();
	const svg = page.getByRole('tabpanel').locator('svg[viewBox]:has(text)');
	await expect(svg).toBeVisible();
	return svg;
}

async function drawWordCloud(page: Page, text: string, word: string) {
	await page.getByLabel('解析対象テキスト').fill(text);
	const svg = page.getByTestId('wordcloud-canvas').locator('svg');
	await expect(svg).toContainText(word);
	return svg;
}

test('Mermaid: 文字入りの図を、拡大率や表示タブに関係なく図の2倍の大きさでPNG保存できる', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	const svg = await drawMermaid(
		page,
		'flowchart LR\n A[RED]\n style A fill:#fff,stroke:#fff,color:#f00',
		'RED',
	);
	const viewBox = (await svg.getAttribute('viewBox'))?.split(' ').map(Number);
	const size = {
		width: Math.round((viewBox?.[2] ?? 0) * 2),
		height: Math.round((viewBox?.[3] ?? 0) * 2),
	};

	// スマホ幅では、プレビューを隠している「コード入力」タブのまま保存する
	const png = await savePng(page, 'PNG保存');
	expect(png).toMatchObject(size);
	const redPixels = png.rgba.filter(
		(_, i, rgba) =>
			i % 4 === 0 && rgba[i] > 200 && rgba[i + 1] < 80 && rgba[i + 2] < 80,
	);
	expect(redPixels.length).toBeGreaterThan(50);

	const previewTab = page.getByRole('tab', { name: 'プレビュー' });
	if (await previewTab.isVisible()) await previewTab.click();
	await page.getByTitle('拡大').click();
	expect(await savePng(page, 'PNG保存')).toMatchObject(size);
});

test('Mermaid: 画像の上限を超える大きな図は、収まる大きさに縮めてPNG保存する', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	const names = Array.from({ length: 50 }, (_, i) => ` participant P${i}`);
	const svg = await drawMermaid(
		page,
		`sequenceDiagram\n${names.join('\n')}\n P0->>P49: LAST`,
		'LAST',
	);
	const viewBox = (await svg.getAttribute('viewBox'))?.split(' ').map(Number);
	const [width, height] = [viewBox?.[2] ?? 0, viewBox?.[3] ?? 0];
	expect(width * 2).toBeGreaterThan(16_384);
	expect(await savePng(page, 'PNG保存')).toMatchObject({
		width: 16_384,
		height: Math.round((height * 16_384) / width),
	});
});

test('Mermaid: 図の種類がinfoでも、図の2倍の大きさでPNG保存できる', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	const svg = await drawMermaid(page, 'info', 'v');
	await expect(svg).toHaveAttribute('viewBox', '0 0 400 100');
	expect(await savePng(page, 'PNG保存')).toMatchObject({
		width: 800,
		height: 200,
	});
});

test('Mermaid: PNGの背景は、プレビューと同じ色になる', async ({
	page,
	createToolPage,
}) => {
	await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
	await createToolPage('mermaid').goto();
	const pngCorner = async () => [
		...(await savePng(page, 'PNG保存')).rgba.subarray(0, 4),
	];

	await drawMermaid(page, 'flowchart LR\n A[DARK]', 'DARK');
	const dark = await previewColor(page);
	expect(dark[0]).toBeLessThan(50);
	expect(await pngCorner()).toEqual(dark);

	// 「標準」テーマのプレビューは、ダークモードでも白背景
	await page.getByRole('combobox', { name: 'テーマ' }).click();
	await page.getByRole('option', { name: '標準' }).click();
	await expect.poll(() => previewColor(page)).toEqual([255, 255, 255, 255]);
	expect(await pngCorner()).toEqual([255, 255, 255, 255]);
});

test('Mermaid: テーマやコードを変えた直後に保存しても、変更前の図は保存されない（#978）', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	await selectMermaidTheme(page, '標準');
	const svg = await drawMermaid(
		page,
		'sequenceDiagram\n A->>B: BEFORE',
		'BEFORE',
	);

	await selectMermaidTheme(page, 'ダーク');
	const quick = await savePng(page, 'PNG保存');
	// 「ダーク」で描き直した後の文字色
	await expect(svg.locator('.messageText')).toHaveCSS(
		'fill',
		'rgb(211, 211, 211)',
	);
	const redrawn = await savePng(page, 'PNG保存');
	expect(quick.rgba.equals(redrawn.rgba)).toBe(true);

	await page.locator('textarea').fill('sequenceDiagram\n A->>B: AFTER');
	expect((await saveAndOpenSvg(page, 'SVG保存')).text).toContain('AFTER');
});

const WHITE = [255, 255, 255, 255];
const NEAR_BLACK = [23, 23, 23, 255];

/** 図を描き、プレビューの枠と保存した PNG の背景の色、文字のコントラスト比を確かめる */
async function expectReadableOn(
	background: number[],
	page: Page,
	code: string,
	labels: string[],
) {
	const editorTab = page.getByRole('tab', { name: 'コード入力' });
	if (await editorTab.isVisible()) await editorTab.click();
	const svg = await drawMermaid(page, code, labels[0]);
	const previewTab = page.getByRole('tab', { name: 'プレビュー' });
	if (await previewTab.isVisible()) await previewTab.click();
	const png = await savePng(page, 'PNG保存');
	expect([...png.rgba.subarray(0, 4)]).toEqual(background);
	expect(await previewColor(page)).toEqual(background);
	for (const label of labels) {
		const text = svg.getByText(label, { exact: true });
		const ratio = await measureText(text, png);
		expect(ratio.screen, label).toBeGreaterThanOrEqual(4.5);
		expect(ratio.png, label).toBeGreaterThanOrEqual(4.5);
	}
}

// 棒の外に出るタスク名。左端の短い棒の名前は右に、右端の棒の名前は左に出て、その間は週末になる
const GANTT_NAMES = [
	['ACTIVE', 'active, '],
	['CRIT ACTIVE', 'crit, active, '],
	['LINK', ''],
	['LINK ACTIVE', 'active, '],
	['LINK DONE', 'done, '],
	['LINK CRIT', 'crit, '],
].map(([name, state], i) => ({
	right: `${name} RIGHT`,
	left: `${name} LEFT`,
	rightTask: ` ${name} RIGHT :${state}r${i}, 2026-01-02 23:00, 1h`,
	leftTask: ` ${name} LEFT :${state}l${i}, 2026-01-05 00:00, 1h`,
	ids: name.startsWith('LINK') ? [`r${i}`, `l${i}`] : [],
}));

for (const [theme, colorScheme, init] of [
	['ダーク', 'light', ''],
	['モノクロ（自動）', 'dark', ''],
	// 図の中でテーマを指定した図
	['標準', 'light', "%%{init: {'theme': 'dark'}}%%\n"],
	['標準', 'light', "%%{init: {'theme': 'neo-dark'}}%%\n"],
	['標準', 'light', "%%{init: {'theme': 'redux-dark-color'}}%%\n"],
] as const) {
	test(`Mermaid: 暗い背景でも、ガントチャートの棒の外に出たタスク名を、週末の帯の上でも読める（${theme}${init && `・図の中で ${init.split("'")[3]} を指定`}、#978・#987）`, async ({
		page,
		createToolPage,
	}) => {
		const gantt = (title: string, excludes = '') => `gantt
 title ${title}
 dateFormat YYYY-MM-DD HH:mm
 tickInterval 6month
${excludes} section BAR
 INSIDE :done, bar, 2026-01-02 00:00, 23h
 section RIGHT
${GANTT_NAMES.map(({ rightTask }) => rightTask).join('\n')}
 section LEFT
${GANTT_NAMES.map(({ leftTask }) => leftTask).join('\n')}
 click ${['bar', ...GANTT_NAMES.flatMap(({ ids }) => ids)].join(',')} href "https://example.com"`;
		const text = (name: string) =>
			mermaidPreview(page).getByText(name, { exact: true });
		await page.emulateMedia({ colorScheme });
		await createToolPage('mermaid').goto();
		await selectMermaidTheme(page, theme);

		for (const [title, excludes] of [
			['NO BAND', ''],
			['WEEKENDS', ' excludes weekends\n'],
		]) {
			await expectReadableOn(
				NEAR_BLACK,
				page,
				`${init}${gantt(title, excludes)}`,
				[title, 'INSIDE', ...GANTT_NAMES.flatMap((n) => [n.right, n.left])],
			);
			await expect(text('INSIDE')).toHaveClass(/\btaskText\b/);
			for (const { right, left } of GANTT_NAMES) {
				await expect(text(right)).toHaveClass(/\btaskTextOutsideRight\b/);
				await expect(text(left)).toHaveClass(/\btaskTextOutsideLeft\b/);
			}
		}
		// 帯は、背景と見分けられる色のまま
		const band = await mermaidPreview(page)
			.locator('.exclude-range')
			.evaluate((el) => getComputedStyle(el).fill.match(/\d+/g)?.map(Number));
		expect(contrast(band ?? [], NEAR_BLACK.slice(0, 3))).toBeGreaterThan(1.3);

		// 図の中でリンクの色を指定しても、Mermaid v13 は読み飛ばす。リンクのない名前と同じ色で読める
		const linked = ['LINK RIGHT', 'LINK ACTIVE LEFT', 'LINK CRIT LEFT'];
		await expectReadableOn(
			NEAR_BLACK,
			page,
			`${init}%%{init: {'themeVariables': {'taskTextClickableColor': '#80bfff'}}}%%\n${gantt('OWN COLOR')}`,
			['OWN COLOR', ...linked],
		);
		const fill = (name: string) =>
			text(name).evaluate((el) => getComputedStyle(el).fill);
		for (const name of linked) {
			expect(await fill(name)).toBe(await fill('ACTIVE RIGHT'));
		}
	});
}

// 棒の中に収まるタスク名。状態の組み合わせごとに、リンクのないものとあるもの
const GANTT_BARS = [
	['PLAIN', ''],
	['ACTIVE', 'active, '],
	['DONE', 'done, '],
	['CRIT', 'crit, '],
	['ACTIVE CRIT', 'active, crit, '],
	['DONE CRIT', 'done, crit, '],
].map(([name, state], i) => ({ name, link: `LINK ${name}`, state, i }));

for (const [theme, colorScheme, background] of [
	['標準', 'light', WHITE],
	['ダーク', 'light', NEAR_BLACK],
	['フォレスト', 'light', WHITE],
	['モノクロ（自動）', 'light', WHITE],
	['モノクロ（自動）', 'dark', NEAR_BLACK],
] as const) {
	test(`Mermaid: ガントチャートの棒の中のタスク名を、リンク付きでも読める（${theme}、サイトの表示 ${colorScheme}、#1001）`, async ({
		page,
		createToolPage,
	}) => {
		await page.emulateMedia({ colorScheme });
		await createToolPage('mermaid').goto();
		await selectMermaidTheme(page, theme);
		await expectReadableOn(
			background,
			page,
			`gantt
 title BARS
 dateFormat YYYY-MM-DD
 section S
${GANTT_BARS.map(({ name, link, state, i }) => ` ${name} :${state}t${i}, 2026-01-05, 20d\n ${link} :${state}l${i}, 2026-01-05, 20d`).join('\n')}
 click ${GANTT_BARS.map(({ i }) => `l${i}`).join(',')} href "https://example.com"`,
			['BARS', ...GANTT_BARS.flatMap(({ name, link }) => [name, link])],
		);
		for (const { link } of GANTT_BARS) {
			await expect(
				mermaidPreview(page).getByText(link, { exact: true }),
			).toHaveClass(/\btaskText\b/);
		}
	});
}

test('Mermaid: 図の中でガントチャートのリンクの色を指定しても、ほかの色は変わらない（#987）', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	const drawBarColor = async (title: string, variables: object) => {
		const init = `%%{init: ${JSON.stringify({ themeVariables: { primaryColor: '#ffcccc', ...variables } })}}%%`;
		const svg = await drawMermaid(
			page,
			`${init}\ngantt\n title ${title}\n dateFormat YYYY-MM-DD\n section A\n TASK :a, 2026-01-05, 3d`,
			title,
		);
		return svg
			.locator('rect.task')
			.evaluate((bar) => getComputedStyle(bar).fill);
	};
	const plain = await drawBarColor('PLAIN', {});
	expect(
		await drawBarColor('LINK COLOR', { taskTextClickableColor: '#c00000' }),
	).toBe(plain);
});

// 図の種類ごとの、箱の中の文字と、背景に直接載る文字
const LABELED_DIAGRAMS = [
	[
		'packet-beta\n title PACKET\n 0-15: "FIELD A"\n 16-31: "FIELD B"',
		['PACKET', '15', '16', 'FIELD A'],
	],
	[
		`C4Container
 title C4 TITLE
 System_Boundary(b, "BOUNDARY") {
  Person(u, "PERSON")
  Container(c, "CONTAINER", "TECH")
  ContainerDb(d, "DATABASE", "TECH")
  Component(p, "COMPONENT", "TECH")
 }
 System_Ext(e, "EXTERNAL")`,
		[
			'C4 TITLE',
			'BOUNDARY',
			'[SYSTEM]',
			'PERSON',
			'CONTAINER',
			'DATABASE',
			'COMPONENT',
			'EXTERNAL',
		],
	],
	[
		'treemap-beta\n"PARENT"\n  "CHILD"\n    "LEAF A": 60\n  "NEXT"\n    "LEAF B": 40',
		['PARENT', '100', 'CHILD', 'NEXT', 'LEAF A'],
	],
	[
		'timeline\n section FIRST\n  2015 : STARTED\n section SECOND\n  2019 : FUNDED',
		['FIRST', '2015', 'STARTED', 'SECOND', 'FUNDED'],
	],
	[
		'mindmap\n root((ROOT))\n  ONE\n  TWO\n  THREE\n  FOUR',
		['ROOT', 'ONE', 'TWO', 'THREE', 'FOUR'],
	],
	[
		'gitGraph\n commit\n branch develop\n commit\n branch feature\n commit\n branch hotfix\n commit',
		['main', 'develop', 'feature', 'hotfix'],
	],
	[
		'gantt\n title GANTT\n dateFormat YYYY-MM-DD\n section S\n 作業 :a, 2026-01-05, 30d\n 公開 :milestone, crit, m, after a, 0d',
		['GANTT', '公開'],
	],
] as const;

for (const [theme, colorScheme, background] of [
	['モノクロ（自動）', 'dark', NEAR_BLACK],
	['モノクロ（自動）', 'light', WHITE],
	['標準', 'light', WHITE],
	['フォレスト', 'light', WHITE],
	['ダーク', 'light', NEAR_BLACK],
] as const) {
	test(`Mermaid: パケット図・C4・ツリーマップ・年表・マインドマップ・Gitグラフの文字を読める（${theme}、サイトの表示 ${colorScheme}、#1031）`, async ({
		page,
		createToolPage,
	}) => {
		await page.emulateMedia({ colorScheme });
		await createToolPage('mermaid').goto();
		await selectMermaidTheme(page, theme);
		for (const [code, labels] of LABELED_DIAGRAMS) {
			await test.step(labels[0], () =>
				expectReadableOn(background, page, code, [...labels]),
			);
		}
	});
}

for (const colorScheme of ['light', 'dark'] as const) {
	test(`Mermaid: 図の先頭でテーマを指定した図は、その配色に合う背景に描かれ、文字を読める（サイトの表示 ${colorScheme}、#990）`, async ({
		page,
		createToolPage,
	}) => {
		await page.emulateMedia({ colorScheme });
		await createToolPage('mermaid').goto();
		for (const [theme, background] of [
			['dark', NEAR_BLACK],
			['forest', WHITE],
			// 知らない名前は、「標準」の配色で描かれる
			['dark-mode', WHITE],
		] as const) {
			const init = `%%{init: {'theme': '${theme}'}}%%`;
			await test.step(theme, async () => {
				await expectReadableOn(
					background,
					page,
					`${init}\nflowchart LR\n subgraph G[${theme} GROUP]\n A[NODE]\n end`,
					[`${theme} GROUP`, 'NODE'],
				);
				await expectReadableOn(
					background,
					page,
					`${init}\nsequenceDiagram\n A->>B: ${theme} MESSAGE\n loop CONDITION\n B->>A: REPLY\n end`,
					[`${theme} MESSAGE`, '[CONDITION]'],
				);
			});
		}
		await test.step('図の種類の欄に書いたテーマ', () =>
			expectReadableOn(
				NEAR_BLACK,
				page,
				`%%{init: {'flowchart': {'theme': 'dark'}}}%%\nflowchart LR\n subgraph G[SECTION GROUP]\n A[IN SECTION]\n end`,
				['SECTION GROUP', 'IN SECTION'],
			));
	});
}

test('Mermaid: 図の先頭で色を指定した図は、背景に直接載る文字と線が見える背景に描かれる（#990）', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	const blue = { primaryColor: '#1d4ed8', primaryTextColor: '#fff' };
	for (const [name, colors, body, background] of [
		// 箱の中の文字は白く、背景に載る文字や線は暗い
		[
			'DARK LINE',
			{ ...blue, lineColor: '#334155' },
			'flowchart LR\n A[DARK LINE] --> B',
			WHITE,
		],
		[
			'DARK MESSAGE',
			{ ...blue, signalColor: '#334155', signalTextColor: '#1f2937' },
			'sequenceDiagram\n A->>B: DARK MESSAGE',
			WHITE,
		],
		[
			'DARK LEGEND',
			{ ...blue, pieTitleTextColor: '#111', pieLegendTextColor: '#111' },
			'pie title TITLE\n "DARK LEGEND" : 1',
			WHITE,
		],
		// 矢印の番号は、背景ではなく、矢印の端の丸に載る
		[
			'NUMBERED',
			{},
			'sequenceDiagram\n autonumber\n A->>B: NUMBERED\n participant C',
			WHITE,
		],
		// どちらの背景でも見えるが、明るいほうが読みやすい
		[
			'GRAY TEXT',
			{
				primaryColor: '#f9f9f9',
				primaryTextColor: '#666',
				primaryBorderColor: '#ccc',
				lineColor: '#999',
			},
			'sequenceDiagram\n A->>B: GRAY TEXT',
			WHITE,
		],
		// 背景に載る文字も線もない
		[
			'TRANSPARENT',
			{ ...blue, background: 'transparent' },
			'flowchart LR\n A[TRANSPARENT]',
			WHITE,
		],
		// 背景に載る文字や線も明るい
		[
			'LIGHT LINE',
			{ ...blue, lineColor: '#cbd5e1' },
			'flowchart LR\n A[LIGHT LINE] --> B',
			NEAR_BLACK,
		],
		[
			'LIGHT MESSAGE',
			{ background: '#1e1e1e', signalColor: '#fff', signalTextColor: '#fff' },
			'sequenceDiagram\n A->>B: LIGHT MESSAGE',
			NEAR_BLACK,
		],
		[
			'MANY',
			{ ...blue, lineColor: '#64748b' },
			'classDiagram\n A "MANY" --> B',
			NEAR_BLACK,
		],
	] as const) {
		await test.step(name, () =>
			expectReadableOn(
				background,
				page,
				`%%{init: ${JSON.stringify({ theme: 'base', themeVariables: colors })}}%%\n${body}`,
				[name],
			),
		);
	}
});

/** 保存した SVG を、ブラウザ以外のソフト（librsvg）で開いたときの、四隅の色（RGBA） */
async function savedSvgCorners(page: Page) {
	const { data, info } = await sharp(await save(page, 'SVG保存'))
		.ensureAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });
	const pixel = (x: number, y: number) => {
		const start = (y * info.width + x) * 4;
		return [...data.subarray(start, start + 4)];
	};
	const [right, bottom] = [info.width - 1, info.height - 1];
	return [
		pixel(1, 1),
		pixel(right - 1, 1),
		pixel(1, bottom - 1),
		pixel(right - 1, bottom - 1),
	];
}

for (const [theme, colorScheme, init, background] of [
	['モノクロ（自動）', 'dark', '', NEAR_BLACK],
	['ダーク', 'light', '', NEAR_BLACK],
	// 図の中で暗い配色を指定した図
	['標準', 'light', "%%{init: {'theme': 'dark'}}%%\n", NEAR_BLACK],
	// 明るい図は、色のついた資料に貼れるよう、透明のまま
	['モノクロ（自動）', 'light', '', null],
	['標準', 'dark', '', null],
	['ダーク', 'dark', "%%{init: {'theme': 'forest'}}%%\n", null],
] as const) {
	test(`Mermaid: 保存したSVGの背景は、${background ? 'プレビューと同じ暗い色になる' : '透明のまま'}（${theme}${init && `・図の中で ${init.split("'")[3]} を指定`}、サイトの表示 ${colorScheme}、#1032）`, async ({
		page,
		createToolPage,
	}) => {
		await page.emulateMedia({ colorScheme });
		await createToolPage('mermaid').goto();
		await selectMermaidTheme(page, theme);
		// 図の範囲が 0 から始まるものと、負の位置から始まるもの
		for (const [name, code] of [
			['FLOW', 'flowchart LR\n A[FLOW] -->|LINE| B[END]'],
			['MESSAGE', 'sequenceDiagram\n A->>B: MESSAGE'],
			['main', 'gitGraph\n commit\n branch develop\n commit'],
		]) {
			const svg = await drawMermaid(page, `${init}${code}`, name);
			const drawn = await svg.evaluate((el) => el.outerHTML);
			const corners = await savedSvgCorners(page);
			if (background) {
				expect(await previewColor(page)).toEqual(background);
				expect(corners, name).toEqual(corners.map(() => background));
			} else {
				expect(
					corners.map(([, , , alpha]) => alpha),
					name,
				).toEqual(corners.map(() => 0));
			}
			// 画面の図は変わらない
			expect(await svg.evaluate((el) => el.outerHTML)).toBe(drawn);
		}
	});
}

test('Mermaid: 図の中に暗いテーマの名前だけを書いた図の線が、描かれる背景の上で見える。背景は、線を明るくしても変わらない（#1036）', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	const names = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN'];
	const init = "%%{init: {'theme': 'dark'}}%%\n";
	for (const [label, code, count, background] of [
		[
			'BRANCH',
			`gitGraph\n commit\n${['BRANCH', ...names].map((name) => ` branch ${name}\n commit`).join('\n')}`,
			7 + 9,
			NEAR_BLACK,
		],
		[
			'ROOT',
			`mindmap\n root((ROOT))\n${names.map((name) => `  ${name}`).join('\n')}`,
			7,
			NEAR_BLACK,
		],
		// 深い枝の細い線は、もとの色では、明るい背景のほうがよく見える
		[
			'DEEP',
			`mindmap\n root((DEEP))\n${names.map((name, i) => `${' '.repeat(i + 2)}${name}`).join('\n')}`,
			7,
			WHITE,
		],
	] as const) {
		await test.step(label, async () => {
			const svg = await drawMermaid(page, init + code, label);
			expect(await previewColor(page)).toEqual(background);
			const lines = await svg
				.locator('path.arrow, path.edge, circle.commit')
				.evaluateAll((elements) =>
					elements.map(
						(el) =>
							getComputedStyle(el).stroke.match(/\d+/g)?.map(Number) ?? [],
					),
				);
			expect(lines.length).toBeGreaterThanOrEqual(count);
			const ratios = lines.map((color) =>
				contrast(color, background.slice(0, 3)),
			);
			expect(Math.min(...ratios)).toBeGreaterThanOrEqual(3);
			// 明るい背景に描かれる図の線は、もとの濃い色のまま
			if (background === WHITE) expect(Math.min(...ratios)).toBeGreaterThan(15);
		});
	}
});

test('Mermaid: 保存したSVGを開いても、外部のファイルを読み込まない。リンク・矢印は残る（#979）', async ({
	page,
	context,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	await page.getByRole('switch', { name: '日本語・AI修復' }).uncheck();
	const url = (name: string) => `https://${name}.example.invalid/x.png`;
	const embedded = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><linearGradient id="g"/><rect fill="url(#g)"/></svg>')}`;
	const labels = [
		`<img src='${embedded}'>`,
		`<img src='${url('img-src')}' srcset='${url('img-srcset')} 2x'>`,
		`<video poster='${url('video-poster')}'></video>`,
		`<table background='${url('table')}'><tr><td>表</td></tr></table>`,
		`<svg width='9' height='9'><image href='${url('svg-image')}' width='9' height='9'/></svg>`,
		`<span style='background:url(${url('style')})'>装飾</span>`,
		`<span style='background:\\75rl(${url('style-escape')})'>装飾</span>`,
		`<span style='background:image-set(#quot;${url('style-string')}#quot; 1x)'>装飾</span>`,
		// 保存するときに消える、見えない制御文字をはさんだ書き方
		`<span style='background:u\u0001rl(${url('style-control')})'>装飾</span>`,
		// 中身が画面には出ず、ファイルにだけ書き出される書き方
		`表示<template xmlns='http://www.w3.org/2000/svg'><svg><image href='${url('template')}' width='9' height='9'/></svg></template>`,
		// 埋め込みでも、中に書かれた外部のファイルをブラウザによって読み込む書き方（SVGの一部分と、動画の再生リスト）
		`<span style='filter:url(#quot;${embedded}#embedded-part#quot;)'>装飾</span>`,
		`<video src='data:video/mp4;base64,AAAA'></video>`,
	];
	// 外部のCSSを読み込む規則。Mermaid はそのままの @import を取り除くが、最後に ; と @ へ戻す文字の並びは見逃す
	const hiddenImport = `;@layer aﬂ°°59¶ßﬂ°°64¶ßimport '${url('font-family')}';.z{color:red/*}*/`;
	await drawMermaid(
		page,
		`---
config:
  fontFamily: ${JSON.stringify(hiddenImport)}
  themeCSS: '.edgeLabel { background: url("${url('theme-css')}") }'
---
flowchart TD
${labels.map((label, i) => ` N${i}["${label}"] -->|次へ| END[完了]`).join('\n')}
 click END href "https://link.example.invalid/"`,
		'完了',
	);
	const svg = await save(page, 'SVG保存');

	const viewer = await context.newPage();
	const requests: string[] = [];
	viewer.on('request', (request) => requests.push(request.url()));
	await viewer.route('**/*', (route) =>
		route.request().url().endsWith('/saved.svg')
			? route.fulfill({ contentType: 'image/svg+xml', body: svg })
			: route.abort(),
	);
	await viewer.goto('/saved.svg', { waitUntil: 'networkidle' });
	expect(
		requests.filter((request) => !/\/saved\.svg$|^data:/.test(request)),
	).toEqual([]);
	// video などのタグは、文字のまま表示される。img や span などは、描く直前に外れる（#1001）
	await expect(
		viewer.locator('text').filter({ hasText: 'video-poster' }),
	).toHaveCount(1);
	await expect(
		viewer.locator('text').filter({ hasText: /img-src|<span/ }),
	).toHaveCount(0);
	await expect(viewer.locator('img, image, video, foreignObject')).toHaveCount(
		0,
	);
	const link = viewer.locator('a').filter({ hasText: '完了' });
	expect(
		await link.evaluate((el) => (el as unknown as SVGAElement).href.baseVal),
	).toBe('https://link.example.invalid/');
	await expect(viewer.locator('.edge .marker')).toHaveCount(labels.length);
});

test('Mermaid: 画面では無効なリンクが、保存したSVGで javascript: のリンクに変わらない（#979）', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	await page.getByRole('switch', { name: '日本語・AI修復' }).uncheck();
	// U+FFFE は、保存するときに消える
	const hidden = 'java\uFFFEscript:void(0)';
	await drawMermaid(
		page,
		`flowchart TD
 A["<a href='${hidden}'>文字のリンク</a>"] --> B[箱のリンク]
 C["<form action='${hidden}'><button>送る</button></form>"]
 D[ふつうのリンク]
 click B href "${hidden}"
 click D href "https://link.example.invalid/"`,
		'箱のリンク',
	);
	const svg = (await save(page, 'SVG保存')).toString();
	// ラベルのタグは文字のまま残るので、リンク先だけを見る
	expect(svg.match(/href="[^"]*"/g)).toEqual([
		'href="https://link.example.invalid/"',
	]);
});

test('Mermaid: 改行入りのラベルでも、保存したSVGをファイルとして開ける', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('mermaid').goto();
	await drawMermaid(page, 'flowchart TD\n A["1行目<br>2行目"]', '2行目');
	const svg = await saveAndOpenSvg(page, 'SVG保存');
	expect(svg.broken).toBe(false);
	expect(svg.text).toContain('2行目');
});

test('グラフ: 制御文字を含むCSVでも、PNGとSVGを保存できる', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('csv-editor').goto();
	const chart = await drawChart(
		page,
		'品名,数量\nりんご\u000b青森,10\nみかん,20',
	);
	const png = await savePng(page, 'PNG ダウンロード');
	expect(png).toMatchObject({
		width: Number(await chart.getAttribute('width')) * 2,
		height: Number(await chart.getAttribute('height')) * 2,
	});
	const svg = await saveAndOpenSvg(page, 'SVG ダウンロード');
	expect(svg.broken).toBe(false);
	expect(svg.text).toContain('りんご青森');
});

test('ワードクラウド: 制御文字を含む文章でも、PNGとSVGを保存できる', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('wordcloud').goto();
	const cloud = await drawWordCloud(
		page,
		'研究の関連\u0002付けを行う。研究の関連\u0002付けを行う。研究の結果。',
		'研究',
	);
	await expect(cloud).toContainText('\u0002');
	const png = await savePng(page, 'PNG ダウンロード');
	expect(png).toMatchObject({ width: 800, height: 450 });
	const svg = await saveAndOpenSvg(page, 'SVG ダウンロード');
	expect(svg.broken).toBe(false);
	expect(svg.text).toContain('研究');
});

for (const { theme, corner } of [
	{ theme: 'light', corner: [0, 0, 0, 0] },
	{ theme: 'dark', corner: [15, 23, 42, 255] },
]) {
	test(`グラフ: PNGの背景は${theme === 'dark' ? 'ダークモードでは濃紺' : 'ライトモードでは透過'}になる`, async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(
			(value) => localStorage.setItem('theme', value),
			theme,
		);
		await createToolPage('csv-editor').goto();
		await drawChart(page, '品名,数量\nりんご,10\nみかん,20');
		const png = await savePng(page, 'PNG ダウンロード');
		expect([...png.rgba.subarray(0, 4)]).toEqual(corner);
	});
}

for (const { name, path, button, draw, redraw } of [
	{
		name: 'Mermaid',
		path: 'mermaid',
		button: 'PNG保存',
		draw: (page: Page) => drawMermaid(page, 'flowchart LR\n A[ONE]', 'ONE'),
		redraw: (page: Page) => drawMermaid(page, 'flowchart LR\n A[TWO]', 'TWO'),
	},
	{
		name: 'グラフ',
		path: 'csv-editor',
		button: 'PNG ダウンロード',
		draw: (page: Page) => drawChart(page, '品名,数量\nりんご,10\nみかん,20'),
		redraw: async (page: Page) => {
			await page.getByRole('tabpanel').getByRole('combobox').first().click();
			await page.getByRole('option', { name: '円グラフ', exact: true }).click();
		},
	},
	{
		name: 'ワードクラウド',
		path: 'wordcloud',
		button: 'PNG ダウンロード',
		draw: (page: Page) => drawWordCloud(page, '猫と猫の話。', '猫'),
		redraw: (page: Page) => drawWordCloud(page, '犬と犬の話。', '犬'),
	},
]) {
	test(`${name}: PNGにできないときは画面内で知らせ、保存し直すか図を変えると消える`, async ({
		page,
		createToolPage,
	}) => {
		const failNextPng = () =>
			page.evaluate(() => {
				const proto = HTMLCanvasElement.prototype;
				const original = proto.toBlob;
				proto.toBlob = (callback) => {
					proto.toBlob = original;
					callback(null);
				};
			});
		const error = page.getByRole('alert').filter({
			hasText:
				'PNG画像の書き出しに失敗しました。SVG形式での保存をお試しください。',
		});
		await createToolPage(path).goto();
		await draw(page);

		await failNextPng();
		await page.getByRole('button', { name: button }).click();
		await expect(error).toBeVisible();
		await savePng(page, button);
		await expect(error).toHaveCount(0);

		await failNextPng();
		await page.getByRole('button', { name: button }).click();
		await expect(error).toBeVisible();
		await redraw(page);
		await expect(error).toHaveCount(0);
	});
}
