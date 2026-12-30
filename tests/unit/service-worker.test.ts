import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	type Build,
	bootServiceWorker,
	CACHE_NAME,
	FakeCache,
	ORIGIN,
	STATE_URL,
	WANTED_URL,
} from './helpers/sw-harness.ts';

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

/** 照合済みのキャッシュ（Service Worker が動いているときの普通の状態）を作る */
function reconciledCache(build: Pick<Build, 'id' | 'revisions'>) {
	return new FakeCache().set(
		STATE_URL,
		JSON.stringify({ build: build.id, revisions: build.revisions }),
	);
}

async function fetchOffline(
	path: string,
	entries: [string, string][],
	mode = 'navigate',
) {
	// テンプレートのまま動かす。ビルドの識別子は置換前の '__HASH__'。
	const cache = reconciledCache({ id: '__HASH__', revisions: {} });
	for (const [key, body] of entries) cache.set(key, body);
	// 実際のfetchハンドラーを、クエリを区別するキャッシュと通信失敗で検証する。
	const sw = await bootServiceWorker({
		storage: new Map([[CACHE_NAME, cache]]),
	});
	const { response, request } = await sw.request(path, mode);
	return {
		response,
		request,
		networkRequests: sw.networkRequests.map((entry) => entry.url),
	};
}

test('#629: activateは旧cl-toolsキャッシュだけを削除し、モデルと他用途のキャッシュを保持する', async () => {
	const preserved = [
		CACHE_NAME,
		'ocr-models-v1',
		'transformers-cache',
		'other-app-v1',
		'cl-tools',
		'other-cl-tools-old',
	];
	// 前の方式は、ビルドごとに cl-tools-<ハッシュ> を作っていた（#1099 で1つに固定）。
	const storage = new Map(
		[
			...preserved,
			'cl-tools-old',
			'cl-tools-9412b1ad',
			'cl-tools-__HASH__',
		].map((name) => [name, new FakeCache().set('/saved', name)]),
	);
	storage.set(
		CACHE_NAME,
		reconciledCache({ id: '__HASH__', revisions: {} }).set('/', CACHE_NAME),
	);
	const sw = await bootServiceWorker({ storage });
	await sw.dispatch('activate');
	assert.equal(sw.isClaimed(), true);
	assert.deepEqual([...storage.keys()].sort(), preserved.sort());
	for (const name of preserved.filter((name) => name !== CACHE_NAME)) {
		assert.equal(storage.get(name)?.text('/saved'), name);
	}
	assert.equal(storage.get(CACHE_NAME)?.text('/'), CACHE_NAME);
	assert.deepEqual(sw.errors, []);
});

for (const path of [
	'/json-formatter/?settings=eyJpbmRlbnQiOiI0In0%3D',
	'/json-formatter?settings=eyJpbmRlbnQiOiI0In0%3D',
	'/json-formatter/?settings=value/',
	'/json-formatter/',
	'/json-formatter',
]) {
	test(`#630: オフラインで保存済みページHTMLを返し、リダイレクトしない: ${path}`, async () => {
		const { response, request, networkRequests } = await fetchOffline(path, [
			['/json-formatter/', 'JSON整形ページ'],
			['/offline/', 'オフライン案内'],
		]);
		assert.ok(response);
		assert.equal(await response.text(), 'JSON整形ページ');
		assert.equal(response.status, 200);
		assert.equal(response.redirected, false);
		assert.equal(response.headers.get('location'), null);
		assert.equal(request.url, `https://tools.codelife.cafe${path}`);
		assert.deepEqual(networkRequests, [request.url]);
	});
}

test('#630: クエリ付きURLの完全一致キャッシュを優先する', async () => {
	const path = '/json-formatter/?settings=eyJpbmRlbnQiOiI0In0%3D';
	const { response } = await fetchOffline(path, [
		[path, '完全一致ページ'],
		['/json-formatter/', 'プリキャッシュページ'],
		['/offline/', 'オフライン案内'],
	]);
	assert.equal(await response?.text(), '完全一致ページ');
});

