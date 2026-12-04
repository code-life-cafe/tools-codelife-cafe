import { expect, test } from './fixtures/base.ts';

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
});
