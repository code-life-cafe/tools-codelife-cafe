import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from './fixtures/base';

const FIXTURES_DIR = path.join(
	process.cwd(),
	'tests',
	'e2e',
	'fixtures',
	'qr-reader',
);
const fixture = (name: string) => path.join(FIXTURES_DIR, name);
const fixtureBase64 = (name: string) =>
	fs.readFileSync(fixture(name)).toString('base64');

test.describe('QRコード読み取りツール', () => {
	test.beforeEach(async ({ page }) => {
		// カメラ映像取得は本テストの対象外（getUserMedia を明示的に拒否させ、
		// 画像アップロードタブへの遷移で操作を継続する）。
		await page.addInitScript(() => {
			// biome-ignore lint/suspicious/noExplicitAny: テスト用モック
			(navigator.mediaDevices as any) ??= {};
			navigator.mediaDevices.getUserMedia = () =>
				Promise.reject(
					new DOMException('Permission denied', 'NotAllowedError'),
				);
		});
	});

	test('ページが正常に読み込まれ、SafetyBadgeが表示される', async ({
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();
		await toolPage.expectSafetyBadge();
	});

	test('カメラ許可拒否時に日本語エラーと画像モードへのリンクが表示される', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await expect(
			page.getByText('カメラへのアクセスが許可されませんでした'),
		).toBeVisible();
		const switchButton = page.getByRole('button', {
			name: '画像から読み取りに切り替える',
		});
		await expect(switchButton).toBeVisible();
		await switchButton.click();

		// 画像アップロードUIに切り替わる
		await expect(
			page.getByText('画像をドラッグ＆ドロップ、またはクリックして選択'),
		).toBeVisible();
	});

	test('単一画像アップロードで1件の結果が正しい値で表示される', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles(fixture('single-qr.png'));

		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(1, {
			timeout: 15000,
		});
		await expect(list).toContainText('https://tools.codelife.cafe/qr-reader');
		await expect(page.getByText('読み取り結果（1件）')).toBeVisible();
	});

	test('1枚に2つのQRを含む画像で2件の結果が同一取得元で表示される', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles(fixture('multi-qr-2codes.png'));

		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(2, {
			timeout: 15000,
		});
		await expect(list).toContainText('multi-qr-2codes.png');
	});

	test('複数ファイルを一度にアップロードすると進捗が表示され完了後に消える', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles([
				fixture('single-qr.png'),
				fixture('vcard-qr.png'),
				fixture('wifi-qr.png'),
			]);

		// 進捗表示（処理中テキスト）が一時的に見える
		await expect(page.getByText(/処理中:/)).toBeVisible({ timeout: 5000 });
		// 完了後は消える
		await expect(page.getByText(/処理中:/)).toHaveCount(0, {
			timeout: 15000,
		});

		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(3);
	});

	test('QRコードが含まれない画像では0件検出のヒントが表示される', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles(fixture('not-a-qr.png'));

		await expect(page.getByText('QRコードが見つかりませんでした')).toBeVisible({
			timeout: 15000,
		});
	});

	test('Workerを読み込めなくても画像の読み取りが終わり、理由を出す（#880 候補1・#1061）', async ({
		page,
		createToolPage,
	}) => {
		await page.context().route('**/qr-reader.worker*.js', (route) =>
			route.fulfill({
				contentType: 'text/javascript',
				body: "throw new Error('e2e: worker load failure');",
			}),
		);
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles(fixture('single-qr.png'));

		// 結果が返らないまま「処理中」で止まらず、QRコードがないときとは別の理由を出す
		await expect(
			page.getByRole('alert').filter({ hasText: '処理の準備に失敗しました' }),
		).toBeVisible({ timeout: 15000 });
		await expect(page.getByText(/^処理中:/)).toHaveCount(0);
		await expect(page.getByText('QRコードが見つかりませんでした')).toHaveCount(
			0,
		);
	});

	test('読み取り部品（wasm）を取得できないと、画像の読み取りはQRコードがないときと別の理由を出し、直れば読み取れる（#1061）', async ({
		page,
		createToolPage,
	}) => {
		let broken = true;
		await page
			.context()
			.route('**/zxing_reader*.wasm', (route) =>
				broken ? route.abort() : route.continue(),
			);
		await createToolPage('qr-reader').goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		const input = page.getByLabel('QRコード画像を選択');
		const alert = page
			.getByRole('alert')
			.filter({ hasText: '処理の準備に失敗しました' });
		const hint = page.getByText('QRコードが見つかりませんでした');
		const items = page
			.getByRole('list', { name: 'QRコード読み取り結果一覧' })
			.getByRole('listitem');

		await input.setInputFiles([
			fixture('single-qr.png'),
			fixture('wifi-qr.png'),
		]);
		await expect(alert).toBeVisible({ timeout: 15000 });
		await expect(page.getByText(/^処理中:/)).toHaveCount(0);
		await expect(hint).toHaveCount(0);

		// 部品を取得できるようになったら、読み込み直さなくても読み取れ、前の理由は消える
		broken = false;
		await input.setInputFiles(fixture('single-qr.png'));
		await expect(items).toHaveCount(1, { timeout: 15000 });
		await expect(alert).toHaveCount(0);

		// QRコードのない画像の案内は変わらない
		await input.setInputFiles(fixture('not-a-qr.png'));
		await expect(hint).toBeVisible({ timeout: 15000 });
		await expect(alert).toHaveCount(0);
	});

	test('一部の画像だけ読み取り部品の準備に失敗しても、読めた結果を残して理由を出す（#1061）', async ({
		page,
		createToolPage,
	}) => {
		// 1つ目の Worker だけ読み込めず、作り直した Worker は動く
		let workers = 0;
		await page.context().route('**/qr-reader.worker*.js', (route) =>
			++workers === 1
				? route.fulfill({
						contentType: 'text/javascript',
						body: "throw new Error('e2e: worker load failure');",
					})
				: route.continue(),
		);
		await createToolPage('qr-reader').goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles([fixture('single-qr.png'), fixture('wifi-qr.png')]);

		await expect(
			page.getByRole('alert').filter({ hasText: '処理の準備に失敗しました' }),
		).toBeVisible({ timeout: 15000 });
		const items = page
			.getByRole('list', { name: 'QRコード読み取り結果一覧' })
			.getByRole('listitem');
		await expect(items).toHaveCount(1);
		await expect(items).toContainText('wifi-qr.png');
		await expect(page.getByText('QRコードが見つかりませんでした')).toHaveCount(
			0,
		);
	});

	test('非対応形式のファイルはエラー文を role="alert" で伝え、名前付きの閉じるボタンで消せる（#880 候補9）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page.getByLabel('QRコード画像を選択').setInputFiles({
			name: 'memo.txt',
			mimeType: 'text/plain',
			buffer: Buffer.from('画像ではないファイル'),
		});

		const alert = page.getByRole('alert');
		await expect(alert).toHaveText('対応形式: PNG、JPG、WEBP、GIF のみ');
		await page.getByRole('button', { name: 'エラーを閉じる' }).click();
		await expect(alert).toHaveCount(0);
	});

	test('画像ドロップゾーンのTab停止は1回で、Enterでファイル選択が開く（#880 候補6）', async ({
		page,
		createToolPage,
	}) => {
		// 押す直前に waitForEvent すると待ち受けの有効化が間に合わないことがあるため、先に登録する
		const choosers: boolean[] = [];
		page.on('filechooser', (chooser) => choosers.push(chooser.isMultiple()));
		await createToolPage('qr-reader').goto();
		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		// button の中に操作部品を入れ子にしない
		await expect(page.locator('button input')).toHaveCount(0);

		const zone = page.getByRole('button', { name: /画像をドラッグ＆ドロップ/ });
		await zone.focus();
		await page.keyboard.press('Enter');
		await expect.poll(() => choosers).toEqual([true]);

		await page.keyboard.press('Tab');
		await expect(zone).not.toBeFocused();
		await expect(page.getByLabel('QRコード画像を選択')).not.toBeFocused();
	});

	test('同じ値を2回読み取ると2件目に重複バッジが表示される', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		const input = page.getByLabel('QRコード画像を選択');
		await input.setInputFiles(fixture('single-qr.png'));

		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(1, {
			timeout: 15000,
		});

		await input.setInputFiles(fixture('single-qr.png'));
		await expect(list.getByRole('listitem')).toHaveCount(2, {
			timeout: 15000,
		});

		await expect(list.getByRole('listitem').first()).toContainText('重複');
		await expect(list.getByRole('listitem').last()).not.toContainText('重複');
	});

	test('CSVエクスポートでBOM付き・数式インジェクション対策済みのCSVがダウンロードされる', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles(fixture('formula-injection-qr.png'));

		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(1, {
			timeout: 15000,
		});

		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: 'CSVエクスポート' }).click();
		const download = await downloadPromise;

		const downloadPath = await download.path();
		const fs = await import('node:fs');
		const buffer = fs.readFileSync(downloadPath ?? '');

		// UTF-8 BOM
		expect(buffer[0]).toBe(0xef);
		expect(buffer[1]).toBe(0xbb);
		expect(buffer[2]).toBe(0xbf);

		const text = buffer.toString('utf-8');
		expect(text).toContain('No,日時,値,形式,取得元,重複');
		// 数式インジェクション対策: 先頭に ' が付与される
		expect(text).toMatch(/'=1\+1/);
	});

	test('画像アップロードで読み取り成功トーストが表示され自動的に消える', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles(fixture('single-qr.png'));

		const toast = page.getByTestId('scan-toast');
		await expect(toast).toContainText('1件検出');
		await expect(toast).toHaveCount(0, { timeout: 3000 });
	});

	test('複数QRを含む画像では検出件数入りトーストが表示される', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles(fixture('multi-qr-2codes.png'));

		await expect(page.getByTestId('scan-toast')).toContainText('2件検出');
	});

	test('prefers-reduced-motion環境でもトーストは表示されるがアニメーションが抑制される', async ({
		page,
		createToolPage,
	}) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles(fixture('single-qr.png'));

		const toast = page.getByTestId('scan-toast');
		await expect(toast).toContainText('1件検出');
		await expect(toast).toHaveAttribute('data-reduced-motion', 'true');
	});

	test('読み取り音トグルがONの状態をリロード後も保持する', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		const beepSwitch = page.getByRole('switch', { name: '読み取り音' });
		await expect(beepSwitch).not.toBeChecked();
		await beepSwitch.click();
		await expect(beepSwitch).toBeChecked();

		await page.reload();
		await expect(
			page.getByRole('switch', { name: '読み取り音' }),
		).toBeChecked();
	});

	test('キーボード操作でタブ・トグル・ボタンを操作できる', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		const cameraTab = page.getByRole('tab', { name: 'カメラで読み取り' });
		await cameraTab.focus();
		await expect(cameraTab).toBeFocused();

		await page.keyboard.press('ArrowRight');
		await expect(
			page.getByRole('tab', { name: '画像から読み取り' }),
		).toBeFocused();

		const autosaveSwitch = page.getByRole('switch', {
			name: '読み取り結果を自動保存',
		});
		await autosaveSwitch.focus();
		await page.keyboard.press(' ');
		await expect(
			page.getByRole('heading', { name: '自動保存を有効にしますか？' }),
		).toBeVisible();
		await page.keyboard.press('Escape');
	});
});

