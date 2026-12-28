// 画像の一括処理5ツールに共通する、キャンセル・再実行・完了の知らせ・フォーカスの検証（#880 候補8）。
import fs from 'node:fs';
import path from 'node:path';
import type { Download, Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { expect, test } from './fixtures/base';

const read = (name: string) =>
	fs.readFileSync(path.join(process.cwd(), 'tests/e2e/fixtures', name));

type Tool = {
	slug: string;
	/** 1件の処理を止める場所 */
	gate: 'encode' | 'arrayBuffer';
	source: { fixture: string; mimeType: string; ext: string };
	start: string;
	/** ファイルを選んだだけで処理が始まるか */
	autoStart: boolean;
	/** 終わると自動でダウンロードされるか */
	autoDownload: boolean;
	/** 結果をまとめて保存するボタン。null は開始ボタンが自動で保存する */
	zipButton: string | null;
	completion: string;
	success: (count: number) => string;
	failurePrefix: string;
	cancelled: (done: number) => string;
};

const savable = (done: number) =>
	`キャンセルしました。処理が終わった${done}件は保存できます。`;
const PNG = {
	fixture: 'sample-400x300.png',
	mimeType: 'image/png',
	ext: 'png',
};

const TOOLS: Tool[] = [
	{
		slug: 'image-compress',
		gate: 'encode',
		source: PNG,
		start: 'この設定で再圧縮',
		autoStart: true,
		autoDownload: false,
		zipButton: 'ZIPでまとめてダウンロード',
		completion: 'compress-completion',
		success: (n) => `変換完了: ${n}件の画像を処理しました。`,
		failurePrefix: '変換完了',
		cancelled: savable,
	},
	{
		slug: 'image-convert',
		gate: 'encode',
		source: PNG,
		start: 'この設定で再変換',
		autoStart: true,
		autoDownload: false,
		zipButton: 'ZIPでまとめてダウンロード',
		completion: 'convert-completion',
		success: (n) => `変換完了: ${n}件の画像を変換しました。`,
		failurePrefix: '変換完了',
		cancelled: savable,
	},
	{
		slug: 'image-edit',
		gate: 'encode',
		source: PNG,
		start: '3枚をZIPでダウンロード',
		autoStart: false,
		autoDownload: true,
		zipButton: null,
		completion: 'edit-completion',
		success: (n) => `処理完了: ${n}件の画像を処理しました。`,
		failurePrefix: '処理完了',
		cancelled: () => 'キャンセルしました。この回の画像は保存されていません。',
	},
	{
		slug: 'exif',
		gate: 'arrayBuffer',
		source: {
			fixture: 'convert-exif.jpg',
			mimeType: 'image/jpeg',
			ext: 'jpg',
		},
		start: 'メタデータを削除（3件）',
		autoStart: false,
		autoDownload: true,
		zipButton: null,
		completion: 'strip-completion',
		success: (n) =>
			`${n}件の画像からメタデータを削除しました。ZIPファイルが自動的にダウンロードされます。`,
		failurePrefix: '処理完了',
		cancelled: savable,
	},
	{
		slug: 'image-metadata',
		gate: 'encode',
		source: PNG,
		start: 'メタデータを削除',
		autoStart: false,
		autoDownload: false,
		zipButton: '結果をダウンロード（ZIP）',
		completion: 'metadata-completion',
		success: (n) => `処理完了: ${n}件の画像からメタデータを削除しました。`,
		failurePrefix: '処理完了',
		cancelled: savable,
	},
];

type BatchGate = {
	/** 止めずに通す残りの件数 */
	pass: number;
	waiting: ((fail: boolean) => void)[];
	liveUrls: Set<string>;
};
type GateWindow = Window & { __batchGate: BatchGate };

/** 1件ごとの処理を止める仕掛けと、解放されていない blob: URL の記録を入れる */
async function installGate(page: Page, kind: Tool['gate']) {
	await page.addInitScript((target) => {
		const gate: BatchGate = {
			pass: Number.POSITIVE_INFINITY,
			waiting: [],
			liveUrls: new Set(),
		};
		Object.assign(window, { __batchGate: gate });
		const through = (run: (fail: boolean) => void) => {
			if (gate.pass > 0) {
				gate.pass--;
				run(false);
			} else {
				gate.waiting.push(run);
			}
		};
		if (target === 'encode') {
			const original = HTMLCanvasElement.prototype.toBlob;
			HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
				through((fail) =>
					fail ? callback(null) : original.call(this, callback, type, quality),
				);
			};
			// 画像圧縮・変換は、使えるブラウザでは OffscreenCanvas で書き出す
			const convert = OffscreenCanvas.prototype.convertToBlob;
			OffscreenCanvas.prototype.convertToBlob = function (options) {
				return new Promise((resolve, reject) => {
					through((fail) =>
						fail
							? reject(new Error('画像の書き出しに失敗しました。'))
							: resolve(convert.call(this, options)),
					);
				});
			};
		} else {
			const original = Blob.prototype.arrayBuffer;
			File.prototype.arrayBuffer = function () {
				return new Promise((resolve, reject) => {
					through((fail) =>
						fail
							? reject(new Error('ファイルを読み込めませんでした。'))
							: resolve(original.call(this)),
					);
				});
			};
		}
		const create = URL.createObjectURL.bind(URL);
		const revoke = URL.revokeObjectURL.bind(URL);
		URL.createObjectURL = (source) => {
			const url = create(source);
			gate.liveUrls.add(url);
			return url;
		};
		URL.revokeObjectURL = (url) => {
			gate.liveUrls.delete(url);
			revoke(url);
		};
	}, kind);
}

