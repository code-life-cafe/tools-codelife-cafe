import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { waitForClientLoadIslands } from './fixtures/base';

const landscape = resolve('tests/e2e/fixtures/video-compress.mp4');
const portrait = resolve('tests/e2e/fixtures/video-compress-portrait.mp4');
async function open(page: Page) {
	await page.goto('/video-compress');
	await waitForClientLoadIslands(page);
}
async function load(page: Page, file = landscape) {
	await page.getByLabel('動画を選択、またはここにドロップ').setInputFiles(file);
	await expect(
		page.getByRole('button', { name: '圧縮する', exact: true }),
	).toBeEnabled({ timeout: 20_000 });
}
async function trim(page: Page, start: number, end: number) {
	const left = page.getByRole('slider', { name: '開始位置' });
	const right = page.getByRole('slider', { name: '終了位置' });
	await left.press('Home');
	await right.press('End');
	for (let i = 0; i < Math.round(start * 100); i++)
		await left.press('ArrowRight');
	const current = Number(await right.getAttribute('aria-valuenow'));
	const delta = Math.round((end - current) * 100);
	for (let i = 0; i < Math.abs(delta); i++)
		await right.press(delta < 0 ? 'ArrowLeft' : 'ArrowRight');
}
async function output(page: Page, path: string) {
	await expect(page.getByRole('status')).toHaveText('圧縮が完了しました。', {
		timeout: 45_000,
	});
	const pending = page.waitForEvent('download');
	await page.getByRole('link', { name: 'MP4をダウンロード' }).click();
	const download = await pending;
	await download.saveAs(path);
	const data = await readFile(path);
	return new Input({
		formats: ALL_FORMATS,
		source: new BlobSource(new Blob([data])),
	});
}
test('実動画をオフラインで圧縮し映像・音声・トリミングを保持、送信なし', async ({
	page,
	context,
}, testInfo) => {
	const requests: { url: string; method: string }[] = [];
	page.on('request', (request) =>
		requests.push({ url: request.url(), method: request.method() }),
	);
	await open(page);
	await load(page);
	await page.getByLabel('品質', { exact: true }).selectOption('low');
	await page.getByLabel('解像度（長辺の上限）').selectOption('854');
	await trim(page, 0.5, 2.5);
	await context.setOffline(true);
	await page.getByRole('button', { name: '圧縮する', exact: true }).click();
	const result = await output(page, testInfo.outputPath('compressed.mp4'));
	try {
		const video = await result.getPrimaryVideoTrack();
		expect(video?.codec).toBe('avc');
		expect(video?.displayWidth).toBe(854);
		expect(video?.displayHeight).toBe(480);
		const audio = await result.getAudioTracks();
		expect(audio).toHaveLength(1);
		expect(audio[0].codec).toBe('aac');
		expect(audio[0].sampleRate).toBe(48000);
		expect(await audio[0].getFirstTimestamp()).toBeGreaterThanOrEqual(0);
		expect(await audio[0].getFirstTimestamp()).toBeLessThan(0.05);
		expect(await audio[0].computeDuration()).toBeCloseTo(2, 1);
		if (video) {
			expect(await video.getFirstTimestamp()).toBeCloseTo(0, 1);
			expect(await video.computeDuration()).toBeCloseTo(2, 1);
		}
		expect(await result.computeDuration()).toBeCloseTo(2, 1);
		expect(
			(await readFile(testInfo.outputPath('compressed.mp4'))).length,
		).toBeLessThan((await readFile(landscape)).length);
	} finally {
		result.dispose();
		await context.setOffline(false);
	}
	expect(
		requests.filter(
			(request) =>
				!request.url.startsWith('http://localhost:4321/') &&
				!request.url.startsWith('blob:'),
		),
	).toEqual([]);
	expect(requests.filter((request) => request.method !== 'GET')).toEqual([]);
	expect(
		requests.some((request) =>
			/video-compress\.mp4|api\/event/.test(request.url),
		),
	).toBe(false);
	const settings = await page.evaluate(() =>
		localStorage.getItem('tool_settings_video-compress'),
	);
	expect(settings).not.toContain('video-compress.mp4');
	expect(settings).not.toContain('start');
});
test('縦動画・音声なし・目標容量とハンドル交差防止', async ({
	page,
}, testInfo) => {
	await open(page);
	await load(page, portrait);
	await page.getByLabel('圧縮方法').selectOption('size');
	await page.getByLabel('目標容量（MB）').fill('0.2');
	const startHandle = page.getByRole('slider', { name: '開始位置' });
	for (let i = 0; i < 30; i++) await startHandle.press('PageUp');
	for (let i = 0; i < 20; i++) await startHandle.press('ArrowRight');
	const boundary = Number(await startHandle.getAttribute('aria-valuenow'));
	expect(boundary).toBeGreaterThan(2.9);
	await startHandle.press('ArrowRight');
	await expect(startHandle).toHaveAttribute('aria-valuenow', String(boundary));
	expect(
		Number(
			await page
				.getByRole('slider', { name: '開始位置' })
				.getAttribute('aria-valuenow'),
		),
	).toBeLessThan(3);
	await page.getByRole('button', { name: '全範囲に戻す' }).click();
	await page.getByRole('button', { name: '圧縮する', exact: true }).click();
	const result = await output(page, testInfo.outputPath('portrait.mp4'));
	try {
		const video = await result.getPrimaryVideoTrack();
		expect(video?.displayWidth).toBe(360);
		expect(video?.displayHeight).toBe(640);
		expect(await result.getAudioTracks()).toHaveLength(0);
		expect(await result.computeDuration()).toBeCloseTo(3, 1);
	} finally {
		result.dispose();
	}
});
test('キャンセル後に再実行・音声削除', async ({ page }, testInfo) => {
	await open(page);
	await load(page);
	await page.getByLabel('音声を削除').check();
	await page.getByRole('button', { name: '圧縮する', exact: true }).click();
	await page.getByRole('button', { name: 'キャンセル' }).click();
	await expect(
		page.getByRole('button', { name: '圧縮する', exact: true }),
	).toBeEnabled();
	await page.getByRole('button', { name: '圧縮する', exact: true }).click();
	const result = await output(page, testInfo.outputPath('muted.mp4'));
	try {
		expect(await result.getAudioTracks()).toHaveLength(0);
		expect(await result.getPrimaryVideoTrack()).not.toBeNull();
	} finally {
		result.dispose();
	}
});
test('壊れた動画・非対応形式から回復', async ({ page }) => {
	await open(page);
	await page.getByLabel('動画を選択、またはここにドロップ').setInputFiles({
		name: 'invalid.mp4',
		mimeType: 'video/mp4',
		buffer: Buffer.from('invalid'),
	});
	await expect(page.getByRole('alert')).toContainText('処理できません');
	await page.getByLabel('動画を選択、またはここにドロップ').setInputFiles({
		name: 'sample.avi',
		mimeType: 'video/x-msvideo',
		buffer: Buffer.from('invalid'),
	});
	await expect(page.getByRole('alert')).toContainText(
		'対応していないファイル形式',
	);
	await load(page);
});
test('AAC非対応Workerでは音声を黙って落とさない', async ({
	page,
}, testInfo) => {
	await page.route('**/video-compress.worker-*.js', async (route) => {
		const response = await route.fetch();
		await route.fulfill({
			response,
			body: `globalThis.AudioEncoder = undefined;\n${await response.text()}`,
		});
	});
	await open(page);
	await load(page, resolve('tests/e2e/fixtures/video-compress-opus.webm'));
	await page.getByRole('button', { name: '圧縮する', exact: true }).click();
	await expect(page.getByRole('alert')).toContainText('AAC変換ができません', {
		timeout: 20_000,
	});
	await expect(
		page.getByRole('link', { name: 'MP4をダウンロード' }),
	).toHaveCount(0);
	await page.getByLabel('音声を削除').check();
	await page.getByRole('button', { name: '圧縮する', exact: true }).click();
	const result = await output(page, testInfo.outputPath('no-aac.mp4'));
	try {
		expect(await result.getAudioTracks()).toHaveLength(0);
	} finally {
		result.dispose();
	}
});