type PastePayload = { name: string; type: string; base64: string };

const pasteFixture = (name: string): PastePayload => ({
	name,
	type: 'image/png',
	base64: fixtureBase64(name),
});

/** 貼り付けと同じ paste イベントを送る。戻り値は「既定の動作が止められたか」 */
async function dispatchPaste(
	page: import('@playwright/test').Page,
	data: { files?: PastePayload[]; text?: string; selector?: string },
): Promise<boolean> {
	return page.evaluate(({ files, text, selector }) => {
		const transfer = new DataTransfer();
		for (const file of files ?? []) {
			const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
			transfer.items.add(new File([bytes], file.name, { type: file.type }));
		}
		if (text !== undefined) transfer.setData('text/plain', text);
		const target = selector ? document.querySelector(selector) : document.body;
		if (!target) throw new Error(`貼り付け先が見つかりません: ${selector}`);
		return !target.dispatchEvent(
			new ClipboardEvent('paste', {
				clipboardData: transfer,
				bubbles: true,
				cancelable: true,
			}),
		);
	}, data);
}

test.describe('QRコード読み取りツール: 画像の貼り付け（#1005）', () => {
	const results = (page: import('@playwright/test').Page) =>
		page
			.getByRole('list', { name: 'QRコード読み取り結果一覧' })
			.getByRole('listitem');
	const imageTab = (page: import('@playwright/test').Page) =>
		page.getByRole('tab', { name: '画像から読み取り' });

	test.beforeEach(async ({ page, createToolPage }) => {
		await page.addInitScript(() => {
			navigator.mediaDevices.getUserMedia = () =>
				Promise.reject(
					new DOMException('Permission denied', 'NotAllowedError'),
				);
		});
		await createToolPage('qr-reader').goto();
	});

	test('最初に開いたカメラのタブで、コピーした画像を Ctrl+V で貼り付けると読み取る', async ({
		page,
		context,
	}) => {
		await expect(
			page.getByText('カメラへのアクセスが許可されませんでした'),
		).toBeVisible();
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.evaluate(async (base64) => {
			const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			await navigator.clipboard.write([
				new ClipboardItem({
					'image/png': new Blob([bytes], { type: 'image/png' }),
				}),
			]);
		}, fixtureBase64('single-qr.png'));
		await page.keyboard.press('Control+V');

		await expect(imageTab(page)).toHaveAttribute('aria-selected', 'true');
		await expect(results(page)).toHaveCount(1, { timeout: 15000 });
		await expect(results(page)).toContainText(
			'https://tools.codelife.cafe/qr-reader',
		);
	});

	test('画像のタブで複数の画像を貼り付けると、すべて読み取る', async ({
		page,
	}) => {
		await imageTab(page).click();
		expect(
			await dispatchPaste(page, {
				files: [pasteFixture('vcard-qr.png'), pasteFixture('wifi-qr.png')],
			}),
		).toBe(true);
		await expect(results(page)).toHaveCount(2, { timeout: 15000 });
		await expect(results(page).filter({ hasText: 'vcard-qr.png' })).toHaveCount(
			1,
		);
		await expect(results(page).filter({ hasText: 'wifi-qr.png' })).toHaveCount(
			1,
		);
	});

	test('貼り付けて読み取ったあと、カメラのタブへ移って戻っても読み直さない', async ({
		page,
	}) => {
		await dispatchPaste(page, { files: [pasteFixture('single-qr.png')] });
		await expect(results(page)).toHaveCount(1, { timeout: 15000 });

		await page.getByRole('tab', { name: 'カメラで読み取り' }).click();
		await expect(
			page.getByText('カメラへのアクセスが許可されませんでした'),
		).toBeVisible();
		await imageTab(page).click();
		// 読み直していれば、処理中の表示が出ているか、もう1件増えている
		expect(
			await page.evaluate(() => ({
				count: document.querySelectorAll(
					'[aria-label="QRコード読み取り結果一覧"] > li',
				).length,
				processing: document
					.querySelector('main')
					?.textContent?.includes('処理中:'),
			})),
		).toEqual({ count: 1, processing: false });
		await dispatchPaste(page, { files: [pasteFixture('vcard-qr.png')] });
		await expect(results(page).first()).toContainText('vcard-qr.png', {
			timeout: 15000,
		});
		await expect(results(page)).toHaveCount(2);
	});

	test('文字だけの貼り付け・入力欄への文字を含む貼り付け・確認の画面を開いている間の貼り付けは受けない', async ({
		page,
	}) => {
		expect(await dispatchPaste(page, { text: 'https://example.com/' })).toBe(
			false,
		);

		await page.evaluate(() => {
			const input = document.createElement('input');
			input.id = 'paste-probe';
			document.body.appendChild(input);
		});
		expect(
			await dispatchPaste(page, {
				files: [pasteFixture('single-qr.png')],
				text: 'A1',
				selector: '#paste-probe',
			}),
		).toBe(false);

		await page.getByRole('switch', { name: '読み取り結果を自動保存' }).click();
		const dialog = page.getByRole('dialog', {
			name: '自動保存を有効にしますか？',
		});
		await expect(dialog).toBeVisible();
		expect(
			await dispatchPaste(page, { files: [pasteFixture('single-qr.png')] }),
		).toBe(false);
		await dialog.getByRole('button', { name: 'キャンセル' }).click();
		await expect(dialog).toHaveCount(0);

		// どれも受けていないので、最初に開いたカメラのタブのまま
		await expect(imageTab(page)).toHaveAttribute('aria-selected', 'false');
		await dispatchPaste(page, { files: [pasteFixture('vcard-qr.png')] });
		await expect(results(page)).toHaveCount(1, { timeout: 15000 });
		await expect(results(page)).toContainText('vcard-qr.png');
	});

	test('サイト内検索を開いている間の貼り付けは受けず、画面を覆わない説明を開いている間は受ける', async ({
		page,
	}) => {
		await page.keyboard.press('Control+k');
		const search = page.getByRole('dialog', { name: /検索/ });
		await expect(search).toBeVisible();
		expect(
			await dispatchPaste(page, { files: [pasteFixture('single-qr.png')] }),
		).toBe(false);
		await expect(imageTab(page)).toHaveAttribute('aria-selected', 'false');
		await page.keyboard.press('Escape');
		await expect(search).toHaveCount(0);

		await page
			.getByRole('button', { name: /^入力データ非送信/ })
			.first()
			.click();
		await expect(page.getByText(/^入力データ非送信: /)).toBeVisible();
		expect(
			await dispatchPaste(page, { files: [pasteFixture('vcard-qr.png')] }),
		).toBe(true);
		await expect(results(page)).toHaveCount(1, { timeout: 15000 });
		await expect(results(page)).toContainText('vcard-qr.png');
	});

	test('高さの低い画面でも、貼り付けたあとに結果と案内が見える位置まで動く', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1366, height: 650 });
		await imageTab(page).click();
		await page.evaluate(() => window.scrollTo(0, 0));

		await dispatchPaste(page, { files: [pasteFixture('single-qr.png')] });
		await expect(results(page)).toHaveCount(1, { timeout: 15000 });
		await expect(
			results(page).getByText('https://tools.codelife.cafe/qr-reader'),
		).toBeInViewport({ ratio: 1 });

		await page.evaluate(() => window.scrollTo(0, 0));
		await dispatchPaste(page, { files: [pasteFixture('not-a-qr.png')] });
		await expect(
			page.getByText('QRコードが見つかりませんでした'),
		).toBeInViewport({ ratio: 1, timeout: 15000 });
	});

	test('対応外の形式はエラーを、QRコードのない画像は案内を出す', async ({
		page,
	}) => {
		await dispatchPaste(page, {
			files: [{ ...pasteFixture('single-qr.png'), type: 'image/bmp' }],
		});
		await expect(page.getByRole('alert')).toContainText(
			'対応形式: PNG、JPG、WEBP、GIF のみ',
		);

		await dispatchPaste(page, { files: [pasteFixture('not-a-qr.png')] });
		await expect(page.getByText('QRコードが見つかりませんでした')).toBeVisible({
			timeout: 15000,
		});
		await expect(page.getByRole('alert')).toHaveCount(0);
		await expect(results(page)).toHaveCount(0);
	});

	test('題名・見出し・説明がパソコンでの使い方に合い、貼り付けの案内はマウスのある端末にだけ出す', async ({
		page,
		isMobile,
	}) => {
		await expect(page).toHaveTitle(
			/^QRコード読み取りツール｜パソコンの画像・スクショに対応/,
		);
		await expect(
			page.getByRole('heading', {
				level: 1,
				name: 'QRコード読み取り（パソコン・スマホ対応）',
				exact: true,
			}),
		).toBeVisible();
		await expect(page.locator('meta[name="description"]')).toHaveAttribute(
			'content',
			/パソコン.*スクリーンショット.*貼り付け/,
		);
		const hint = page.getByTestId('qr-paste-hint');
		await expect(hint).toHaveText(
			'スクリーンショットやコピーした画像は、Ctrl+V（Macは ⌘+V）で貼り付けても読み取れます。',
		);
		await expect(hint).toBeVisible({ visible: !isMobile });
	});
});

