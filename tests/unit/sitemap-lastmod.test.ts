import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import {
	collectPageFiles,
	createSitemapLastmodResolver,
	isTracked,
	readLastCommitDates,
} from '../../scripts/lib/sitemap-lastmod.mjs';

// Issue #750: サイトマップの lastmod をページの内容の最終コミット日時にする

const tempDirs: string[] = [];
after(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function makeTempDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-lastmod-'));
	tempDirs.push(dir);
	return dir;
}

function git(cwd: string, args: string[], date?: string): string {
	return execFileSync(
		'git',
		[
			'-c',
			'user.name=test',
			'-c',
			'user.email=test@example.invalid',
			'-c',
			'commit.gpgsign=false',
			...args,
		],
		{
			cwd,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
			env: date
				? { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
				: process.env,
		},
	);
}

function write(root: string, rel: string, content: string): void {
	const file = path.join(root, rel);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
}

function commitAll(root: string, message: string, date: string): void {
	git(root, ['add', '-A']);
	git(root, ['commit', '-q', '-m', message], date);
}

/** ツール1件（ページ・LP本文・UI・ロジック・Worker）と共通部品を持つ小さなリポジトリ */
function createFixtureRepo(): string {
	const root = makeTempDir();
	git(root, ['init', '-q']);
	write(
		root,
		'src/pages/foo.astro',
		[
			'---',
			"import { getEntry } from 'astro:content';",
			"import ToolLayout from '../components/tool/ToolLayout.astro';",
			"import FooTool from '../components/tools/FooTool.tsx';",
			"const toolEntry = await getEntry('tools', 'foo');",
			'---',
			'<ToolLayout tool={toolEntry}><FooTool client:load /></ToolLayout>',
		].join('\n'),
	);
	write(root, 'src/content/tools/foo.md', '---\ntitle: フー\n---\n本文');
	write(
		root,
		'src/components/tools/FooTool.tsx',
		[
			"import { Button } from '@/components/ui/button';",
			"import { toolCatalog } from '@/lib/tools/catalog';",
			"import { downloadBlob } from '@/lib/download';",
			"import { convert } from '@/lib/tools/foo';",
			"const worker = new Worker(new URL('../../workers/foo.worker.ts', import.meta.url), { type: 'module' });",
			"const lazy = () => import('../foo/Panel');",
		].join('\n'),
	);
	write(root, 'src/components/foo/Panel.tsx', 'export const Panel = 1;');
	write(
		root,
		'src/lib/tools/foo.ts',
		"import { helper } from '../foo/helper.ts';\nexport const convert = helper;",
	);
	write(root, 'src/lib/foo/helper.ts', 'export const helper = 1;');
	write(root, 'src/workers/foo.worker.ts', 'self.onmessage = () => {};');
	write(root, 'src/components/tool/ToolLayout.astro', '<slot />');
	write(root, 'src/components/ui/button.tsx', 'export const Button = 1;');
	write(root, 'src/lib/tools/catalog.ts', 'export const toolCatalog = [];');
	write(root, 'src/lib/download.ts', 'export const downloadBlob = 1;');
	write(
		root,
		'src/pages/index.astro',
		"---\nimport { toolCatalog } from '../lib/tools/catalog';\n---\n<main />",
	);
	write(root, 'src/pages/about.astro', '<main />');
	write(root, 'src/pages/guide/index.astro', '<main />');
	commitAll(root, 'init', '2026-01-01T00:00:00Z');
	return root;
}

describe('sitemap lastmod: ページを構成するファイル', () => {
	test('ページから import・getEntry・Worker・動的importを辿り、共通部品は含めない', () => {
		const root = createFixtureRepo();
		assert.deepEqual(collectPageFiles(root, '/foo/'), [
			'src/components/foo/Panel.tsx',
			'src/components/tools/FooTool.tsx',
			'src/content/tools/foo.md',
			'src/lib/foo/helper.ts',
			'src/lib/tools/foo.ts',
			'src/pages/foo.astro',
			'src/workers/foo.worker.ts',
		]);
	});

	test('トップページは一覧（catalog.ts）を内容に含める', () => {
		const root = createFixtureRepo();
		assert.deepEqual(collectPageFiles(root, '/'), [
			'src/lib/tools/catalog.ts',
			'src/pages/index.astro',
		]);
	});

	test('ディレクトリの index.astro と、存在しないページ', () => {
		const root = createFixtureRepo();
		assert.deepEqual(collectPageFiles(root, '/guide/'), [
			'src/pages/guide/index.astro',
		]);
		assert.deepEqual(collectPageFiles(root, '/no-such-page/'), []);
	});

	test('共通部品・汎用関数は追跡対象外', () => {
		for (const rel of [
			'src/components/ui/button.tsx',
			'src/components/common/CopyButton.tsx',
			'src/components/tool/ToolLayout.astro',
			'src/components/layout/Header.astro',
			'src/layouts/BaseLayout.astro',
			'src/lib/utils.ts',
			'src/lib/hooks/useToolSettings.ts',
			'src/lib/seo/url.ts',
			'src/lib/tools/catalog.ts',
			'src/lib/tools/popularity.ts',
		]) {
			assert.equal(isTracked(rel), false, rel);
		}
		for (const rel of [
			'src/components/tools/X.tsx',
			'src/components/zipcode/Z.tsx',
			'src/lib/tools/hash.ts',
			'src/lib/pdf/a.ts',
			'src/workers/a.worker.ts',
		]) {
			assert.equal(isTracked(rel), true, rel);
		}
	});
});

describe('sitemap lastmod: git の最終コミット日時', () => {
	test('ページの内容のうち最も新しいコミット日時になり、共通部品だけの変更では動かない', () => {
		const root = createFixtureRepo();
		write(root, 'src/lib/tools/foo.ts', 'export const convert = 2;');
		commitAll(root, 'logic', '2026-02-03T04:05:06+09:00');
		write(root, 'src/components/ui/button.tsx', 'export const Button = 2;');
		write(root, 'src/components/tool/ToolLayout.astro', '<div><slot /></div>');
		write(root, 'src/lib/tools/catalog.ts', 'export const toolCatalog = [1];');
		commitAll(root, 'shared', '2026-03-01T00:00:00Z');

		const resolve = createSitemapLastmodResolver(root);
		// +09:00 の日時は UTC の ISO 8601 で出す
		assert.equal(resolve('/foo/'), '2026-02-02T19:05:06.000Z');
		// 一覧が内容のトップページは catalog.ts の変更で動く
		assert.equal(resolve('/'), '2026-03-01T00:00:00.000Z');
		assert.equal(resolve('/about/'), '2026-01-01T00:00:00.000Z');
		assert.equal(resolve('/no-such-page/'), undefined);
	});

	test('LP本文・Workerの変更でも動く', () => {
		const root = createFixtureRepo();
		write(root, 'src/content/tools/foo.md', '---\ntitle: フー\n---\n改稿');
		commitAll(root, 'content', '2026-04-01T00:00:00Z');
		assert.equal(
			createSitemapLastmodResolver(root)('/foo/'),
			'2026-04-01T00:00:00.000Z',
		);
		write(root, 'src/workers/foo.worker.ts', 'self.onmessage = () => 1;');
		commitAll(root, 'worker', '2026-05-01T00:00:00Z');
		assert.equal(
			createSitemapLastmodResolver(root)('/foo/'),
			'2026-05-01T00:00:00.000Z',
		);
	});

	test('内容を変えずに作り直しても同じ値（ビルド時刻に依存しない）', () => {
		const root = createFixtureRepo();
		const first = createSitemapLastmodResolver(root)('/foo/');
		const second = createSitemapLastmodResolver(root)('/foo/');
		assert.equal(first, '2026-01-01T00:00:00.000Z');
		assert.equal(second, first);
	});

	test('shallow clone では日時を出さない', () => {
		const origin = createFixtureRepo();
		write(origin, 'src/lib/tools/foo.ts', 'export const convert = 3;');
		commitAll(origin, 'second', '2026-06-01T00:00:00Z');
		const clone = path.join(makeTempDir(), 'clone');
		git(os.tmpdir(), [
			'clone',
			'-q',
			'--depth',
			'1',
			`file://${origin}`,
			clone,
		]);
		assert.equal(readLastCommitDates(clone), null);
		assert.equal(createSitemapLastmodResolver(clone)('/foo/'), undefined);
	});

	test('git リポジトリでなければ日時を出さず、例外も投げない', () => {
		const root = makeTempDir();
		write(root, 'src/pages/about.astro', '<main />');
		assert.equal(readLastCommitDates(root), null);
		assert.equal(createSitemapLastmodResolver(root)('/about/'), undefined);
	});
});

// ビルド済みの sitemap と、このリポジトリの git 履歴を照合する（dist が必要）
const repoRoot = path.resolve(import.meta.dirname, '../..');
const sitemapPath = path.join(repoRoot, 'dist/sitemap-0.xml');

describe('sitemap lastmod: ビルド済み sitemap-0.xml', {
	skip:
		!fs.existsSync(sitemapPath) &&
		'dist がありません（npm run build 後に実行）',
}, () => {
	const entries = () =>
		[
			...fs
				.readFileSync(sitemapPath, 'utf8')
				.matchAll(/<url>([\s\S]*?)<\/url>/g),
		].map((m) => ({
			loc: m[1].match(/<loc>([^<]+)<\/loc>/)?.[1] ?? '',
			lastmod: m[1].match(/<lastmod>([^<]+)<\/lastmod>/)?.[1],
			raw: m[1],
		}));

	test('changefreq・priority を出さない', () => {
		for (const entry of entries()) {
			assert.doesNotMatch(entry.raw, /<changefreq>|<priority>/, entry.loc);
		}
	});

	test('lastmod はページごとの git の最終コミット日時と一致する（履歴が無ければ省略）', () => {
		const dates = readLastCommitDates(repoRoot);
		const list = entries();
		assert.ok(list.length > 0);
		if (!dates) {
			for (const entry of list)
				assert.equal(entry.lastmod, undefined, entry.loc);
			return;
		}
		const resolve = createSitemapLastmodResolver(repoRoot);
		for (const entry of list) {
			const pathname = new URL(entry.loc).pathname;
			assert.equal(entry.lastmod, resolve(pathname), entry.loc);
		}
		// 代表ページ: git log で直接求めた値と一致する
		for (const pathname of ['/base64/', '/qr-restore/', '/about/']) {
			const files = collectPageFiles(repoRoot, pathname);
			const latest = files
				.map((rel) =>
					execFileSync('git', ['log', '-1', '--format=%cI', '--', rel], {
						cwd: repoRoot,
						encoding: 'utf8',
					}).trim(),
				)
				.filter(Boolean)
				.map((iso) => Date.parse(iso))
				.reduce((a, b) => Math.max(a, b));
			const entry = list.find((e) => new URL(e.loc).pathname === pathname);
			assert.equal(entry?.lastmod, new Date(latest).toISOString(), pathname);
		}
		assert.ok(
			new Set(list.map((e) => e.lastmod)).size > 1,
			'lastmod が全ページ同じ値になっている',
		);
	});
});
