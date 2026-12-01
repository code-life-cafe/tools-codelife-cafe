import { ONNX_WASM_BASE_PATH } from './transcribe/model-manifest.ts';

/**
 * transformers.js 内蔵の onnxruntime-web が使う runtime の同一オリジンURL。
 * transformers.js は import 時に wasmPaths の既定値として cdn.jsdelivr.net を書き込むため、
 * これを使う Worker（文字起こし・背景削除）は必ずこの値で上書きする（#751 でCSPから jsdelivr を削除）。
 * Safari は asyncify 版が動かないため非 asyncify を使う（transformers.js の既定分岐と同じ）。
 */
export function transformersOrtWasmPaths(userAgent: string | undefined): {
	mjs: string;
	wasm: string;
} {
	const isSafari =
		userAgent !== undefined && /^((?!chrome|android).)*safari/i.test(userAgent);
	const base = isSafari
		? 'ort-wasm-simd-threaded'
		: 'ort-wasm-simd-threaded.asyncify';
	return {
		mjs: `${ONNX_WASM_BASE_PATH}${base}.mjs`,
		wasm: `${ONNX_WASM_BASE_PATH}${base}.wasm`,
	};
}
