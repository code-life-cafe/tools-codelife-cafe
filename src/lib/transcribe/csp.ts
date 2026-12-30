// csp.ts — /transcribe に適用する追加 Content-Security-Policy
//
// 同じ内容を3か所で配る:
// - 本番: `public/_headers` の /transcribe。共通の CSP を解除し、この内容に
//   `frame-ancestors 'self'`（meta では働かない）を足したものだけを配る。共通の CSP と
//   重ねると、media-src のない共通側の `default-src 'self'` が blob の音声を止め、
//   長さの事前確認が働かなくなる（#1145）。
// - ページの meta: ローカルプレビュー（astro preview）と E2E では `_headers` が効かないため、
//   こちらが実効ポリシーになる。
// - 推論 Worker のファイル: `public/_headers` の /_astro/transcribe-inference.worker-*。Worker には
//   ページの CSP ではなく、Worker のファイル自身の応答の CSP が効く。応答は端末に最長1年残るので、
//   この内容を変えるときは Worker のファイル名も変える。
// ヘッダーとの一致と、共通の CSP より緩いのが blob の音声だけであることは、
// tests/unit/transcribe-csp.test.ts が見張る。
//
// 許可する追加通信は同一オリジンのみ:
//   - `/models/transcribe/**`（Cloudflare 経由で R2）
//   - `/vendor/onnx-wasm/**`（ONNX Runtime Web の WASM）
// 音声・文字起こしテキストの送信先は存在しない（計測 API も呼ばない）。

export const TRANSCRIBE_CSP = [
	"default-src 'self'",
	// ONNX Runtime の WASM 実行と、transformers.js が生成する WASM ローダ blob のために必要
	"script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob:",
	// <audio> の duration 取得に Object URL を使う
	"media-src 'self' blob:",
	"font-src 'self'",
	// ここが本丸。外部への送信経路を塞ぐ
	"connect-src 'self'",
	"worker-src 'self' blob:",
	"child-src 'self' blob:",
	// child-src の blob: は Worker のため。iframe には許さない
	"frame-src 'self'",
	"manifest-src 'self'",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
].join('; ');
