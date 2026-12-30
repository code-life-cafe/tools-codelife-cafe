// サイト本体のキャッシュは1つに固定する。公開のたびに名前を変えて丸ごと捨てると、
// オフライン用に保存したファイルが毎回すべて消える（Issue #1099）。
const CACHE_NAME = 'cl-tools-offline-v2';

// ビルドの識別子（ビルドスクリプトが注入）。保存対象の一覧と内容から作る。
const BUILD_ID = '__HASH__';

// インストール時に最低限キャッシュするアセット
const MIN_ASSETS = [
	'/',
	'/offline/',
	'/site.webmanifest',
	'/manifest.webmanifest',
	'/favicon.ico',
	'/favicon-16x16.png',
	'/favicon-32x32.png',
	'/apple-touch-icon.png',
	'/android-chrome-192x192.png',
	'/android-chrome-512x512.png',
];

// PWA インストール時にプリキャッシュする全ページ（ビルドスクリプトが注入）
const ALL_PAGES = [
	/* __ALL_PAGES__ */
];

// PWA インストール時にプリキャッシュする全アセット（ビルドスクリプトが注入）
const ALL_ASSETS = [
	/* __ALL_ASSETS__ */
];

// 一括保存はしないが、使ったときに保存されていれば、公開のあとも残すファイル
// （ビルドスクリプトが注入）。URL に版が入っていて、URL が同じなら中身も同じ。
const KEEP_ASSETS = [
	/* __KEEP_ASSETS__ */
];

// URL が変わらないまま中身が変わるファイル（ページの HTML、郵便番号データ、同梱モデル）の内容ハッシュ
// （ビルドスクリプトが注入）。ここにない保存対象は、URL に内容のハッシュか版が入っていて、
// URL が同じなら中身も同じ。
const REVISIONS = {
	/* __REVISIONS__ */
};

// 保存対象の合計の大きさ（バイト。ビルドスクリプトが注入）
const PRECACHE_BYTES = /* __PRECACHE_BYTES__ */ 0;

const PRECACHE_URLS = [...ALL_PAGES, ...ALL_ASSETS];
const REVISION_OF = new Map(Object.entries(REVISIONS));

// キャッシュの中に置く管理用のキー。ページやアセットの URL とは重ならない。
// STATE_URL: このキャッシュを最後に照合したビルドと、そのときの REVISIONS。
// WANTED_URL: 利用者が一括ダウンロードを頼んだ印。公開のあとの取り直しの判断に使う。
const STATE_URL = '/__sw/precache-state';
const WANTED_URL = '/__sw/offline-wanted';

// 前の方式（ビルドごとの cl-tools-<ハッシュ>）のキャッシュに、保存対象のこの割合以上が
// あれば、一括ダウンロード済みだったとみなす。前の方式には印がないための推定。
const LEGACY_COMPLETE_RATIO = 0.8;

// 一括ダウンロードで同時に取得する数
const PRECACHE_CONCURRENCY = 6;

// 同一オリジンのキャッシュキーを「パス + クエリ」にする。別オリジンは null。
function keyPath(request) {
	const url = new URL(request.url);
	return url.origin === self.location.origin ? url.pathname + url.search : null;
}

async function cachedPaths(cache) {
	return new Set((await cache.keys()).map(keyPath));
}

// redirected:true の Response はナビゲーションへの応答として使えない（ブラウザが拒否する）ため、
// リダイレクトを経由したレスポンスは本体をコピーしてフラグを剥がす
async function stripRedirect(response) {
	if (!response || !response.redirected) return response;
	const body = await response.blob();
	return new Response(body, {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers,
	});
}

// fetch して redirected フラグを剥がした上で指定 URL キーでキャッシュに保存する
// 中身が変わりうる URL は、ブラウザの HTTP キャッシュに残った古い応答を保存しないよう、
// 配信元に確認し直す。
async function fetchAndCache(cache, url) {
	const response = await fetch(
		url,
		REVISION_OF.has(url) ? { cache: 'no-cache' } : undefined,
	);
	if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
	await cache.put(url, await stripRedirect(response));
}

// 前の方式のキャッシュから、URL が同じなら中身も同じファイルだけを引き継いで、消す。
// 前のキャッシュが一括ダウンロード済みに見えたら、印を書く。引き継ぎや削除の途中で
// 止められても印を失わないよう、先に書く。容量不足で書けなかったら、前のキャッシュを
// 消して空いたあとに、もう一度書く。
async function migrateLegacyCaches(cache) {
	const markWanted = () =>
		cache.put(WANTED_URL, new Response('1')).then(
			() => true,
			() => false,
		);
	for (const name of await caches.keys()) {
		let unmarked = false;
		// OCR・文字起こしなど、別用途のキャッシュは保持する。
		if (!name.startsWith('cl-tools-') || name === CACHE_NAME) continue;
		try {
			const legacy = await caches.open(name);
			const legacyPaths = await cachedPaths(legacy);
			const present = PRECACHE_URLS.filter((url) => legacyPaths.has(url));
			if (
				PRECACHE_URLS.length > 0 &&
				present.length >= PRECACHE_URLS.length * LEGACY_COMPLETE_RATIO
			) {
				unmarked = !(await markWanted());
			}
			const current = await cachedPaths(cache);
			for (const url of present) {
				if (REVISION_OF.has(url) || current.has(url)) continue;
				const response = await legacy.match(url);
				if (response?.ok && !response.redirected) {
					await cache.put(url, response);
				}
			}
		} catch (err) {
			console.error(`Failed to migrate ${name}:`, err);
		}
		await caches.delete(name);
		if (unmarked) await markWanted();
	}
}