test('#630: 未キャッシュページはオフライン案内へフォールバックする', async () => {
	const { response } = await fetchOffline('/uncached/?settings=value', [
		['/json-formatter/', 'JSON整形ページ'],
		['/offline/', 'オフライン案内'],
	]);
	assert.equal(await response?.text(), 'オフライン案内');
});

test('#630: ページの通常fetchにはクエリなしフォールバックを適用しない', async () => {
	const { response } = await fetchOffline(
		'/json-formatter/?settings=value',
		[
			['/json-formatter/', 'JSON整形ページ'],
			['/offline/', 'オフライン案内'],
		],
		'cors',
	);
	assert.equal(await response?.text(), 'オフライン案内');
});

test('#630: 静的アセットはクエリ付きURLの完全一致をCache Firstで返す', async () => {
	const path = '/_astro/app.js?v=1';
	const { response, networkRequests } = await fetchOffline(
		path,
		[
			[path, '一致するアセット'],
			['/_astro/app.js', 'クエリなしアセット'],
		],
		'cors',
	);
	assert.equal(await response?.text(), '一致するアセット');
	assert.deepEqual(networkRequests, []);
});

test('#630: 静的アセットにはクエリなしフォールバックを適用しない', async () => {
	await assert.rejects(
		fetchOffline(
			'/_astro/app.js?v=1',
			[
				['/_astro/app.js', 'クエリなしアセット'],
				['/offline/', 'オフライン案内'],
			],
			'cors',
		),
		{ name: 'TypeError', message: 'offline' },
	);
});

// Issue #1068: 判定が前方一致だと、オリジンの文字列で始まるだけの別オリジンも扱ってしまう。
for (const url of [
	'https://tools.codelife.cafe.example.com/app.js',
	'https://tools.codelife.cafe.example.com/json-formatter/',
	'https://tools.codelife.cafe:8443/app.js',
	'https://tools.codelife.cafe@example.com/app.js',
]) {
	test(`#1068: オリジンが前方一致するだけの別オリジンは扱わない: ${url}`, async () => {
		const storage = new Map<string, FakeCache>();
		const sw = await bootServiceWorker({ storage });
		const { responded } = await sw.request(url, 'no-cors');
		assert.equal(responded, false);
		// 別オリジンのリクエストでは、キャッシュも通信も使わない
		assert.deepEqual([...storage.keys()], []);
		assert.deepEqual(sw.networkRequests, []);
	});
}

test('#1068: 同一オリジンのリクエストは従来どおり扱う', async () => {
	const { response } = await fetchOffline(
		'/app.js',
		[['/app.js', '本体']],
		'no-cors',
	);
	assert.ok(response);
	assert.equal(await response.text(), '本体');
});

// ---- Issue #1099: 公開をまたいでも、保存したファイルを保つ ----

const PAGE_A = 'page-a';
const buildA: Build = {
	id: 'build-a',
	pages: ['/', '/offline/', '/hash/', '/json-formatter/', '/removed/'],
	assets: [
		'/_astro/app.AAAAAAAA.js',
		'/_astro/old.BBBBBBBB.js',
		'/vendor/onnx-wasm/1.0.0/ort.wasm',
		'/data/zipcode/10.json',
		'/data/zipcode/20.json',
	],
	revisions: {
		'/': 'home-a',
		'/offline/': 'offline-a',
		'/hash/': 'hash-a',
		'/json-formatter/': 'json-a',
		'/removed/': 'removed-a',
		'/data/zipcode/10.json': 'zip10-a',
		'/data/zipcode/20.json': 'zip20-a',
	},
	bytes: 1000,
};
// 公開後: /hash/ と郵便番号10の中身が変わり、/removed/ と old.js がなくなり、new.js が増えた
const buildB: Build = {
	id: 'build-b',
	pages: ['/', '/offline/', '/hash/', '/json-formatter/'],
	assets: [
		'/_astro/app.AAAAAAAA.js',
		'/_astro/new.CCCCCCCC.js',
		'/vendor/onnx-wasm/1.0.0/ort.wasm',
		'/data/zipcode/10.json',
		'/data/zipcode/20.json',
	],
	revisions: {
		'/': 'home-b',
		'/offline/': 'offline-a',
		'/hash/': 'hash-b',
		'/json-formatter/': 'json-a',
		'/data/zipcode/10.json': 'zip10-b',
		'/data/zipcode/20.json': 'zip20-a',
	},
	bytes: 2000,
};
const urlsOf = (build: Build) => [...build.pages, ...build.assets];