test.describe('QRコード読み取りツール: 読み取り中の追加とフォーカス（#1008）', () => {
	const results = (page: import('@playwright/test').Page) =>
		page
			.getByRole('list', { name: 'QRコード読み取り結果一覧' })
			.getByRole('listitem');
	const imageTab = (page: import('@playwright/test').Page) =>
		page.getByRole('tab', { name: '画像から読み取り' });
	const dropzone = (page: import('@playwright/test').Page) =>
		page.getByRole('button', { name: /画像をドラッグ＆ドロップ/ });
	const switchButton = (page: import('@playwright/test').Page) =>
		page.getByRole('button', { name: '画像から読み取りに切り替える' });

	test.beforeEach(async ({ page, createToolPage }) => {
		await page.addInitScript(() => {
			navigator.mediaDevices.getUserMedia = () =>
				Promise.reject(
					new DOMException('Permission denied', 'NotAllowedError'),
				);
			// 「読み取り中」に操作できるよう、画像1枚ごとの読み取りを遅らせる
			const post = Worker.prototype.postMessage;
			Worker.prototype.postMessage = function (
				this: Worker,
				...args: unknown[]
			) {
				setTimeout(() => Reflect.apply(post, this, args), 300);
			};
		});
		await createToolPage('qr-reader').goto();
		await expect(switchButton(page)).toBeVisible();
	});

	test('読み取り中に別の画像を足すと、前の分のあとに続けてすべて読み取る', async ({
		page,
	}) => {
		await dispatchPaste(page, {
			files: [pasteFixture('single-qr.png'), pasteFixture('vcard-qr.png')],
		});
		await expect(
			page.getByText(/^処理中: single-qr\.png（0\/2）/),
		).toBeVisible();
		await dispatchPaste(page, { files: [pasteFixture('wifi-qr.png')] });
		await expect(page.getByText(/^処理中: .+（\d\/3）/)).toBeVisible();

		await expect(results(page)).toHaveCount(3, { timeout: 15000 });
		// 新しい結果ほど上に出る
		await expect(results(page).nth(0)).toContainText('wifi-qr.png');
		await expect(results(page).nth(1)).toContainText('vcard-qr.png');
		await expect(results(page).nth(2)).toContainText('single-qr.png');
		await expect(page.getByText(/^処理中:/)).toHaveCount(0);
		await expect(page.getByText('QRコードが見つかりませんでした')).toHaveCount(
			0,
		);
	});

	test('続けて足した画像のうち、1枚も見つからない回があれば、最後に案内を出す', async ({
		page,
	}) => {
		await dispatchPaste(page, { files: [pasteFixture('not-a-qr.png')] });
		await expect(page.getByText(/^処理中:/)).toBeVisible();
		await dispatchPaste(page, { files: [pasteFixture('single-qr.png')] });
		await expect(results(page)).toHaveCount(1, { timeout: 15000 });
		await expect(
			page.getByText('QRコードが見つかりませんでした'),
		).toBeVisible();
	});

	test('キャンセルすると、足した分も止まり、そのあとの画像は読み取れる', async ({
		page,
	}) => {
		await dispatchPaste(page, { files: [pasteFixture('single-qr.png')] });
		await expect(page.getByText(/^処理中:/)).toBeVisible();
		await dispatchPaste(page, { files: [pasteFixture('vcard-qr.png')] });
		await page.getByRole('button', { name: 'キャンセル' }).click();
		await expect(page.getByText(/^処理中:/)).toHaveCount(0);

		await dispatchPaste(page, { files: [pasteFixture('wifi-qr.png')] });
		await expect(results(page)).toHaveCount(1, { timeout: 15000 });
		await expect(results(page)).toContainText('wifi-qr.png');
	});

	test('読み取り中にカメラのタブへ移って戻っても、残りの画像を読み取る', async ({
		page,
	}) => {
		await dispatchPaste(page, {
			files: [
				pasteFixture('single-qr.png'),
				pasteFixture('vcard-qr.png'),
				pasteFixture('wifi-qr.png'),
			],
		});
		await expect(page.getByText(/^処理中:/)).toBeVisible();
		await page.getByRole('tab', { name: 'カメラで読み取り' }).click();
		await expect(switchButton(page)).toBeVisible();
		await expect(dropzone(page)).toBeHidden();
		await imageTab(page).click();
		await expect(page.getByText(/^処理中:/)).toBeVisible();
		await expect(results(page)).toHaveCount(3, { timeout: 15000 });
	});

	test('「見つかりませんでした」の案内は、対応外の形式を入れても残らない', async ({
		page,
	}) => {
		const hint = page.getByText('QRコードが見つかりませんでした');
		await dispatchPaste(page, { files: [pasteFixture('not-a-qr.png')] });
		await expect(hint).toBeVisible({ timeout: 15000 });
		await dispatchPaste(page, {
			files: [{ ...pasteFixture('single-qr.png'), type: 'image/bmp' }],
		});
		await expect(page.getByRole('alert')).toContainText(
			'対応形式: PNG、JPG、WEBP、GIF のみ',
		);
		await expect(hint).toHaveCount(0);
	});

	test('31件の貼り付けはエラーになり、読み取らない', async ({ page }) => {
		await dispatchPaste(page, {
			files: Array.from({ length: 31 }, () => pasteFixture('single-qr.png')),
		});
		await expect(page.getByRole('alert')).toContainText(
			'一度に読み込めるのは30ファイルまでです',
		);
		await expect(page.getByText(/^処理中:/)).toHaveCount(0);
		await expect(results(page)).toHaveCount(0);
	});

	test('カメラのタブの中のボタンから切り替えると、画像を選ぶ欄へフォーカスを移す', async ({
		page,
	}) => {
		await page.evaluate(() => {
			HTMLInputElement.prototype.click = () => {
				document.body.dataset.fileChooserOpened = 'true';
			};
		});
		await switchButton(page).focus();
		await page.keyboard.down('Enter');
		await expect(dropzone(page)).toBeFocused();
		// 押し続けたキーで、移った先のファイル選択まで開かない
		await page.keyboard.down('Enter');
		await page.keyboard.up('Enter');
		await expect(dropzone(page)).toBeFocused();
		await expect(page.locator('body')).not.toHaveAttribute(
			'data-file-chooser-opened',
		);

		// 同じボタンにフォーカスがあるまま貼り付けたとき
		await page.getByRole('tab', { name: 'カメラで読み取り' }).click();
		await switchButton(page).focus();
		await dispatchPaste(page, { files: [pasteFixture('single-qr.png')] });
		await expect(dropzone(page)).toBeFocused();
	});

	test('カメラのタブの外にあるフォーカスは、貼り付けても動かさない', async ({
		page,
	}) => {
		const autosave = page.getByRole('switch', {
			name: '読み取り結果を自動保存',
		});
		await autosave.focus();
		await dispatchPaste(page, { files: [pasteFixture('single-qr.png')] });
		await expect(imageTab(page)).toHaveAttribute('aria-selected', 'true');
		await expect(autosave).toBeFocused();
	});
});

