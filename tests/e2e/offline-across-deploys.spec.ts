import { spawnSync } from 'node:child_process';
import {
	copyFile,
	link,
	mkdir,
	readdir,
	readFile,
	rm,
	stat,
	writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import type { Page } from '@playwright/test';
import { listAllowedRuntimePaths } from '../../src/lib/transcribe/model-manifest.ts';
import { expect, test, waitForClientLoadIslands } from './fixtures/base.ts';
import { UPSCALE_ORT_SOURCES } from './helpers/upscale-ort.ts';

// Issue #1099: オフラインモードを有効にしたあとで公開（デプロイ）があっても、保存したファイルが
// 消えず、変わったファイルだけを取り直すことを、Service Worker を有効にして確かめる。
// dist/ を「公開前のビルド」とし、その写しの一部を書き換えて sw.js を作り直したものを
// 「公開後のビルド」として、同じオリジンで切り替えて配る。

const CACHE_NAME = 'cl-tools-offline-v2';
const NEW_ASSET = '/_astro/deploy-marker.AbCd1234.js';

/** dist/ の写しを作る。中身を書き換えないファイルはハードリンクにして、容量と時間を使わない */
async function cloneBuild(source: string, target: string) {
	await mkdir(target, { recursive: true });
	for (const entry of await readdir(source, { withFileTypes: true })) {
		const from = join(source, entry.name);
		const to = join(target, entry.name);
		if (entry.isDirectory()) {
			// OGP 画像は保存対象でも表示の対象でもない
			if (source.endsWith('dist') && entry.name === 'og') continue;
			await cloneBuild(from, to);
		} else {
			try {
				await link(from, to);
			} catch {
				await copyFile(from, to);
			}
		}
	}
}

/** ハードリンクを切ってから書く（元の dist/ を書き換えない） */
async function replaceFile(path: string, content: string) {
	await rm(path, { force: true });
	await writeFile(path, content);
}

/** 写しの一部を書き換えて、公開後のビルドにする。sw.js は本物のスクリプトで作り直す */
async function makeNextBuild(root: string, marker: string) {
	const dist = join(root, 'dist');
	await cloneBuild(resolve('dist'), dist);
	await mkdir(join(root, 'public'), { recursive: true });
	await copyFile(resolve('public/sw.js'), join(root, 'public/sw.js'));

	const hashPage = join(dist, 'hash/index.html');
	await replaceFile(
		hashPage,
		(await readFile(hashPage, 'utf8')).replace(
			'</head>',
			`<meta name="deploy-marker" content="${marker}"></head>`,
		),
	);
	const chunk = join(dist, 'data/zipcode/10.json');
	await replaceFile(
		chunk,
		(await readFile(chunk, 'utf8')).replace(
			'["1000001","東京都","千代田区","千代田"]',
			`["1000001","東京都","千代田区","千代田${marker}"]`,
		),
	);
	await writeFile(join(dist, NEW_ASSET), `export const marker = '${marker}';`);
	await rm(join(dist, 'sw.js'), { force: true });
	const result = spawnSync(
		process.execPath,
		[resolve('scripts/generate-sw.mjs')],
		{ cwd: root, encoding: 'utf8' },
	);
	if (result.status !== 0) throw new Error(result.stderr);
	return dist;
}

function listOf(sw: string, name: string): string[] {
	return JSON.parse(
		sw.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\]);`))?.[1] ?? 'null',
	);
}

async function waitForController(page: Page) {
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
		if (!navigator.serviceWorker.controller)
			await new Promise<void>((accept) => {
				navigator.serviceWorker.addEventListener(
					'controllerchange',
					() => accept(),
					{ once: true },
				);
			});
	});
}

/** キャッシュを最後に照合したビルド（Service Worker が書く） */
function cachedBuild(page: Page) {
	return page.evaluate(async (name) => {
		const cache = await caches.open(name);
		const state = await cache.match('/__sw/precache-state');
		return state ? ((await state.json()).build as string) : null;
	}, CACHE_NAME);
}

function buildIdOf(sw: string) {
	return sw.match(/const BUILD_ID = '([^']+)'/)?.[1] ?? null;
}

test('#1099: 一括保存のあとで公開があっても、変わったファイルだけを取り直してオフラインで使える', async ({
	browser,
}, testInfo) => {
	test.setTimeout(360_000);
	const builds = {
		a: resolve('dist'),
		b: await makeNextBuild(testInfo.outputPath('build-b'), 'B'),
		c: await makeNextBuild(testInfo.outputPath('build-c'), 'C'),
	};
	const swOf = {
		a: await readFile(join(builds.a, 'sw.js'), 'utf8'),
		b: await readFile(join(builds.b, 'sw.js'), 'utf8'),
		c: await readFile(join(builds.c, 'sw.js'), 'utf8'),
	};
	expect(new Set(Object.values(swOf).map(buildIdOf)).size).toBe(3);

	let current: keyof typeof builds = 'a';
	// 公開後のビルドで変わったファイルの取得を失敗させる（取り直しの失敗を模す）
	let failChanged = false;
	// 増えたファイルの応答を、解除するまで返さない（ダウンロードの途中を作る）
	let held: Promise<void> | null = null;
	let requests: string[] = [];
	const runtime = new Set(listAllowedRuntimePaths());
	const server = createServer(async (request, response) => {
		try {
			const path = new URL(request.url ?? '/', 'http://localhost').pathname;
			requests.push(path);
			if (failChanged && path === '/hash/') {
				response.writeHead(503).end();
				return;
			}
			if (held && path === NEW_ASSET) await held;
			const root = runtime.has(path) ? resolve('public') : builds[current];
			const upscaleRuntime = UPSCALE_ORT_SOURCES.get(path);
			let file = upscaleRuntime
				? resolve(upscaleRuntime)
				: resolve(root, `.${decodeURIComponent(path)}`);
			if (
				!upscaleRuntime &&
				!file.startsWith(`${root}${sep}`) &&
				file !== root
			) {
				response.writeHead(403).end();
				return;
			}
			if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html');
			const mime: Record<string, string> = {
				'.html': 'text/html; charset=utf-8',
				'.js': 'text/javascript',
				'.mjs': 'text/javascript',
				'.css': 'text/css',
				'.wasm': 'application/wasm',
				'.json': 'application/json',
				'.webmanifest': 'application/manifest+json',
			};
			response.writeHead(200, {
				'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
				'Cache-Control': 'no-store',
			});
			response.end(await readFile(file));
		} catch {
			response.writeHead(404).end();
		}
	});
	await new Promise<void>((accept) => server.listen(0, '127.0.0.1', accept));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('No local port');
	const origin = `http://127.0.0.1:${address.port}`;
	const context = await browser.newContext({
		...testInfo.project.use,
		baseURL: origin,
		serviceWorkers: 'allow',
		extraHTTPHeaders: { 'X-CLC-Synthetic': '1' },
	});
	const ready = (page: Page) =>
		page.getByRole('button', { name: 'オフライン対応済み' });
	try {
		const page = await context.newPage();
		// context.route にすると、Playwright が Service Worker の通信にも割り込み、sw.js が2回更新された
		// あと、中身が同じでもページを移動するたびに入れ直される（#1130。本番では起きない）。
		// Service Worker が取得するのは、このテストのサーバーのファイルだけなので、ページの通信だけを止める
		await page.route('**/*', (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === '/api/event' || url.pathname.startsWith('/cdn-cgi/'))
				return route.fulfill({ status: 204 });
			return route.continue();
		});
		const pages = listOf(swOf.a, 'ALL_PAGES');
		const assets = listOf(swOf.a, 'ALL_ASSETS');

		await test.step('有効化の前に保存の大きさが分かり、一括保存できる', async () => {
			await page.goto('/');
			await waitForClientLoadIslands(page);
			await waitForController(page);
			await page.reload();
			await waitForClientLoadIslands(page);
			await page
				.getByRole('button', { name: 'オフラインモードを有効化' })
				.click();
			const panel = page.getByRole('dialog');
			await expect(panel).toContainText(
				new RegExp(`約${pages.length + assets.length}アセット、約\\d+MB`),
			);
			await expect(panel).toContainText(/端末に約\d+MBを保存します/);
			// 一括ダウンロードだけでは使えない機能を、頼む前に知らせる（#1146）
			const note =
				'背景削除・文字起こし・画像の文字認識は、AIのモデルやデータが大きいため、一括ダウンロードに含みません。';
			await expect(panel).toContainText(note);
			await panel
				.getByRole('button', {
					name: 'オフラインモードを有効化（一括ダウンロード）',
				})
				.click();
			await expect(ready(page)).toBeVisible({ timeout: 90_000 });
			expect(await cachedBuild(page)).toBe(buildIdOf(swOf.a));
			await expect(panel).toContainText('オフラインの準備が完了しました');
			await expect(panel).toContainText(note);
		});

		await test.step('公開のあとオンラインで1回開くと、変わったファイルだけを取り直す', async () => {
			current = 'b';
			requests = [];
			await page.goto('/json-formatter/');
			await waitForClientLoadIslands(page);
			await expect.poll(() => cachedBuild(page)).toBe(buildIdOf(swOf.b));
			await expect(ready(page)).toBeVisible({ timeout: 60_000 });
			// 取り直しが済むまで待つ（表示が前の Service Worker の答えのままでないこと）
			await expect
				.poll(() =>
					page.evaluate(
						async ([name, url]) =>
							Boolean(await (await caches.open(name)).match(url)),
						[CACHE_NAME, NEW_ASSET],
					),
				)
				.toBe(true);
			await expect(ready(page)).toBeVisible();

			const precached = new Set([...pages, ...assets, NEW_ASSET]);
			const fetched = [...new Set(requests)].filter((path) =>
				precached.has(path),
			);
			// install が入れ直す最低限のページ、開いたページ、中身が変わった3つだけ
			expect(fetched.sort()).toEqual(
				[
					'/',
					'/offline/',
					'/json-formatter/',
					'/hash/',
					'/data/zipcode/10.json',
					NEW_ASSET,
				].sort(),
			);
			expect(
				requests.some(
					(path) => path.startsWith('/vendor/') || path.startsWith('/models/'),
				),
			).toBe(false);
		});

		await test.step('公開のあと、開いていないツールもオフラインで開ける', async () => {
			await context.setOffline(true);
			await page.goto('/hash/');
			await expect(page.locator('meta[name="deploy-marker"]')).toHaveAttribute(
				'content',
				'B',
			);
			await expect(page.getByRole('heading', { level: 1 })).toHaveText(
				'ハッシュ値計算・確認ツール',
			);
			await page.goto('/image-convert/');
			await expect(page.getByRole('heading', { level: 1 })).toHaveText(
				'画像形式変換',
			);
			await page.goto('/zipcode/');
			await waitForClientLoadIslands(page);
			await page
				.getByRole('textbox', { name: '検索する郵便番号' })
				.fill('1000001');
			await expect(
				page.getByText('東京都千代田区千代田B', { exact: true }),
			).toBeVisible();
			await context.setOffline(false);
		});

		await test.step('取り直しに失敗したら「対応済み」と表示せず、ボタンで取り直せる', async () => {
			current = 'c';
			failChanged = true;
			requests = [];
			await page.goto('/json-formatter/');
			await waitForClientLoadIslands(page);
			await expect.poll(() => cachedBuild(page)).toBe(buildIdOf(swOf.c));
			const stale = page.getByRole('button', {
				name: 'オフライン保存の更新が必要',
			});
			await expect(stale).toBeVisible({ timeout: 60_000 });
			await expect(ready(page)).toHaveCount(0);
			// 次のページでも、不完全なあいだは「対応済み」にならない。
			// 失敗した直後なので、ページを開いても自動では取り直さない（#1118）
			requests = [];
			await page.goto('/base64/');
			await waitForClientLoadIslands(page);
			await expect(stale).toBeVisible({ timeout: 60_000 });
			await expect(ready(page)).toHaveCount(0);
			await page.goto('/uuid/');
			await waitForClientLoadIslands(page);
			await expect(stale).toBeVisible({ timeout: 60_000 });
			expect(requests).not.toContain('/hash/');
			// 公開がなければ、ページを移動しても Service Worker は入れ直されない（install が取る /offline/。#1130）
			expect(requests).not.toContain('/offline/');
			expect(
				await page.evaluate(
					() =>
						JSON.parse(localStorage.getItem('offline_auto_retry') ?? 'null')
							?.failures,
				),
			).toBe(1);

			failChanged = false;
			await stale.click();
			const panel = page.getByRole('dialog');
			await expect(panel).toContainText('オフライン保存の更新が必要です');
			await panel
				.getByRole('button', { name: '足りないファイルをダウンロード' })
				.click();
			await expect(ready(page)).toBeVisible({ timeout: 60_000 });
			// 成功したら、失敗の記録を消す
			expect(
				await page.evaluate(() => localStorage.getItem('offline_auto_retry')),
			).toBeNull();

			await context.setOffline(true);
			await page.goto('/hash/');
			await expect(page.locator('meta[name="deploy-marker"]')).toHaveAttribute(
				'content',
				'C',
			);
			await context.setOffline(false);
		});

		const dropNewAsset = () =>
			page.evaluate(
				async ([name, url]) => (await caches.open(name)).delete(url),
				[CACHE_NAME, NEW_ASSET],
			);

		await test.step('#1118: ダウンロード中に Service Worker が止められても、続きを取り直して「対応済み」になる', async () => {
			await page.goto('/base64/');
			await waitForClientLoadIslands(page);
			await expect(ready(page)).toBeVisible({ timeout: 60_000 });
			expect(await dropNewAsset()).toBe(true);
			let release = () => {};
			held = new Promise<void>((accept) => {
				release = accept;
			});
			requests = [];
			await page.goto('/uuid/');
			await waitForClientLoadIslands(page);
			await expect(
				page.getByRole('button', { name: /オフライン保存を更新中/ }),
			).toBeVisible({ timeout: 60_000 });
			await expect.poll(() => requests).toContain(NEW_ASSET);
			// ブラウザが Service Worker を止めた場合を模す。完了の知らせは届かない
			const cdp = await context.newCDPSession(page);
			await cdp.send('ServiceWorker.enable');
			await cdp.send('ServiceWorker.stopAllWorkers');
			await cdp.detach();
			held = null;
			release();
			await expect(ready(page)).toBeVisible({ timeout: 90_000 });
			expect(requests.filter((path) => path === NEW_ASSET)).toHaveLength(2);
		});

		await test.step('#1118: データセーバーが有効なら自動では取り直さず、ボタンで取り直せる', async () => {
			expect(await dropNewAsset()).toBe(true);
			await context.addInitScript(() => {
				Object.defineProperty(navigator, 'connection', {
					configurable: true,
					get: () => ({ saveData: true }),
				});
			});
			requests = [];
			await page.goto('/base64/');
			await waitForClientLoadIslands(page);
			const stale = page.getByRole('button', {
				name: 'オフライン保存の更新が必要',
			});
			await expect(stale).toBeVisible({ timeout: 60_000 });
			expect(requests).not.toContain(NEW_ASSET);
			await stale.click();
			await page
				.getByRole('dialog')
				.getByRole('button', { name: '足りないファイルをダウンロード' })
				.click();
			await expect(ready(page)).toBeVisible({ timeout: 60_000 });
			expect(requests).toContain(NEW_ASSET);
		});

		// 保存したキャッシュは1つだけで、前のビルドごとのキャッシュを残していない
		expect(
			(await page.evaluate(() => caches.keys())).filter((name) =>
				name.startsWith('cl-tools-'),
			),
		).toEqual([CACHE_NAME]);
	} finally {
		await context.close();
		await new Promise<void>((accept, reject) => {
			server.close((error) => (error ? reject(error) : accept()));
			server.closeAllConnections();
		});
		// ビルドの写しを残さない（数百の JS があり、型チェックなどの対象に入ってしまう）
		for (const name of ['build-b', 'build-c'])
			await rm(testInfo.outputPath(name), { recursive: true, force: true });
	}
});