/** 配信元の代わり。build の中身を「<ビルドの識別子>:<パス>」で返す */
function serve(build: Build, failing: string[] = []) {
	return async (url: string) => {
		const path = url.slice(ORIGIN.length);
		if (failing.includes(path)) return new Response('', { status: 503 });
		return new Response(`${build.id}:${path}`);
	};
}

/** build A で一括ダウンロードを済ませたキャッシュを作る */
async function precachedWithA() {
	const storage = new Map<string, FakeCache>();
	const sw = await bootServiceWorker({
		build: buildA,
		storage,
		fetch: serve(buildA),
	});
	await sw.installAndActivate();
	const replies = await sw.message({ type: 'PRECACHE_ALL' });
	assert.deepEqual(replies.at(-1), {
		type: 'PRECACHE_COMPLETE',
		cacheName: CACHE_NAME,
		failed: 0,
	});
	// 利用者が開いた、保存対象でないもの
	storage
		.get(CACHE_NAME)
		?.set('/json-formatter/?settings=abc', PAGE_A)
		.set('/og/hash.png', PAGE_A);
	return storage;
}

async function status(sw: Awaited<ReturnType<typeof bootServiceWorker>>) {
	const [reply] = await sw.message({ type: 'CHECK_PRECACHE_STATUS' });
	return reply;
}

test('#1099: 一括ダウンロードは保存対象をすべて保存し、頼まれた印と大きさを答える', async () => {
	const storage = await precachedWithA();
	const sw = await bootServiceWorker({ build: buildA, storage });
	assert.deepEqual(await status(sw), {
		type: 'PRECACHE_STATUS_RESULT',
		isComplete: true,
		cachedCount: urlsOf(buildA).length,
		totalCount: urlsOf(buildA).length,
		totalBytes: 1000,
		wanted: true,
		filling: false,
		cacheName: CACHE_NAME,
	});
	// 起動し直しただけでは、通信も削除もしない
	assert.deepEqual(sw.networkRequests, []);
	assert.equal(storage.get(CACHE_NAME)?.text('/og/hash.png'), PAGE_A);
});

test('#1099: 一括ダウンロードを頼んでいない人には、頼まれた印を付けない', async () => {
	const sw = await bootServiceWorker({ build: buildA, fetch: serve(buildA) });
	await sw.installAndActivate();
	const reply = await status(sw);
	assert.equal(reply.wanted, false);
	assert.equal(reply.isComplete, false);
	// install が入れた最低限のページだけ
	assert.equal(reply.cachedCount, 2);
});

test('#1099: 公開のあとの照合は、変わっていないファイルを残し、変わったものと一覧にないものだけを消す', async () => {
	const storage = await precachedWithA();
	const sw = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB),
	});
	await sw.installAndActivate();
	const cache = storage.get(CACHE_NAME);
	assert.ok(cache);
	// キャッシュは1つのまま
	assert.deepEqual([...storage.keys()], [CACHE_NAME]);
	// 取得したのは install の最低限のファイルだけ（保存済みの大きなファイルを取り直さない）
	assert.deepEqual(
		sw.networkRequests.map((entry) => entry.url.slice(ORIGIN.length)).sort(),
		[...MIN_ASSETS].sort(),
	);
	// 変わっていないファイルは、前のビルドで保存したものがそのまま残る
	for (const path of [
		'/json-formatter/',
		'/_astro/app.AAAAAAAA.js',
		'/vendor/onnx-wasm/1.0.0/ort.wasm',
		'/data/zipcode/20.json',
	]) {
		assert.equal(cache.text(path), `build-a:${path}`, path);
	}
	// install が入れ直したものは、新しいビルドのもの
	assert.equal(cache.text('/'), 'build-b:/');
	assert.equal(cache.text('/offline/'), 'build-b:/offline/');
	// 中身が変わったもの、一覧から消えたもの、一覧にないものは消える
	for (const path of [
		'/hash/',
		'/data/zipcode/10.json',
		'/removed/',
		'/_astro/old.BBBBBBBB.js',
		'/json-formatter/?settings=abc',
		'/og/hash.png',
	]) {
		assert.equal(cache.text(path), undefined, path);
	}
	assert.deepEqual(JSON.parse(cache.text(STATE_URL) ?? ''), {
		build: 'build-b',
		revisions: buildB.revisions,
	});
	assert.equal(sw.isClaimed(), true);
	assert.deepEqual(sw.errors, []);

	// 不完全なあいだは「完了」と答えない。頼まれた印は残る
	const reply = await status(sw);
	assert.equal(reply.isComplete, false);
	assert.equal(reply.wanted, true);
	assert.equal(reply.cachedCount, urlsOf(buildB).length - 3);
	assert.equal(reply.totalBytes, 2000);
});