// キャッシュの中身を、このビルドの一覧に合わせる。変わっていないファイルは残し、
// 中身が変わったもの・一覧から消えたもの・一覧にないものだけを消す。
// 途中で止まっても、状態を最後に書くので、次の起動でやり直せる。
async function reconcile() {
	const cache = await caches.open(CACHE_NAME);
	await migrateLegacyCaches(cache);

	const stored = await cache.match(STATE_URL);
	const state = stored ? await stored.json().catch(() => null) : null;
	if (state?.build === BUILD_ID) return;

	const previous = new Map(
		state && typeof state.revisions === 'object' && state.revisions
			? Object.entries(state.revisions)
			: [],
	);
	const listed = new Set([...PRECACHE_URLS, ...KEEP_ASSETS]);
	// MIN_ASSETS は install がこのビルドのものを入れ直している。
	const fresh = new Set([...MIN_ASSETS, STATE_URL, WANTED_URL]);
	for (const request of await cache.keys()) {
		const path = keyPath(request);
		if (path !== null && fresh.has(path)) continue;
		if (
			path !== null &&
			listed.has(path) &&
			(!REVISION_OF.has(path) || previous.get(path) === REVISION_OF.get(path))
		) {
			continue;
		}
		await cache.delete(request);
	}
	await cache.put(
		STATE_URL,
		new Response(JSON.stringify({ build: BUILD_ID, revisions: REVISIONS }), {
			headers: { 'Content-Type': 'application/json' },
		}),
	);
}

// 照合は Service Worker の起動ごとに1回。失敗しても応答は止めず、次の起動でやり直す。
let reconciling;
function ensureReconciled() {
	if (!reconciling) {
		reconciling = reconcile().catch((err) => {
			console.error('Failed to reconcile the cache:', err);
		});
	}
	return reconciling;
}

// 照合が済んだキャッシュを開く。古い中身を返さないよう、読み書きの前に必ずここを通す。
async function openCache() {
	await ensureReconciled();
	return caches.open(CACHE_NAME);
}

// 保存対象のうち、キャッシュにないものを取得する。進み具合は onProgress へ知らせる。
async function fillPrecache(onProgress) {
	const cache = await openCache();
	// 公開をまたいでも保存を保てるよう、頼まれたことを記録する。
	await cache.put(WANTED_URL, new Response('1'));
	const have = await cachedPaths(cache);
	const missing = PRECACHE_URLS.filter((url) => !have.has(url));
	const total = PRECACHE_URLS.length;
	let loaded = total - missing.length;
	let failed = 0;
	onProgress({ loaded, total });
	let next = 0;
	const worker = async () => {
		while (next < missing.length) {
			const url = missing[next++];
			try {
				await fetchAndCache(cache, url);
				loaded++;
			} catch (err) {
				failed++;
				console.error(`Failed to cache ${url}:`, err);
			}
			onProgress({ loaded, total });
		}
	};
	await Promise.all(Array.from({ length: PRECACHE_CONCURRENCY }, worker));
	return { failed };
}

// 実行中の一括ダウンロード。複数のタブから頼まれても、取得は1回にまとめる。
let filling = null;
const fillListeners = new Set();
function startFill(source) {
	if (source) fillListeners.add(source);
	if (filling) return filling;
	filling = fillPrecache(({ loaded, total }) => {
		for (const listener of fillListeners) {
			listener.postMessage({
				type: 'PRECACHE_PROGRESS',
				loaded,
				total,
				percentage: total > 0 ? Math.round((loaded / total) * 100) : 100,
			});
		}
	})
		.catch((err) => {
			console.error('Failed to precache:', err);
			return { failed: -1 };
		})
		.then(({ failed }) => {
			for (const listener of fillListeners) {
				listener.postMessage({
					type: 'PRECACHE_COMPLETE',
					cacheName: CACHE_NAME,
					failed,
				});
			}
			fillListeners.clear();
			filling = null;
		});
	return filling;
}

