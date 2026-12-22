import { expect, test } from './fixtures/base';

test.describe('背景削除ツール', () => {
	test.beforeEach(async ({ page }) => {
		// AIモデルのダウンロードリクエストをブロック（Worker含む: context.route でWorkerリクエストも捕捉）
		const context = page.context();
		await context.route('**/*.onnx*', (route) => route.abort());
		await context.route('**/*huggingface*', (route) => route.abort());
		await context.route('**/*hf.co*', (route) => route.abort());
		await context.route('**/*models.tools.codelife*', (route) => route.abort());
		// React Island のハイドレーション完了後にアサートできるよう domcontentloaded で待機
		await page.goto('/bg-remove', { waitUntil: 'domcontentloaded' });
		// ドロップゾーンが表示されるまで待つ（Reactハイドレーション完了の目印）
		await expect(page.getByText('画像をドラッグ＆ドロップ')).toBeVisible({
			timeout: 10000,
		});
	});

	test('ページが正常に読み込まれ、ドロップゾーンが表示される', async ({
		page,
	}) => {
		await expect(page.locator('h1').first()).toContainText('背景削除');
		await expect(page.getByText('画像をドラッグ＆ドロップ')).toBeVisible();
	});

	test('モード切替UIが表示され、デフォルトで高精度モードになっている', async ({
		page,
	}) => {
		const modeSwitch = page.getByRole('switch');
		await expect(modeSwitch).toBeVisible();
		await expect(modeSwitch).toBeChecked(); // デフォルトで高精度モード (checked = true)

		const modeLabel = page.locator('label[for="mode-switch"]');
		await expect(modeLabel).toContainText('高精度モード');
		await expect(
			page.getByText('BEN2（高精度・アニメ対応）≈ 209MB'),
		).toBeVisible();

		// スイッチをOFFにして高速モードに切り替え
		await modeSwitch.click();
		await expect(modeLabel).toContainText('高速モード');
		await expect(
			page.getByText('MODNet（人物特化・高速）≈ 25.9MB'),
		).toBeVisible();
	});

	test('セキュリティバッジが表示される', async ({ page }) => {
		await expect(
			page.getByRole('button', { name: /セキュリティ情報を表示/ }),
		).toBeVisible();
	});

	test('Workerを読み込めないと日本語エラーを出し、処理中表示が終わる（#880 候補1）', async ({
		page,
	}) => {
		// Worker のスクリプトを読み込み時に例外を投げるものへ差し替える
		await page.context().route('**/bg-remove.worker*.js', (route) =>
			route.fulfill({
				contentType: 'text/javascript',
				body: "throw new Error('e2e: worker load failure');",
			}),
		);

		await page
			.locator('input[type="file"]')
			.first()
			.setInputFiles('tests/e2e/fixtures/sample-400x300.png');

		await expect(
			page.getByText('処理の準備に失敗しました。ページを再読み込みして'),
		).toBeVisible({ timeout: 15000 });
		await expect(
			page.getByText(/AIモデルをロード中|AI背景削除を実行中/),
		).toHaveCount(0);
		await expect(page.getByRole('switch')).toBeEnabled();
		// 処理失敗のエラーも支援技術へ伝わる（#880 候補9）
		await expect(page.getByRole('alert')).toContainText(
			'処理の準備に失敗しました。',
		);
	});

	test('非対応形式のファイルはエラー文だけを role="alert" で伝え、閉じると消える（#880 候補9）', async ({
		page,
	}) => {
		await page
			.locator('input[type="file"]')
			.first()
			.setInputFiles({
				name: 'memo.txt',
				mimeType: 'text/plain',
				buffer: Buffer.from('画像ではないファイル'),
			});

		const alert = page.getByRole('alert');
		// 「閉じる」ボタン名は読み上げ対象に含めない
		await expect(alert).toHaveText('対応形式: PNG、JPG、WEBP のみ');
		await page.getByRole('button', { name: '閉じる', exact: true }).click();
		await expect(alert).toHaveCount(0);
	});

	test('ドロップゾーンの button に input を入れ子にせず、クリックでファイル選択が開く（#880 候補6）', async ({
		page,
	}) => {
		let opened = 0;
		page.on('filechooser', () => opened++);
		await expect(page.locator('button input')).toHaveCount(0);
		await expect(page.getByLabel('背景を削除する画像を選択')).toHaveCount(1);
		await page
			.getByRole('button', { name: /画像をドラッグ＆ドロップ/ })
			.click();
		await expect.poll(() => opened).toBe(1);
	});

	test('読めない画像・大きすぎる画像を背景に選ぶと理由を伝え、読める画像なら合成する（#880 候補6）', async ({
		page,
	}) => {
		// AIモデルの代わりに、2x2の半透明画像を返すWorkerへ差し替える
		await page.context().route('**/bg-remove.worker*.js', (route) =>
			route.fulfill({
				contentType: 'text/javascript',
				body: `self.onmessage = (e) => {
					const { id } = e.data;
					self.postMessage({ type: 'progress', id, payload: { status: 'ready' } });
					const data = new Uint8ClampedArray(16).fill(128).buffer;
					self.postMessage({ type: 'result', id, width: 2, height: 2, data }, [data]);
				};`,
			}),
		);
		await page
			.locator('input[type="file"]')
			.first()
			.setInputFiles('tests/e2e/fixtures/sample-400x300.png');
		const result = page.getByAltText('背景削除後の画像');
		await expect(result).toBeVisible();
		const transparentSrc = await result.getAttribute('src');

		const bgInput = page.locator('input[type="file"][accept="image/*"]');
		const alert = page.getByRole('alert');

		// 先に色背景を合成しておき、失敗時に前の背景が残らないことも確認する
		await page.getByTitle('#3b82f6').click();
		await expect(result).not.toHaveAttribute('src', transparentSrc ?? '');
		await bgInput.setInputFiles({
			name: 'broken.png',
			mimeType: 'image/png',
			buffer: Buffer.from('画像ではないデータ'),
		});
		await expect(alert).toContainText('背景画像を読み込めませんでした');
		await expect(result).toHaveAttribute('src', transparentSrc ?? '');

		await bgInput.setInputFiles({
			name: 'large.png',
			mimeType: 'image/png',
			buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
		});
		await expect(alert).toHaveText('背景画像は20MB以下にしてください');

		await bgInput.setInputFiles('tests/e2e/fixtures/sample-400x300.png');
		await expect(alert).toHaveCount(0);
		await expect(result).not.toHaveAttribute('src', transparentSrc ?? '');
		await expect(page.getByLabel('背景に使う画像を選択')).toHaveCount(1);
	});
});
