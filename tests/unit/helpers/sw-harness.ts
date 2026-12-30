import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

// public/sw.js（テンプレート）を、ビルドスクリプトと同じ置換で組み立てて、
// メモリ上のキャッシュと通信の代わりの上で動かす。Service Worker の実際の
// ハンドラーを、ブラウザなしで確かめるためのもの。

export const ORIGIN = 'https://tools.codelife.cafe';
export const CACHE_NAME = 'cl-tools-offline-v2';
export const STATE_URL = '/__sw/precache-state';
export const WANTED_URL = '/__sw/offline-wanted';

type Entry = { body: string; status: number; redirected: boolean };

export class FakeCache {
	entries = new Map<string, Entry>();

	static key(target: string | { url: string }) {
		return new URL(typeof target === 'string' ? target : target.url, ORIGIN)
			.href;
	}

	set(path: string, body: string, extra: Partial<Entry> = {}) {
		this.entries.set(FakeCache.key(path), {
			body,
			status: 200,
			redirected: false,
			...extra,
		});
		return this;
	}

	text(path: string) {
		return this.entries.get(FakeCache.key(path))?.body;
	}

	paths() {
		return [...this.entries.keys()].map((href) => href.slice(ORIGIN.length));
	}

	async match(target: string | { url: string }) {
		const entry = this.entries.get(FakeCache.key(target));
		if (!entry) return undefined;
		const response = new Response(entry.body, { status: entry.status });
		Object.defineProperty(response, 'redirected', { value: entry.redirected });
		return response;
	}

	async put(target: string | { url: string }, response: Response) {
		this.entries.set(FakeCache.key(target), {
			body: await response.text(),
			status: response.status,
			redirected: response.redirected,
		});
	}

	async delete(target: string | { url: string }) {
		return this.entries.delete(FakeCache.key(target));
	}

	async keys() {
		return [...this.entries.keys()].map((url) => ({ url }));
	}
}

export type Build = {
	id: string;
	pages: string[];
	assets: string[];
	/** 一括保存はしないが、保存されていれば残すファイル */
	keep?: string[];
	/** 固定 URL のファイルの内容ハッシュ */
	revisions: Record<string, string>;
	bytes?: number;
};

export async function renderServiceWorker(build: Build) {
	const template = await readFile(
		new URL('../../../public/sw.js', import.meta.url),
		'utf8',
	);
	return template
		.replace("'__HASH__'", JSON.stringify(build.id))
		.replace(
			/\[\s*\/\*\s*__ALL_PAGES__\s*\*\/\s*\]/,
			JSON.stringify(build.pages),
		)
		.replace(
			/\[\s*\/\*\s*__ALL_ASSETS__\s*\*\/\s*\]/,
			JSON.stringify(build.assets),
		)
		.replace(
			/\[\s*\/\*\s*__KEEP_ASSETS__\s*\*\/\s*\]/,
			JSON.stringify(build.keep ?? []),
		)
		.replace(
			/\{\s*\/\*\s*__REVISIONS__\s*\*\/\s*\}/,
			JSON.stringify(build.revisions),
		)
		.replace(/\/\*\s*__PRECACHE_BYTES__\s*\*\/\s*0/, String(build.bytes ?? 0));
}

type FetchMock = (
	url: string,
	init: { cache?: string } | undefined,
) => Promise<Response>;

export type Message = Record<string, unknown> & { type: string };

/** Service Worker を1回起動する（ブラウザが止めて起こし直すたびに、新しく呼ぶ） */
export async function bootServiceWorker(options: {
	build?: Build;
	/** 起動前からあるキャッシュ。名前 → 中身 */
	storage?: Map<string, FakeCache>;
	fetch?: FetchMock;
}) {
	const storage = options.storage ?? new Map<string, FakeCache>();
	const listeners = new Map<string, (event: unknown) => void>();
	const networkRequests: { url: string; cache?: string }[] = [];
	const errors: unknown[][] = [];
	let claimed = false;
	const fetchMock: FetchMock =
		options.fetch ??
		(async () => {
			throw new TypeError('offline');
		});
	const source = options.build
		? await renderServiceWorker(options.build)
		: await readFile(new URL('../../../public/sw.js', import.meta.url), 'utf8');
	runInNewContext(source, {
		URL,
		Response,
		console: { error: (...args: unknown[]) => errors.push(args) },
		self: {
			location: { origin: ORIGIN },
			addEventListener: (type: string, listener: (event: unknown) => void) =>
				listeners.set(type, listener),
			skipWaiting: async () => {},
			clients: {
				claim: async () => {
					claimed = true;
				},
			},
		},
		caches: {
			open: async (name: string) => {
				let cache = storage.get(name);
				if (!cache) {
					cache = new FakeCache();
					storage.set(name, cache);
				}
				return cache;
			},
			keys: async () => [...storage.keys()],
			delete: async (name: string) => storage.delete(name),
		},
		fetch: async (
			target: string | { url: string },
			init?: { cache?: string },
		) => {
			const url = FakeCache.key(target);
			networkRequests.push({ url, cache: init?.cache });
			return fetchMock(url, init);
		},
	});

	/** 拡張できるイベント（install / activate / message）を送り、waitUntil の完了を待つ */
	async function dispatch(type: string, event: Record<string, unknown> = {}) {
		const listener = listeners.get(type);
		if (!listener) throw new Error(`No ${type} listener`);
		const work: Promise<unknown>[] = [];
		listener({
			...event,
			waitUntil: (promise: Promise<unknown>) => {
				work.push(promise);
			},
		});
		await Promise.all(work);
	}

	/** ページからのメッセージを送り、そのページへ返ってきたメッセージを返す */
	async function message(data: Message) {
		const replies: Message[] = [];
		await dispatch('message', {
			data,
			// vm の中で作られたオブジェクトなので、比較できるよう外側の型に写す
			source: {
				postMessage: (reply: Message) => replies.push(structuredClone(reply)),
			},
		});
		return replies;
	}

	/** fetch イベントを送る。扱わなかったら responded は false */
	async function request(path: string, mode = 'navigate') {
		const listener = listeners.get('fetch');
		if (!listener) throw new Error('No fetch listener');
		const req = Object.freeze({ url: new URL(path, ORIGIN).href, mode });
		let result: Promise<Response | undefined> | undefined;
		listener({
			request: req,
			respondWith: (promise: Promise<Response | undefined>) => {
				result = promise;
			},
		});
		return {
			responded: result !== undefined,
			response: await result,
			request: req,
		};
	}

	return {
		storage,
		cache: () => storage.get(CACHE_NAME),
		networkRequests,
		errors,
		isClaimed: () => claimed,
		dispatch,
		message,
		request,
		/** 新しい Service Worker が入れ替わるときの流れ（install → activate） */
		async installAndActivate() {
			await dispatch('install');
			await dispatch('activate');
		},
	};
}
