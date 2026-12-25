import type { Page } from '@playwright/test';
import { SAMPLE_MERMAID_CODES } from '../../src/lib/tools/mermaid.ts';
import { expect, test } from './fixtures/base.ts';
import { textContrast } from './helpers/contrast.ts';

function previewFrame(page: Page) {
	return page.getByRole('group', { name: /Mermaidダイアグラムのプレビュー/ });
}

async function enterCode(page: Page, code: string) {
	const editorTab = page.getByRole('tab', { name: 'コード入力' });
	const isTabbed = await editorTab.isVisible();
	if (isTabbed) await editorTab.click();
	await page.locator('textarea').fill(code);
	if (isTabbed) await page.getByRole('tab', { name: 'プレビュー' }).click();
}

async function drawDiagram(page: Page, code: string, label: string) {
	await enterCode(page, code);
	const svg = previewFrame(page).locator('svg').first();
	await expect(svg).toContainText(label, { timeout: 10000 });
	return svg;
}

function measureDiagram(page: Page) {
	return previewFrame(page).evaluate((frame) => {
		const svg = frame.querySelector('svg');
		if (!svg) throw new Error('図がありません');
		const { width, height } = svg.viewBox.baseVal;
		const shown = svg.getBoundingClientRect();
		const outer = frame.getBoundingClientRect();
		const style = getComputedStyle(frame);
		return {
			natural: { width, height },
			shown: { width: shown.width, height: shown.height },
			scale: Math.min(shown.width / width, shown.height / height),
			// 枠の中央から見た、図の中央の位置
			offset: {
				x: (shown.left + shown.right - outer.left - outer.right) / 2,
				y: (shown.top + shown.bottom - outer.top - outer.bottom) / 2,
			},
			inner: {
				width:
					frame.clientWidth -
					Number.parseFloat(style.paddingLeft) -
					Number.parseFloat(style.paddingRight),
				height:
					frame.clientHeight -
					Number.parseFloat(style.paddingTop) -
					Number.parseFloat(style.paddingBottom),
			},
		};
	});
}

async function dragDiagram(page: Page, dx: number, dy: number) {
	const frame = previewFrame(page);
	// 枠が画面より高いときも、つかむ場所（枠の中央）を画面に入れる
	await frame.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	const box = await frame.boundingBox();
	if (!box) throw new Error('プレビューが表示されていません');
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + dx, y + dy);
	await page.mouse.up();
}

function flowSteps(direction: 'LR' | 'TD', name: string, count = 12) {
	const steps = Array.from(
		{ length: count },
		(_, i) => `N${i}[${name}${i + 1}]`,
	);
	return `flowchart ${direction}\n${steps.join(' --> ')}`;
}

test('自動修復OFFでも画像URLへの取得を描画前に拒否する', async ({
	page,
	createToolPage,
}) => {
	const imageUrl = 'https://example.com/pixel?customer=DEMO';
	const requests: string[] = [];
	// 要求を観測してから止める。遮断されただけでは成功にしない。
	await page.route(imageUrl, (route) => {
		requests.push(route.request().url());
		return route.abort();
	});
	await createToolPage('mermaid').goto();
	await page.getByRole('switch', { name: '日本語・AI修復' }).uncheck();
	await page
		.locator('textarea')
		.fill(`flowchart TD\n A@{ img: "${imageUrl}", label: "x", h: 20 }`);
	const previewTab = page.getByRole('tab', { name: /プレビュー/ });
	if (await previewTab.isVisible()) await previewTab.click();
	await expect(page.getByText(/外部リソース/)).toBeVisible();
	expect(requests).toEqual([]);
});