const setPass = (page: Page, pass: number) =>
	page.evaluate((n) => {
		(window as unknown as GateWindow).__batchGate.pass = n;
	}, pass);

const waitForHeld = (page: Page, count: number) =>
	expect
		.poll(() =>
			page.evaluate(
				() => (window as unknown as GateWindow).__batchGate.waiting.length,
			),
		)
		.toBe(count);

/** 止めた処理のうち、いちばん古い1件を終わらせる */
const releaseOldest = (page: Page, fail = false) =>
	page.evaluate((failed) => {
		(window as unknown as GateWindow).__batchGate.waiting.shift()?.(failed);
	}, fail);

/** 止めた処理をすべて終わらせ、以後は止めない */
const openGate = (page: Page) =>
	page.evaluate(() => {
		const gate = (window as unknown as GateWindow).__batchGate;
		gate.pass = Number.POSITIVE_INFINITY;
		for (const run of gate.waiting.splice(0)) run(false);
	});

/** 画面が使っていないのに解放されていない URL と、解放済みなのに画面が使っている URL */
const urlMismatch = (page: Page) =>
	page.evaluate(() => {
		const live = (window as unknown as GateWindow).__batchGate.liveUrls;
		const used = new Set(
			[
				...document.querySelectorAll<HTMLElement>(
					'img[src^="blob:"], a[href^="blob:"]',
				),
			].map((el) => el.getAttribute('src') ?? el.getAttribute('href') ?? ''),
		);
		return {
			leaked: [...live].filter((url) => !used.has(url)).length,
			dead: [...used].filter((url) => !live.has(url)).length,
		};
	});

/** 直前の出来事が画面に反映されるのを待つ */
const nextPaint = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				setTimeout(() =>
					requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
				);
			}),
	);

const startButton = (page: Page, tool: Tool) =>
	page.getByRole('button', { name: tool.start, exact: true });
const cancelButton = (page: Page) =>
	page.getByRole('button', { name: 'キャンセル', exact: true });
const statusText = (page: Page, text: string) =>
	page.getByRole('status').filter({ hasText: text });

function sources(tool: Tool, count: number) {
	const buffer = read(tool.source.fixture);
	return Array.from({ length: count }, (_, i) => ({
		name: `photo-${i + 1}.${tool.source.ext}`,
		mimeType: tool.source.mimeType,
		buffer,
	}));
}

/** count 件を選び、pass 件だけ終わらせて次の1件で止める */
async function startAndHold(
	page: Page,
	tool: Tool,
	{ count = 3, pass }: { count?: number; pass: number },
) {
	const input = page.locator('input[type="file"]').first();
	if (tool.autoStart) {
		await setPass(page, pass);
		await input.setInputFiles(sources(tool, count));
	} else {
		await input.setInputFiles(sources(tool, count));
		await expect(startButton(page, tool)).toBeEnabled();
		await setPass(page, pass);
		await startButton(page, tool).focus();
		await page.keyboard.press('Enter');
	}
	await waitForHeld(page, 1);
	await expect(cancelButton(page)).toBeVisible();
}