for (const slug of ['qr-reader', 'qr-encrypt']) {
	for (const width of [320, 360, 390, 412]) {
		test(`${slug}: ${width}px幅で横にはみ出さず、タブと切り替えボタンが枠に収まる（#1008）`, async ({
			page,
			createToolPage,
		}) => {
			await page.addInitScript(() => {
				navigator.mediaDevices.getUserMedia = () =>
					Promise.reject(
						new DOMException('Permission denied', 'NotAllowedError'),
					);
			});
			await page.setViewportSize({ width, height: 700 });
			await createToolPage(slug).goto();
			if (slug === 'qr-encrypt') {
				await page.getByRole('tab', { name: '復号' }).click();
			}
			const panel = page.getByRole('tabpanel', { name: 'カメラで読み取り' });
			const button = panel.getByRole('button', {
				name: '画像から読み取りに切り替える',
			});
			await expect(button).toBeVisible();

			// タブの並びと切り替えボタンが、それぞれを置いた枠の幅に収まる
			const overflows = await page
				.locator('main [role="tablist"], main button')
				.evaluateAll((elements) =>
					elements
						.filter(
							(el) =>
								el.matches('[role="tablist"]') ||
								el.textContent?.trim() === '画像から読み取りに切り替える',
						)
						.map((el) => {
							const parent = el.parentElement as HTMLElement;
							const box = el.getBoundingClientRect();
							const frame = parent.getBoundingClientRect();
							const { paddingLeft, paddingRight } = getComputedStyle(parent);
							return Math.max(
								0,
								frame.left + Number.parseFloat(paddingLeft) - box.left,
								box.right - (frame.right - Number.parseFloat(paddingRight)),
							);
						}),
				);
			expect(overflows).toEqual(slug === 'qr-encrypt' ? [0, 0, 0] : [0, 0]);
			expect(
				await page.evaluate(
					() =>
						document.documentElement.scrollWidth -
						document.documentElement.clientWidth,
				),
			).toBe(0);
		});
	}
}

