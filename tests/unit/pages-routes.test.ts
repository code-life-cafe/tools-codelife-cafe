import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { legacyToolRoutes } from '../../src/lib/seo/legacy-tools.ts';
import {
	UPSCALE_ORT_FILES,
	UPSCALE_ORT_WASM_BASE,
} from '../../src/lib/tools/upscale-ort.ts';
import {
	listAllowedModelPaths,
	listAllowedRuntimePaths,
} from '../../src/lib/transcribe/model-manifest.ts';

// Pages Functions は _routes.json がないと全リクエストで動き、無料枠（1日10万件）を
// 静的ファイルの配信で使い切る。成果物の _routes.json を、実際の成果物と照合する。
const DIST = 'dist';
// Pages が設定として読み、URLとしては配信しないファイル
const CONFIG_FILES = new Set(['/_headers', '/_redirects', '/_routes.json']);

type Routes = { version: number; include: string[]; exclude: string[] };

async function loadRoutes(): Promise<Routes> {
	return JSON.parse(await readFile(join(DIST, '_routes.json'), 'utf8'));
}

// Pages の規則: 除外が常に優先。「*」は「/」を含む任意の文字列。「/a/*」は「/a」にも一致する。
function matches(rule: string, path: string): boolean {
	if (rule.endsWith('/*') && path === rule.slice(0, -2)) return true;
	const pattern = rule
		.split('*')
		.map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
		.join('.*');
	return new RegExp(`^${pattern}$`).test(path);
}

function invokesFunction(routes: Routes, path: string): boolean {
	return (
		routes.include.some((rule) => matches(rule, path)) &&
		!routes.exclude.some((rule) => matches(rule, path))
	);
}

async function distPaths(): Promise<string[]> {
	const entries = await readdir(DIST, { recursive: true, withFileTypes: true });
	return entries
		.filter((entry) => entry.isFile())
		.map(
			(entry) =>
				`/${relative(DIST, join(entry.parentPath, entry.name)).split(sep).join('/')}`,
		);
}

test('静的ファイルの配信では Functions を呼び出さない', async () => {
	const routes = await loadRoutes();
	const files = (await distPaths()).filter(
		(path) => !path.endsWith('.html') && !CONFIG_FILES.has(path),
	);
	assert(files.some((path) => path.startsWith('/_astro/')));
	assert.deepStrictEqual(
		files.filter((path) => invokesFunction(routes, path)),
		[],
		'新しい静的ファイルは public/_routes.json の exclude に加える',
	);
	// build の後に deploy ジョブが作るため、unit の時点の dist には無い
	assert.strictEqual(invokesFunction(routes, '/build-info.json'), false);
});

test('ページ・旧URL・API・モデル配信では Functions を呼び出す', async () => {
	const routes = await loadRoutes();
	const pages = (await distPaths())
		.filter((path) => path.endsWith('.html'))
		.flatMap((path) => {
			const url = path.replace(/(?:index)?\.html$/, '');
			return [path, url, url.replace(/(.)\/$/, '$1')];
		});
	assert(pages.includes('/') && pages.includes('/json-formatter/'));
	const legacy = [...legacyToolRoutes.keys()].flatMap((id) => [
		`/tools/${id}`,
		`/tools/${id}/`,
	]);
	const dynamic = [
		'/api/event',
		...listAllowedModelPaths(),
		...listAllowedRuntimePaths(),
		...UPSCALE_ORT_FILES.map((file) => `${UPSCALE_ORT_WASM_BASE}${file.path}`),
	];
	assert.deepStrictEqual(
		[...pages, ...legacy, ...dynamic].filter(
			(path) => !invokesFunction(routes, path),
		),
		[],
	);
});

test('_routes.json は Pages の上限と形式を守る', async () => {
	const { version, include, exclude } = await loadRoutes();
	const rules = [...include, ...exclude];
	assert.strictEqual(version, 1);
	assert(include.length >= 1);
	assert(rules.length <= 100, `規則は100個まで: ${rules.length}`);
	for (const rule of rules) {
		assert(rule.startsWith('/') && rule.length <= 100, `不正な規則: ${rule}`);
	}
	// 「/a/*」と「/a/b」のような重なりは wrangler が公開時に拒否する
	for (const list of [include, exclude]) {
		for (const rule of list.filter((r) => r.endsWith('/*'))) {
			assert.deepStrictEqual(
				list.filter((r) => r !== rule && r.startsWith(rule.slice(0, -1))),
				[],
			);
		}
	}
});
