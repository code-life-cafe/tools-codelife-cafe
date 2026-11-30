// /upscale が使う onnxruntime-web（トップレベルに pin した版）の wasm 配信元。
// package.json の onnxruntime-web と一致させる（build時に scripts/lib/upscale-ort-assets.mjs が照合する）。
// 文字起こしの runtime と同じく、既存R2に置いた実体を同一オリジンの /vendor/onnx-wasm/<版>/ で配る（#751）。
// 第三者CDNへ利用者のIP・利用時刻を渡さず、取得物はバイト数とSHA-256をR2配置時に照合する。
export const UPSCALE_ORT_VERSION = '1.31.1';
export const UPSCALE_ORT_WASM_BASE = `/vendor/onnx-wasm/${UPSCALE_ORT_VERSION}/`;

// onnxruntime-web の bundle 版（/wasm・/webgpu）が実行時に wasmPaths から取得するファイル。
// .mjs は bundle に内蔵されるため取得しない。
export const UPSCALE_ORT_FILES = [
	{
		path: 'ort-wasm-simd-threaded.wasm',
		bytes: 14848852,
		sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
	},
	{
		path: 'ort-wasm-simd-threaded.asyncify.wasm',
		bytes: 28747738,
		sha256: 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec',
	},
] as const;

/**
 * 実行環境ごとに bundle 版が使う wasm（/wasm は通常版、/webgpu は asyncify 版）の同一オリジンURL。
 * ファイル名は各 bundle（dist/ort.wasm.bundle.min.mjs・ort.webgpu.bundle.min.mjs）が参照するものと同じ。
 */
export function upscaleOrtWasmUrl(runtime: 'wasm' | 'webgpu'): string {
	const file =
		runtime === 'webgpu'
			? 'ort-wasm-simd-threaded.asyncify.wasm'
			: 'ort-wasm-simd-threaded.wasm';
	return `${UPSCALE_ORT_WASM_BASE}${file}`;
}