test('#1146: 使ったときに保存した一覧（KEEP_ASSETS）のファイルは、公開のあとも残し、一括保存の数には入れない', async () => {
	const kept = '/vendor/ocr/7.0.0/worker.min.js';
	const old = '/vendor/ocr/6.0.0/worker.min.js';
	const storage = await precachedWithA();
	storage.get(CACHE_NAME)?.set(kept, 'engine').set(old, 'old engine');
	const build = { ...buildB, keep: [kept, '/vendor/ocr/7.0.0/core.js'] };
	const sw = await bootServiceWorker({
		build,
		storage,
		fetch: serve(buildB),
	});
	await sw.installAndActivate();
	assert.equal(storage.get(CACHE_NAME)?.text(kept), 'engine');
	assert.equal(storage.get(CACHE_NAME)?.text(old), undefined);
	// 一覧にあるだけで取得はしない
	await sw.message({ type: 'PRECACHE_ALL' });
	assert.equal(
		sw.networkRequests.some((entry) => entry.url.includes('/vendor/ocr/')),
		false,
	);
	const reply = await status(sw);
	assert.equal(reply.isComplete, true);
	assert.equal(reply.totalCount, urlsOf(buildB).length);
});

test('#1146: 固定URLのモデルは、オフラインでは保存したものを返し、中身が変わる公開のあとは古いものを返さない', async () => {
	const model = '/models/model.onnx';
	const withModel = (build: Build, revision: string): Build => ({
		...build,
		assets: [...build.assets, model],
		revisions: { ...build.revisions, [model]: revision },
	});
	const a = withModel(buildA, 'model-a');
	const b = withModel(buildB, 'model-b');
	const storage = new Map<string, FakeCache>();
	const first = await bootServiceWorker({ build: a, storage, fetch: serve(a) });
	await first.installAndActivate();
	await first.message({ type: 'PRECACHE_ALL' });
	const offline = await bootServiceWorker({ build: a, storage });
	const saved = await offline.request(model, 'cors');
	assert.equal(await saved.response?.text(), `build-a:${model}`);

	const next = await bootServiceWorker({ build: b, storage, fetch: serve(b) });
	await next.installAndActivate();
	assert.equal(storage.get(CACHE_NAME)?.text(model), undefined);
	await next.message({ type: 'PRECACHE_ALL' });
	const offlineAfter = await bootServiceWorker({ build: b, storage });
	const updated = await offlineAfter.request(model, 'cors');
	assert.equal(await updated.response?.text(), `build-b:${model}`);
});

