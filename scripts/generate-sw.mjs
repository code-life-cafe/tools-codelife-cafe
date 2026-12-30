// ビルド後に実行し、dist/ を走査して dist/sw.js へページ・アセット URL リストを注入する

import { createHash } from 'crypto';
import { readdir, readFile, stat, writeFile } from 'fs/promises';
import { join } from 'path';
import {
	OCR_VENDOR_BASE_PATH,
	OCR_VENDOR_FILES,
} from '../src/lib/ocr/assets.ts';
import {
	HANKO_FONT_BASE_PATH,
	HANKO_FONT_FILES,
} from '../src/lib/tools/denshi-inkan-font-files.ts';
import { MODELS } from '../src/lib/tools/upscale-core.ts';
import {
	UPSCALE_ORT_FILES,
	upscaleOrtWasmUrl,
} from '../src/lib/tools/upscale-ort.ts';
import {
	listAllowedRuntimePaths,
	RUNTIME_ARTIFACT,
} from '../src/lib/transcribe/model-manifest.ts';

const DIST = './dist';

// dist/ 配下の実在するページを階層下まで収集
// `data` は静的データ配信用（/data/zipcode/*.json 等）、`og` は OGP 画像
// （generate-og-images.mjs が生成）、`models` は AI モデル（/upscale の超解像 ~5MB と
// /transcribe の Whisper ONNX。後者は実行時に取得）、`vendor` は /transcribe が使う
// ONNX Runtime Web、ドットディレクトリ（/.well-known/ 等のメタデータ配信）は
// ページではないため除外。runtimeと /upscale の同梱モデルは、下のassetURLsで明示的に
// precacheへ追加する。ほかのモデルは大きいので precache に含めない（使ったときに各ツールが保存する）。
async function collectPages(directory = '') {
	const pages = [];
	const entries = await readdir(join(DIST, directory), { withFileTypes: true });
	for (const entry of entries) {
		if (
			!entry.isDirectory() ||
			entry.name.startsWith('_') ||
			entry.name.startsWith('.') ||
			['data', 'og', 'models', 'vendor'].includes(entry.name) ||
			// ルート /tools/ 配下は旧URLの転送HTMLであり、保存対象にしない。
			(directory === '' && entry.name === 'tools')
		)
			continue;
		const relativePath = directory ? `${directory}/${entry.name}` : entry.name;
		try {
			if ((await stat(join(DIST, relativePath, 'index.html'))).isFile()) {
				pages.push(`/${relativePath}/`);
			}
		} catch (error) {
			if (error.code !== 'ENOENT') throw error;
		}
		pages.push(...(await collectPages(relativePath)));
	}
	return pages;
}
const pageURLs = ['/', ...(await collectPages()).sort()];

// dist/_astro/ 配下の全ファイルを収集
// AVIF エンコーダ（@jsquash/avif）や libheif（HEICデコード）の WASM チャンクも含めて
// プリキャッシュ対象とする。PWA はオフラインでも全ツールが動作することを前提とするため、
// オフライン前に一度も HEIC/AVIF を扱っていなくても /image-convert が機能するよう、
// これらのオンデマンドコーデックも明示的に precache に残す。
let assetFiles = [];
try {
	assetFiles = await readdir(join(DIST, '_astro'));
} catch {
	// _astro/ が存在しない場合は空配列のまま続行
}
// 未訪問の地域もオフラインで検索できるよう、配信済みの上2桁チャンクを保存する。
// 他の静的データは一括保存の対象に広げない。
let zipcodeFiles = [];
try {
	zipcodeFiles = (
		await readdir(join(DIST, 'data/zipcode'), { withFileTypes: true })
	)
		.filter((entry) => entry.isFile() && /^\d{2}\.json$/.test(entry.name))
		.map((entry) => entry.name)
		.sort();
} catch (error) {
	if (error.code !== 'ENOENT') throw error;
}
// zxing-wasm（QRコード読み取り、/qr-reader 専用）の WASM チャンクも、AVIF/HEICと同様に
// precache 対象に含める。OfflineBadge の「全ツールをオフラインで利用可能にする」という
// 前提に合わせ、オフライン化前に一度も /qr-reader を開いていなくても初回デコードが
// WASM取得失敗で落ちないようにする。
//
// /upscale の高速モードも、一度も使っていなくてもオフラインで動くよう、同梱モデルと、それが使う
// ONNX Runtime を含める（#1146）。最高品質モードのモデル（約67MB、別オリジン）と、それだけが使う
// WebGPU 版の runtime は含めない。
//
// /denshi-inkan の字形データは、第1水準と人名でよく使う字（basic）だけを含める。
// 残りの字（extra）は、使ったときに保存されていれば残す（下の keepURLs）。
// 名前に中身のハッシュが入るので、REVISIONS には入れない。
const hankoFonts = Object.values(HANKO_FONT_FILES);
const upscaleModelURL = MODELS.fast.url;
const upscaleRuntimeURL = upscaleOrtWasmUrl(MODELS.fast.device);
const assetURLs = [
	...assetFiles.map((f) => `/_astro/${f}`),
	...listAllowedRuntimePaths(),
	upscaleRuntimeURL,
	upscaleModelURL,
	...zipcodeFiles.map((f) => `/data/zipcode/${f}`),
	...hankoFonts.map(({ basic }) => `${HANKO_FONT_BASE_PATH}${basic.file}`),
];

