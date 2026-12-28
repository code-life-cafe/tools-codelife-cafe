import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

test.describe('CSV文字化け修復ツール', () => {
	test.beforeEach(async ({ page, createToolPage }) => {
		const toolPage = createToolPage('csv-fixer');
		await toolPage.goto();
		await toolPage.expectSafetyBadge();
		// Reactのハイドレーションを待機（input[type="file"]はマウント後にのみレンダリングされるため）
		await page.waitForSelector('input[type="file"]', { state: 'attached' });
	});

	test('Shift_JISファイルが正しく検出・変換されること', async ({ page }) => {
		// Check elements exist
		await expect(
			page.getByRole('button', { name: 'ファイルを選択', exact: true }),
		).toBeVisible();

		// Setup file to upload
		await page
			.locator('input[type="file"]')
			.setInputFiles(
				path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'shift_jis.csv'),
			);

		// Wait for detection and preview
		await expect(page.getByText('現在のエンコーディング')).toBeVisible();
		await expect(page.getByText('Shift_JIS').first()).toBeVisible();

		// Check preview data (should decode properly without mojibake)
		await expect(page.getByRole('cell', { name: '山田太郎' })).toBeVisible();

		// Verify Output settings defaults
		const _outputEncodingSelect = page.getByRole('combobox', {
			name: '出力エンコーディング',
		});
		await expect(page.getByText('UTF-8 (推奨)')).toBeVisible();

		// Start download
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '変換してダウンロード' }).click();
		const download = await downloadPromise;

		expect(download.suggestedFilename()).toBe('shift_jis_converted.csv');
	});

	test('無効なファイルフォーマットが拒否されること', async ({ page }) => {
		await page
			.locator('input[type="file"]')
			.setInputFiles(
				path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'invalid.xlsx'),
			);

		// Check error message
		await expect(
			page.getByText('CSV、TSV、TXTファイルのみ対応しています。'),
		).toBeVisible();
	});

	test('上限10MiBの案内があり、超過ファイルを読まずに拒否して再選択できる（#592）', async ({
		page,
	}) => {
		await expect(page.getByText('上限10MiB（10,485,760バイト）')).toBeVisible();
		// arrayBufferを呼べば失敗させる。サイズ検証がファイル読込より先であることも確認する。
		await page.evaluate(() => {
			const original = File.prototype.arrayBuffer;
			File.prototype.arrayBuffer = function () {
				if (this.name === 'large.csv')
					throw new Error('超過ファイルを読んではいけません');
				return original.call(this);
			};
		});
		await page.locator('input[type="file"]').setInputFiles({
			name: 'large.csv',
			mimeType: 'text/csv',
			buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 65),
		});
		await expect(page.getByRole('alert')).toContainText('上限: 10MiB');
		await expect(
			page.getByRole('button', { name: 'ファイルを選択', exact: true }),
		).toBeEnabled();
		await page
			.locator('input[type="file"]')
			.setInputFiles(
				path.join(process.cwd(), 'tests/e2e/fixtures/shift_jis.csv'),
			);
		await expect(page.getByRole('cell', { name: '山田太郎' })).toBeVisible();
	});

	test('読み込み中の段階を表示し、解析完了まで進む（#592）', async ({
		page,
	}) => {
		await page.evaluate(() => {
			const original = File.prototype.arrayBuffer;
			File.prototype.arrayBuffer = async function () {
				await new Promise<void>((resolve) => {
					document.addEventListener('csv-test-read', () => resolve(), {
						once: true,
					});
				});
				return original.call(this);
			};
		});
		await page.locator('input[type="file"]').setInputFiles({
			name: 'small.csv',
			mimeType: 'text/csv',
			buffer: Buffer.from('名前,値\n試験,1'),
		});
		await expect(page.getByRole('status')).toContainText(
			'1/2 読み込み・文字コード判定中',
		);
		await expect(
			page.getByRole('button', { name: '読み込み中...' }),
		).toBeDisabled();
		await page.evaluate(() =>
			document.dispatchEvent(new Event('csv-test-read')),
		);
		await expect(
			page.getByRole('cell', { name: '試験', exact: true }),
		).toBeVisible();
		await expect(page.getByRole('status')).toHaveText('解析完了');
	});

	test('即時変換モードが動作すること', async ({ page, context: _context }) => {
		// Enable instant mode
		await page.getByRole('switch', { name: '即時変換モード' }).click();

		// Setup download listener BEFORE file upload
		const downloadPromise = page.waitForEvent('download');

		// Upload file
		await page
			.locator('input[type="file"]')
			.setInputFiles(
				path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'shift_jis.csv'),
			);

		// Should download automatically
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('shift_jis_converted.csv');

		// UI should show 'done' state
		await expect(
			page.getByRole('button', { name: 'ダウンロード完了' }),
		).toBeVisible();
	});
	test('EUC-JPファイルが正しく検出され、警告が出ないこと', async ({ page }) => {
		// Choose file
		await page
			.locator('input[type="file"]')
			.setInputFiles(
				path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'euc_jp.csv'),
			);

		// Verify the file was detected as EUC-JP
		await expect(page.getByText('現在のエンコーディング')).toBeVisible();
		await expect(page.getByText('EUC-JP').first()).toBeVisible();

		// Verify NOT showing low confidence alert
		await expect(
			page.getByText('エンコーディングの自動検出の信頼度が低いです'),
		).not.toBeVisible();
	});

	test('UTF-8ファイル（BOMあり）が正しく検出・変換されること', async ({
		page,
	}) => {
		await page
			.locator('input[type="file"]')
			.setInputFiles(
				path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'utf8_bom.csv'),
			);

		await expect(page.getByText('現在のエンコーディング')).toBeVisible();
		await expect(page.getByText('UTF-8').first()).toBeVisible();

		await expect(
			page.getByLabel('BOM (バイトオーダーマーク) を付与する'),
		).toBeChecked();

		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '変換してダウンロード' }).click();
		const download = await downloadPromise;

		expect(download.suggestedFilename()).toBe('utf8_bom_converted.csv');
	});

	test('手動でエンコーディングを変更するとプレビューが更新されること', async ({
		page,
	}) => {
		await page
			.locator('input[type="file"]')
			.setInputFiles(
				path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'utf8_no_bom.csv'),
			);
		await expect(page.getByText('UTF-8').first()).toBeVisible();
		await expect(page.getByRole('cell', { name: '山田太郎' })).toBeVisible();

		await page.locator('button[role="combobox"]').first().click();
		await page.getByRole('option', { name: 'Shift_JIS' }).click();

		await expect(
			page.getByRole('cell', { name: '山田太郎' }),
		).not.toBeVisible();
	});

	test('即時モードONで低信頼度の場合は自動ダウンロードが発火せずフォールバックされること', async ({
		page,
	}) => {
		await page.getByRole('switch', { name: '即時変換モード' }).click();

		let downloadCount = 0;
		page.on('download', () => downloadCount++);

		await page
			.locator('input[type="file"]')
			.setInputFiles(
				path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'small.csv'),
			);

		await expect(
			page.getByText('エンコーディングの自動検出の信頼度が低いです'),
		).toBeVisible();

		// フォールバックボタンの表示を待つことで、自動ダウンロード判定処理が
		// 完了済みであることを保証してから未発火を検証する
		await expect(
			page.getByRole('button', { name: '変換してダウンロード' }),
		).toBeVisible();
		expect(downloadCount).toBe(0);
	});

	test('即時変換モードONで変換に失敗した場合、エラーメッセージが表示されること', async ({
		page,
	}) => {
		// 変換処理そのものではなく、ダウンロードトリガー（URL.createObjectURL）を
		// 失敗させることで、両モード共通のダウンロード処理経路で例外を再現する。
		// beforeEach で既に読み込み済みのページには追加時点で反映されないため reload する。
		await page.addInitScript(() => {
			window.URL.createObjectURL = () => {
				throw new Error('mock createObjectURL failure');
			};
		});
		await page.reload();
		await page.waitForSelector('input[type="file"]', { state: 'attached' });

		await page.getByRole('switch', { name: '即時変換モード' }).click();

		await page
			.locator('input[type="file"]')
			.setInputFiles(
				path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'shift_jis.csv'),
			);

		await expect(
			page.getByText(
				'変換中にエラーが発生しました。エンコーディングを変更して再度お試しください。',
			),
		).toBeVisible();
	});

	test('通常ダウンロードで変換に失敗した場合、エラーメッセージが表示されること', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			window.URL.createObjectURL = () => {
				throw new Error('mock createObjectURL failure');
			};
		});
		await page.reload();
		await page.waitForSelector('input[type="file"]', { state: 'attached' });

		await page
			.locator('input[type="file"]')
			.setInputFiles(
				path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'shift_jis.csv'),
			);

		await page.getByRole('button', { name: '変換してダウンロード' }).click();

		await expect(
			page.getByText(
				'変換中にエラーが発生しました。エンコーディングを変更して再度お試しください。',
			),
		).toBeVisible();
	});
	test('ドロップゾーンに入れ子の操作部品がなく、キーボード・クリック・ドロップで選べる（#747）', async ({
		page,
	}) => {
		// 押す直前に waitForEvent すると待ち受けの有効化が間に合わないことがあるため、先に登録する（#966）
		let opened = 0;
		page.on('filechooser', () => opened++);
		const zone = page.getByTestId('csv-drop-zone');
		const selectButton = page.getByRole('button', {
			name: 'ファイルを選択',
			exact: true,
		});
		// 枠自体は操作部品ではなく、中のボタンだけがフォーカスを受ける
		await expect(zone).not.toHaveAttribute('role');
		await expect(zone).not.toHaveAttribute('tabindex');
		await expect(page.locator('[role="button"] button')).toHaveCount(0);

		for (const [index, key] of ['Enter', ' '].entries()) {
			await selectButton.focus();
			await page.keyboard.press(key);
			await expect.poll(() => opened).toBe(index + 1);
		}

		await zone.click({ position: { x: 10, y: 10 } });
		await expect.poll(() => opened).toBe(3);

		const dataTransfer = await page.evaluateHandle(() => {
			const dt = new DataTransfer();
			dt.items.add(
				new File(['名前,値\nドロップ,1'], 'drop.csv', { type: 'text/csv' }),
			);
			return dt;
		});
		await zone.dispatchEvent('drop', { dataTransfer });
		await expect(
			page.getByRole('cell', { name: 'ドロップ', exact: true }),
		).toBeVisible();
	});
});

