import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ONNX_WASM_BASE_PATH } from '../../src/lib/transcribe/model-manifest.ts';
import { transformersOrtWasmPaths } from '../../src/lib/transformers-ort.ts';

const CHROME =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAFARI =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

test('Safari以外は asyncify 版を同一オリジンから取得する', () => {
	assert.deepEqual(transformersOrtWasmPaths(CHROME), {
		mjs: `${ONNX_WASM_BASE_PATH}ort-wasm-simd-threaded.asyncify.mjs`,
		wasm: `${ONNX_WASM_BASE_PATH}ort-wasm-simd-threaded.asyncify.wasm`,
	});
	assert.deepEqual(
		transformersOrtWasmPaths(undefined),
		transformersOrtWasmPaths(CHROME),
	);
});

test('Safari は非 asyncify 版を同一オリジンから取得する', () => {
	assert.deepEqual(transformersOrtWasmPaths(SAFARI), {
		mjs: `${ONNX_WASM_BASE_PATH}ort-wasm-simd-threaded.mjs`,
		wasm: `${ONNX_WASM_BASE_PATH}ort-wasm-simd-threaded.wasm`,
	});
});

test('取得先は同一オリジンの相対パス（第三者CDNではない）', () => {
	for (const ua of [CHROME, SAFARI]) {
		for (const url of Object.values(transformersOrtWasmPaths(ua))) {
			assert.match(url, /^\/vendor\/onnx-wasm\//);
		}
	}
});

// transformers.js は import 時に wasmPaths の既定値へ cdn.jsdelivr.net を書き込む。
// CSP から jsdelivr を外したため（#751）、transformers.js を使う Worker は必ず上書きする。
for (const worker of ['bg-remove', 'transcribe-inference']) {
	test(`${worker}.worker は transformers.js の既定（jsDelivr）を同一オリジンへ上書きする`, () => {
		const src = readFileSync(`src/workers/${worker}.worker.ts`, 'utf8');
		assert.match(src, /from '@huggingface\/transformers'/);
		assert.match(src, /wasmBackend\.wasmPaths = transformersOrtWasmPaths\(/);
	});
}