test('#1099: 公開のあとの取り直しは足りないファイルだけで、固定URLは配信元に確認し直す', async () => {
	const storage = await precachedWithA();
	const sw = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB),
	});
	await sw.installAndActivate();
	sw.networkRequests.length = 0;
	const replies = await sw.message({ type: 'PRECACHE_ALL' });
	assert.deepEqual(
		sw.networkRequests
			.map((entry) => [entry.url.slice(ORIGIN.length), entry.cache])
			.sort(),
		[
			['/_astro/new.CCCCCCCC.js', undefined],
			['/data/zipcode/10.json', 'no-cache'],
			['/hash/', 'no-cache'],
		],
	);
	// 進み具合は、保存済みの数から始まる
	const total = urlsOf(buildB).length;
	assert.deepEqual(replies[0], {
		type: 'PRECACHE_PROGRESS',
		loaded: total - 3,
		total,
		percentage: Math.round(((total - 3) / total) * 100),
	});
	assert.deepEqual(replies.at(-1), {
		type: 'PRECACHE_COMPLETE',
		cacheName: CACHE_NAME,
		failed: 0,
	});
	const cache = storage.get(CACHE_NAME);
	assert.equal(cache?.text('/hash/'), 'build-b:/hash/');
	assert.equal(
		cache?.text('/data/zipcode/10.json'),
		'build-b:/data/zipcode/10.json',
	);
	assert.equal((await status(sw)).isComplete, true);
});

test('#1099: 取り直しに失敗したファイルがあれば、失敗の数を知らせ、完了と答えない', async () => {
	const storage = await precachedWithA();
	const sw = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB, ['/hash/']),
	});
	await sw.installAndActivate();
	const replies = await sw.message({ type: 'PRECACHE_ALL' });
	assert.deepEqual(replies.at(-1), {
		type: 'PRECACHE_COMPLETE',
		cacheName: CACHE_NAME,
		failed: 1,
	});
	const reply = await status(sw);
	assert.equal(reply.isComplete, false);
	assert.equal(reply.wanted, true);
	assert.equal(storage.get(CACHE_NAME)?.text('/hash/'), undefined);
});

test('#1099: 照合の前に保存された古いファイルを、Cache First で返さない', async () => {
	const storage = await precachedWithA();
	// activate が走る前に止められた場合を模す（install だけ）。次の起動の最初の読み取りで照合する
	const installing = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB),
	});
	await installing.dispatch('install');
	const sw = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB),
	});
	const changed = await sw.request('/data/zipcode/10.json', 'cors');
	assert.equal(await changed.response?.text(), 'build-b:/data/zipcode/10.json');
	const unchanged = await sw.request('/data/zipcode/20.json', 'cors');
	assert.equal(
		await unchanged.response?.text(),
		'build-a:/data/zipcode/20.json',
	);
	assert.deepEqual(
		sw.networkRequests.map((entry) => entry.url.slice(ORIGIN.length)),
		['/data/zipcode/10.json'],
	);
});

test('#1099: オフラインでは、公開の前に保存した古いページを返さず、オフライン案内を返す', async () => {
	const storage = await precachedWithA();
	const online = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB),
	});
	await online.installAndActivate();
	const sw = await bootServiceWorker({ build: buildB, storage });
	// 中身が変わったページは、取り直すまで保存がない（新しいビルドにないファイルを読む古いHTMLを返さない）
	const changed = await sw.request('/hash/');
	assert.equal(await changed.response?.text(), 'build-b:/offline/');
	const unchanged = await sw.request('/json-formatter/');
	assert.equal(await unchanged.response?.text(), 'build-a:/json-formatter/');
});

test('#1099: 途中で止まった照合は、次の起動でやり直す', async () => {
	const storage = await precachedWithA();
	const cache = storage.get(CACHE_NAME);
	assert.ok(cache);
	// 状態を書く直前に失敗させる
	const put = cache.put.bind(cache);
	cache.put = async (target, response) => {
		if (FakeCache.key(target).endsWith(STATE_URL)) throw new Error('quota');
		return put(target, response);
	};
	const failed = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB),
	});
	await failed.installAndActivate();
	assert.equal(failed.errors.length, 1);
	// 失敗しても、ページの制御は引き継ぐ
	assert.equal(failed.isClaimed(), true);
	assert.equal(JSON.parse(cache.text(STATE_URL) ?? '').build, 'build-a');

	cache.put = put;
	const sw = await bootServiceWorker({ build: buildB, storage });
	assert.equal((await status(sw)).isComplete, false);
	assert.equal(JSON.parse(cache.text(STATE_URL) ?? '').build, 'build-b');
	assert.equal(cache.text('/json-formatter/'), 'build-a:/json-formatter/');
	assert.equal(cache.text('/hash/'), undefined);
	assert.deepEqual(sw.errors, []);
});