test('Worker異常終了後に読み直して回復', async ({ page }, testInfo) => {
	let injectFailure = true;
	await page.route('**/video-compress.worker-*.js', async (route) => {
		const response = await route.fetch();
		const body = await response.text();
		await route.fulfill({
			response,
			body: injectFailure
				? `${body}\nself.addEventListener('message', (event) => { if (event.data.type === 'compress') throw new Error('test worker failure'); });`
				: body,
		});
	});
	await open(page);
	await load(page);
	await page.getByRole('button', { name: '圧縮する', exact: true }).click();
	await expect(page.getByRole('alert')).toContainText('動画処理が停止しました');
	await expect(
		page.getByRole('button', { name: '圧縮する', exact: true }),
	).toHaveCount(0);
	injectFailure = false;
	await page.getByRole('button', { name: '動画を読み直す' }).click();
	await expect(
		page.getByRole('button', { name: '圧縮する', exact: true }),
	).toBeEnabled();
	await page.getByLabel('音声を削除').check();
	await page.getByRole('button', { name: '圧縮する', exact: true }).click();
	const result = await output(page, testInfo.outputPath('recovered.mp4'));
	try {
		expect(await result.getPrimaryVideoTrack()).not.toBeNull();
	} finally {
		result.dispose();
	}
});