async function zipNames(download: Download): Promise<string[]> {
	const zip = unzipSync(fs.readFileSync(await download.path()));
	return Object.keys(zip).map((name) => name.match(/photo-\d+/)?.[0] ?? name);
}

for (const tool of TOOLS) {
	test.describe(`一括処理: ${tool.slug}`, () => {
		let downloads: Download[];

		test.beforeEach(async ({ page, createToolPage }) => {
			downloads = [];
			page.on('download', (download) => downloads.push(download));
			await installGate(page, tool.gate);
			await createToolPage(tool.slug).goto();
		});

		test('処理中は件数と名前のある進み具合を出し、キャンセルを読み上げ領域の外に置く', async ({
			page,
		}) => {
			await startAndHold(page, tool, { pass: 1 });

			await expect(page.getByText(/… 1 \/ 3$/)).toBeVisible();
			const bar = page.getByRole('progressbar', { name: '処理の進み具合' });
			await expect(bar).toHaveAttribute('aria-valuenow', '1');
			await expect(bar).toHaveAttribute('aria-valuemax', '3');
			await expect(
				page.locator('[aria-live], [role="status"]').filter({
					has: cancelButton(page),
				}),
			).toHaveCount(0);
			await expect(
				page.getByRole('button', { name: /ドラッグ＆ドロップ/ }),
			).toHaveAttribute('aria-disabled', 'true');
		});

		test('キーボードだけでキャンセルして再実行でき、中断した回の結果が混ざらない', async ({
			page,
		}) => {
			await startAndHold(page, tool, { pass: 1 });
			if (!tool.autoStart) await expect(startButton(page, tool)).toBeFocused();

			await cancelButton(page).focus();
			await page.keyboard.press('Enter');

			await expect(statusText(page, tool.cancelled(1))).toBeVisible();
			await expect(cancelButton(page)).toHaveCount(0);
			await expect(page.getByTestId(tool.completion)).toHaveCount(0);
			await expect(startButton(page, tool)).toBeFocused();

			// 中断した回の2件目が止まったまま、次の回を始める
			await setPass(page, 0);
			await page.keyboard.press('Enter');
			await waitForHeld(page, 2);
			await expect(page.getByTestId('batch-cancelled')).toHaveCount(0);
			expect(downloads).toHaveLength(0);

			const auto = tool.autoDownload ? page.waitForEvent('download') : null;
			await releaseOldest(page);
			await openGate(page);
			await expect(statusText(page, tool.success(3))).toBeVisible();
			await expect(startButton(page, tool)).toBeFocused();
			if (!tool.autoDownload) {
				expect(await urlMismatch(page)).toEqual({
					// 画像変換は、選んだ画像のURLを一覧に出さずにクリアまで持つ
					leaked: tool.slug === 'image-convert' ? 3 : 0,
					dead: 0,
				});
			}

			const saved = auto ?? page.waitForEvent('download');
			if (tool.zipButton) {
				await page
					.getByRole('button', { name: tool.zipButton, exact: true })
					.click();
			}
			expect(await zipNames(await saved)).toEqual([
				'photo-1',
				'photo-2',
				'photo-3',
			]);
			expect(downloads).toHaveLength(1);
		});

		test('中断した回の遅れた失敗を、次の回の行や完了の件数に付けない', async ({
			page,
		}) => {
			await startAndHold(page, tool, { pass: 1 });
			await cancelButton(page).click();
			await expect(page.getByTestId('batch-cancelled')).toBeVisible();
			await setPass(page, 0);
			await startButton(page, tool).click();
			await waitForHeld(page, 2);

			// 次の回は1件目で止まっているので、2件目の行にエラーが出れば前の回のもの
			await releaseOldest(page, true);
			await nextPaint(page);
			await expect(page.locator('main .text-destructive')).toHaveCount(0);

			await openGate(page);
			await expect(statusText(page, tool.success(3))).toBeVisible();
		});

		test('キャンセルにフォーカスがあるまま処理が終わっても、フォーカスを失わない', async ({
			page,
		}) => {
			await startAndHold(page, tool, { pass: 2 });
			await cancelButton(page).focus();
			await openGate(page);

			await expect(page.getByTestId(tool.completion)).toBeVisible();
			await expect(startButton(page, tool)).toBeFocused();
		});

		test('一部が失敗したら、完了と失敗の件数を知らせる', async ({ page }) => {
			await startAndHold(page, tool, { pass: 0 });
			await releaseOldest(page, true);
			await openGate(page);

			await expect(
				statusText(
					page,
					`${tool.failurePrefix}: 3件中2件が完了、1件はエラーでした。`,
				),
			).toBeVisible();
			if (tool.slug === 'exif') {
				await expect(page.getByTestId(tool.completion)).toContainText(
					'完了した2件の画像のZIPファイルが自動的にダウンロードされます。',
				);
			}
		});

		test('全件失敗したら件数を知らせ、保存の案内を出さない', async ({
			page,
		}) => {
			await startAndHold(page, tool, { pass: 0 });
			for (const remaining of [1, 1, 0]) {
				await releaseOldest(page, true);
				await waitForHeld(page, remaining);
			}

			const notice = page.getByTestId(tool.completion);
			await expect(notice).toHaveText(
				`${tool.failurePrefix}: 3件中0件が完了、3件はエラーでした。`,
			);
			await expect(notice.locator('xpath=..')).toHaveRole('status');
			expect(downloads).toHaveLength(0);
		});
	});
}