test.describe('表せない文字の知らせ・出力名・行数（#1106）', () => {
	const LOSSY_CSV =
		'名前,備考\r\n山田太郎,ありがとう😀\r\n𠮷田,Café—한글😀\r\n';

	async function uploadText(page: Page, name: string, text: string) {
		await page.locator('input[type="file"]').setInputFiles({
			name,
			mimeType: 'text/csv',
			buffer: Buffer.from(text, 'utf-8'),
		});
		await expect(page.getByText('現在のエンコーディング')).toBeVisible();
	}

	async function chooseOutput(page: Page, option: string) {
		await page.getByRole('combobox', { name: '出力エンコーディング' }).click();
		await page.getByRole('option', { name: option }).click();
	}

	test.beforeEach(async ({ page, createToolPage }) => {
		await createToolPage('csv-fixer').goto();
		await page.waitForSelector('input[type="file"]', { state: 'attached' });
	});

	test('Shift_JIS で表せない文字があると、保存の前に数と例を知らせる。やめると保存しない', async ({
		page,
	}) => {
		let downloadCount = 0;
		page.on('download', () => downloadCount++);
		await uploadText(page, 'customers.csv', LOSSY_CSV);
		await chooseOutput(page, 'Shift_JIS');
		const button = page.getByRole('button', { name: '変換してダウンロード' });
		await button.click();

		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();
		await expect(
			dialog.getByRole('heading', {
				name: 'Shift_JISで表せない文字が7個あります',
			}),
		).toBeVisible();
		await expect(dialog).toContainText('「?」に置き換わり、元に戻せません');
		const items = dialog.getByRole('listitem');
		await expect(items.nth(0)).toHaveText('「😀」（U+1F600）2行目 ほか1か所');
		await expect(items.nth(1)).toHaveText('「𠮷」（U+20BB7）3行目');
		await expect(items.nth(2)).toHaveText('「é」（U+00E9）3行目');
		await expect(items.nth(3)).toHaveText('「—」（U+2014）3行目');
		await expect(items.nth(4)).toHaveText('「한」（U+D55C）3行目');
		await expect(items.nth(5)).toHaveText('ほか1種類');
		expect(downloadCount).toBe(0);

		await dialog.getByRole('button', { name: 'キャンセル' }).click();
		await expect(dialog).toBeHidden();
		// 保存せず、もう一度押せる状態に戻り、フォーカスは押したボタンへ戻る
		await expect(button).toBeEnabled();
		await expect(button).toBeFocused();
		expect(downloadCount).toBe(0);

		// Esc で閉じても保存しない
		await button.click();
		await expect(dialog).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		await expect(button).toBeEnabled();
		expect(downloadCount).toBe(0);
	});

	test('知らせを見て続けたときだけ、「?」に置き換えた Shift_JIS のファイルを保存する', async ({
		page,
	}) => {
		await uploadText(page, 'customers.csv', LOSSY_CSV);
		await chooseOutput(page, 'Shift_JIS');
		await page.getByRole('button', { name: '変換してダウンロード' }).click();
		const downloadPromise = page.waitForEvent('download');
		await page
			.getByRole('dialog')
			.getByRole('button', { name: '「?」に置き換えて保存' })
			.click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('customers_converted.csv');
		const bytes = await readFile(await download.path());
		expect(new TextDecoder('shift-jis').decode(bytes)).toBe(
			'名前,備考\r\n山田太郎,ありがとう?\r\n?田,Caf?????\r\n',
		);
		await expect(page.getByRole('dialog')).toBeHidden();
	});

	test('「UTF-8（BOM付き）で保存」を選ぶと、すべての文字を保ったまま保存し、出力設定も UTF-8 になる', async ({
		page,
	}) => {
		await uploadText(page, 'customers.csv', LOSSY_CSV);
		await chooseOutput(page, 'Shift_JIS');
		await page.getByRole('button', { name: '変換してダウンロード' }).click();
		const downloadPromise = page.waitForEvent('download');
		await page
			.getByRole('dialog')
			.getByRole('button', { name: 'UTF-8（BOM付き）で保存' })
			.click();
		const download = await downloadPromise;
		const bytes = await readFile(await download.path());
		expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		expect(bytes.subarray(3).toString('utf-8')).toBe(LOSSY_CSV);
		await expect(
			page.getByRole('combobox', { name: '出力エンコーディング' }),
		).toContainText('UTF-8');
		await expect(page.getByRole('checkbox', { name: /BOM/ })).toBeChecked();
	});

	test('EUC-JP でも知らせる（é は表せるので数えない）', async ({ page }) => {
		await uploadText(page, 'customers.csv', LOSSY_CSV);
		await chooseOutput(page, 'EUC-JP');
		await page.getByRole('button', { name: '変換してダウンロード' }).click();
		const dialog = page.getByRole('dialog');
		await expect(
			dialog.getByRole('heading', {
				name: 'EUC-JPで表せない文字が6個あります',
			}),
		).toBeVisible();
		await expect(dialog).not.toContainText('「é」');
	});

	test('表せない文字がなければ、Shift_JIS へも知らせなしで保存する', async ({
		page,
	}) => {
		await uploadText(
			page,
			'clean.csv',
			'名前,備考\r\n髙橋,①㈱ｱｲｳ\r\n山田,本当?\r\n',
		);
		await chooseOutput(page, 'Shift_JIS');
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: '変換してダウンロード' }).click();
		const download = await downloadPromise;
		await expect(page.getByRole('dialog')).toHaveCount(0);
		const bytes = await readFile(await download.path());
		expect(new TextDecoder('shift-jis').decode(bytes)).toBe(
			'名前,備考\r\n髙橋,①㈱ｱｲｳ\r\n山田,本当?\r\n',
		);
	});

	test('即時変換モードでも、表せない文字があれば自動で保存せずに知らせる', async ({
		page,
	}) => {
		// 出力を Shift_JIS にした設定を保存してから、即時変換モードで入れ直す
		await uploadText(page, 'first.csv', LOSSY_CSV.repeat(8));
		await chooseOutput(page, 'Shift_JIS');
		await page.getByRole('button', { name: '別のファイルを変換' }).click();
		await page.getByRole('switch', { name: '即時変換モード' }).click();

		let downloadCount = 0;
		page.on('download', () => downloadCount++);
		await uploadText(page, 'customers.csv', LOSSY_CSV.repeat(8));
		const dialog = page.getByRole('dialog');
		await expect(
			dialog.getByRole('heading', {
				name: 'Shift_JISで表せない文字が56個あります',
			}),
		).toBeVisible();
		expect(downloadCount).toBe(0);
		await dialog.getByRole('button', { name: 'キャンセル' }).click();
		await expect(dialog).toBeHidden();
		await expect(
			page.getByRole('button', { name: '変換してダウンロード' }),
		).toBeEnabled();
		expect(downloadCount).toBe(0);
	});

	test('即時変換モードで知らせを見て選ぶと、選んだとおりに保存する', async ({
		page,
	}) => {
		// 短すぎると判別の確かさが低く、即時変換が動かないので、くり返して長くする
		const source = LOSSY_CSV.repeat(8);
		await uploadText(page, 'first.csv', source);
		await chooseOutput(page, 'Shift_JIS');
		await page.getByRole('button', { name: '別のファイルを変換' }).click();
		await page.getByRole('switch', { name: '即時変換モード' }).click();

		// 「?」に置き換えて保存
		await uploadText(page, 'customers.csv', source);
		let downloadPromise = page.waitForEvent('download');
		await page
			.getByRole('dialog')
			.getByRole('button', { name: '「?」に置き換えて保存' })
			.click();
		let bytes = await readFile(await (await downloadPromise).path());
		expect(new TextDecoder('shift-jis').decode(bytes)).toBe(
			'名前,備考\r\n山田太郎,ありがとう?\r\n?田,Caf?????\r\n'.repeat(8),
		);

		// UTF-8（BOM付き）で保存
		await page.getByRole('button', { name: '別のファイルを変換' }).click();
		await uploadText(page, 'customers.csv', source);
		downloadPromise = page.waitForEvent('download');
		await page
			.getByRole('dialog')
			.getByRole('button', { name: 'UTF-8（BOM付き）で保存' })
			.click();
		bytes = await readFile(await (await downloadPromise).path());
		expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		expect(bytes.subarray(3).toString('utf-8')).toBe(source);
	});

	test('.tsv と .txt は、出力のファイル名でも拡張子を保つ', async ({
		page,
	}) => {
		for (const [name, expected] of [
			['data3.tsv', 'data3_converted.tsv'],
			['memo.txt', 'memo_converted.txt'],
		]) {
			await uploadText(page, name, '名前\t金額\r\n山田\t100\r\n');
			const downloadPromise = page.waitForEvent('download');
			await page.getByRole('button', { name: '変換してダウンロード' }).click();
			expect((await downloadPromise).suggestedFilename()).toBe(expected);
			await page.getByRole('button', { name: '別のファイルを変換' }).click();
		}
	});

	test('推定行数は、最後の改行のあとの空の行を数えない', async ({ page }) => {
		for (const text of ['a,b\nc,d\ne,f\n', 'a,b\nc,d\ne,f']) {
			await uploadText(page, 'rows.csv', text);
			await expect(
				page.getByText('推定行数').locator('xpath=..'),
			).toContainText('3');
			await expect(
				page.getByText('推定行数').locator('xpath=..'),
			).not.toContainText('4');
			await page.getByRole('button', { name: '別のファイルを変換' }).click();
		}
	});
});