self.addEventListener('install', (event) => {
	event.waitUntil(
		Promise.all([
			// 古い中身は activate の照合で消してから応答するため、即時アクティベートしても安全
			self.skipWaiting(),
			caches.open(CACHE_NAME).then((cache) =>
				Promise.allSettled(
					MIN_ASSETS.map((url) =>
						// 取得できなかったら、前のビルドのものを残さない（照合は MIN_ASSETS を消さない）。
						fetchAndCache(cache, url).catch(() => cache.delete(url)),
					),
				),
			),
		]),
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(ensureReconciled().then(() => self.clients.claim()));
});

// ユーザー操作や公開のあとの取り直しで、全ページ・全アセットをプリキャッシュする（進捗通知と状態確認に対応）
self.addEventListener('message', (event) => {
	if (event.data?.type === 'PRECACHE_ALL') {
		event.waitUntil(startFill(event.source));
	}

	if (event.data?.type === 'CHECK_PRECACHE_STATUS') {
		event.waitUntil(
			(async () => {
				const cache = await openCache();
				const have = await cachedPaths(cache);
				const cachedCount = PRECACHE_URLS.filter((url) => have.has(url)).length;
				if (event.source) {
					event.source.postMessage({
						type: 'PRECACHE_STATUS_RESULT',
						isComplete:
							cachedCount === PRECACHE_URLS.length && PRECACHE_URLS.length > 0,
						cachedCount,
						totalCount: PRECACHE_URLS.length,
						totalBytes: PRECACHE_BYTES,
						// 利用者が一括ダウンロードを頼んだことがあるか
						wanted: have.has(WANTED_URL),
						// 一括ダウンロードが進行中か（別のタブが始めたものを含む）
						filling: filling !== null,
						cacheName: CACHE_NAME,
						// どの問い合わせへの答えかをページが見分けるための番号（あれば、そのまま返す）
						...(event.data.id === undefined ? {} : { id: event.data.id }),
					});
				}
			})(),
		);
	}
});

self.addEventListener('fetch', (event) => {
	const reqUrl = event.request.url;
	const url = new URL(reqUrl);
	// 同一オリジンだけを扱う。文字列の前方一致では、オリジンの文字列で始まる別オリジン
	// （https://tools.codelife.cafe.example.com など）も通ってしまう（Issue #1068）。
	if (url.origin !== self.location.origin) return;
	// 管理用のキーは、ページとして返さない。
	if (url.pathname.startsWith('/__sw/')) return;

	// 静的アセット: Cache First
	if (
		url.pathname.startsWith('/_astro/') ||
		url.pathname.startsWith('/vendor/onnx-wasm/') ||
		url.pathname.match(
			/\.(svg|png|jpg|jpeg|gif|woff|woff2|css|js|json|webmanifest)$/,
		)
	) {
		event.respondWith(
			openCache().then(async (cache) => {
				const cached = await cache.match(reqUrl, { ignoreVary: true });
				if (cached) return cached;
				// 中身が変わりうる URL は、一括ダウンロードと同じく配信元に確認し直す。
				const response = await fetch(
					event.request,
					REVISION_OF.has(url.pathname + url.search)
						? { cache: 'no-cache' }
						: undefined,
				);
				if (response.ok) {
					const clone = response.clone();
					stripRedirect(clone)
						.then((stored) => cache.put(reqUrl, stored))
						.catch(() => {});
				}
				return response;
			}),
		);
		return;
	}

	// ページリクエスト: ブラウザナビゲーション(mode:navigate) または
	// Astro View Transitions の fetch（拡張子なしパス）を同等に処理
	const isPageRequest =
		event.request.mode === 'navigate' ||
		url.pathname.endsWith('/') ||
		!url.pathname.split('/').pop().includes('.');

	if (isPageRequest) {
		event.respondWith(
			fetch(event.request)
				.then((response) => {
					// ナビゲーション時のみキャッシュを更新（View Transitions fetchは除外）
					// 404等のエラーページをキャッシュしないよう response.ok を確認する
					if (event.request.mode === 'navigate' && response.ok) {
						const clone = response.clone();
						openCache()
							.then(async (cache) =>
								cache.put(reqUrl, await stripRedirect(clone)),
							)
							.catch(() => {});
					}
					return response;
				})
				.catch(async () => {
					const cache = await openCache();
					// スラッシュはpathnameだけで正規化し、クエリ値には触れない。
					const withSlash = url.pathname.endsWith('/')
						? url.pathname
						: `${url.pathname}/`;
					const withoutSlash = withSlash.slice(0, -1) || '/';
					const matched =
						(await cache.match(reqUrl, { ignoreVary: true })) ||
						(await cache.match(withSlash + url.search, { ignoreVary: true })) ||
						(await cache.match(withoutSlash + url.search, {
							ignoreVary: true,
						})) ||
						// ナビゲーションだけ、クエリなしのプリキャッシュHTMLも使う。
						// Responseを直接返すため、アドレスバーの設定クエリは保持される。
						(event.request.mode === 'navigate' &&
							((await cache.match(withSlash, { ignoreVary: true })) ||
								(await cache.match(withoutSlash, { ignoreVary: true })))) ||
						(await cache.match('/offline/', { ignoreVary: true }));
					return stripRedirect(matched);
				}),
		);
		return;
	}

	// その他: Network First
	event.respondWith(
		fetch(event.request).catch(async () => {
			const cache = await openCache();
			return cache.match(reqUrl, { ignoreVary: true });
		}),
	);
});
