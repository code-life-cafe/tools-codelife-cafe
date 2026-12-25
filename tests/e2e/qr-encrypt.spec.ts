import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from './fixtures/base';

// deflate-raw圧縮が効きにくいランダム文字列を生成し、
// 暗号化後ペイロードを実用警告閾値（1,300B）超・QR上限（2,953B）内に収める。
function randomPayloadText(length: number): string {
	return crypto.randomBytes(length).toString('base64').slice(0, length);
}

test.describe('QR Encrypt Tool', () => {
	test('should load the page correctly', async ({ createToolPage }) => {
		const toolPage = createToolPage('qr-encrypt');
		await toolPage.goto();
		await toolPage.expectTitle('暗号化QR生成・復号');
		await toolPage.expectSafetyBadge();
	});

	test('switches between encrypt and decrypt tabs', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-encrypt');
		await toolPage.goto();

		await expect(
			page.getByRole('tab', { name: '暗号化してQR生成' }),
		).toHaveAttribute('data-state', 'active');

		await page.getByRole('tab', { name: 'QRを読み取って復号' }).click();
		await expect(
			page.getByRole('tab', { name: 'QRを読み取って復号' }),
		).toHaveAttribute('data-state', 'active');
		await expect(
			page.getByRole('tab', { name: 'カメラで読み取り' }),
		).toBeVisible();

		await page.getByRole('tab', { name: '暗号化してQR生成' }).click();
		await expect(
			page.getByRole('tab', { name: '暗号化してQR生成' }),
		).toHaveAttribute('data-state', 'active');
	});

	test('encrypts text into a QR code image', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-encrypt');
		await toolPage.goto();

		await page
			.getByPlaceholder(
				'QRコードにして共有したい秘密のメッセージを入力してください',
			)
			.fill('秘密のメッセージ');
		await page
			.getByPlaceholder('共有するパスフレーズ')
			.fill('correct horse battery staple');

		await page.getByRole('button', { name: '暗号化してQR生成' }).click();

		const qrImage = page.getByRole('img', { name: '暗号化QRコード' });
		await expect(qrImage).toBeVisible({ timeout: 15_000 });

		await expect(
			page.getByRole('button', { name: /PNG ダウンロード/i }),
		).toBeEnabled();
		await expect(
			page.getByRole('button', { name: /SVG ダウンロード/i }),
		).toBeEnabled();
	});

	test('本文・パスフレーズを変更・消去すると旧QRを無効にし、再生成前は保存できない', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-encrypt');
		await toolPage.goto();

		const plaintext = page.getByPlaceholder(
			'QRコードにして共有したい秘密のメッセージを入力してください',
		);
		const passphrase = page.getByPlaceholder('共有するパスフレーズ');
		const generate = page.getByRole('button', { name: '暗号化してQR生成' });
		const qrImage = page.getByRole('img', { name: '暗号化QRコード' });
		const png = page.getByRole('button', { name: /PNG ダウンロード/i });
		const svg = page.getByRole('button', { name: /SVG ダウンロード/i });

		const expectInvalidated = async () => {
			await expect(qrImage).toHaveCount(0);
			await expect(png).toBeDisabled();
			await expect(svg).toBeDisabled();
		};

		await plaintext.fill('合成メッセージ1');
		await passphrase.fill('合成パスフレーズ1');
		await generate.click();
		await expect(qrImage).toBeVisible({ timeout: 15_000 });

		// 本文の変更
		await plaintext.fill('合成メッセージ2');
		await expectInvalidated();
		await generate.click();
		await expect(qrImage).toBeVisible({ timeout: 15_000 });

		// パスフレーズの変更
		await passphrase.fill('合成パスフレーズ2');
		await expectInvalidated();
		await generate.click();
		await expect(qrImage).toBeVisible({ timeout: 15_000 });

		// 本文の消去
		await plaintext.fill('');
		await expectInvalidated();

		// 生成中に入力を変えた場合も、古い入力のQRを表示しない
		await plaintext.fill('合成メッセージ3');
		await generate.click();
		await plaintext.fill('合成メッセージ4');
		await page.waitForTimeout(3000);
		await expectInvalidated();
		await expect(generate).toBeEnabled();
	});

	test('暗号化後にQR上限を超えるとエラーを role="alert" で伝える（#880 候補9）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-encrypt');
		await toolPage.goto();

		// 圧縮が効かない3,000文字は暗号化後に上限2,953バイトを必ず超える
		await page
			.getByPlaceholder(
				'QRコードにして共有したい秘密のメッセージを入力してください',
			)
			.fill(randomPayloadText(3000));
		await page.getByPlaceholder('共有するパスフレーズ').fill('passphrase');
		await page.getByRole('button', { name: '暗号化してQR生成' }).click();

		await expect(page.getByRole('alert')).toHaveText(
			'暗号化後のデータがQRコードの上限（2953バイト）を超えました。テキストを短くしてください。',
			{ timeout: 15_000 },
		);
		await expect(page.getByRole('img', { name: '暗号化QRコード' })).toHaveCount(
			0,
		);
	});

	test('shows validation error for empty passphrase-less generation attempt', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-encrypt');
		await toolPage.goto();

		// テキスト・パスフレーズが空の間はボタンが無効化されていること
		await expect(
			page.getByRole('button', { name: '暗号化してQR生成' }),
		).toBeDisabled();
	});

	test('shows practical scan warning for large payloads and highlights the zoom button', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-encrypt');
		await toolPage.goto();

		// 900文字のランダム文字列 → 暗号化後ペイロードは実用警告閾値（1,300B）超・上限（2,953B）以内
		await page
			.getByPlaceholder(
				'QRコードにして共有したい秘密のメッセージを入力してください',
			)
			.fill(randomPayloadText(900));
		await page
			.getByPlaceholder('共有するパスフレーズ')
			.fill('correct horse battery staple');

		// 入力時点（暗号化実行前）の使用量メーターに警告文が表示される
		await expect(
			page.getByText('このサイズは画面表示では読み取りにくい可能性があります'),
		).toBeVisible();

		await page.getByRole('button', { name: '暗号化してQR生成' }).click();

		const qrImage = page.getByRole('img', { name: '暗号化QRコード' });
		await expect(qrImage).toBeVisible({ timeout: 15_000 });

		// 警告時は拡大表示ボタンが強調表示（primaryボタン = defaultバリアント）になる
		const zoomButton = page.getByRole('button', { name: '拡大表示' });
		await expect(zoomButton).toBeVisible();
		await expect(zoomButton).toHaveAttribute('data-variant', 'default');
	});

	test('opens and closes the fullscreen zoom dialog', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('qr-encrypt');
		await toolPage.goto();

		await page
			.getByPlaceholder(
				'QRコードにして共有したい秘密のメッセージを入力してください',
			)
			.fill('拡大表示のテスト');
		await page
			.getByPlaceholder('共有するパスフレーズ')
			.fill('correct horse battery staple');
		await page.getByRole('button', { name: '暗号化してQR生成' }).click();

		await expect(page.getByRole('img', { name: '暗号化QRコード' })).toBeVisible(
			{ timeout: 15_000 },
		);

		await page.getByRole('button', { name: '拡大表示' }).click();

		const dialog = page.getByRole('dialog', {
			name: '暗号化QRコード（拡大表示）',
		});
		await expect(dialog).toBeVisible();
		await expect(
			dialog.getByRole('img', { name: '暗号化QRコード（拡大表示）' }),
		).toBeVisible();

		await page.keyboard.press('Escape');
		await expect(dialog).not.toBeVisible();
	});

	test('復号タブの「画像から読み取りに切り替える」を押すと、画像を選ぶ欄へフォーカスを移す（#1008）', async ({
		page,
		createToolPage,
	}) => {
		await page.addInitScript(() => {
			navigator.mediaDevices.getUserMedia = () =>
				Promise.reject(
					new DOMException('Permission denied', 'NotAllowedError'),
				);
		});
		await createToolPage('qr-encrypt').goto();
		await page.getByRole('tab', { name: '復号' }).click();
		await page
			.getByRole('button', { name: '画像から読み取りに切り替える' })
			.focus();
		await page.keyboard.press('Enter');
		await expect(
			page.getByRole('button', { name: /画像をドラッグ＆ドロップ/ }),
		).toBeFocused();
	});
});