const pageFile = (url) =>
	url === '/'
		? join(DIST, 'index.html')
		: join(DIST, url.replace(/^\//, '').replace(/\/$/, ''), 'index.html');
const distFile = (url) => join(DIST, url.replace(/^\//, ''));
const contentHash = (data) =>
	createHash('md5').update(data).digest('hex').slice(0, 8);

// URL が変わらないまま中身が変わるファイルは、内容のハッシュを REVISIONS に入れる。
// Service Worker は、公開のあと、ハッシュが変わったものだけをキャッシュから消して取り直す
// （Issue #1099）。対象はページの HTML・郵便番号データ・/upscale の同梱モデル。
// `/_astro/` はファイル名に内容のハッシュが入り、ONNX Runtime は URL に版が入るので、URL が同じなら中身も同じとして扱う。
// ハッシュのない名前の `/_astro/` のファイルが出てきたら、内容のハッシュを入れる。
// 末尾の8文字が英小文字と区切りだけのもの（`chunk-settings.js` など）は、ハッシュか単語かを
// 見分けられないので、内容のハッシュを入れる側に倒す（本物のハッシュだった場合も害はない）。
const HASHED_ASTRO_NAME = /[.-]([A-Za-z0-9_-]{8})\.[a-z0-9]+$/;
const hasHashedName = (file) => {
	const match = HASHED_ASTRO_NAME.exec(file);
	return match !== null && !/^[a-z_-]+$/.test(match[1]);
};
const revisions = {};
let precacheBytes = 0;
for (const url of pageURLs) {
	try {
		const data = await readFile(pageFile(url));
		revisions[url] = contentHash(data);
		precacheBytes += data.length;
	} catch {
		revisions[url] = contentHash(url);
	}
}
for (const file of assetFiles) {
	const url = `/_astro/${file}`;
	if (hasHashedName(file)) {
		precacheBytes += (await stat(distFile(url))).size;
	} else {
		const data = await readFile(distFile(url));
		revisions[url] = contentHash(data);
		precacheBytes += data.length;
	}
}
for (const url of [
	...zipcodeFiles.map((file) => `/data/zipcode/${file}`),
	upscaleModelURL,
]) {
	const data = await readFile(distFile(url));
	revisions[url] = contentHash(data);
	precacheBytes += data.length;
}
// ONNX Runtime は R2 から配信し dist/ にはないので、大きさはマニフェストから取る。
for (const file of RUNTIME_ARTIFACT.files) precacheBytes += file.bytes;
precacheBytes += UPSCALE_ORT_FILES.find((file) =>
	upscaleRuntimeURL.endsWith(`/${file.path}`),
).bytes;

for (const { basic } of hankoFonts) precacheBytes += basic.bytes;

// 一括保存はしないが、使ったときに保存されていれば、公開のあとも残すファイル。
// /image-ocr のエンジンは、言語データ（専用のキャッシュ）が残っていても、これが消えると
// オフラインで動かない（#1146）。URL に版が入っているので、URL が同じなら中身も同じ。
const keepURLs = [
	...OCR_VENDOR_FILES.map((file) => `${OCR_VENDOR_BASE_PATH}${file.path}`),
	...hankoFonts.map(({ extra }) => `${HANKO_FONT_BASE_PATH}${extra.file}`),
];

// 保存対象の一覧と内容から、ビルドの識別子を計算する
const hash = contentHash(
	[...pageURLs, ...assetURLs, ...keepURLs]
		.map((url) => `${url}\n${revisions[url] ?? ''}`)
		.sort()
		.join('\n'),
);

// テンプレートのプレースホルダーを置換して dist/sw.js を上書き
const template = await readFile('./public/sw.js', 'utf8');
const output = template
	.replace(/(['"])__HASH__\1/, `'${hash}'`)
	.replace(
		/\[\s*\/\*\s*__ALL_PAGES__\s*\*\/\s*\]/,
		JSON.stringify(pageURLs, null, 2),
	)
	.replace(
		/\[\s*\/\*\s*__ALL_ASSETS__\s*\*\/\s*\]/,
		JSON.stringify(assetURLs, null, 2),
	)
	.replace(
		/\[\s*\/\*\s*__KEEP_ASSETS__\s*\*\/\s*\]/,
		JSON.stringify(keepURLs, null, 2),
	)
	.replace(
		/\{\s*\/\*\s*__REVISIONS__\s*\*\/\s*\}/,
		JSON.stringify(revisions, null, 2),
	)
	.replace(/\/\*\s*__PRECACHE_BYTES__\s*\*\/\s*0/, String(precacheBytes));

// プレースホルダーが残っている場合はテンプレートの構造が変わっている
if (
	output.includes('__HASH__') ||
	output.includes('__ALL_PAGES__') ||
	output.includes('__ALL_ASSETS__') ||
	output.includes('__KEEP_ASSETS__') ||
	output.includes('__REVISIONS__') ||
	output.includes('__PRECACHE_BYTES__')
) {
	throw new Error(
		'[generate-sw] Template replacement failed: placeholder still present in output. ' +
			'Verify that public/sw.js contains the expected placeholder strings.',
	);
}

await writeFile(join(DIST, 'sw.js'), output, 'utf8');

console.log(`[generate-sw] BUILD_ID: ${hash}`);
console.log(
	`[generate-sw] pages: ${pageURLs.length}, assets: ${assetURLs.length}, bytes: ${precacheBytes}`,
);