test.describe('Mermaidプレビュー・修復 Tool', () => {
	test('ページが正しく表示されること', async ({ createToolPage }) => {
		const toolPage = createToolPage('mermaid');
		await toolPage.goto();
		await toolPage.expectTitle('Mermaidプレビュー・自動修復');
		await toolPage.expectSafetyBadge();
	});

	test('「描画中...」の文字は点滅させず、コントラストを保つ（#806 CI）', async ({
		page,
		createToolPage,
		isMobile,
	}) => {
		// スマホ幅は編集タブ表示中にプレビュー枠が display:none で、アニメーションを観測できない
		test.skip(isMobile, 'PC幅（プレビュー枠を並べて表示）で検証する');
		await createToolPage('mermaid').goto();
		await page.locator('textarea').fill('flowchart TD\n  A[開始] --> B[終了]');
		const indicator = page.getByText('描画中...');
		await expect(indicator).toBeAttached();
		// 文字自体に opacity の点滅（animate-pulse）があると、点滅中にAA（4.5:1）を下回る
		const textStyle = await indicator.evaluate((el) => ({
			animations: el.getAnimations().length,
			opacity: getComputedStyle(el).opacity,
		}));
		expect(textStyle).toEqual({ animations: 0, opacity: '1' });
		await expect(indicator).toHaveCount(0, { timeout: 15_000 });
	});

	test('描き直しの途中で入力を消しても、「描画中...」が残らない（#978）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const textarea = page.locator('textarea');
		await textarea.fill('flowchart TD\n  A[開始] --> B[終了]');
		await textarea.fill('');
		const previewTab = page.getByRole('tab', { name: 'プレビュー' });
		if (await previewTab.isVisible()) await previewTab.click();
		await expect(previewFrame(page)).toContainText(
			'コードを入力するとプレビュー',
		);
		await expect(page.getByText('描画中...')).toHaveCount(0);
	});

	test('デフォルトコードでSVGダイアグラムが描画されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('mermaid');
		await toolPage.goto();

		// SVG要素が表示されるまで待機
		const svg = page.locator('div svg');
		await expect(svg.first()).toBeVisible({ timeout: 10000 });
	});

	test('$$…$$ を式に組んで描き、組む部品は式のある図のときだけ読み込む（#1001）', async ({
		page,
		createToolPage,
	}) => {
		const origins = new Set<string>();
		const mathFiles: string[] = [];
		page.on('response', async (response) => {
			const { origin, pathname } = new URL(response.url());
			origins.add(origin);
			if (!pathname.endsWith('.js')) return;
			if ((await response.text()).includes('MathJax')) mathFiles.push(pathname);
		});
		await createToolPage('mermaid').goto();
		await drawDiagram(page, 'flowchart LR\n  A["予算 $$100"]', '予算 $$100');
		expect(mathFiles).toEqual([]);

		const svg = await drawDiagram(
			page,
			'flowchart LR\n  A["面積 $$S = \\pi r^2$$"] --> B["割合 $$\\frac{a}{b}$$"]',
			'割合',
		);
		const formulas = svg.getByRole('math');
		await expect(formulas).toHaveCount(2);
		for (const formula of await formulas.all()) {
			await expect(formula).toBeVisible();
		}
		await expect(svg).not.toContainText('$$');
		await expect.poll(() => mathFiles).toHaveLength(1);
		expect([...origins]).toEqual([new URL(page.url()).origin]);
	});

	test('AIコードフェンス混入・全角記号が自動修復されて描画されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('mermaid');
		await toolPage.goto();

		const textarea = page.locator('textarea');
		await textarea.fill(
			'```mermaid\nflowchart TD\n  A［申請入力］ ーー＞ B［課長承認］\n```',
		);

		// 自動修復バナーが表示されること
		await expect(
			page.getByText('AI構文・日本語全角記号エラーを自動修復しました'),
		).toBeVisible({ timeout: 10000 });

		// SVGが正常に描画されていること
		const svg = page.locator('div svg');
		await expect(svg.first()).toBeVisible();
	});

	test('修復ONでもラベル内の「→」が改変されず描画されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('mermaid');
		await toolPage.goto();

		const textarea = page.locator('textarea');
		await textarea.fill('flowchart TD\nA[東京→大阪] --> B[完了]');

		// モバイル幅ではプレビュータブへ切り替える
		const previewTab = page.getByRole('tab', { name: /プレビュー/ });
		if (await previewTab.isVisible()) {
			await previewTab.click();
		}

		// ラベル本文はそのまま描画され、正常な図に対する自動修復バナーは出ない
		const svg = page
			.getByRole('group', { name: /Mermaidダイアグラムのプレビュー/ })
			.locator('svg')
			.first();
		await expect(svg).toBeVisible({ timeout: 10000 });
		await expect(svg).toContainText('東京→大阪');
		await expect(svg).not.toContainText('東京-->大阪');
		await expect(
			page.getByText('AI構文・日本語全角記号エラーを自動修復しました'),
		).toHaveCount(0);
	});

	test('構文位置の「→」は修復され、ラベル内の「→」は保持されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('mermaid');
		await toolPage.goto();

		const textarea = page.locator('textarea');
		await textarea.fill('flowchart TD\nA[東京→大阪] → B[完了]');

		await expect(
			page.getByText('AI構文・日本語全角記号エラーを自動修復しました'),
		).toBeVisible({ timeout: 10000 });

		// モバイル幅ではプレビュータブへ切り替える
		const previewTab = page.getByRole('tab', { name: /プレビュー/ });
		if (await previewTab.isVisible()) {
			await previewTab.click();
		}
		const svg = page
			.getByRole('group', { name: /Mermaidダイアグラムのプレビュー/ })
			.locator('svg')
			.first();
		await expect(svg).toContainText('東京→大阪');
		await expect(svg).toContainText('完了');
	});

	test('sequenceのcentral・half-arrow・複数文でも修復後の日本語本文を保持する', async ({
		page,
		createToolPage,
	}) => {
		for (const message of [
			'Alice->>()John: 東京→大阪',
			'Alice()->>John: 東京→大阪',
			'Alice()->>()John: 東京→大阪',
			'Alice-|/John: 東京→大阪',
			'Alice Smith->>Bob Jones: 東京→大阪',
			'Alice 🦊->>Bob 🐱: 東京→大阪',
			'Alice->>John: 東京→大阪; John → Alice: 大阪→東京',
		]) {
			await createToolPage('mermaid').goto();
			await page
				.locator('textarea')
				.fill(`\`\`\`mermaid\nsequenceDiagram\n${message}\n\`\`\``);
			const previewTab = page.getByRole('tab', { name: /プレビュー/ });
			if (await previewTab.isVisible()) await previewTab.click();
			const svg = page
				.getByRole('group', { name: /Mermaidダイアグラムのプレビュー/ })
				.locator('svg')
				.first();
			await expect(svg).toContainText('東京→大阪', { timeout: 10000 });
			await expect(svg).not.toContainText('東京-->大阪');
			if (message.includes(';')) await expect(svg).toContainText('大阪→東京');
		}
	});

	test('asymmetricノードの本文も自動修復後に保持される', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		await page
			.locator('textarea')
			.fill('```mermaid\nflowchart TD\nA>東京→大阪] --> B\n```');
		const previewTab = page.getByRole('tab', { name: /プレビュー/ });
		if (await previewTab.isVisible()) await previewTab.click();
		const svg = page
			.getByRole('group', { name: /Mermaidダイアグラムのプレビュー/ })
			.locator('svg')
			.first();
		await expect(svg).toContainText('東京→大阪', { timeout: 10000 });
		await expect(svg).not.toContainText('東京-->大阪');
	});

	test('図の設定が不正になっても、直せばそのまま描ける（#989）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const code = (color: string) => `---
config:
  theme: base
  themeVariables:
    primaryColor: ${color}
---
flowchart TD
  A[開始] --> B[終了]`;
		const frame = previewFrame(page);
		const box = frame.locator('g.node[data-id="A"] rect');
		await enterCode(page, code('"#ff'));
		await expect(frame.getByText('Mermaid構文エラー')).toBeVisible();
		await enterCode(page, code('"#ffcc00"'));
		await expect(box).toHaveCSS('fill', 'rgb(255, 204, 0)');
		await expect(frame.getByText('Mermaid構文エラー')).toBeHidden();
		// 色として読めない値は、Mermaid が読み飛ばして、base の既定の色で描く
		await enterCode(page, code('"#ff"'));
		await expect(box).toHaveCSS('fill', 'rgb(255, 244, 221)');
	});

	test('SVG保存・PNG保存ボタンが有効であること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('mermaid');
		await toolPage.goto();

		const svgBtn = page.getByRole('button', { name: 'SVG保存' });
		const pngBtn = page.getByRole('button', { name: 'PNG保存' });

		await expect(svgBtn).toBeEnabled({ timeout: 10000 });
		await expect(pngBtn).toBeEnabled();
	});

	test('修復ONでも円・サブルーチン形状のラベルに余計な括弧が付かないこと', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('mermaid');
		await toolPage.goto();

		const textarea = page.locator('textarea');
		await textarea.fill('flowchart TD\nA((開始)) --> B[[処理]]');

		const previewTab = page.getByRole('tab', { name: /プレビュー/ });
		if (await previewTab.isVisible()) {
			await previewTab.click();
		}

		const svg = page
			.getByRole('group', { name: /Mermaidダイアグラムのプレビュー/ })
			.locator('svg')
			.first();
		await expect(svg).toBeVisible({ timeout: 10000 });
		await expect(svg).toContainText('開始');
		await expect(svg).toContainText('処理');
		await expect(svg).not.toContainText('(開始)');
		await expect(svg).not.toContainText('[処理]');
		await expect(
			page.getByText('AI構文・日本語全角記号エラーを自動修復しました'),
		).toHaveCount(0);
	});

	test('複合括弧ラベルが予約語endでも修復後に形状を保って描画されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('mermaid');
		await toolPage.goto();

		const textarea = page.locator('textarea');
		await textarea.fill('flowchart TD\nA((end)) --> B[[x]]');

		const previewTab = page.getByRole('tab', { name: /プレビュー/ });
		if (await previewTab.isVisible()) {
			await previewTab.click();
		}

		const svg = page
			.getByRole('group', { name: /Mermaidダイアグラムのプレビュー/ })
			.locator('svg')
			.first();
		await expect(svg).toBeVisible({ timeout: 10000 });
		await expect(svg).toContainText('end');
		await expect(svg).not.toContainText('(end)');
	});

	test('引用符内の閉じ括弧と接続記号を修復ONでも形状・本文を保って描画する（#590）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		await page
			.locator('textarea')
			.fill(
				[
					'flowchart TD',
					'A(("left ) --> right")) --> B[["left ] --> right"]]',
					'B --> C("丸角 ) --- 本文")',
					'C --> D["四角 ] ==> 本文"]',
					'D --> E(["競技場 ) & 本文"])',
					'E --> F[("円柱 ] ; 本文")]',
				].join('\n'),
			);
		const previewTab = page.getByRole('tab', { name: /プレビュー/ });
		if (await previewTab.isVisible()) await previewTab.click();
		const svg = page
			.getByRole('group', { name: /Mermaidダイアグラムのプレビュー/ })
			.locator('svg')
			.first();
		await expect(svg.locator('g.node')).toHaveCount(6, { timeout: 10000 });
		for (const [id, label] of [
			['A', 'left ) --> right'],
			['B', 'left ] --> right'],
			['C', '丸角 ) --- 本文'],
			['D', '四角 ] ==> 本文'],
			['E', '競技場 ) & 本文'],
			['F', '円柱 ] ; 本文'],
		]) {
			await expect(svg.locator(`g.node[data-id="${id}"] text`)).toHaveText(
				label,
			);
		}
		await expect(svg.locator('g.node[data-id="A"] circle')).toHaveCount(1);
		// サブルーチンの形は、四角と左右の縦線
		await expect(svg.locator('g.node[data-id="B"] rect')).toHaveCount(1);
		await expect(svg.locator('g.node[data-id="B"] path')).toHaveCount(1);
		await expect(
			page.getByText('AI構文・日本語全角記号エラーを自動修復しました'),
		).toHaveCount(0);
	});

	for (const key of ['title', '"title"', '  title']) {
		test(`正常なYAML frontmatter(${key})の図タイトルが修復ONでも保持・描画されること`, async ({
			page,
			createToolPage,
		}) => {
			const toolPage = createToolPage('mermaid');
			await toolPage.goto();

			const textarea = page.locator('textarea');
			await textarea.fill(
				`---\n${key}: 東京大阪ルート\n---\nflowchart TD\nA[開始] --> B[完了]`,
			);

			const previewTab = page.getByRole('tab', { name: /プレビュー/ });
			if (await previewTab.isVisible()) {
				await previewTab.click();
			}

			const svg = page
				.getByRole('group', { name: /Mermaidダイアグラムのプレビュー/ })
				.locator('svg')
				.first();
			await expect(svg).toBeVisible({ timeout: 10000 });
			await expect(svg).toContainText('東京大阪ルート');
			await expect(svg).toContainText('開始');
		});
	}

	test('frontmatterと宣言の間に%%コメントがあっても図タイトルが描画されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('mermaid');
		await toolPage.goto();

		await page
			.locator('textarea')
			.fill(
				'---\ntitle: コメント付きタイトル\n---\n%% 説明\nflowchart TD\nA[開始] --> B[完了]',
			);

		const previewTab = page.getByRole('tab', { name: /プレビュー/ });
		if (await previewTab.isVisible()) {
			await previewTab.click();
		}

		const svg = page
			.getByRole('group', { name: /Mermaidダイアグラムのプレビュー/ })
			.locator('svg')
			.first();
		await expect(svg).toBeVisible({ timeout: 10000 });
		await expect(svg).toContainText('コメント付きタイトル');
	});

	test('描く途中で失敗しても、Mermaidのエラー図や作業用の要素がページに残らず、直せばそのまま描ける（#997）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const gantt = (start: string) =>
			`gantt\n dateFormat YYYY-MM-DD\n section 工程\n 設計 :a, ${start}, 5d`;
		await drawDiagram(page, gantt('2026-01-05'), '設計');
		const pageParts = page.locator('body > *');
		const count = await pageParts.count();
		for (const [code, message] of [
			[gantt('2026-99-99'), '2026-99-99'],
			['flowchart TD\n A --> B\n classDef hot fill:url(x)', 'classDef'],
		]) {
			await enterCode(page, code);
			await expect(previewFrame(page)).toContainText(message);
			await expect(pageParts).toHaveCount(count);
		}
		await drawDiagram(page, gantt('2026-01-06'), '設計');
	});

	test('スマホ幅で自動修復の知らせが出ても、画面が横にはみ出さない（#991）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const textarea = page.locator('textarea');
		await textarea.fill('flowchart TD\n  A[開始] → B[終了]');
		const apply = page.getByRole('button', {
			name: '修復コードをエディタに反映',
		});
		await expect(apply).toBeVisible();
		for (const width of [390, 360, 320]) {
			await page.setViewportSize({ width, height: 800 });
			const overflow = await page.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth,
			);
			expect(overflow, `幅${width}px`).toBeLessThanOrEqual(0);
		}
		// 640px以上では、ボタンは文の横に並んだまま（折り返すと、内訳を開いたときにボタンが別の行へ動く）
		await page.setViewportSize({ width: 768, height: 800 });
		const messageBottom = await page
			.getByText(/自動修復しました/)
			.evaluate((el) => el.getBoundingClientRect().bottom);
		const buttonTop = await apply.evaluate(
			(el) => el.getBoundingClientRect().top,
		);
		expect(buttonTop).toBeLessThan(messageBottom);
		await apply.click();
		await expect(textarea).toHaveValue('flowchart TD\n  A[開始] --> B[終了]');
	});

	test('正しい図は、自動修復がオンでも、オフのときと同じに描ける（#1011）', async ({
		page,
		createToolPage,
	}) => {
		// 15の図を、2回ずつ描く
		test.slow();
		await createToolPage('mermaid').goto();
		const autoRepair = page.getByRole('switch', { name: '日本語・AI修復' });
		const notice = page.getByText(/自動修復しました/);
		for (const [label, code] of [
			[
				'サービスを使う人',
				'C4Context\n  title 全体\n  Person(customer, "顧客", "サービスを使う人")\n  System(web, "画面")\n  Rel(customer, web, "使う")',
			],
			[
				'帯の中',
				'sequenceDiagram\n  rect rgba(255,200,0,0.3)\n  客->>店: 帯の中\n  end',
			],
			[
				'小説',
				'mindmap\n  root((読書))\n    小説\n      ::icon(fa fa-book)\n    SNS（広告）',
			],
			['三つ目', 'block-beta\n  a["一つ目"] b(("二つ目")) c[("三つ目")]'],
			[
				'10：30 設計',
				'---\nconfig:\n  gantt:\n    barHeight: 40\n---\ngantt\n  dateFormat YYYY-MM-DD\n  10：30 設計 :a1, 2026-03-02, 30d',
			],
			[
				'未着手',
				'---\nconfig:\n  kanban:\n    sectionWidth: 300\n---\nkanban\n  todo[未着手]\n    t1[調査]',
			],
			['平行四辺形', 'flowchart TD\n  A[/平行四辺形/] --> B[\\出力\\]'],
			['開始', 'flowchart TD\n  開始([開始]) --> 終了([終了])'],
			[
				'差し戻し',
				'flowchart TD\n  受付(書類を預かる) --> 審査[審査]\n  審査 -. 差し戻し .-> 受付',
			],
			['全角の字下げ', 'flowchart TD\n　　A(全角の字下げ) --> B([乙])'],
			[
				'API(v2 まで)',
				'flowchart LR\n  A["API(v2 まで)"] -- はい(承認) --> B(完了)',
			],
			['サーバー→DB', 'stateDiagram-v2\n  通信中 : サーバー→DB'],
			['break', 'stateDiagram-v2\n  work --> break\n  break --> work'],
			[
				'成長期：海外展開',
				'timeline\n  section 創業期\n    2020 : 設立\n  section 成長期：海外展開\n    2022 : 上場',
			],
			['朝食：和食', 'journey\n  section 食事\n    朝食：和食: 5: 私'],
		]) {
			await autoRepair.uncheck();
			const svg = await drawDiagram(page, code, label);
			// id は描くたびに変わる
			const readPicture = () =>
				svg.evaluate((el) =>
					el.outerHTML.replaceAll(el.id, '').replace(/ id="[^"]*"/g, ''),
				);
			const asWritten = await readPicture();
			const id = await svg.evaluate((el) => el.id);
			await autoRepair.check();
			await expect.soft(svg, code).not.toHaveAttribute('id', id);
			expect.soft((await readPicture()) === asWritten, code).toBe(true);
			await expect.soft(notice, code).toHaveCount(0);
		}
	});

	test('そのまま描けても、全角の矢印が線にならない図は、直して知らせる（#1011）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const svg = await drawDiagram(
			page,
			'stateDiagram-v2\n  待機 → 処理中',
			'処理中',
		);
		await expect(svg.locator('.transition')).toHaveCount(1);
		await expect(page.getByText(/自動修復しました/)).toBeVisible();
	});

	test('記号の間違いや囲み忘れのある図は、文字を欠かさずに描いて知らせる（#1011）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const frame = previewFrame(page);
		for (const [code, ...labels] of [
			[
				'flowchart LR\n  受付(窓口) --> 審査(担当者)\n  審査(担当者) --> B[ステップ2（確認）]',
				'受付(窓口)',
				'審査(担当者)',
				'ステップ2（確認）',
			],
			[
				'flowchart LR\n  A[“1行目(前半)\n  2行目”] --> B[“終了”]',
				'1行目(前半)',
				'2行目',
			],
			[
				'classDiagram\n  class User[利用者(会員)]\n  顧客“1” --> “0..*”User : 登録',
				'利用者(会員)',
				'0..*',
			],
			[
				'mindmap\n  root((学習計画))\n    数学(週3回)\n    HTML/CSS(基礎)\n    確認([確認])',
				'数学(週3回)',
				'HTML/CSS(基礎)',
				'確認([確認])',
			],
			[
				'flowchart LR\n  A[注文] -- 在庫あり → B[出荷(当日)]\n  B --> C[完了]',
				'在庫あり',
				'出荷(当日)',
			],
			[
				'flowchart LR\n  CI/CD(自動化):::blue -. 連絡 .-> 本番(デプロイ)\n  本番(デプロイ) <--> CI/CD(自動化)\n  classDef blue fill:#ddf',
				'CI/CD(自動化)',
				'本番(デプロイ)',
			],
			['kanban\n  未着手\n    t1［API1（認証）を作る］', 'API1（認証）を作る'],
			[
				'erDiagram\n  CUSTOMER[顧客 情報]\n  CUSTOMER ||--o{ ORDER : 注文 する',
				'顧客 情報',
				'注文 する',
			],
			['block-beta\n  columns 1\n  受付(窓口)', '受付(窓口)'],
			[
				'gantt\n  dateFormat YYYY-MM-DD\n  設計→実装 ：a1，2026-03-02（月），3d',
				'設計→実装',
			],
		]) {
			await enterCode(page, code);
			for (const label of labels) {
				await expect
					.soft(frame.getByText(label, { exact: true }).first(), code)
					.toBeVisible();
			}
			await expect.soft(page.getByText(/自動修復しました/), code).toBeVisible();
		}
	});

	test('かっこを含む文字・見出し・線の文字と、全角の二重のかっこも、文字を欠かさずに描いて知らせる（#1028）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const frame = previewFrame(page);
		for (const [code, ...labels] of [
			[
				'flowchart LR\n  受付[受付(窓口)] -->|確認(目視)| B{本社(東京)か}\n  B --> C>控え(写し)]',
				'受付(窓口)',
				'確認(目視)',
				'本社(東京)か',
				'控え(写し)',
			],
			[
				'flowchart LR\n  subgraph 営業部(東京)\n    営業(山田) --> 営業(佐藤)\n  end\n  営業(佐藤) --> Google 広告(50万円) %% 仮(案)',
				'営業部(東京)',
				'営業(山田)',
				'営業(佐藤)',
				'Google 広告(50万円)',
			],
			[
				'flowchart LR\n  A（（中心）） → 設計・図(5" 版)',
				'中心',
				'設計・図(5" 版)',
			],
			['sequenceDiagram\n  客ー＞＞店：注文(1個)', '注文(1個)'],
		]) {
			await enterCode(page, code);
			for (const label of labels) {
				await expect
					.soft(frame.getByText(label, { exact: true }).first(), code)
					.toBeVisible();
			}
			await expect.soft(page.getByText(/自動修復しました/), code).toBeVisible();
		}
	});

	test('日本語の文字だけで書いた箱を、書いたとおりに描き、反映して続きを書いても同じ箱につなぐ（#1033）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const frame = previewFrame(page);
		const notice = page.getByText(/自動修復しました/);
		for (const [code, ...labels] of [
			[
				'flowchart LR\n  受付（申請書） --> 在庫あり？ -->|はい（即日）| 確認、承認',
				'受付（申請書）',
				'在庫あり？',
				'はい（即日）',
				'確認、承認',
			],
			[
				'flowchart LR\n  Step 1 & 「受付」 → 受付：確認 → 売上～利益\n  受付［申請書］ → SNS（広告）運用',
				'Step 1',
				'「受付」',
				'受付：確認',
				'売上～利益',
				'申請書',
				'SNS（広告）運用',
			],
		]) {
			await enterCode(page, code);
			for (const label of labels) {
				await expect
					.soft(frame.getByText(label, { exact: true }).first(), code)
					.toBeVisible();
			}
			await expect.soft(notice, code).toBeVisible();
		}

		await enterCode(page, 'flowchart LR\n  在庫あり？ --> 出荷');
		await expect(frame.getByText('在庫あり？', { exact: true })).toBeVisible();
		await page
			.getByRole('button', { name: '修復コードをエディタに反映' })
			.click();
		const textarea = page.locator('textarea');
		await expect(textarea).toHaveValue(/\["在庫あり？"\] --> 出荷$/);
		await enterCode(
			page,
			`${await textarea.inputValue()}\n  在庫あり？ --> 入荷、待ち`,
		);
		await expect(frame.getByText('入荷、待ち', { exact: true })).toBeVisible();
		await expect(notice).toBeVisible();
		await expect(frame.locator('g.node')).toHaveCount(3);
	});

	test('全角の混ざった線のあとに、同じ行で別の線があっても、箱を欠かさずに描く（#1028）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const frame = previewFrame(page);
		for (const code of [
			'flowchart LR\n  A[受付(窓口)] --＞ B[確認] --> C[出荷]',
			'flowchart LR\n  A[受付(窓口)] --＞|はい| B[確認] -->|OK| C[出荷]',
			'graph LR;A[受付(窓口)]--＞B[確認];B-->C[出荷];',
		]) {
			await enterCode(page, code);
			for (const label of ['受付(窓口)', '確認', '出荷']) {
				await expect
					.soft(frame.getByText(label, { exact: true }), code)
					.toBeVisible();
			}
			await expect.soft(frame.locator('g.node'), code).toHaveCount(3);
			await expect.soft(page.getByText(/自動修復しました/), code).toBeVisible();
		}
	});

	test('コードの囲みだけの入力は、空の入力と同じに扱う（#1011）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		await enterCode(page, '```mermaid');
		await expect(previewFrame(page)).toContainText(
			'コードを入力するとプレビュー',
		);
	});

	test('コピーと反映は、いまの入力を直したコードだけを使う（#1011）', async ({
		page,
		context,
		createToolPage,
	}) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await createToolPage('mermaid').goto();
		const textarea = page.locator('textarea');
		const apply = page.getByRole('button', {
			name: '修復コードをエディタに反映',
		});
		await textarea.fill('flowchart TD\n  A[開始] → B[終了]');
		await expect(apply).toBeVisible();
		await page.getByRole('button', { name: 'コピー' }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe('flowchart TD\n  A[開始] --> B[終了]');

		// 自動修復をオフにすると、描き直しを待たずに押しても、入力がそのまま写る
		const autoRepair = page.getByRole('switch', { name: '日本語・AI修復' });
		await autoRepair.uncheck();
		await page.getByRole('button', { name: 'コピー' }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe('flowchart TD\n  A[開始] → B[終了]');
		await autoRepair.check();
		await expect(apply).toBeVisible();

		// 描き直しを待たずに押しても、書き足した行は消えない
		await textarea.fill('flowchart TD\n  A[開始] → B[終了]\n  B --> C[次へ]');
		await apply.click();
		await expect(textarea).toHaveValue(/次へ/);
	});

	test('反映したコードに、同じ書き方で続きを書いても、箱の名前とつながりが残る（#1011）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const textarea = page.locator('textarea');
		await drawDiagram(
			page,
			'flowchart TD\n  受付(窓口) --> 審査(担当者)',
			'審査(担当者)',
		);
		await page
			.getByRole('button', { name: '修復コードをエディタに反映' })
			.click();
		await expect(textarea).not.toHaveValue(/ 受付\(窓口\)/);
		const svg = await drawDiagram(
			page,
			`${await textarea.inputValue()}\n  審査(担当者) --> 完了(通知)`,
			'完了(通知)',
		);
		await expect(svg.locator('.node')).toHaveText([
			'受付(窓口)',
			'審査(担当者)',
			'完了(通知)',
		]);
	});

	test('ラベルのタグとアイコンの指定は、図に文字のまま出ず、コードには残る（#1001）', async ({
		page,
		context,
		createToolPage,
	}) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await createToolPage('mermaid').goto();
		const code = `flowchart TD
  A["fa:fa-user 利用者<br/><small>（会員）</small>"] --> B[<div>受付</div><div>確認</div>]`;
		const svg = await drawDiagram(page, code, '利用者');
		const frame = previewFrame(page);
		for (const line of ['利用者', '（会員）', '受付', '確認']) {
			await expect(frame.getByText(line, { exact: true })).toBeVisible();
		}
		await expect(svg).not.toContainText(/fa-user|small|div/);

		await expect(page.getByText(/自動修復しました/)).toHaveCount(0);
		await expect(page.locator('textarea')).toHaveValue(code);
		// スマホ幅では、コピーのボタンが別のタブに隠れている
		const editorTab = page.getByRole('tab', { name: 'コード入力' });
		if (await editorTab.isVisible()) await editorTab.click();
		await page.getByRole('button', { name: 'コピー' }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe(code);

		await drawDiagram(
			page,
			'mindmap\n  root((読書))\n    T_小説_図鑑\n      ::icon(fa fa-book)',
			'T_小説_図鑑',
		);
		await expect(svg).not.toContainText('fa-book');
	});

	test('図の先頭の %%{init: …}%% の設定が、修復ONでも図に反映される（#990）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const svg = await drawDiagram(
			page,
			`%%{
  init: {
    'themeVariables': { 'mainBkg': '#ffcc00' }
  }
}%%
flowchart TD
  A[開始] --> B[終了]`,
			'終了',
		);
		await expect(svg.locator('.node rect').first()).toHaveCSS(
			'fill',
			'rgb(255, 204, 0)',
		);
		await expect(
			page.getByText('AI構文・日本語全角記号エラーを自動修復しました'),
		).toHaveCount(0);

		// テーマを図の種類の欄に書いても、色の設定が反映される
		await drawDiagram(
			page,
			`%%{init: {'flowchart': {'theme': 'base'}, 'themeVariables': {'primaryColor': '#0066cc'}}}%%
flowchart TD
  A[種類の欄]`,
			'種類の欄',
		);
		await expect(svg.locator('.node rect').first()).toHaveCSS(
			'fill',
			'rgb(0, 102, 204)',
		);
	});

	test('横に長い図は枠の幅いっぱい、枠に収まる図は等倍で表示される（#976）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();

		await drawDiagram(page, flowSteps('LR', '横の工程'), '横の工程12');
		const wide = await measureDiagram(page);
		expect(wide.natural.width).toBeGreaterThan(wide.inner.width);
		expect(wide.shown.width).toBeCloseTo(wide.inner.width, 0);

		// 300px は幅を決められない SVG の既定の幅。それより広く、PCの枠より狭い図
		await drawDiagram(
			page,
			'flowchart LR\nA[申請] --> B[確認] --> C[完了]',
			'完了',
		);
		const middle = await measureDiagram(page);
		expect(middle.natural.width).toBeGreaterThan(300);
		expect(middle.shown.width).toBeCloseTo(
			Math.min(middle.natural.width, middle.inner.width),
			0,
		);

		await drawDiagram(page, 'flowchart TD\nA[受付] --> B[終了]', '終了');
		const small = await measureDiagram(page);
		expect(small.natural.width).toBeLessThan(small.inner.width);
		expect(small.shown.width).toBeCloseTo(small.natural.width, 0);
		expect(small.shown.height).toBeCloseTo(small.natural.height, 0);
	});

	test('ガントチャートのタスク名は、画面の幅が変わっても、読める大きさのまま（#1001）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		for (const width of [390, 1280]) {
			await page.setViewportSize({ width, height: 844 });
			// 幅を変えただけでは描き直さないので、別の図を描いてから戻す
			await drawDiagram(page, 'flowchart TD\nA[受付] --> B[終了]', '終了');
			const svg = await drawDiagram(
				page,
				SAMPLE_MERMAID_CODES.gantt.code,
				'要件定義',
			);
			const fontSize = await svg
				.locator('text', { hasText: '要件定義' })
				.evaluate(
					(text: SVGTextElement) =>
						Number.parseFloat(getComputedStyle(text).fontSize) *
						(text.getScreenCTM()?.a ?? 0),
				);
			expect(fontSize, `幅${width}px`).toBeGreaterThan(5);
		}
	});

	test('全画面では、横に長い図は幅いっぱい、縦に長い図は上下が切れずに表示される（#976）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const openFullscreen = page.getByRole('button', {
			name: 'プレビューを全画面表示',
		});
		const dialog = page.getByRole('dialog', {
			name: 'Mermaidダイアグラムの全画面プレビュー',
		});

		await drawDiagram(page, flowSteps('LR', '横の工程'), '横の工程12');
		await openFullscreen.click();
		await expect(dialog).toBeVisible();
		const wide = await measureDiagram(page);
		expect(wide.natural.width).toBeGreaterThan(wide.inner.width);
		expect(wide.shown.width).toBeCloseTo(wide.inner.width, 0);
		await page.getByRole('button', { name: '全画面を終了' }).click();
		await expect(dialog).toHaveCount(0);

		await drawDiagram(page, flowSteps('TD', '縦の工程'), '縦の工程12');
		await openFullscreen.click();
		await expect(dialog).toBeVisible();
		const tall = await measureDiagram(page);
		expect(tall.natural.height).toBeGreaterThan(tall.inner.height);
		expect(tall.shown.height).toBeCloseTo(tall.inner.height, 0);
		expect(tall.offset.y).toBeCloseTo(0, 0);
	});

	test('拡大・ドラッグで図の大きさと位置が変わり、リセットで元に戻る（#976）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const svg = await drawDiagram(
			page,
			flowSteps('LR', '横の工程'),
			'横の工程12',
		);
		const width = async () => (await measureDiagram(page)).shown.width;
		const offset = async () => (await measureDiagram(page)).offset;
		const initial = await width();

		await page.getByRole('button', { name: '拡大', exact: true }).click();
		await expect.poll(width).toBeCloseTo(initial * 1.2, 0);
		expect((await offset()).x).toBeCloseTo(0, 0);

		await dragDiagram(page, 40, 30);
		await expect.poll(async () => (await offset()).x).toBeCloseTo(40, 0);
		expect((await offset()).y).toBeCloseTo(30, 0);

		// 1列表示でコードを見て戻っても、動かした位置のまま
		const editorTab = page.getByRole('tab', { name: 'コード入力' });
		if (await editorTab.isVisible()) {
			await editorTab.click();
			await expect(svg).toBeHidden();
			await page.getByRole('tab', { name: 'プレビュー' }).click();
			expect((await offset()).x).toBeCloseTo(40, 0);
		}

		await page.getByRole('button', { name: '倍率・位置をリセット' }).click();
		await expect.poll(width).toBeCloseTo(initial, 0);
		await expect.poll(async () => (await offset()).x).toBeCloseTo(0, 0);
		await expect.poll(async () => (await offset()).y).toBeCloseTo(0, 0);
	});

	for (const [direction, dx, dy] of [
		['LR', 90, 0],
		['TD', 0, 200],
	] as const) {
		test(`動かした図は、全画面にしても枠の中央に見える場所が変わらない（${direction}、#976）`, async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('mermaid').goto();
			await drawDiagram(
				page,
				flowSteps(direction, '動かす工程'),
				'動かす工程12',
			);
			// 枠の中央から図の中央までの距離を、図の等倍の長さで表す
			const centered = async () => {
				const { offset, scale } = await measureDiagram(page);
				return (dx ? offset.x : offset.y) / scale;
			};
			const { scale } = await measureDiagram(page);
			await dragDiagram(page, dx, dy);
			await expect.poll(centered).toBeCloseTo((dx || dy) / scale, 0);
			const before = await centered();

			await page
				.getByRole('button', { name: 'プレビューを全画面表示' })
				.click();
			await expect
				.poll(async () => (await measureDiagram(page)).scale)
				.not.toBeCloseTo(scale, 2);
			await expect.poll(centered).toBeCloseTo(before, 0);

			await page.keyboard.press('Escape');
			await expect
				.poll(async () => (await measureDiagram(page)).scale)
				.toBeCloseTo(scale, 2);
			await expect.poll(centered).toBeCloseTo(before, 0);
		});
	}

	for (const width of [412, 600, 1280]) {
		test(`図・構文エラー・空の入力が入れ替わっても枠の高さが変わらない（${width}px、#976）`, async ({
			page,
			createToolPage,
			isMobile,
		}) => {
			test.skip(
				isMobile,
				'幅はここで指定するので、PCのプロジェクトだけで足りる',
			);
			await page.setViewportSize({ width, height: 900 });
			await createToolPage('mermaid').goto();
			const frame = previewFrame(page);
			const previewTab = page.getByRole('tab', { name: 'プレビュー' });
			const height = async () => (await frame.boundingBox())?.height ?? 0;

			if (await previewTab.isVisible()) await previewTab.click();
			await expect(frame.locator('svg').first()).toContainText('本登録完了');
			const drawn = await height();
			expect(drawn).toBeGreaterThan(0);

			for (const [code, shown] of [
				['flowchart LR\nA[小さい図]', '小さい図'],
				['flowchart TD\nA -->', 'Mermaid構文エラー'],
				// 空の入力の表示は、ページを開いて図が出るまでの表示と同じ
				['', 'コードを入力するとプレビュー'],
			]) {
				await enterCode(page, code);
				await expect(frame).toContainText(shown);
				expect(await height()).toBeCloseTo(drawn, 0);
			}
		});
	}

	test('縦に長い図が書きかけで構文エラーになっても、枠の高さは変わらず、エラーは画面に入る（#976）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const frame = previewFrame(page);
		const firstStep = frame.getByText('縦の工程1', { exact: true });
		const error = frame.getByText('Mermaid構文エラー');
		const height = async () => (await frame.boundingBox())?.height ?? 0;

		// 20工程の図は、エラーを枠の中央に出すと、枠の上端を画面に合わせても見えない高さになる
		const code = flowSteps('TD', '縦の工程', 20);
		await drawDiagram(page, code, '縦の工程20');
		const drawn = await height();

		await enterCode(page, `${code} -->`);
		await expect(error).toBeVisible();
		await expect(firstStep).toBeHidden();
		expect(await height()).toBeCloseTo(drawn, 0);
		await frame.evaluate((el) => el.scrollIntoView());
		await expect(error).toBeInViewport();

		await enterCode(page, `${code} --> Z[追加した工程]`);
		await expect(frame.getByText('追加した工程')).toBeVisible();
		await expect(firstStep).toBeVisible();
		await expect(error).toBeHidden();
	});

	test('長いコードの末尾が書きかけで構文エラーになっても、エラーの全体が画面に見える（#982）', async ({
		page,
		createToolPage,
		isMobile,
	}) => {
		test.skip(
			isMobile,
			'スマホ幅はタブを押すために上へ戻るので、枠の上端のエラーが見える',
		);
		await createToolPage('mermaid').goto();
		const lines = Array.from({ length: 60 }, (_, i) => `N${i} --> N${i + 1}`);
		await drawDiagram(page, ['flowchart TD', ...lines].join('\n'), 'N60');

		const textarea = page.locator('textarea');
		await textarea.press('ControlOrMeta+End');
		await textarea.pressSequentially('\nX[');

		const heading = previewFrame(page).getByText('Mermaid構文エラー');
		await expect(heading).toBeVisible();
		const header = await page.getByRole('banner').boundingBox();
		if (!header) throw new Error('ヘッダーがありません');
		for (const part of [heading, heading.locator('+ p')]) {
			await expect(part).toBeInViewport({ ratio: 1 });
			// 画面の上端に重なっているヘッダーにも隠れない
			expect((await part.boundingBox())?.y).toBeGreaterThan(header.height);
		}
	});

	test('構文エラーの間は、ホイールでページがスクロールし、隠れている図の倍率と位置は変わらない（#985）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const frame = previewFrame(page);
		const code = flowSteps('TD', '縦の工程', 4);
		await drawDiagram(page, code, '縦の工程4');
		const scrollTop = () => page.evaluate(() => window.scrollY);

		// 図が見えている間は、ページは動かず、図の倍率が変わる
		await frame.hover();
		const top = await scrollTop();
		await page.mouse.wheel(0, -100);
		await expect
			.poll(async () => (await measureDiagram(page)).scale)
			.toBeCloseTo(1.1, 2);
		expect(await scrollTop()).toBe(top);
		const before = await measureDiagram(page);

		await enterCode(page, `${code} -->`);
		const error = frame.getByText('Mermaid構文エラー');
		await error.hover();
		const errorTop = await scrollTop();
		await page.mouse.wheel(0, 100);
		await expect.poll(scrollTop).toBeGreaterThan(errorTop);
		await dragDiagram(page, 40, 30);

		await enterCode(page, code);
		await expect(error).toBeHidden();
		const after = await measureDiagram(page);
		expect(after.scale).toBeCloseTo(before.scale, 2);
		expect(after.offset.x).toBeCloseTo(before.offset.x, 0);
		expect(after.offset.y).toBeCloseTo(before.offset.y, 0);
	});

	test('構文エラーのまま全画面にしても、Tab の移動が全画面の中で一周する（#982）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		// エラーの間、リンクの入った図は見えないまま残る
		const code =
			'flowchart LR\nA["<a href=\'https://example.com\'>詳細</a>"] --> B[完了]';
		const svg = await drawDiagram(page, code, '完了');
		await expect(svg.locator('a')).toBeVisible();
		await enterCode(page, `${code}\nX[`);
		await expect(
			previewFrame(page).getByText('Mermaid構文エラー'),
		).toBeVisible();

		await page.getByRole('button', { name: 'プレビューを全画面表示' }).click();
		const dialog = page.getByRole('dialog', {
			name: 'Mermaidダイアグラムの全画面プレビュー',
		});
		await expect(dialog).toBeFocused();
		const first = dialog.getByRole('button', { name: '縮小' });
		const last = dialog.getByRole('button', { name: '全画面を終了' });
		for (const [key, focused] of [
			['Shift+Tab', last],
			['Tab', first],
			['Shift+Tab', last],
		] as const) {
			await page.keyboard.press(key);
			await expect(focused).toBeFocused();
		}
	});

	test('ダークの「モノクロ（自動）」で、ER図の奇数行・偶数行とも文字が読める（#972）', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
		await createToolPage('mermaid').goto();
		const svg = await drawDiagram(
			page,
			'erDiagram\n  USER {\n    int id\n    string name\n    string mail\n    int age\n  }',
			'USER',
		);

		const rows = svg.locator('.row-rect-odd, .row-rect-even');
		await expect(rows).toHaveCount(4);
		for (const [index, name] of ['id', 'name', 'mail', 'age'].entries()) {
			const fill = await rows.nth(index).locator('rect').getAttribute('fill');
			expect(fill).toBeTruthy();
			const text = svg
				.locator('.attribute-name')
				.getByText(name, { exact: true });
			expect(
				await textContrast(text, fill ?? undefined),
				`${index + 1}行目`,
			).toBeGreaterThanOrEqual(4.5);
		}
	});
});
