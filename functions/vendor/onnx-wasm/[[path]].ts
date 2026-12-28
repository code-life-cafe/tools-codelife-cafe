// 公開runtimeを既存R2から同一オリジンで配信する。モデルとはhash付きキーで分離。
import {
	UPSCALE_ORT_FILES,
	UPSCALE_ORT_VERSION,
	UPSCALE_ORT_WASM_BASE,
} from '../../../src/lib/tools/upscale-ort.ts';
import {
	ONNX_WASM_BASE_PATH,
	RUNTIME_ARTIFACT,
} from '../../../src/lib/transcribe/model-manifest.ts';

type RuntimeObject = {
	body: ReadableStream | null;
	size: number;
	httpEtag: string;
};
type RuntimeBucket = {
	get(key: string): Promise<RuntimeObject | null>;
	head(key: string): Promise<RuntimeObject | null>;
};
type Context = {
	request: Request;
	env: { TRANSCRIBE_MODELS?: RuntimeBucket };
};

type RuntimeFile = { path: string; bytes: number; sha256: string };

// 文字起こし（transformers.js 内のORT）と画像アップスケール（トップレベルのORT）の runtime。
// 版ごとに別パス・別キーで配り、マニフェストにないファイルは R2 へ問い合わせない。
const ALLOWED = new Map<string, { version: string; file: RuntimeFile }>([
	...RUNTIME_ARTIFACT.files.map(
		(file) =>
			[
				`${ONNX_WASM_BASE_PATH}${file.path}`,
				{ version: RUNTIME_ARTIFACT.onnxRuntimeVersion, file },
			] as const,
	),
	...UPSCALE_ORT_FILES.map(
		(file) =>
			[
				`${UPSCALE_ORT_WASM_BASE}${file.path}`,
				{ version: UPSCALE_ORT_VERSION, file },
			] as const,
	),
]);

// If-None-Match は、W/ の有無を区別しない弱い比較で照合する（RFC 9110 §13.1.2）。
// Cloudflare は、圧縮して返すときに ETag を W/"…" に変える。その値で確認し直した利用者にも 304 を返す。
function matchesEtag(header: string | null, etag: string): boolean {
	if (header === null) return false;
	if (header.trim() === '*') return true;
	const opaque = (tag: string) => tag.trim().replace(/^W\//, '');
	const current = opaque(etag);
	return header.split(',').some((tag) => opaque(tag) === current);
}

function failure(status: number): Response {
	return new Response(status === 404 ? 'Not Found' : 'Runtime unavailable', {
		status,
		headers: { 'Cache-Control': 'no-store' },
	});
}

export const onRequest = async ({
	request,
	env,
}: Context): Promise<Response> => {
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		return new Response('Method Not Allowed', {
			status: 405,
			headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' },
		});
	}
	const entry = ALLOWED.get(new URL(request.url).pathname);
	if (!entry) return failure(404);
	const { version, file } = entry;
	const bucket = env.TRANSCRIBE_MODELS;
	if (!bucket) return failure(503);
	// hashを含むキーで別buildを混在させない。配置時・リリース時に実体hashも検証する。
	const key = `onnx-wasm/${version}/${file.sha256}/${file.path}`;
	let object: RuntimeObject | null;
	try {
		object = await bucket[request.method === 'HEAD' ? 'head' : 'get'](key);
	} catch {
		return failure(503);
	}
	if (!object) return failure(404);
	if (object.size !== file.bytes) return failure(503);
	if (request.method === 'GET' && !object.body) return failure(503);
	const headers = new Headers({
		'Content-Type': file.path.endsWith('.wasm')
			? 'application/wasm'
			: 'text/javascript; charset=utf-8',
		'Content-Length': String(object.size),
		// no-transform は付けない。付けると、Cloudflare が応答を圧縮しない（#1086）。
		// 圧縮は配信側が行い、そのときは Content-Length が外れ、ETag が W/"…" になる。
		'Cache-Control': 'public, max-age=31536000, immutable',
		ETag: object.httpEtag,
		'X-Content-Type-Options': 'nosniff',
		'Cross-Origin-Resource-Policy': 'same-origin',
		'Accept-Ranges': 'none',
	});
	if (matchesEtag(request.headers.get('If-None-Match'), object.httpEtag)) {
		headers.delete('Content-Length');
		return new Response(null, { status: 304, headers });
	}
	return new Response(request.method === 'HEAD' ? null : object.body, {
		status: 200,
		headers,
	});
};