// 復号タブは結果を1つしか持たない。あとから読み終えた画像で、使っている結果を入れ替えない（#1008）
test.describe('暗号化QRの復号: 読み取り中の画像の扱い（#1008）', () => {
	const SECRET = '秘密のメッセージ';
	const PASSPHRASE = 'correct horse battery staple';

	type HeldWindow = {
		releaseHeldImages: () => Promise<void>;
		cameraImageUrl?: string;
	};

	test.beforeEach(async ({ page, createToolPage }) => {
		await page.addInitScript(() => {
			// 名前が held で始まる画像は、releaseHeldImages を呼ぶまで Worker へ渡さない
			const w = window as unknown as HeldWindow;
			const held: (() => Promise<void>)[] = [];
			const post = Worker.prototype.postMessage;
			Worker.prototype.postMessage = function (
				this: Worker,
				...args: unknown[]
			) {
				const message = args[0] as { id?: string; fileName?: string };
				if (!message?.fileName?.startsWith('held')) {
					Reflect.apply(post, this, args);
					return;
				}
				held.push(
					() =>
						new Promise((resolve) => {
							this.addEventListener('message', (event) => {
								// 画面への反映を待ってから、読み終えたことにする
								if (event.data.id === message.id) setTimeout(resolve, 100);
							});
							Reflect.apply(post, this, args);
						}),
				);
			};
			w.releaseHeldImages = async () => {
				await Promise.all(held.splice(0).map((release) => release()));
			};

			navigator.mediaDevices.getUserMedia = async () => {
				if (!w.cameraImageUrl) {
					throw new DOMException('Permission denied', 'NotAllowedError');
				}
				const image = new Image();
				image.src = w.cameraImageUrl;
				await image.decode();
				const canvas = document.createElement('canvas');
				canvas.width = image.width + 80;
				canvas.height = image.height + 80;
				const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
				setInterval(() => {
					ctx.fillStyle = '#fff';
					ctx.fillRect(0, 0, canvas.width, canvas.height);
					ctx.drawImage(image, 40, 40);
				}, 50);
				return canvas.captureStream(10);
			};
		});
		await createToolPage('qr-encrypt').goto();
	});

	type Page = import('@playwright/test').Page;

	const createSecretQr = async (page: Page) => {
		await page
			.getByPlaceholder(
				'QRコードにして共有したい秘密のメッセージを入力してください',
			)
			.fill(SECRET);
		await page.getByPlaceholder('共有するパスフレーズ').fill(PASSPHRASE);
		await page.getByRole('button', { name: '暗号化してQR生成' }).click();
		const image = page.getByRole('img', { name: '暗号化QRコード' });
		await expect(image).toBeVisible({ timeout: 15_000 });
		const url = (await image.getAttribute('src')) as string;
		await page.getByRole('tab', { name: 'QRを読み取って復号' }).click();
		return {
			url,
			file: {
				name: 'secret.png',
				mimeType: 'image/png',
				buffer: Buffer.from(url.split(',')[1], 'base64'),
			},
		};
	};

	const otherQr = (name: string) => ({
		name,
		mimeType: 'image/png',
		buffer: readFileSync('tests/e2e/fixtures/qr-reader/single-qr.png'),
	});

	const addImages = (
		page: Page,
		files: { name: string; mimeType: string; buffer: Buffer }[],
	) => page.getByLabel('QRコード画像を選択').setInputFiles(files);

	const decryptAndReleaseHeld = async (page: Page) => {
		await expect(page.getByText('QRコードを読み取りました')).toBeVisible({
			timeout: 15_000,
		});
		await page.getByPlaceholder('共有するパスフレーズ').fill(PASSPHRASE);
		await page.getByRole('button', { name: '復号する' }).click();
		await expect(page.getByText(SECRET)).toBeVisible({ timeout: 15_000 });
		await page.evaluate(() =>
			(window as unknown as HeldWindow).releaseHeldImages(),
		);
		await expect(page.getByText(SECRET)).toBeVisible();
	};

	test('読み取り中に別の画像を入れると、新しい画像だけを読み取る', async ({
		page,
	}) => {
		const secret = await createSecretQr(page);
		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await addImages(page, [otherQr('held-other.png')]);
		await expect(
			page.getByText(/^処理中: held-other\.png（0\/1）/),
		).toBeVisible();
		// カメラのタブと往復しても、読み取り中であることが分かる
		await page.getByRole('tab', { name: 'カメラで読み取り' }).click();
		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await expect(
			page.getByText(/^処理中: held-other\.png（0\/1）/),
		).toBeVisible();

		await addImages(page, [secret.file]);
		await decryptAndReleaseHeld(page);
	});

	test('複数の画像を選ぶと、最初に見つかったQRコードを使う', async ({
		page,
	}) => {
		const secret = await createSecretQr(page);
		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await addImages(page, [secret.file, otherQr('held-other.png')]);
		await decryptAndReleaseHeld(page);
	});

	test('画像の読み取り中にカメラで読み取ると、カメラの結果を使い続ける', async ({
		page,
	}) => {
		const secret = await createSecretQr(page);
		await page.getByRole('tab', { name: '画像から読み取り' }).click();
		await addImages(page, [otherQr('held-other.png')]);
		await expect(page.getByText(/^処理中:/)).toBeVisible();
		await page.evaluate((url) => {
			(window as unknown as HeldWindow).cameraImageUrl = url;
		}, secret.url);
		await page.getByRole('tab', { name: 'カメラで読み取り' }).click();
		await decryptAndReleaseHeld(page);
	});
});