test('rotation付き動画を表示寸法で縮小しPC・スマホ幅で操作できる', async ({
	page,
}, testInfo) => {
	await open(page);
	await load(page, resolve('tests/e2e/fixtures/video-compress-rotated.mp4'));
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth,
		),
	).toBe(true);
	await page.getByLabel('解像度（長辺の上限）').selectOption('854');
	const button = page.getByRole('button', { name: '圧縮する', exact: true });
	await button.focus();
	await button.press('Enter');
	const result = await output(page, testInfo.outputPath('rotated.mp4'));
	try {
		const video = await result.getPrimaryVideoTrack();
		expect(video?.displayWidth).toBe(360);
		expect(video?.displayHeight).toBe(640);
		expect(video?.rotation).toBe(0);
	} finally {
		result.dispose();
	}
	await page.screenshot({
		path: testInfo.outputPath('video-compress.png'),
		fullPage: true,
	});
});

test('本番の共通CSP解除後もmetaで制限し元・結果動画を再生可能', async ({
	page,
}, testInfo) => {
	const { VIDEO_CSP } = await import('../../src/lib/tools/video-compress');
	await page.route('**/video-compress', async (route) => {
		const response = await route.fetch();
		await route.fulfill({
			response,
			headers: Object.fromEntries(
				Object.entries(response.headers()).filter(
					([name]) => name.toLowerCase() !== 'content-security-policy',
				),
			),
		});
	});
	await open(page);
	await expect(
		page.locator('meta[http-equiv="Content-Security-Policy"]'),
	).toHaveAttribute('content', VIDEO_CSP);
	await load(page);
	await expect
		.poll(() =>
			page
				.getByLabel('元の動画プレビュー')
				.evaluate((video) => (video as HTMLVideoElement).readyState),
		)
		.toBeGreaterThanOrEqual(2);
	await page.getByRole('button', { name: '圧縮する', exact: true }).click();
	const result = await output(page, testInfo.outputPath('production-csp.mp4'));
	try {
		expect(await result.getAudioTracks()).toHaveLength(1);
	} finally {
		result.dispose();
	}
	await expect
		.poll(() =>
			page
				.getByLabel('圧縮後の動画プレビュー')
				.evaluate((video) => (video as HTMLVideoElement).readyState),
		)
		.toBeGreaterThanOrEqual(2);
});

test('読み込み中のキャンセルは再読み込みを始めずファイル選択へ戻る', async ({
	page,
}) => {
	let delayLoad = true;
	await page.route('**/video-compress.worker-*.js', async (route) => {
		const response = await route.fetch();
		const body = await response.text();
		await route.fulfill({
			response,
			body: delayLoad
				? `${body}\nconst originalHandler=self.onmessage;self.onmessage=event=>{if(event.data.type==='load')setTimeout(()=>originalHandler.call(self,event),60000);else originalHandler.call(self,event);};`
				: body,
		});
	});
	await open(page);
	await page
		.getByLabel('動画を選択、またはここにドロップ')
		.setInputFiles(landscape);
	await expect(page.getByRole('status')).toContainText('読み込んでいます');
	await page.getByRole('button', { name: 'キャンセル' }).click();
	await expect(page.getByRole('status')).toContainText('キャンセルしました');
	await expect(page.getByRole('button', { name: 'キャンセル' })).toHaveCount(0);
	await expect(
		page.getByLabel('動画を選択、またはここにドロップ'),
	).toBeEnabled();
	delayLoad = false;
	await load(page, portrait);
});

