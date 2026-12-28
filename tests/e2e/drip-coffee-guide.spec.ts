import { expect, test } from './fixtures/base';

test.describe('ドリップコーヒー抽出ガイド', () => {
	test('ページが正しく表示されること（未ログイン・SafetyBadge）', async ({
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();
		await toolPage.expectTitle('ドリップコーヒー抽出ガイド');
		await toolPage.expectSafetyBadge();
	});

	test('プリセット5種が表示され、豆量変更で総湯量が比例スケールされること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();

		const recipeList = page.getByRole('list', { name: 'レシピ一覧' });
		await expect(recipeList.locator('button[aria-pressed]')).toHaveCount(5);
		await expect(recipeList.getByText('4:6メソッド')).toBeVisible();
		await expect(recipeList.getByText('Hoffmann 1-Cup')).toBeVisible();
		await expect(recipeList.getByText('ベーシック3投')).toBeVisible();
		await expect(recipeList.getByText('THE NEO BREW（V60 NEO）')).toBeVisible();
		await expect(recipeList.getByText('Switch 新ハイブリッド')).toBeVisible();

		// 4:6メソッド（20g -> 300ml）を選択し、豆量を2倍にすると総湯量も2倍になる
		await recipeList.getByRole('button', { name: /4:6メソッド/ }).click();
		const doseInput = page.getByLabel('豆量', { exact: true });
		await doseInput.fill('40');
		await expect(page.getByText('600ml')).toBeVisible();
	});

	test('エスプレッソ・浸漬用の抽出器具が選択肢に存在しないこと', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();

		await page.getByRole('tab', { name: 'レシピ' }).click();
		await page.getByRole('button', { name: '新しいレシピを作る' }).click();
		await page.getByLabel('抽出器具').click();

		await expect(
			page.getByRole('option', { name: /Espresso|エスプレッソ/ }),
		).toHaveCount(0);
		await expect(
			page.getByRole('option', { name: /AeroPress|French Press|浸漬/ }),
		).toHaveCount(0);
		await expect(
			page.getByRole('option', { name: 'V60', exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole('option', { name: 'V60 NEO', exact: true }),
		).toBeVisible();
	});

	test('プリセットからガイドを開始し、完了後の記録フォームにパラメータが反映され保存できること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();

		await page.getByRole('button', { name: /ベーシック3投/ }).click();
		await page.getByRole('button', { name: 'ガイド開始' }).click();

		await expect(page.getByTestId('guide-timer')).toBeVisible();
		await expect(page.getByText('STEP 1 / 4')).toBeVisible();

		// カウントダウンが表示されていればスキップして進める
		const skipButton = page.getByRole('button', { name: '今すぐ開始' }).first();
		if (await skipButton.isVisible()) {
			await skipButton.click();
		}

		await page.waitForTimeout(1200);
		await page.getByTestId('guide-complete-button').click({ force: true });

		// フォームが開き、メソッド・豆量・総湯量等が自動入力されている
		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();
		await expect(dialog.getByLabel('豆量', { exact: true })).toHaveValue('15');
		await expect(dialog.getByLabel('総湯量', { exact: true })).toHaveValue(
			'250',
		);
		// yield_g（抽出量）は空のまま
		await expect(dialog.getByLabel('抽出量', { exact: true })).toHaveValue('');

		await dialog.getByLabel('豆名').fill('エチオピア イルガチェフェ');
		await dialog.getByLabel('抽出量', { exact: true }).fill('250');
		await dialog.getByRole('button', { name: '保存する' }).click();
		await expect(dialog).toBeHidden();

		await page.getByRole('tab', { name: '履歴' }).click();
		await expect(page.getByText('エチオピア イルガチェフェ')).toBeVisible();
	});

	test('保存後に一覧・詳細で再表示でき、前回値（メモ以外）が次回新規フォームにプリフィルされ、メモは空欄で開始すること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();

		await page.getByRole('button', { name: /ベーシック3投/ }).click();
		await page.getByRole('button', { name: 'ガイドなしで記録' }).click();
		const firstDialog = page.getByRole('dialog');
		await firstDialog.getByLabel('豆名').fill('ケニア AA');
		await firstDialog.getByLabel('豆量', { exact: true }).fill('15');
		await firstDialog.getByLabel('抽出量', { exact: true }).fill('250');
		await firstDialog.getByLabel('抽出時間').fill('180');
		await firstDialog.getByLabel('メモ').fill('前回の美味しいメモ');
		await firstDialog.getByRole('button', { name: '保存する' }).click();
		await expect(firstDialog).toBeHidden();

		// 履歴詳細を開く
		await page.getByRole('tab', { name: '履歴' }).click();
		await page.getByText('ケニア AA').click();
		const detailDialog = page.getByRole('dialog');
		await expect(detailDialog).toContainText('ケニア AA');
		await expect(detailDialog).toContainText('前回の美味しいメモ');

		// 編集時はメモが保持されている
		await detailDialog.getByRole('button', { name: '編集' }).click();
		const editDialog = page.getByRole('dialog', { name: '記録を編集' });
		await expect(editDialog).toBeVisible();
		await expect(editDialog.getByLabel('メモ')).toHaveValue(
			'前回の美味しいメモ',
		);
		await editDialog.getByRole('button', { name: 'キャンセル' }).click();
		await expect(editDialog).toBeHidden();

		// 次の新規記録フォームで前回値（豆名等）がプリフィルされるが、メモは空欄
		await page.getByRole('tab', { name: '抽出' }).click();
		await page.getByRole('button', { name: 'ガイドなしで記録' }).click();
		const nextDialog = page.getByRole('dialog', { name: '抽出を記録' });
		await expect(nextDialog).toBeVisible();
		await expect(nextDialog.getByLabel('豆名')).toHaveValue('ケニア AA');
		await expect(nextDialog.getByLabel('メモ')).toHaveValue('');
	});

	test('ガイド開始時にカウントダウンが表示され、スキップまたはタイマー開始すること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();

		await page.getByRole('button', { name: /4:6メソッド/ }).click();
		await page.getByRole('button', { name: 'ガイド開始' }).click();

		// カウントダウン表示の確認
		await expect(page.getByTestId('guide-countdown')).toBeVisible();
		await expect(page.getByText('準備')).toBeVisible();

		// 「今すぐ開始」でスキップ
		await page.getByRole('button', { name: '今すぐ開始' }).first().click();
		await expect(page.getByTestId('guide-countdown')).toBeHidden();
		await expect(page.getByTestId('guide-timer')).toBeVisible();
	});

	test('ガイド画面がSplit Deck UIで表示され、累計gで注湯指示が出ること（増分表記+60gなし）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();

		await page.getByRole('button', { name: /4:6メソッド/ }).click();
		await page.getByRole('button', { name: 'ガイド開始' }).click();

		// スキップしてタイマースタート
		const skipButton = page.getByRole('button', { name: '今すぐ開始' }).first();
		if (await skipButton.isVisible()) {
			await skipButton.click();
		}

		// STEP 1 / 6 および累計g指示「このステップで 60g まで注ぐ」が表示される
		await expect(page.getByText('STEP 1 / 6')).toBeVisible();
		await expect(page.getByText('このステップで 60g まで注ぐ')).toBeVisible();

		// +60g などの増分表記がガイド画面に出ないこと
		await expect(page.getByText(/\+\d+g/)).toHaveCount(0);
		// 重複していた「スケール目標」表示が出ないこと
		await expect(page.getByText(/スケール目標/)).toHaveCount(0);

		// 右側（または下部）のステップ一覧が表示され、各ステップの累計gが並んでいること
		const stepList = page.getByRole('region', { name: 'ステップ一覧' });
		await expect(stepList).toBeVisible();
		await expect(stepList.getByText('120g', { exact: true })).toBeVisible();
		await expect(stepList.getByText('180g', { exact: true })).toBeVisible();
		await expect(stepList.getByText('240g', { exact: true })).toBeVisible();
		await expect(stepList.getByText('300g', { exact: true })).toBeVisible();

		// 操作ドックの確認（一時停止が主操作、抽出完了が二次ボタン）
		await expect(page.getByRole('button', { name: '一時停止' })).toBeVisible();
		await expect(page.getByTestId('guide-complete-button')).toBeVisible();
	});

	test('豆名の直近サジェストが表示されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();

		await page.getByRole('button', { name: 'ガイドなしで記録' }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByLabel('豆名').fill('グアテマラ');
		await dialog.getByLabel('豆量', { exact: true }).fill('20');
		await dialog.getByLabel('抽出量', { exact: true }).fill('300');
		await dialog.getByLabel('抽出時間').fill('180');
		await dialog.getByRole('button', { name: '保存する' }).click();
		await expect(dialog).toBeHidden();

		await page.getByRole('button', { name: 'ガイドなしで記録' }).click();
		const secondDialog = page.getByRole('dialog');
		await secondDialog.getByLabel('豆名').fill('');
		await secondDialog.getByLabel('豆名').click();
		await expect(
			secondDialog.getByRole('button', { name: 'グアテマラ' }),
		).toBeVisible();
	});

	test('マイレシピの作成・編集・削除ができ、プリセットは編集できないこと', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();

		await page.getByRole('tab', { name: 'レシピ' }).click();

		// プリセットには編集ボタンがなく、複製のみ
		const presetSection = page.locator('section').first();
		await expect(
			presetSection.getByRole('button', { name: '編集' }),
		).toHaveCount(0);
		await expect(
			presetSection.getByRole('button', { name: '複製' }).first(),
		).toBeVisible();

		// マイレシピを作成
		await page.getByRole('button', { name: '新しいレシピを作る' }).click();
		const editorDialog = page.getByRole('dialog');
		await editorDialog.getByLabel('レシピ名').fill('E2Eテストレシピ');
		await editorDialog.getByLabel('基準豆量（g）').fill('16');
		await editorDialog.getByLabel('注湯量(ml)').first().fill('260');
		await editorDialog.getByRole('button', { name: '保存する' }).click();
		await expect(page.getByText('E2Eテストレシピ')).toBeVisible();

		// 編集
		await page
			.locator('li', { hasText: 'E2Eテストレシピ' })
			.getByRole('button', { name: '編集' })
			.click();
		const editDialog = page.getByRole('dialog');
		await editDialog.getByLabel('レシピ名').fill('E2Eテストレシピ改');
		await editDialog.getByRole('button', { name: '保存する' }).click();
		await expect(page.getByText('E2Eテストレシピ改')).toBeVisible();

		// 削除
		await page
			.locator('li', { hasText: 'E2Eテストレシピ改' })
			.getByRole('button', { name: '削除' })
			.click();
		await page
			.getByRole('dialog')
			.getByRole('button', { name: '削除する' })
			.click();
		await expect(page.getByText('E2Eテストレシピ改')).toHaveCount(0);
	});

	test('抽出タブでもマイレシピを編集でき、プリセットには編集ボタンが出ないこと', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();

		// マイレシピを作成
		await page.getByRole('tab', { name: 'レシピ' }).click();
		await page.getByRole('button', { name: '新しいレシピを作る' }).click();
		const createDialog = page.getByRole('dialog');
		await createDialog.getByLabel('レシピ名').fill('抽出タブ編集用レシピ');
		await createDialog.getByLabel('基準豆量（g）').fill('16');
		await createDialog.getByLabel('注湯量(ml)').first().fill('260');
		await createDialog.getByRole('button', { name: '保存する' }).click();
		await expect(page.getByText('抽出タブ編集用レシピ')).toBeVisible();

		// 抽出タブへ戻り、プリセットを選択中は編集ボタンが出ないことを確認
		await page.getByRole('tab', { name: '抽出' }).click();
		const recipeList = page.getByRole('list', { name: 'レシピ一覧' });
		await recipeList.getByRole('button', { name: /4:6メソッド/ }).click();
		await expect(
			page.getByRole('button', { name: 'レシピを編集' }),
		).toHaveCount(0);

		// マイレシピを選択すると編集ボタンが表示され、編集できる
		await recipeList
			.getByRole('button', { name: /抽出タブ編集用レシピ/ })
			.click();
		await page.getByRole('button', { name: 'レシピを編集' }).click();
		const editDialog = page.getByRole('dialog');
		await editDialog.getByLabel('レシピ名').fill('抽出タブ編集用レシピ改');
		await editDialog.getByRole('button', { name: '保存する' }).click();
		await expect(
			// #1089: 選択中のレシピ名は、h1 の直後の見出しなので h2
			page.getByRole('heading', { name: '抽出タブ編集用レシピ改', level: 2 }),
		).toBeVisible();
	});

	test('JSON書き出し→読み込み（置換）でbrew件数が一致すること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();

		await page.getByRole('button', { name: 'ガイドなしで記録' }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByLabel('豆名').fill('ブラジル');
		await dialog.getByLabel('豆量', { exact: true }).fill('20');
		await dialog.getByLabel('抽出量', { exact: true }).fill('300');
		await dialog.getByLabel('抽出時間').fill('180');
		await dialog.getByRole('button', { name: '保存する' }).click();
		await expect(dialog).toBeHidden();

		await page.getByRole('tab', { name: '設定' }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'JSONを書き出す' }).click(),
		]);
		const filePath = await download.path();
		expect(filePath).toBeTruthy();

		await page.getByRole('button', { name: 'JSONを読み込む' }).click();
		const fileInput = page.locator('input[type="file"]');
		if (filePath) {
			await fileInput.setInputFiles(filePath);
		}

		const importDialog = page.getByRole('dialog');
		await expect(importDialog.getByText(/置換後: レシピ/)).toBeVisible();
		await importDialog.getByRole('button', { name: '置換する' }).click();
		await expect(importDialog).toBeHidden();

		await page.getByRole('tab', { name: '履歴' }).click();
		await expect(page.getByText('ブラジル')).toBeVisible();
	});

	test('壊れたJSONは拒否され、既存データが消えないこと', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		await toolPage.goto();

		await page.getByRole('button', { name: 'ガイドなしで記録' }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByLabel('豆名').fill('コロンビア');
		await dialog.getByLabel('豆量', { exact: true }).fill('20');
		await dialog.getByLabel('抽出量', { exact: true }).fill('300');
		await dialog.getByLabel('抽出時間').fill('180');
		await dialog.getByRole('button', { name: '保存する' }).click();
		await expect(dialog).toBeHidden();

		await page.getByRole('tab', { name: '設定' }).click();
		await page.getByRole('button', { name: 'JSONを読み込む' }).click();
		const fileInput = page.locator('input[type="file"]');
		await fileInput.setInputFiles({
			name: 'broken.json',
			mimeType: 'application/json',
			buffer: Buffer.from('{not valid json'),
		});

		await expect(page.getByRole('alert')).toContainText('JSON');

		await page.getByRole('tab', { name: '履歴' }).click();
		await expect(page.getByText('コロンビア')).toBeVisible();
	});

	test('記録本文をネットワークに送信しないこと（tool_runイベントにslugのみ）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		const events: string[] = [];
		await page.route('**/api/event', (route) => {
			events.push(route.request().postData() ?? '');
			route.fulfill({ status: 200, body: '{}' });
		});
		await toolPage.goto();

		await page.getByRole('button', { name: 'ガイドなしで記録' }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByLabel('豆名').fill('機密の豆名メモ情報');
		await dialog.getByLabel('豆量', { exact: true }).fill('20');
		await dialog.getByLabel('抽出量', { exact: true }).fill('300');
		await dialog.getByLabel('抽出時間').fill('180');
		await dialog
			.getByLabel('メモ')
			.fill('絶対に送信されてはいけない秘密のメモ');
		await dialog.getByRole('button', { name: '保存する' }).click();
		await expect(dialog).toBeHidden();
		await page.waitForTimeout(300);

		for (const body of events) {
			expect(body).not.toContain('機密の豆名メモ情報');
			expect(body).not.toContain('絶対に送信されてはいけない秘密のメモ');
		}
	});

	test('旧データ（V60 NEO・Switch新ハイブリッド追加前）のユーザーにも2つのプリセットが補完され、重複しないこと', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('drip-coffee-guide');
		const step = (
			order: number,
			time: number,
			ml: number,
			label: string,
			type: string,
		) => ({
			step_order: order,
			time_sec: time,
			pour_amount_ml: ml,
			label,
			action_type: type,
		});
		const legacy = {
			version: 1,
			recipes: [
				{
					id: 'drip-coffee-guide-preset-4-6',
					name: '4:6メソッド',
					method: 'v60',
					dose_g: 20,
					total_water_ml: 300,
					is_preset: true,
					steps: [
						step(1, 0, 300, '注ぐ', 'pour'),
						step(2, 180, 0, '完了', 'finish'),
					],
					updated_at: '2026-08-13T00:00:00.000Z',
				},
				{
					id: 'my-recipe-1',
					name: '旧マイレシピ',
					method: 'v60',
					dose_g: 15,
					total_water_ml: 250,
					is_preset: false,
					steps: [
						step(1, 0, 250, '注ぐ', 'pour'),
						step(2, 150, 0, '完了', 'finish'),
					],
					updated_at: '2026-08-20T00:00:00.000Z',
				},
			],
			brews: [],
		};
		await page.addInitScript((data) => {
			const key = 'tools.codelife.cafe:drip-coffee-guide:v1';
			if (!localStorage.getItem(key)) {
				localStorage.setItem(key, JSON.stringify(data));
			}
		}, legacy);
		await toolPage.goto();

		const recipeList = page.getByRole('list', { name: 'レシピ一覧' });
		await expect(recipeList.getByText('THE NEO BREW（V60 NEO）')).toHaveCount(
			1,
		);
		await expect(recipeList.getByText('Switch 新ハイブリッド')).toHaveCount(1);
		await expect(recipeList.getByText('旧マイレシピ')).toHaveCount(1);

		// 再読み込みしても重複せず、ユーザー自身のレシピも残る
		await page.reload();
		await expect(recipeList.getByText('THE NEO BREW（V60 NEO）')).toHaveCount(
			1,
		);
		await expect(recipeList.getByText('Switch 新ハイブリッド')).toHaveCount(1);
		await expect(recipeList.getByText('旧マイレシピ')).toHaveCount(1);
	});
});
