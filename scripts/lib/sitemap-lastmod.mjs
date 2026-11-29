// サイトマップの <lastmod> を、ページごとの「内容の最終更新日時」にする（Issue #750）。
//
// ページの内容 = ページシェル（src/pages/...）＋ そのページが読むツールのLP本文
// （src/content/tools/<slug>.md）＋ ページから import を辿れるツール固有のUI・ロジック・Worker
// （src/components/<ツール>/ src/lib/tools/ src/lib/<分野>/ src/workers/）。
// 共通のレイアウト・ヘッダー・UI部品・汎用関数（src/components/{ui,common,tool,layout}/、
// src/layouts/、src/lib 直下のファイル、src/lib/{hooks,settings,seo,webmcp}/ など）は辿らない
// ため、それらだけの変更では各ページの lastmod は動かない。
//
// 日時は git の最終コミット日時（committer date）。git が使えない・履歴が浅い（shallow）
// 環境では誤った日時を出さないよう、全ページで lastmod を省略する。

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** ページから辿る対象のディレクトリ（リポジトリ相対、末尾 /）。git log もこの範囲だけ読む */
const TRACKED_DIRS = [
	'src/pages/',
	'src/content/tools/',
	'src/components/',
	'src/lib/',
	'src/workers/',
];

/** 辿らない共通部品のディレクトリ（TRACKED_DIRS より優先） */
const SHARED_DIRS = [
	'src/components/ui/',
	'src/components/common/',
	'src/components/tool/',
	'src/components/layout/',
	'src/lib/hooks/',
	'src/lib/settings/',
	'src/lib/seo/',
	'src/lib/webmcp/',
];

/**
 * 複数ツールから共通に読まれる一覧・検索・人気順などのファイル。ツール本体の内容ではない
 * ため、辿っても lastmod の材料にしない（ツール追加のたびに全ページが動くのを防ぐ）。
 */
const SHARED_FILES = new Set([
	'src/lib/tools/catalog.ts',
	'src/lib/tools/popularity.ts',
	'src/lib/tools/search.ts',
	'src/lib/tools/tool-icons.ts',
	'src/lib/tools/workflow-sets.ts',
]);

/** ページの本文が一覧そのものであるページの追加材料（pathname → ファイル） */
const EXTRA_FILES = {
	'/': ['src/lib/tools/catalog.ts'],
};

const RESOLVE_EXTENSIONS = [
	'',
	'.ts',
	'.tsx',
	'.mjs',
	'.js',
	'.astro',
	'/index.ts',
	'/index.tsx',
];

const IMPORT_PATTERNS = [
	/\bimport\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
	/\bexport\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]/g,
	/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
	/\bnew\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/g,
];

const toPosix = (p) => p.split(path.sep).join('/');

export function isTracked(rel) {
	if (!TRACKED_DIRS.some((dir) => rel.startsWith(dir))) return false;
	if (SHARED_DIRS.some((dir) => rel.startsWith(dir)) || SHARED_FILES.has(rel))
		return false;
	// src/lib 直下のファイル（utils.ts・download.ts など）は汎用関数として扱う
	if (rel.startsWith('src/lib/') && !rel.slice('src/lib/'.length).includes('/'))
		return false;
	return true;
}

/** 相対importを実在ファイル（リポジトリ相対）へ解決する。見つからなければ null */
function resolveImport(root, fromRel, spec) {
	const clean = spec.split('?')[0];
	let base;
	if (clean.startsWith('@/')) base = path.resolve(root, 'src', clean.slice(2));
	else if (clean.startsWith('.'))
		base = path.resolve(root, path.dirname(fromRel), clean);
	else return null;
	for (const ext of RESOLVE_EXTENSIONS) {
		const candidate = base + ext;
		if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
			return toPosix(path.relative(root, candidate));
		}
	}
	return null;
}

/** sitemap の pathname（/base64/ 等）から、ページシェルのファイルを探す */
export function findPageFile(root, pathname) {
	const trimmed = pathname.replace(/^\/+|\/+$/g, '');
	const candidates =
		trimmed === ''
			? ['src/pages/index.astro']
			: [`src/pages/${trimmed}.astro`, `src/pages/${trimmed}/index.astro`];
	return candidates.find((rel) => fs.existsSync(path.join(root, rel))) ?? null;
}

/** ページの内容を構成するファイル（リポジトリ相対）の集合を返す */
export function collectPageFiles(root, pathname) {
	const pageFile = findPageFile(root, pathname);
	if (!pageFile) return [];
	const files = new Set();
	const queue = [pageFile];
	while (queue.length > 0) {
		const rel = queue.shift();
		if (files.has(rel)) continue;
		files.add(rel);
		const source = fs.readFileSync(path.join(root, rel), 'utf8');
		for (const match of source.matchAll(
			/getEntry\(\s*['"]tools['"]\s*,\s*['"]([^'"]+)['"]\s*\)/g,
		)) {
			const md = `src/content/tools/${match[1]}.md`;
			if (fs.existsSync(path.join(root, md))) files.add(md);
		}
		for (const pattern of IMPORT_PATTERNS) {
			for (const match of source.matchAll(pattern)) {
				const resolved = resolveImport(root, rel, match[1]);
				if (resolved && isTracked(resolved) && !files.has(resolved))
					queue.push(resolved);
			}
		}
	}
	for (const extra of EXTRA_FILES[pathname] ?? []) {
		if (fs.existsSync(path.join(root, extra))) files.add(extra);
	}
	return [...files].sort();
}

function runGit(root, args) {
	return execFileSync('git', args, {
		cwd: root,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'ignore'],
		maxBuffer: 64 * 1024 * 1024,
	});
}

/**
 * 追跡ディレクトリ内の各ファイルの最終コミット日時（ISO 8601）を1回の git log で集める。
 * git が無い・リポジトリでない・shallow のときは null（lastmod を出さない）。
 */
export function readLastCommitDates(root) {
	try {
		if (
			runGit(root, ['rev-parse', '--is-shallow-repository']).trim() !== 'false'
		)
			return null;
		const log = runGit(root, [
			'log',
			'--format=%x00%cI',
			'--name-only',
			'--no-renames',
			'--',
			...TRACKED_DIRS,
		]);
		const dates = new Map();
		let current = null;
		for (const line of log.split('\n')) {
			if (line.startsWith('\0')) {
				current = line.slice(1).trim();
			} else if (line.trim() !== '' && current && !dates.has(line.trim())) {
				// git log は新しい順なので、最初に出た日時がそのファイルの最終コミット日時
				dates.set(line.trim(), current);
			}
		}
		return dates;
	} catch {
		return null;
	}
}

/**
 * pathname → lastmod（ISO 8601 UTC）を返す関数を作る。決められないページは undefined。
 * @param {string} root リポジトリのルート
 */
export function createSitemapLastmodResolver(root) {
	const dates = readLastCommitDates(root);
	const cache = new Map();
	return (pathname) => {
		if (!dates) return undefined;
		if (cache.has(pathname)) return cache.get(pathname);
		let latest;
		for (const rel of collectPageFiles(root, pathname)) {
			const date = dates.get(rel);
			if (date && (!latest || Date.parse(date) > Date.parse(latest)))
				latest = date;
		}
		const value = latest ? new Date(latest).toISOString() : undefined;
		cache.set(pathname, value);
		return value;
	};
}
