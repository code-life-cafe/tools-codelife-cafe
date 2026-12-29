import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequest } from '../../functions/vendor/onnx-wasm/[[path]].ts';
import {
	UPSCALE_ORT_FILES,
	UPSCALE_ORT_VERSION,
	UPSCALE_ORT_WASM_BASE,
} from '../../src/lib/tools/upscale-ort.ts';
import {
	ONNX_WASM_BASE_PATH,
	RUNTIME_ARTIFACT,
} from '../../src/lib/transcribe/model-manifest.ts';

test('runtime delivery serves only manifest keys with explicit MIME and immutable headers', async () => {
	for (const file of RUNTIME_ARTIFACT.files) {
		const calls: string[] = [];
		const object = () => ({
			body: new Blob(['fixture']).stream(),
			size: file.bytes,
			httpEtag: '"fixture"',
		});
		const env = {
			TRANSCRIBE_MODELS: {
				get: async (key: string) => {
					calls.push(key);
					return object();
				},
				head: async (key: string) => {
					calls.push(key);
					return object();
				},
			},
		};
		for (const method of ['GET', 'HEAD']) {
			const response = await onRequest({
				request: new Request(
					`https://tools.codelife.cafe${ONNX_WASM_BASE_PATH}${file.path}`,
					{ method },
				),
				env,
			});
			assert.equal(response.status, 200);
			assert.equal(
				response.headers.get('Content-Type'),
				file.path.endsWith('.wasm')
					? 'application/wasm'
					: 'text/javascript; charset=utf-8',
			);
			assert.equal(response.headers.get('Content-Length'), String(file.bytes));
			assert.equal(
				response.headers.get('Cache-Control'),
				'public, max-age=31536000, immutable',
			);
			assert.equal(
				response.headers.get('Cross-Origin-Resource-Policy'),
				'same-origin',
			);
			assert.equal(
				method === 'HEAD' ? response.body : await response.text(),
				method === 'HEAD' ? null : 'fixture',
			);
		}
		assert.deepEqual(
			calls,
			Array(2).fill(
				`onnx-wasm/${RUNTIME_ARTIFACT.onnxRuntimeVersion}/${file.sha256}/${file.path}`,
			),
		);
		const cached = await onRequest({
			request: new Request(
				`https://tools.codelife.cafe${ONNX_WASM_BASE_PATH}${file.path}`,
				{ headers: { 'If-None-Match': '"fixture"' } },
			),
			env,
		});
		assert.equal(cached.status, 304);
		assert.equal(cached.body, null);
	}
});

test('runtime delivery fails closed for missing binding/object, wrong size, empty body and R2 failure', async () => {
	const file = RUNTIME_ARTIFACT.files[0];
	const request = new Request(
		`https://tools.codelife.cafe${ONNX_WASM_BASE_PATH}${file.path}`,
	);
	for (const [get, status] of [
		[async () => null, 404],
		[
			async () => ({
				body: new Blob(['x']).stream(),
				size: 1,
				httpEtag: '"x"',
			}),
			503,
		],
		[async () => ({ body: null, size: file.bytes, httpEtag: '"x"' }), 503],
		[
			async () => {
				throw new Error('R2 unavailable');
			},
			503,
		],
	] as const) {
		const response = await onRequest({
			request,
			env: { TRANSCRIBE_MODELS: { get, head: get } },
		});
		assert.equal(response.status, status);
		assert.equal(response.headers.get('Cache-Control'), 'no-store');
		assert.equal(response.headers.get('Location'), null);
	}
	assert.equal((await onRequest({ request, env: {} })).status, 503);
});

test('runtime delivery rejects unknown, old-version and encoded paths before accessing R2', async () => {
	for (const suffix of [
		'unknown.wasm',
		'%6frt-wasm-simd-threaded.mjs',
		'../old/runtime.wasm',
	]) {
		const response = await onRequest({
			request: new Request(
				`https://tools.codelife.cafe${ONNX_WASM_BASE_PATH}${suffix}`,
			),
			env: {},
		});
		assert.equal(response.status, 404);
	}
	assert.equal(
		(
			await onRequest({
				request: new Request(
					`https://tools.codelife.cafe${ONNX_WASM_BASE_PATH}${RUNTIME_ARTIFACT.files[0].path}`,
					{ method: 'POST' },
				),
				env: {},
			})
		).status,
		405,
	);
});

test('画像アップスケール用runtime（#751）は版ごとのパスから、版とhashを含むキーで配る', async () => {
	for (const file of UPSCALE_ORT_FILES) {
		const calls: string[] = [];
		const get = async (key: string) => {
			calls.push(key);
			return {
				body: new Blob(['fixture']).stream(),
				size: file.bytes,
				httpEtag: '"fixture"',
			};
		};
		const response = await onRequest({
			request: new Request(
				`https://tools.codelife.cafe${UPSCALE_ORT_WASM_BASE}${file.path}`,
			),
			env: { TRANSCRIBE_MODELS: { get, head: get } },
		});
		assert.equal(response.status, 200);
		assert.equal(response.headers.get('Content-Type'), 'application/wasm');
		assert.equal(response.headers.get('Content-Length'), String(file.bytes));
		assert.deepEqual(calls, [
			`onnx-wasm/${UPSCALE_ORT_VERSION}/${file.sha256}/${file.path}`,
		]);
	}
	// .mjs は bundle に内蔵されるため、アップスケールの版のパスでは（文字起こしの版にあるファイル名でも）R2に問い合わせず404
	for (const name of [
		'ort-wasm-simd-threaded.mjs',
		'ort-wasm-simd-threaded.asyncify.mjs',
	]) {
		const response = await onRequest({
			request: new Request(
				`https://tools.codelife.cafe${UPSCALE_ORT_WASM_BASE}${name}`,
			),
			env: {},
		});
		assert.equal(response.status, 404, name);
	}
});