test('開始タイムスタンプが正の動画を相対秒数で切り出す', async ({
	page,
}, testInfo) => {
	await open(page);
	await load(page, resolve('tests/e2e/fixtures/video-compress-offset.mp4'));
	await expect(page.getByRole('slider', { name: '終了位置' })).toHaveAttribute(
		'aria-valuenow',
		'3',
	);
	await trim(page, 0.5, 2.5);
	await page.getByRole('button', { name: '圧縮する', exact: true }).click();
	const result = await output(page, testInfo.outputPath('offset.mp4'));
	try {
		const video = await result.getPrimaryVideoTrack();
		expect(await result.computeDuration()).toBeCloseTo(2, 1);
		if (video) expect(await video.getFirstTimestamp()).toBeCloseTo(0, 1);
	} finally {
		result.dispose();
	}
});

test('実フレーム・品質推定が範囲に追従しD&Dで選択できる', async ({ page }) => {
	await open(page);
	// 数値配列（[...bytes]）で渡すとCIで十数秒かかりテスト制限を圧迫するため、base64文字列で渡す
	const encoded = (await readFile(landscape)).toString('base64');
	const transfer = await page.evaluateHandle((base64) => {
		const data = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
		const transfer = new DataTransfer();
		transfer.items.add(new File([data], 'dropped.mp4', { type: 'video/mp4' }));
		return transfer;
	}, encoded);
	await page
		.getByRole('button', { name: /動画をドラッグ＆ドロップ/ })
		.dispatchEvent('drop', { dataTransfer: transfer });
	await transfer.dispose();
	await expect(
		page.getByRole('button', { name: '圧縮する', exact: true }),
	).toBeEnabled();
	const images = page.getByTestId('video-frames').locator('img');
	await expect(images).toHaveCount(8);
	await expect
		.poll(() =>
			images.evaluateAll((nodes) =>
				nodes.every((node) => (node as HTMLImageElement).naturalWidth === 160),
			),
		)
		.toBe(true);
	const before = await page.getByLabel('品質', { exact: true }).textContent();
	await trim(page, 0.5, 2.5);
	expect(await page.getByLabel('品質', { exact: true }).textContent()).not.toBe(
		before,
	);
	await expect(page.getByLabel('品質', { exact: true })).toContainText(
		/約[0-9.]+%/,
	);
	await load(page, portrait);
	await expect(images).toHaveCount(8);
	await expect(page.getByRole('slider', { name: '開始位置' })).toHaveAttribute(
		'aria-valuenow',
		'0',
	);
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	).toBe(true);
});

test('フレーム抽出の失敗でも範囲選択・圧縮できる', async ({
	page,
}, testInfo) => {
	await page.route('**/video-thumbnails.worker-*.js', (route) =>
		route.fulfill({
			contentType: 'text/javascript',
			body: 'self.onmessage=()=>self.postMessage(null);',
		}),
	);
	await open(page);
	await load(page);
	await expect(
		page.getByText(
			'フレームを表示できません。範囲の調整・圧縮は引き続き利用できます。',
		),
	).toBeVisible();
	await trim(page, 0.5, 2.5);
	await page.getByRole('button', { name: '圧縮する', exact: true }).click();
	const result = await output(
		page,
		testInfo.outputPath('thumbnail-failure.mp4'),
	);
	try {
		expect(await result.computeDuration()).toBeCloseTo(2, 1);
	} finally {
		result.dispose();
	}
});

test('開始秒・終了秒の数値入力で範囲を指定でき、範囲外は丸められる', async ({
	page,
}) => {
	await open(page);
	await load(page);
	const start = page.getByLabel('開始秒');
	const end = page.getByLabel('終了秒');
	await start.fill('1.5');
	await start.press('Enter');
	await end.fill('2.5');
	await end.blur();
	await expect(page.getByRole('slider', { name: '開始位置' })).toHaveAttribute(
		'aria-valuenow',
		'1.5',
	);
	await expect(page.getByRole('slider', { name: '終了位置' })).toHaveAttribute(
		'aria-valuenow',
		'2.5',
	);
	await start.fill('99');
	await start.blur();
	const clamped = Number(
		await page
			.getByRole('slider', { name: '開始位置' })
			.getAttribute('aria-valuenow'),
	);
	expect(clamped).toBeLessThan(2.5);
	expect(clamped).toBeGreaterThan(2.4);
});
