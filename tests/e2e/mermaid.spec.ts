import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base.ts';

/** コードを入力し、描かれた図を返す（スマホ幅ではタブを行き来する） */
async function drawDiagram(page: Page, code: string, label: string) {
	const editorTab = page.getByRole('tab', { name: 'コード入力' });
	const isTabbed = await editorTab.isVisible();
	if (isTabbed) await editorTab.click();
	await page.locator('textarea').fill(code);
	if (isTabbed) await page.getByRole('tab', { name: 'プレビュー' }).click();
	const svg = page
		.getByRole('img', { name: /Mermaidダイアグラムのプレビュー/ })
		.locator('svg')
		.first();
	await expect(svg).toContainText(label, { timeout: 10000 });
	return svg;
}

/** 図の等倍の大きさ（viewBox）・表示の大きさ・枠の内側の大きさ */
function measureDiagram(page: Page) {
	return page
		.getByRole('img', { name: /Mermaidダイアグラムのプレビュー/ })
		.evaluate((frame) => {
			const svg = frame.querySelector('svg');
			if (!svg) throw new Error('図がありません');
			const { width, height } = svg.viewBox.baseVal;
			const shown = svg.getBoundingClientRect();
			const style = getComputedStyle(frame);
			return {
				natural: { width, height },
				shown: { width: shown.width, height: shown.height },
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

/** 12個の工程を1列につないだ図。向き（LR / TD）で横長にも縦長にもなる */
function twelveSteps(direction: 'LR' | 'TD', name: string) {
	const steps = Array.from({ length: 12 }, (_, i) => `N${i}[${name}${i + 1}]`);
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
			.getByRole('img', { name: /Mermaidダイアグラムのプレビュー/ })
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
			.getByRole('img', { name: /Mermaidダイアグラムのプレビュー/ })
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
				.getByRole('img', { name: /Mermaidダイアグラムのプレビュー/ })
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
			.getByRole('img', { name: /Mermaidダイアグラムのプレビュー/ })
			.locator('svg')
			.first();
		await expect(svg).toContainText('東京→大阪', { timeout: 10000 });
		await expect(svg).not.toContainText('東京-->大阪');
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
			.getByRole('img', { name: /Mermaidダイアグラムのプレビュー/ })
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
			.getByRole('img', { name: /Mermaidダイアグラムのプレビュー/ })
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
			.getByRole('img', { name: /Mermaidダイアグラムのプレビュー/ })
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
			// 実描画のIDは mermaid-render-...-flowchart-A-0 のように接頭辞が付く。
			await expect(
				svg.locator(`g.node[id*="-flowchart-${id}-"] .nodeLabel`),
			).toHaveText(label);
		}
		await expect(svg.locator('g.node[id*="-flowchart-A-"] circle')).toHaveCount(
			1,
		);
		await expect(
			svg.locator('g.node[id*="-flowchart-B-"] polygon'),
		).toHaveCount(1);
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
				.getByRole('img', { name: /Mermaidダイアグラムのプレビュー/ })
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
			.getByRole('img', { name: /Mermaidダイアグラムのプレビュー/ })
			.locator('svg')
			.first();
		await expect(svg).toBeVisible({ timeout: 10000 });
		await expect(svg).toContainText('コメント付きタイトル');
	});

	test('横に長い図は枠の幅いっぱい、枠に収まる図は等倍で表示される（#976）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();

		await drawDiagram(page, twelveSteps('LR', '横の工程'), '横の工程12');
		const wide = await measureDiagram(page);
		expect(wide.natural.width).toBeGreaterThan(wide.inner.width);
		expect(wide.shown.width).toBeCloseTo(wide.inner.width, 0);

		// PC幅では枠より狭く、300pxより広い図。スマホ幅では枠いっぱいになる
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

		await drawDiagram(page, twelveSteps('LR', '横の工程'), '横の工程12');
		await openFullscreen.click();
		await expect(dialog).toBeVisible();
		const wide = await measureDiagram(page);
		expect(wide.natural.width).toBeGreaterThan(wide.inner.width);
		expect(wide.shown.width).toBeCloseTo(wide.inner.width, 0);
		await page.getByRole('button', { name: '全画面を終了' }).click();
		await expect(dialog).toHaveCount(0);

		await drawDiagram(page, twelveSteps('TD', '縦の工程'), '縦の工程12');
		await openFullscreen.click();
		await expect(dialog).toBeVisible();
		const tall = await measureDiagram(page);
		expect(tall.natural.height).toBeGreaterThan(tall.inner.height);
		expect(tall.shown.height).toBeCloseTo(tall.inner.height, 0);
	});

	test('拡大・ドラッグで図の大きさと位置が変わり、リセットで元に戻る（#976）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('mermaid').goto();
		const svg = await drawDiagram(
			page,
			twelveSteps('LR', '横の工程'),
			'横の工程12',
		);
		const frame = page.getByRole('img', {
			name: /Mermaidダイアグラムのプレビュー/,
		});
		/** 図の幅と、枠の中央から見た図の中央の位置（ページのスクロールに左右されない） */
		const view = async () => {
			const outer = await frame.boundingBox();
			const inner = await svg.boundingBox();
			if (!outer || !inner) throw new Error('図が表示されていません');
			return {
				width: inner.width,
				x: inner.x + inner.width / 2 - (outer.x + outer.width / 2),
				y: inner.y + inner.height / 2 - (outer.y + outer.height / 2),
			};
		};
		const initial = await view();
		expect(initial.x).toBeCloseTo(0, 0);
		expect(initial.y).toBeCloseTo(0, 0);

		await page.getByRole('button', { name: '拡大', exact: true }).click();
		await expect
			.poll(async () => (await view()).width)
			.toBeCloseTo(initial.width * 1.2, 0);
		expect((await view()).x).toBeCloseTo(0, 0);

		await svg.hover();
		const grabbed = await svg.boundingBox();
		if (!grabbed) throw new Error('図が表示されていません');
		const startX = grabbed.x + grabbed.width / 2;
		const startY = grabbed.y + grabbed.height / 2;
		await page.mouse.move(startX, startY);
		await page.mouse.down();
		await page.mouse.move(startX + 40, startY + 30);
		await page.mouse.up();
		await expect.poll(async () => (await view()).x).toBeCloseTo(40, 0);
		expect((await view()).y).toBeCloseTo(30, 0);

		await page.getByRole('button', { name: '倍率・位置をリセット' }).click();
		await expect.poll(async () => (await view()).x).toBeCloseTo(0, 0);
		await expect
			.poll(async () => (await view()).width)
			.toBeCloseTo(initial.width, 0);
	});

	test('PC幅では、図・構文エラー・空の入力が入れ替わっても枠の高さが変わらない（#976）', async ({
		page,
		createToolPage,
		isMobile,
	}) => {
		test.skip(isMobile, 'スマホ幅は図とコードを並べず、枠の高さも変えていない');
		await createToolPage('mermaid').goto();
		const input = page.locator('textarea');
		const frame = page.getByRole('img', {
			name: /Mermaidダイアグラムのプレビュー/,
		});
		const height = async () => (await frame.boundingBox())?.height ?? 0;

		// 最初のサンプル図が出た状態を基準にする
		await expect(frame.locator('svg').first()).toContainText('本登録完了');
		const drawn = await height();
		expect(drawn).toBeGreaterThan(0);

		// 空の入力は、ページを開いて図が出るまでの間と同じ表示
		await input.fill('');
		await expect(frame).toContainText('コードを入力するとプレビュー');
		expect(await height()).toBeCloseTo(drawn, 0);

		await input.fill('flowchart TD\nA -->');
		await expect(frame).toContainText('Mermaid構文エラー');
		expect(await height()).toBeCloseTo(drawn, 0);
	});
});