test('#1099: install で取得できなかった最低限のファイルは、前のビルドのものを残さない', async () => {
	const storage = await precachedWithA();
	const sw = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB, ['/']),
	});
	await sw.installAndActivate();
	assert.equal(storage.get(CACHE_NAME)?.text('/'), undefined);
	assert.equal(storage.get(CACHE_NAME)?.text('/offline/'), 'build-b:/offline/');
});

test('#1099: 複数のタブから頼まれた一括ダウンロードは、1回の取得にまとめて両方へ知らせる', async () => {
	const sw = await bootServiceWorker({ build: buildA, fetch: serve(buildA) });
	await sw.installAndActivate();
	sw.networkRequests.length = 0;
	const [first, second] = await Promise.all([
		sw.message({ type: 'PRECACHE_ALL' }),
		sw.message({ type: 'PRECACHE_ALL' }),
	]);
	const urls = sw.networkRequests.map((entry) => entry.url);
	assert.equal(new Set(urls).size, urls.length);
	assert.equal(urls.length, urlsOf(buildA).length - 2);
	assert.equal(first.at(-1)?.type, 'PRECACHE_COMPLETE');
	assert.equal(second.at(-1)?.type, 'PRECACHE_COMPLETE');
});

test('#1099: 一括ダウンロードは同時に6件までしか取得しない', async () => {
	const assets = Array.from(
		{ length: 40 },
		(_, i) => `/_astro/f${i}.AAAAAAAA.js`,
	);
	let active = 0;
	let peak = 0;
	const sw = await bootServiceWorker({
		build: { id: 'many', pages: ['/'], assets, revisions: { '/': 'r' } },
		fetch: async (url) => {
			active++;
			peak = Math.max(peak, active);
			await new Promise((accept) => setTimeout(accept, 1));
			active--;
			return new Response(url);
		},
	});
	await sw.dispatch('activate');
	await sw.message({ type: 'PRECACHE_ALL' });
	assert.equal(peak, 6);
	assert.equal((await status(sw)).isComplete, true);
});

test('#1099: 前の方式のキャッシュから、URLが同じなら中身も同じファイルだけを引き継ぐ', async () => {
	// 前の方式で一括ダウンロード済み（別のビルド。ページと郵便番号の中身は分からない）
	const legacy = new FakeCache();
	for (const path of urlsOf(buildA)) legacy.set(path, `legacy:${path}`);
	legacy.set('/_astro/gone.DDDDDDDD.js', 'legacy');
	legacy.set('/vendor/onnx-wasm/1.0.0/ort.wasm', 'legacy-redirected', {
		redirected: true,
	});
	const storage = new Map([
		['cl-tools-9412b1ad', legacy],
		['ocr-models-v1', new FakeCache().set('/saved', 'ocr')],
	]);
	const sw = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB),
	});
	await sw.installAndActivate();
	assert.deepEqual([...storage.keys()].sort(), [CACHE_NAME, 'ocr-models-v1']);
	const cache = storage.get(CACHE_NAME);
	assert.ok(cache);
	assert.deepEqual(
		cache.paths().sort(),
		[...MIN_ASSETS, '/_astro/app.AAAAAAAA.js', STATE_URL, WANTED_URL].sort(),
	);
	assert.equal(
		cache.text('/_astro/app.AAAAAAAA.js'),
		'legacy:/_astro/app.AAAAAAAA.js',
	);
	// 8割以上が保存されていたので、一括ダウンロード済みとみなして取り直しの対象にする
	const reply = await status(sw);
	assert.equal(reply.wanted, true);
	assert.equal(reply.isComplete, false);
	assert.deepEqual(sw.errors, []);
});

test('#1099: 前の方式のキャッシュが少しだけなら、一括ダウンロード済みとみなさない', async () => {
	const legacy = new FakeCache()
		.set('/', 'legacy')
		.set('/hash/', 'legacy')
		.set('/_astro/app.AAAAAAAA.js', 'legacy-app');
	const storage = new Map([['cl-tools-9412b1ad', legacy]]);
	const sw = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB),
	});
	await sw.installAndActivate();
	assert.deepEqual([...storage.keys()], [CACHE_NAME]);
	assert.equal(
		storage.get(CACHE_NAME)?.text('/_astro/app.AAAAAAAA.js'),
		'legacy-app',
	);
	assert.equal(storage.get(CACHE_NAME)?.text('/hash/'), undefined);
	assert.equal((await status(sw)).wanted, false);
});