/** 書き出した画像（File ではない Blob）の読み込みを止め、ZIP の作成を止める */
async function installZipGate(page: Page) {
	await page.addInitScript(() => {
		const original = Blob.prototype.arrayBuffer;
		const waiting: ((fail: boolean) => void)[] = [];
		Object.assign(window, { __zipWaiting: waiting });
		Blob.prototype.arrayBuffer = function () {
			// 選んだファイルの読み込みは止めない（形式の判定と、動く画像かどうかの判定は、
			// File を切り出した 32 バイト以下の Blob で行う。書き出した画像はこれより大きい）
			if (this instanceof File || this.size <= 32) return original.call(this);
			return new Promise((resolve, reject) => {
				waiting.push((fail) =>
					fail
						? reject(new Error('read failed'))
						: resolve(original.call(this)),
				);
			});
		};
	});
}
type ZipWindow = Window & { __zipWaiting: ((fail: boolean) => void)[] };
const zipWaiting = (page: Page) =>
	page.evaluate(() => (window as unknown as ZipWindow).__zipWaiting.length);
const releaseZip = (page: Page, fail = false) =>
	page.evaluate((failed) => {
		for (const run of (window as unknown as ZipWindow).__zipWaiting.splice(0))
			run(failed);
	}, fail);
/** ZIP の中身は1件ずつ読むので、終わるまで繰り返し通す */
async function finishZip(page: Page, tool: Tool) {
	await expect(async () => {
		await releaseZip(page);
		await expect(page.getByTestId(tool.completion)).toBeVisible({
			timeout: 100,
		});
	}).toPass();
}

test.describe('一括処理: ZIPの作成中（#1025）', () => {
	for (const slug of ['image-edit', 'exif']) {
		test.describe(slug, () => {
			const tool = TOOLS.find((t) => t.slug === slug) as Tool;
			let downloads: Download[];

			test.beforeEach(async ({ page, createToolPage }) => {
				downloads = [];
				page.on('download', (download) => downloads.push(download));
				await installZipGate(page);
				await createToolPage(slug).goto();
				await page
					.locator('input[type="file"]')
					.first()
					.setInputFiles(sources(tool, 3));
				await startButton(page, tool).click();
				await expect.poll(() => zipWaiting(page)).toBe(1);
			});

			test('処理中の表示を続け、保存が始まってから完了を知らせる', async ({
				page,
			}) => {
				await expect(page.getByText('ZIPを作成中… 3 / 3')).toBeVisible();
				await expect(startButton(page, tool)).toHaveAttribute(
					'aria-disabled',
					'true',
				);
				await expect(page.getByTestId(tool.completion)).toHaveCount(0);
				expect(downloads).toHaveLength(0);

				const saved = page.waitForEvent('download');
				await finishZip(page, tool);
				expect(await zipNames(await saved)).toEqual([
					'photo-1',
					'photo-2',
					'photo-3',
				]);
				await expect(page.getByText(/ZIPを作成中/)).toHaveCount(0);
			});

			test('キャンセルすると保存せず、もう一度実行できる', async ({ page }) => {
				await cancelButton(page).click();
				await expect(statusText(page, tool.cancelled(3))).toBeVisible();
				// 中断した回の ZIP が最後まで進んでも、保存も完了の知らせも出ない
				for (let i = 0; i < 3; i++) {
					await expect.poll(() => zipWaiting(page)).toBe(1);
					await releaseZip(page);
				}
				await nextPaint(page);
				await expect(page.getByTestId(tool.completion)).toHaveCount(0);
				expect(downloads).toHaveLength(0);

				const saved = page.waitForEvent('download');
				await startButton(page, tool).click();
				await finishZip(page, tool);
				await saved;
				expect(downloads).toHaveLength(1);
			});

			test('作成に失敗したら、完了と言わずにエラーを伝える', async ({
				page,
			}) => {
				await releaseZip(page, true);
				await expect(
					page.getByRole('alert').filter({
						hasText: '保存するファイルを作成できませんでした。',
					}),
				).toBeVisible();
				await expect(page.getByTestId(tool.completion)).toHaveCount(0);
				await expect(page.getByText(/ZIPを作成中/)).toHaveCount(0);
				await expect(startButton(page, tool)).toBeEnabled();
				expect(downloads).toHaveLength(0);
			});
		});
	}
});