// #1086: no-transform が付いていると、Cloudflare は応答を圧縮しない。
// 14.8MB の WASM が、圧縮なしでそのまま届いていた。
test('runtime は、配信側で圧縮できる Cache-Control で返す（#1086）', async () => {
	const paths = [
		...RUNTIME_ARTIFACT.files.map(
			(file) => [`${ONNX_WASM_BASE_PATH}${file.path}`, file.bytes] as const,
		),
		...UPSCALE_ORT_FILES.map(
			(file) => [`${UPSCALE_ORT_WASM_BASE}${file.path}`, file.bytes] as const,
		),
	];
	assert.equal(paths.length, 6);
	for (const [path, bytes] of paths) {
		const get = async () => ({
			body: new Blob(['fixture']).stream(),
			size: bytes,
			httpEtag: '"fixture"',
		});
		const env = { TRANSCRIBE_MODELS: { get, head: get } };
		for (const init of [
			{ method: 'GET' },
			{ method: 'HEAD' },
			{ method: 'GET', headers: { 'If-None-Match': '"fixture"' } },
		]) {
			const response = await onRequest({
				request: new Request(`https://tools.codelife.cafe${path}`, init),
				env,
			});
			assert.equal(
				response.headers.get('Cache-Control'),
				'public, max-age=31536000, immutable',
				`${init.method} ${path}`,
			);
		}
	}
});

// #1086: Cloudflare は、圧縮して返すときに ETag を W/"…" に変える。
// その ETag で確認し直した利用者にも、本体を送り直さずに 304 を返す。
test('確認し直しの ETag は、W/ の有無を区別せずに比べる（#1086）', async () => {
	const file = UPSCALE_ORT_FILES[0];
	const url = `https://tools.codelife.cafe${UPSCALE_ORT_WASM_BASE}${file.path}`;
	const get = async () => ({
		body: new Blob(['fixture']).stream(),
		size: file.bytes,
		httpEtag: '"fixture"',
	});
	const env = { TRANSCRIBE_MODELS: { get, head: get } };
	const ask = (method: string, ifNoneMatch: string) =>
		onRequest({
			request: new Request(url, {
				method,
				headers: { 'If-None-Match': ifNoneMatch },
			}),
			env,
		});

	for (const value of [
		'"fixture"',
		'W/"fixture"',
		'"other", W/"fixture"',
		'W/"other","fixture"',
		'  W/"fixture"  ',
		'*',
	]) {
		for (const method of ['GET', 'HEAD']) {
			const response = await ask(method, value);
			assert.equal(response.status, 304, `${method} ${value}`);
			assert.equal(response.body, null);
			assert.equal(response.headers.get('Content-Length'), null);
			assert.equal(response.headers.get('ETag'), '"fixture"');
		}
	}

	// 一致しない値では、本体を返す
	for (const value of [
		'"other"',
		'W/"other"',
		'fixture',
		'"fixture',
		'"fixture"x',
		'W/',
		'',
		'"a", "b"',
	]) {
		const response = await ask('GET', value);
		assert.equal(response.status, 200, `GET ${value}`);
		assert.equal(await response.text(), 'fixture');
	}
});

// #1086: 304 は、いま配れる本体があるときだけ返す。オブジェクトが無い・大きさが違う・R2 が失敗した
// ときは、If-None-Match が一致しても（* を含む）、304 にせず失敗として返す。
// 304 を先に返すと、本体を持っていない利用者に「手元のものを使ってよい」と答えることになる。
test('オブジェクトが無い・大きさが違うときは、If-None-Match が一致しても 304 にしない（#1086）', async () => {
	const file = UPSCALE_ORT_FILES[0];
	const url = `https://tools.codelife.cafe${UPSCALE_ORT_WASM_BASE}${file.path}`;
	for (const [get, status] of [
		[async () => null, 404],
		[
			async () => ({
				body: new Blob(['x']).stream(),
				size: file.bytes + 1,
				httpEtag: '"fixture"',
			}),
			503,
		],
		[
			async () => {
				throw new Error('R2 unavailable');
			},
			503,
		],
	] as const) {
		for (const method of ['GET', 'HEAD']) {
			for (const value of ['*', '"fixture"', 'W/"fixture"']) {
				const response = await onRequest({
					request: new Request(url, {
						method,
						headers: { 'If-None-Match': value },
					}),
					env: { TRANSCRIBE_MODELS: { get, head: get } },
				});
				assert.equal(response.status, status, `${method} ${value}`);
				assert.equal(response.headers.get('Cache-Control'), 'no-store');
				assert.equal(response.headers.get('ETag'), null);
			}
		}
	}
});