test.describe('QRコード読み取りツール: 自動保存', () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript(() => {
			// biome-ignore lint/suspicious/noExplicitAny: テスト用モック
			(navigator.mediaDevices as any) ??= {};
			navigator.mediaDevices.getUserMedia = () =>
				Promise.reject(
					new DOMException('Permission denied', 'NotAllowedError'),
				);
		});
	});

	test('自動保存OFF時はリロードしても空の一覧で復元ダイアログが出ない', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles(fixture('single-qr.png'));

		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(1, {
			timeout: 15000,
		});

		await page.reload();
		await expect(
			page.getByRole('heading', { name: '前回の読み取り結果を復元しますか？' }),
		).toHaveCount(0);
		await expect(
			page.getByText('読み取った結果はまだありません'),
		).toBeVisible();
	});

	test('自動保存ON→リロードで復元確認ダイアログが表示され、確認すると復元される', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		// 自動保存ONにして同意する
		await page.getByRole('switch', { name: '読み取り結果を自動保存' }).click();
		await page.getByRole('button', { name: '同意して有効にする' }).click();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles(fixture('single-qr.png'));

		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(1, {
			timeout: 15000,
		});

		await page.reload();

		await expect(
			page.getByRole('heading', { name: '前回の読み取り結果を復元しますか？' }),
		).toBeVisible();
		await page.getByRole('button', { name: '復元する' }).click();

		await expect(list.getByRole('listitem')).toHaveCount(1);
	});

	test('複数画像の読み取り中に自動保存をOFFにすると、残りの結果も保存しない', async ({
		page,
		createToolPage,
	}) => {
		// 2枚目以降のデコードを遅らせ、処理中にOFFへ切り替える時間を作る
		await page.addInitScript(() => {
			const original = Worker.prototype.postMessage;
			let count = 0;
			Worker.prototype.postMessage = function (
				message,
				transfer: Transferable[] | StructuredSerializeOptions = [],
			) {
				const options = Array.isArray(transfer) ? { transfer } : transfer;
				if (message?.type === 'decodeImageFile' && ++count > 1) {
					setTimeout(() => original.call(this, message, options), 4000);
				} else original.call(this, message, options);
			};
		});
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		const autosaveSwitch = page.getByRole('switch', {
			name: '読み取り結果を自動保存',
		});
		await autosaveSwitch.click();
		await page.getByRole('button', { name: '同意して有効にする' }).click();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles([fixture('single-qr.png'), fixture('wifi-qr.png')]);

		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		const stored = () =>
			page.evaluate(() => localStorage.getItem('qr-reader:results'));
		await expect(list.getByRole('listitem')).toHaveCount(1, {
			timeout: 15000,
		});
		await expect.poll(stored).not.toBeNull();

		await autosaveSwitch.click();
		await page.getByRole('button', { name: '無効にして削除する' }).click();
		expect(await stored()).toBeNull();
		await expect(list.getByRole('listitem')).toHaveCount(1);

		// 2枚目の結果は一覧に出るが、ストレージには書き戻されない
		await expect(list.getByRole('listitem')).toHaveCount(2, {
			timeout: 15000,
		});
		expect(await stored()).toBeNull();
	});

	test('自動保存ON→OFFで確認後にストレージが削除され、リロードしても空のまま', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await page.getByRole('switch', { name: '読み取り結果を自動保存' }).click();
		await page.getByRole('button', { name: '同意して有効にする' }).click();

		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await page
			.getByLabel('QRコード画像を選択')
			.setInputFiles(fixture('single-qr.png'));

		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(1, {
			timeout: 15000,
		});

		await page.getByRole('switch', { name: '読み取り結果を自動保存' }).click();
		await page.getByRole('button', { name: '無効にして削除する' }).click();

		await page.reload();
		await expect(
			page.getByRole('heading', { name: '前回の読み取り結果を復元しますか？' }),
		).toHaveCount(0);
		await expect(
			page.getByText('読み取った結果はまだありません'),
		).toBeVisible();
	});
});

