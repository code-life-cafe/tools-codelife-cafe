import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { MODELS } from '../../src/lib/tools/upscale-core.ts';
import { listAllowedRuntimePaths } from '../../src/lib/transcribe/model-manifest.ts';
import { expect, test, waitForClientLoadIslands } from './fixtures/base.ts';
import { UPSCALE_ORT_SOURCES } from './helpers/upscale-ort.ts';

test('一括保存後、未訪問の階層下ページ・郵便番号検索・画像アップスケールをオフラインで利用できる', async ({
	browser,
}, testInfo) => {
	test.slow();
	const nested = '/cipher/caesar-hiragana/';
	const sw = await readFile('dist/sw.js', 'utf8');
	const pages: string[] = JSON.parse(
		sw.match(/const ALL_PAGES = (\[[\s\S]*?\]);/)?.[1] ?? 'null',
	);
	const assets: string[] = JSON.parse(
		sw.match(/const ALL_ASSETS = (\[[\s\S]*?\]);/)?.[1] ?? 'null',
	);
	const requests: string[] = [];
	const runtime = new Set(listAllowedRuntimePaths());
	// Pages serves these exact runtime files through R2. Use the build's verified
	// public copies locally; never fetch production or substitute asset responses.
	const server = createServer(async (request, response) => {
		try {
			const path = new URL(request.url ?? '/', 'http://localhost').pathname;
			requests.push(path);
			const root = resolve(runtime.has(path) ? 'public' : 'dist');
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
	try {
		await context.route('**/*', (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === '/api/event' || url.pathname.startsWith('/cdn-cgi/'))
				return route.fulfill({ status: 204 });
			return route.continue();
		});
		const page = await context.newPage();
		await page.goto('/');
		await waitForClientLoadIslands(page);
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
			if (!navigator.serviceWorker.controller)
				await new Promise<void>((accept) => {
					navigator.serviceWorker.addEventListener(
						'controllerchange',
						() => accept(),
						{
							once: true,
						},
					);
				});
		});
		expect(requests).not.toContain(nested);
		expect(requests).not.toContain('/zipcode/');
		expect(requests).not.toContain('/json-formatter/');
		expect(requests).not.toContain('/data/zipcode/10.json');
		expect(
			await page.evaluate((url) => caches.match(url).then(Boolean), nested),
		).toBe(false);
		await page.evaluate(
			() =>
				new Promise<void>((accept) => {
					const listener = (event: MessageEvent) => {
						if (event.data?.type !== 'PRECACHE_COMPLETE') return;
						navigator.serviceWorker.removeEventListener('message', listener);
						accept();
					};
					navigator.serviceWorker.addEventListener('message', listener);
					navigator.serviceWorker.controller?.postMessage({
						type: 'PRECACHE_ALL',
					});
				}),
		);
		const status = await page.evaluate(
			() =>
				new Promise<{
					isComplete: boolean;
					cachedCount: number;
					totalCount: number;
					cacheName: string;
				}>((accept) => {
					const listener = (event: MessageEvent) => {
						if (event.data?.type !== 'PRECACHE_STATUS_RESULT') return;
						navigator.serviceWorker.removeEventListener('message', listener);
						accept(event.data);
					};
					navigator.serviceWorker.addEventListener('message', listener);
					navigator.serviceWorker.controller?.postMessage({
						type: 'CHECK_PRECACHE_STATUS',
					});
				}),
		);
		expect(status.isComplete).toBe(true);
		expect(status.cachedCount).toBe(pages.length + assets.length);
		expect(status.totalCount).toBe(pages.length + assets.length);
		const cached = await page.evaluate(async (name) => {
			const cache = await caches.open(name);
			return Promise.all(
				(await cache.keys()).map(async (key) => {
					const response = await cache.match(key);
					return {
						path: new URL(key.url).pathname,
						redirected: response?.redirected,
					};
				}),
			);
		}, status.cacheName);
		// モデルは /upscale の同梱モデルだけを保存する（#1146）。文字認識・文字起こしのものは取得しない
		for (const paths of [cached.map(({ path }) => path), requests]) {
			expect(paths.some((path) => path.startsWith('/tools/'))).toBe(false);
			expect(paths.some((path) => path.startsWith('/vendor/ocr/'))).toBe(false);
			expect(paths.filter((path) => path.startsWith('/models/'))).toEqual([
				MODELS.fast.url,
			]);
		}
		await testInfo.attach('precache-status', {
			body: JSON.stringify({ status, cached }),
			contentType: 'application/json',
		});
		await context.setOffline(true);
		await test.step('#631: 初めて検索する地域も保存済みチャンクで住所を表示できる', async () => {
			expect(cached).toContainEqual({
				path: '/data/zipcode/10.json',
				redirected: false,
			});
			await page.goto('/zipcode/');
			await waitForClientLoadIslands(page);
			const chunkResponse = page.waitForResponse(
				(response) =>
					new URL(response.url()).pathname === '/data/zipcode/10.json',
			);
			await page
				.getByRole('textbox', { name: '検索する郵便番号' })
				.fill('1000001');
			expect((await chunkResponse).fromServiceWorker()).toBe(true);
			await expect(
				page.getByText('東京都千代田区千代田', { exact: true }),
			).toBeVisible();
		});
		await test.step('#1146: 一度も使っていない画像アップスケールの高速モードも、最後まで動く', async () => {
			await page.goto('/upscale/');
			await waitForClientLoadIslands(page);
			await page.getByTestId('upscale-file-input').setInputFiles({
				name: 'tiny.png',
				mimeType: 'image/png',
				buffer: await sharp({
					create: { width: 32, height: 32, channels: 3, background: '#ff3030' },
				})
					.png()
					.toBuffer(),
			});
			await page.getByTestId('upscale-run').click();
			await expect(page.getByTestId('upscale-download')).toBeEnabled({
				timeout: 60_000,
			});
			const result = page.getByTestId('upscale-result').locator('img').first();
			await expect
				.poll(() =>
					result.evaluate((img: HTMLImageElement) => [
						img.naturalWidth,
						img.naturalHeight,
					]),
				)
				.toEqual([128, 128]);
		});
		await test.step('#630: 設定共有URLも保存済みページで開き、設定クエリを保持する', async () => {
			const settings = encodeURIComponent(
				Buffer.from(JSON.stringify({ indent: '4' })).toString('base64'),
			);
			const shared = `/json-formatter/?settings=${settings}`;
			expect(cached).toContainEqual({
				path: '/json-formatter/',
				redirected: false,
			});
			await page.goto(shared);
			await expect(page).toHaveURL(`${origin}${shared}`);
			await waitForClientLoadIslands(page);
			const indent = page.getByLabel('インデント:', { exact: true });
			await expect(indent).toHaveText('4スペース');
			await page.locator('#json-input-textarea').fill('{"a":1}');
			await page.getByRole('button', { name: '整形', exact: true }).click();
			await expect
				.poll(() => page.locator('pre').textContent())
				.toBe('{\n    "a": 1\n}');
			await expect(page).toHaveURL(`${origin}${shared}`);
		});
		await page.goto(nested);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'ひらがなのシーザー暗号：日本語の変換・解読',
		);
		await waitForClientLoadIslands(page);
		await page
			.getByRole('button', {
				name: 'ひらがなの例文を試す（こんにちは・シフト3）',
			})
			.click();
		await expect(
			page.getByPlaceholder('変換結果がここに表示されます'),
		).toHaveValue('すうのとへ');
		await page.goto('/cipher/');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'シーザー暗号変換・解読ツール',
		);
		await page.goto('/');
		await expect(page).toHaveTitle(/CODE:LIFE Tools/);
		await expect(page.getByRole('main')).toBeVisible();
		await test.step('#749: 遅延読み込みの検索モーダルもオフラインで開ける', async () => {
			await waitForClientLoadIslands(page);
			await page.keyboard.press('Control+k');
			const searchInput = page.getByPlaceholder(/ツールを検索/);
			await expect(searchInput).toBeVisible();
			await searchInput.fill('csv');
			await expect(page.getByTestId('search-result').first()).toBeVisible();
		});
		for (const path of [nested, '/', '/cipher/', '/offline/']) {
			expect(cached).toContainEqual({ path, redirected: false });
		}
	} finally {
		await context.close();
		await new Promise<void>((accept, reject) => {
			server.close((error) => (error ? reject(error) : accept()));
			server.closeAllConnections();
		});
	}
});
