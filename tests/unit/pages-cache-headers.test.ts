import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { pagesHeadersForPath } from '../helpers/pages-headers.ts';

// #1086: /_astro/ のファイルは、名前に内容のハッシュが入る。同じ URL の中身は変わらないので、
// 確認し直さずに1年使える。中身が変わる URL（HTML・sw.js など）に同じ指定が付くと、
// 古い中身が利用者の端末に最長1年残る。成果物の全ファイルで、付く先を確かめる。
const DIST = 'dist';
const IMMUTABLE = 'public, max-age=31536000, immutable';
// Cloudflare のエッジ（独自ドメインのゾーンのキャッシュ）には保存させない。長く持つのはブラウザだけにする。
// Pages は _headers を 404 以外の応答（406・308・405）にも付けるので、エッジが持つと、
// ファイルの中身でない応答が、ほかの利用者に最長1年返る。
const EDGE_NO_STORE = 'no-store';
// 名前の最後が「.ハッシュ8文字.拡張子」か「-ハッシュ8文字.拡張子」。
// 見ているのは形だけで、末尾が8文字の語の名前（video-compress.js など）は、ハッシュがなくても通る。
// 本物のハッシュも英小文字だけになりうるので、形を厳しくすると、変更と関係なく落ちる。
const HASHED_NAME = /^.+[.-][A-Za-z0-9_-]{8}\.[a-z0-9]+$/;
// URL に版が入っていて、中身が変わらないパス（public/_headers の既存の指定）
const VERSIONED = ['/models/transcribe/', '/vendor/onnx-wasm/'];
// Pages が設定として読み、URLとしては配信しないファイル
const CONFIG_FILES = new Set(['/_headers', '/_redirects', '/_routes.json']);

async function distPaths(): Promise<string[]> {
	const entries = await readdir(DIST, { recursive: true, withFileTypes: true });
	return entries
		.filter((entry) => entry.isFile())
		.map(
			(entry) =>
				`/${relative(DIST, join(entry.parentPath, entry.name)).split(sep).join('/')}`,
		)
		.filter((path) => !CONFIG_FILES.has(path));
}

// HTML は、ファイルのパスのほかに、末尾の「/」あり・なしの URL でも配られる
function urlsOf(path: string): string[] {
	if (!path.endsWith('.html')) return [path];
	const url = path.replace(/(?:index)?\.html$/, '');
	return [path, url, url.replace(/(.)\/$/, '$1')];
}

test('/_astro/ のファイルは、名前にハッシュが入り、確認し直さずに使える', async () => {
	const headers = await readFile(join(DIST, '_headers'), 'utf8');
	const files = (await distPaths()).filter((path) =>
		path.startsWith('/_astro/'),
	);
	assert(files.length > 100, `/_astro/ のファイル数: ${files.length}`);
	assert.deepEqual(
		files.filter((path) => !HASHED_NAME.test(path.slice('/_astro/'.length))),
		[],
		'名前にハッシュのないファイルは /_astro/ に置かない',
	);
	assert.deepEqual(
		files.filter(
			(path) =>
				pagesHeadersForPath(headers, path).get('Cache-Control') !== IMMUTABLE,
		),
		[],
	);
	assert.deepEqual(
		files.filter(
			(path) =>
				pagesHeadersForPath(headers, path).get('CDN-Cache-Control') !==
				EDGE_NO_STORE,
		),
		[],
		'/_astro/ の応答は、エッジに保存させない',
	);
	// public/ からそのまま写すファイルの名前には、ハッシュが入らない
	assert.equal(existsSync('public/_astro'), false);
	// 無い URL にこの指定が付かないのは、Pages が 404 の Cache-Control を no-store に置き換えるため。
	// 成果物に /404.html が無いと、Pages は無い URL にも /index.html を 200 で返す（SPA として扱う）。
	// その 200 にはこの指定が付き、無い /_astro/ の URL に HTML が1年残る。
	assert.equal(
		existsSync(join(DIST, '404.html')),
		true,
		'成果物に /404.html がない',
	);
});

// ファイルが在っても無くても、/_astro/ の下の URL には同じ規則が当たる。Pages が自分で返す
// 406・308・405 も、この形の URL への応答で、同じヘッダーが付く。
test('/_astro/ の下は、ファイルでない URL でも、エッジに保存させない', async () => {
	const headers = await readFile(join(DIST, '_headers'), 'utf8');
	for (const url of [
		'/_astro/',
		'/_astro/index',
		'/_astro/x/index/',
		'/_astro/no-such-file.abcdefgh.js',
		'/_astro/..%2fsw.js',
	]) {
		assert.equal(
			pagesHeadersForPath(headers, url).get('CDN-Cache-Control'),
			EDGE_NO_STORE,
			url,
		);
	}
	// エッジ向けの指定を、ほかのパスには広げない（HTML などの配り方は変えない）
	const others = (await distPaths())
		.filter((path) => !path.startsWith('/_astro/'))
		.flatMap(urlsOf);
	assert.deepEqual(
		others.filter(
			(url) =>
				pagesHeadersForPath(headers, url).get('CDN-Cache-Control') !== null,
		),
		[],
	);
});

test('中身が変わる URL には、長いキャッシュを付けない', async () => {
	const headers = await readFile(join(DIST, '_headers'), 'utf8');
	const urls = [
		...(await distPaths())
			.filter(
				(path) =>
					!path.startsWith('/_astro/') &&
					!VERSIONED.some((prefix) => path.startsWith(prefix)),
			)
			.flatMap(urlsOf),
		// build の後に deploy ジョブが作るため、unit の時点の dist には無い
		'/build-info.json',
	];
	for (const url of ['/', '/upscale/', '/upscale', '/sw.js', '/404.html']) {
		assert(urls.includes(url), `確かめる URL に ${url} がない`);
	}
	assert.deepEqual(
		urls.filter(
			(url) => pagesHeadersForPath(headers, url).get('Cache-Control') !== null,
		),
		[],
	);
});