test.describe('QRコード読み取りツール: カメラ計測（tool_run連射抑止）', () => {
	// 本番回帰の再現: カメラのデコードループは200ms間隔で毎フレームデコードを試みるため、
	// 同一QRをカメラに映し続けるだけで大量のtool_runが発火していた（3 visitsで587件）。
	// canvas.captureStream() で固定QR画像を映し続ける擬似カメラを作り、実際の
	// CameraScanner統合（video→canvas→Worker decode→計測）を通して回帰を検証する。
	test.beforeEach(async ({ page }) => {
		const singleQr = fixtureBase64('single-qr.png');
		const vcardQr = fixtureBase64('vcard-qr.png');
		await page.addInitScript(
			({ singleQr, vcardQr }) => {
				const loadImage = (base64: string) =>
					new Promise<HTMLImageElement>((resolve, reject) => {
						const img = new Image();
						img.onload = () => resolve(img);
						img.onerror = reject;
						img.src = `data:image/png;base64,${base64}`;
					});

				// biome-ignore lint/suspicious/noExplicitAny: テスト用モック
				(navigator.mediaDevices as any) ??= {};
				navigator.mediaDevices.getUserMedia = async () => {
					const canvas = document.createElement('canvas');
					canvas.width = 300;
					canvas.height = 300;
					const ctx = canvas.getContext('2d');
					if (!ctx) throw new Error('2d context unavailable');
					const img = await loadImage(singleQr);
					ctx.drawImage(img, 0, 0, 300, 300);

					// biome-ignore lint/suspicious/noExplicitAny: テスト用グローバルフック
					(window as any).__qrTestSwitchToVcard = async () => {
						const img2 = await loadImage(vcardQr);
						ctx.clearRect(0, 0, 300, 300);
						ctx.drawImage(img2, 0, 0, 300, 300);
					};

					Object.assign(window, {
						__qrTestClear: () => {
							ctx.fillStyle = 'white';
							ctx.fillRect(0, 0, 300, 300);
						},
						__qrTestRestore: () => ctx.drawImage(img, 0, 0, 300, 300),
					});
					return canvas.captureStream(10) as unknown as MediaStream;
				};
			},
			{ singleQr, vcardQr },
		);
	});

	test('同一QRをカメラに映し続けても新規スキャンのtool_runは1回だけ発火する', async ({
		page,
		createToolPage,
	}) => {
		const runEvents: unknown[] = [];
		await page.route('**/api/event', async (route) => {
			const body = route.request().postDataJSON() as {
				event: string;
				props: { tool: string };
			};
			if (body.event === 'tool_run' && body.props.tool === 'qr-reader') {
				runEvents.push(body);
			}
			await route.fulfill({ status: 204, body: '' });
		});

		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		// カメラアクティブ（＝デコードループ開始）を待つ
		await expect(page.getByTestId('qr-viewfinder')).toBeVisible({
			timeout: 10000,
		});

		// 同一QRを検出結果一覧に反映させ、デコードループが数回まわるまで待つ
		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(1, {
			timeout: 10000,
		});

		// 数十フレーム相当（200ms間隔のデコードループを十分な回数）映し続けても
		// 新規スキャンとしての計測は1回のまま増えないことを確認する
		await page.waitForTimeout(3000);
		expect(runEvents.length).toBe(1);
		await expect(list.getByRole('listitem')).toHaveCount(1);
		await page.evaluate(() =>
			(window as unknown as { __qrTestClear: () => void }).__qrTestClear(),
		);
		await page.waitForTimeout(3000);
		await page.evaluate(() =>
			(window as unknown as { __qrTestRestore: () => void }).__qrTestRestore(),
		);
		await expect(list.getByRole('listitem')).toHaveCount(2);
		await expect.poll(() => runEvents.length).toBe(2);
	});

	test('Workerを読み込めない状態が続くと、作り直しを止めて理由を伝え、再試行で読み取れる（#1045）', async ({
		page,
		createToolPage,
	}) => {
		let broken = true;
		await page.context().route('**/qr-reader.worker*.js', (route) =>
			broken
				? route.fulfill({
						contentType: 'text/javascript',
						body: "throw new Error('e2e: worker load failure');",
					})
				: route.continue(),
		);
		// 作った Worker の数と、カメラの映像を記録する
		await page.addInitScript(() => {
			const state = { workers: 0, streams: [] as MediaStream[] };
			Object.assign(window, { __qrTest: state });
			const Original = window.Worker;
			window.Worker = class extends Original {
				constructor(url: string | URL, options?: WorkerOptions) {
					super(url, options);
					if (String(url).includes('qr-reader.worker')) state.workers++;
				}
			};
			const original = navigator.mediaDevices.getUserMedia;
			navigator.mediaDevices.getUserMedia = async (constraints) => {
				const stream = await original(constraints);
				state.streams.push(stream);
				return stream;
			};
		});
		const readState = () =>
			page.evaluate(() => {
				const { workers, streams } = (
					window as unknown as {
						__qrTest: { workers: number; streams: MediaStream[] };
					}
				).__qrTest;
				return {
					workers,
					tracks: streams.flatMap((s) =>
						s.getTracks().map((t) => t.readyState),
					),
				};
			});

		await createToolPage('qr-reader').goto();
		const alert = page.getByRole('alert').filter({
			hasText: '処理の準備に失敗しました',
		});
		await expect(alert).toBeVisible({ timeout: 15000 });
		await expect(page.getByTestId('qr-viewfinder')).toHaveCount(0);
		expect(await readState()).toEqual({ workers: 3, tracks: ['ended'] });

		broken = false;
		await alert.getByRole('button', { name: '再試行' }).click();
		await expect(
			page
				.getByRole('list', { name: 'QRコード読み取り結果一覧' })
				.getByRole('listitem'),
		).toHaveCount(1, { timeout: 15000 });
		// 止まっている間は作り直さず、再試行の1回だけ増える
		expect((await readState()).workers).toBe(4);
	});

	test('読み取り部品（wasm）を取得できない状態が続くと、カメラを止めて理由を伝え、再試行で読み取れる（#1048）', async ({
		page,
		createToolPage,
	}) => {
		// Worker は読み込めるが、中の読み取り部品だけが取得できない
		let broken = true;
		let wasmRequests = 0;
		await page.context().route('**/zxing_reader*.wasm', (route) => {
			wasmRequests++;
			return broken ? route.abort() : route.continue();
		});
		await page.addInitScript(() => {
			const state = { workers: 0, streams: [] as MediaStream[] };
			Object.assign(window, { __qrTest: state });
			const Original = window.Worker;
			window.Worker = class extends Original {
				constructor(url: string | URL, options?: WorkerOptions) {
					super(url, options);
					if (String(url).includes('qr-reader.worker')) state.workers++;
				}
			};
			const original = navigator.mediaDevices.getUserMedia;
			navigator.mediaDevices.getUserMedia = async (constraints) => {
				const stream = await original(constraints);
				state.streams.push(stream);
				return stream;
			};
		});
		const readState = () =>
			page.evaluate(() => {
				const { workers, streams } = (
					window as unknown as {
						__qrTest: { workers: number; streams: MediaStream[] };
					}
				).__qrTest;
				return {
					workers,
					tracks: streams.flatMap((s) =>
						s.getTracks().map((t) => t.readyState),
					),
				};
			});

		await createToolPage('qr-reader').goto();
		const alert = page.getByRole('alert').filter({
			hasText: '処理の準備に失敗しました',
		});
		await expect(alert).toBeVisible({ timeout: 15000 });
		await expect(page.getByTestId('qr-viewfinder')).toHaveCount(0);
		// 失敗した Worker は使い回さず、3回続いたところで作り直しをやめて、カメラも止める
		expect(await readState()).toEqual({ workers: 3, tracks: ['ended'] });
		// 1つの Worker が取得を何度か試すので、回数は Worker の数以上になる
		expect(wasmRequests).toBeGreaterThanOrEqual(3);

		broken = false;
		await alert.getByRole('button', { name: '再試行' }).click();
		await expect(
			page
				.getByRole('list', { name: 'QRコード読み取り結果一覧' })
				.getByRole('listitem'),
		).toHaveCount(1, { timeout: 15000 });
		expect((await readState()).workers).toBe(4);
	});

	test('カメラの起動中に画像を貼り付けると、カメラを止めて貼り付けた画像を読み取る（#1005）', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(() => {
			const original = navigator.mediaDevices.getUserMedia;
			navigator.mediaDevices.getUserMedia = async (constraints) => {
				const stream = await original(constraints);
				Object.assign(window, { __qrTestStream: stream });
				return stream;
			};
		});
		await createToolPage('qr-reader').goto();
		const list = page
			.getByRole('list', { name: 'QRコード読み取り結果一覧' })
			.getByRole('listitem');
		await expect(list).toHaveCount(1, { timeout: 10000 });

		await dispatchPaste(page, { files: [pasteFixture('wifi-qr.png')] });
		await expect(list).toHaveCount(2, { timeout: 15000 });
		await expect(list.first()).toContainText('wifi-qr.png');
		await expect(page.getByTestId('qr-viewfinder')).toHaveCount(0);
		expect(
			await page.evaluate(() =>
				(window as unknown as { __qrTestStream: MediaStream }).__qrTestStream
					.getTracks()
					.map((track) => track.readyState),
			),
		).toEqual(['ended']);
	});

	test('非表示からカメラを再開すると同じQRを新しいスキャンとして計測する', async ({
		page,
		createToolPage,
	}) => {
		const runEvents: unknown[] = [];
		await page.route('**/api/event', async (route) => {
			const body = route.request().postDataJSON() as {
				event: string;
				props: { tool: string };
			};
			if (body.event === 'tool_run' && body.props.tool === 'qr-reader')
				runEvents.push(body);
			await route.fulfill({ status: 204, body: '' });
		});
		await createToolPage('qr-reader').goto();
		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(1);
		await expect.poll(() => runEvents.length).toBe(1);
		await page.evaluate(() => {
			Object.defineProperty(document, 'hidden', {
				configurable: true,
				value: true,
			});
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await expect(page.getByTestId('qr-viewfinder')).toHaveCount(0);
		await page.evaluate(() => {
			Object.defineProperty(document, 'hidden', {
				configurable: true,
				value: false,
			});
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await expect(page.getByTestId('qr-viewfinder')).toBeVisible();
		await expect(list.getByRole('listitem')).toHaveCount(2);
		await expect.poll(() => runEvents.length).toBe(2);
		await page.waitForTimeout(3000);
		expect(runEvents.length).toBe(2);
	});

	test('Workerの処理が低速でも同じQRを重複計測しない', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(() => {
			const original = Worker.prototype.postMessage;
			Worker.prototype.postMessage = function (
				message,
				transfer: Transferable[] | StructuredSerializeOptions = [],
			) {
				const options = Array.isArray(transfer) ? { transfer } : transfer;
				if (message?.type === 'decodeFrame') {
					setTimeout(() => original.call(this, message, options), 2500);
				} else original.call(this, message, options);
			};
		});
		const runEvents: unknown[] = [];
		await page.route('**/api/event', async (route) => {
			const body = route.request().postDataJSON() as {
				event: string;
				props: { tool: string };
			};
			if (body.event === 'tool_run' && body.props.tool === 'qr-reader') {
				runEvents.push(body);
			}
			await route.fulfill({ status: 204, body: '' });
		});

		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		// カメラアクティブ（＝デコードループ開始）を待つ
		await expect(page.getByTestId('qr-viewfinder')).toBeVisible({
			timeout: 10000,
		});

		// 同一QRを検出結果一覧に反映させ、デコードループが数回まわるまで待つ
		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(1, {
			timeout: 10000,
		});

		// 数十フレーム相当（200ms間隔のデコードループを十分な回数）映し続けても
		// 新規スキャンとしての計測は1回のまま増えないことを確認する
		await page.waitForTimeout(5500);
		expect(runEvents.length).toBe(1);
		await expect(list.getByRole('listitem')).toHaveCount(1);
	});

	test('異なるQRを提示すると2件目のtool_runが発火する', async ({
		page,
		createToolPage,
	}) => {
		const runEvents: unknown[] = [];
		await page.route('**/api/event', async (route) => {
			const body = route.request().postDataJSON() as {
				event: string;
				props: { tool: string };
			};
			if (body.event === 'tool_run' && body.props.tool === 'qr-reader') {
				runEvents.push(body);
			}
			await route.fulfill({ status: 204, body: '' });
		});

		const toolPage = createToolPage('qr-reader');
		await toolPage.goto();

		await expect(page.getByTestId('qr-viewfinder')).toBeVisible({
			timeout: 10000,
		});

		const list = page.getByRole('list', { name: 'QRコード読み取り結果一覧' });
		await expect(list.getByRole('listitem')).toHaveCount(1, {
			timeout: 10000,
		});
		await expect.poll(() => runEvents.length, { timeout: 5000 }).toBe(1);

		// 異なるQRをカメラに提示する（＝明示的に別コードへ切り替える操作）
		await page.evaluate(async () => {
			// biome-ignore lint/suspicious/noExplicitAny: テスト用グローバルフック
			await (window as any).__qrTestSwitchToVcard();
		});

		await expect(list.getByRole('listitem')).toHaveCount(2, {
			timeout: 10000,
		});
		await expect.poll(() => runEvents.length, { timeout: 5000 }).toBe(2);
	});
});