test('#1099: 管理用のキーは、ページとして返さない', async () => {
	const storage = await precachedWithA();
	const sw = await bootServiceWorker({ build: buildA, storage });
	for (const path of [STATE_URL, WANTED_URL]) {
		assert.equal((await sw.request(path)).responded, false);
	}
});

test('#1118: 前の方式のキャッシュを消す途中で止められても、一括ダウンロード済みの印を失わない', async () => {
	const legacy = new FakeCache();
	for (const path of urlsOf(buildA)) legacy.set(path, `legacy:${path}`);
	// 前のキャッシュを消すところで止められた場合を模す
	class Interrupted extends Map<string, FakeCache> {
		delete(name: string): boolean {
			if (name !== CACHE_NAME) throw new Error('stopped');
			return super.delete(name);
		}
	}
	const storage = new Interrupted([['cl-tools-9412b1ad', legacy]]);
	const sw = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB),
	});
	await sw.installAndActivate();
	assert.equal(storage.get(CACHE_NAME)?.text(WANTED_URL), '1');
	// 照合は終わっていない（次の起動でやり直す）
	assert.equal(storage.get(CACHE_NAME)?.text(STATE_URL), undefined);
});

test('#1118: 実行時に取得する固定URLのファイルは、配信元に確認し直す', async () => {
	const storage = new Map([[CACHE_NAME, reconciledCache(buildB)]]);
	const sw = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB),
	});
	const data = await sw.request('/data/zipcode/10.json', 'cors');
	assert.equal(await data.response?.text(), 'build-b:/data/zipcode/10.json');
	// 名前にハッシュのあるファイルは、URL が同じなら中身も同じなので確認し直さない
	await sw.request('/_astro/app.AAAAAAAA.js', 'no-cors');
	assert.deepEqual(
		sw.networkRequests.map((entry) => [
			entry.url.slice(ORIGIN.length),
			entry.cache,
		]),
		[
			['/data/zipcode/10.json', 'no-cache'],
			['/_astro/app.AAAAAAAA.js', undefined],
		],
	);
});

test('#1118: 状態の問い合わせに番号があれば、答えにそのまま返す', async () => {
	const storage = await precachedWithA();
	const sw = await bootServiceWorker({ build: buildA, storage });
	const [numbered] = await sw.message({ type: 'CHECK_PRECACHE_STATUS', id: 7 });
	assert.equal(numbered.id, 7);
	assert.equal(numbered.isComplete, true);
	assert.equal((await status(sw)).id, undefined);
});

test('#1118: 容量不足で印を先に書けなくても、前のキャッシュを消したあとに書く', async () => {
	const legacy = new FakeCache();
	for (const path of urlsOf(buildA)) legacy.set(path, `legacy:${path}`);
	// 前のキャッシュが残っているあいだは、何も書けない
	class Full extends FakeCache {
		storage: Map<string, FakeCache>;
		constructor(storage: Map<string, FakeCache>) {
			super();
			this.storage = storage;
		}
		async put(target: string | { url: string }, response: Response) {
			if (this.storage.has('cl-tools-9412b1ad'))
				throw new DOMException('full', 'QuotaExceededError');
			return super.put(target, response);
		}
	}
	const storage = new Map<string, FakeCache>([['cl-tools-9412b1ad', legacy]]);
	storage.set(CACHE_NAME, new Full(storage));
	const sw = await bootServiceWorker({
		build: buildB,
		storage,
		fetch: serve(buildB),
	});
	await sw.dispatch('activate');
	assert.deepEqual([...storage.keys()], [CACHE_NAME]);
	assert.equal(storage.get(CACHE_NAME)?.text(WANTED_URL), '1');
	assert.equal((await status(sw)).wanted, true);
});