test.describe('一括処理: 知らせを消す操作', () => {
	for (const slug of ['image-edit', 'exif']) {
		test(`${slug}: ファイルの選び直しとクリアで知らせが消える`, async ({
			page,
			createToolPage,
		}) => {
			const tool = TOOLS.find((t) => t.slug === slug) as Tool;
			await installGate(page, tool.gate);
			await createToolPage(slug).goto();
			await startAndHold(page, tool, { pass: 1 });
			await cancelButton(page).click();
			await expect(page.getByTestId('batch-cancelled')).toBeVisible();
			await openGate(page);

			await page
				.locator('input[type="file"]')
				.first()
				.setInputFiles(sources(tool, 3));
			await expect(page.getByTestId('batch-cancelled')).toHaveCount(0);
			await startButton(page, tool).click();
			await expect(page.getByTestId(tool.completion)).toBeVisible();
			await page.getByRole('button', { name: 'クリア' }).click();
			await expect(page.getByTestId(tool.completion)).toHaveCount(0);
		});
	}
});

test.describe('一括処理: image-metadata のリンクと一覧', () => {
	const tool = TOOLS.find((t) => t.slug === 'image-metadata') as Tool;

	test.beforeEach(async ({ page, createToolPage }) => {
		await installGate(page, tool.gate);
		await createToolPage(tool.slug).goto();
	});

	test('再実行を途中でキャンセルしても、残ったリンクは開け、使わないURLは解放される', async ({
		page,
	}) => {
		await page.locator('input[type="file"]').setInputFiles(sources(tool, 3));
		await startButton(page, tool).click();
		await expect(page.getByTestId(tool.completion)).toBeVisible();
		const links = page.getByRole('link', { name: '個別ダウンロード' });
		await expect(links).toHaveCount(3);

		await setPass(page, 1);
		await startButton(page, tool).click();
		await waitForHeld(page, 1);
		await cancelButton(page).click();
		await releaseOldest(page);

		await expect(links).toHaveCount(1);
		expect(
			await links.evaluateAll((els) =>
				Promise.all(
					els.map(async (el) => {
						const response = await fetch((el as HTMLAnchorElement).href);
						return (await response.blob()).size > 0;
					}),
				),
			),
		).toEqual([true]);
		await expect.poll(() => urlMismatch(page)).toEqual({ leaked: 0, dead: 0 });
	});

	test('処理中は一覧から削除できず、終わってから削除すると知らせも消える', async ({
		page,
	}) => {
		await startAndHold(page, tool, { pass: 1 });
		const remove = page.getByRole('button', { name: '削除', exact: true });
		await expect(remove.first()).toBeDisabled();

		await openGate(page);
		await expect(page.getByTestId(tool.completion)).toBeVisible();
		await remove.first().click();
		await expect(remove).toHaveCount(2);
		await expect(page.getByTestId(tool.completion)).toHaveCount(0);
		await expect.poll(() => urlMismatch(page)).toEqual({ leaked: 0, dead: 0 });
	});
});
