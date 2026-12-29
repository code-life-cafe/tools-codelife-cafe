import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('SWページ一覧は実在するindex.htmlのみを含み、資産と親ディレクトリを除外する', async () => {
	const root = await mkdtemp(join(tmpdir(), 'generate-sw-'));
	try {
		for (const name of [
			'public',
			'dist',
			'dist/text-diff',
			'dist/offline',
			'dist/cipher/caesar-hiragana',
			'dist/guides/cipher/example',
			'dist/tools/text-diff',
			'dist/invalid/index.html',
			'dist/_astro',
			'dist/.well-known',
			'dist/vendor',
			'dist/models',
			'dist/data',
			'dist/og',
			'dist/cipher/_private/page',
			'dist/cipher/.hidden/page',
			'dist/cipher/data/page',
			'dist/cipher/og/page',
			'dist/cipher/models/page',
			'dist/cipher/vendor/page',
		])
			await mkdir(join(root, name), { recursive: true });
		for (const name of [
			'dist/index.html',
			'dist/text-diff/index.html',
			'dist/offline/index.html',
			'dist/cipher/index.html',
			'dist/cipher/caesar-hiragana/index.html',
			'dist/guides/cipher/example/index.html',
			'dist/tools/text-diff/index.html',
			'dist/tools/index.html',
			'dist/.well-known/index.html',
			'dist/vendor/index.html',
			'dist/models/index.html',
			'dist/data/index.html',
			'dist/og/index.html',
			'dist/cipher/_private/page/index.html',
			'dist/cipher/.hidden/page/index.html',
			'dist/cipher/data/page/index.html',
			'dist/cipher/og/page/index.html',
			'dist/cipher/models/page/index.html',
			'dist/cipher/vendor/page/index.html',
		])
			await writeFile(join(root, name), '<html>fixture</html>');
		await writeFile(join(root, 'dist/_astro/worker.js'), 'fixture');
		await writeFile(
			join(root, 'public/sw.js'),
			await readFile(new URL('../../public/sw.js', import.meta.url)),
		);
		const generate = () =>
			spawnSync(
				process.execPath,
				[
					fileURLToPath(
						new URL('../../scripts/generate-sw.mjs', import.meta.url),
					),
				],
				{ cwd: root, encoding: 'utf8' },
			);
		const result = generate();
		assert.equal(result.status, 0, result.stderr);
		const output = await readFile(join(root, 'dist/sw.js'), 'utf8');
		const match = /const ALL_PAGES = (\[[\s\S]*?\]);/.exec(output);
		assert.ok(match);
		assert.deepEqual(JSON.parse(match[1]).sort(), [
			'/',
			'/cipher/',
			'/cipher/caesar-hiragana/',
			'/guides/cipher/example/',
			'/offline/',
			'/text-diff/',
		]);
		assert.ok(output.includes('/_astro/worker.js'));
		assert.equal(output.includes('__HASH__'), false);
		// #1099: キャッシュの名前は公開をまたいで変えない。ビルドの違いは BUILD_ID で表す
		assert.match(output, /const CACHE_NAME = 'cl-tools-offline-v2';/);
		assert.match(output, /const BUILD_ID = '[0-9a-f]{8}';/);
		await writeFile(
			join(root, 'dist/cipher/caesar-hiragana/index.html'),
			'<html>updated nested page</html>',
		);
		const updatedResult = generate();
		assert.equal(updatedResult.status, 0, updatedResult.stderr);
		const updated = await readFile(join(root, 'dist/sw.js'), 'utf8');
		assert.notEqual(
			updated.match(/const BUILD_ID = '([^']+)'/)?.[1],
			output.match(/const BUILD_ID = '([^']+)'/)?.[1],
		);
	} finally {
		assert.equal(dirname(resolve(root)), resolve(tmpdir()));
		await rm(root, { recursive: true, force: true });
	}
});

test('#631: 全地域の郵便番号チャンクを保存対象に含め、データ更新でキャッシュを更新する', async () => {
	const root = await mkdtemp(join(tmpdir(), 'generate-sw-zipcode-'));
	try {
		await mkdir(join(root, 'public'), { recursive: true });
		await mkdir(join(root, 'dist/data/zipcode/nested.json'), {
			recursive: true,
		});
		await mkdir(join(root, 'dist/data/zipcode/20.json'));
		await mkdir(join(root, 'dist/models'), { recursive: true });
		await writeFile(join(root, 'dist/index.html'), '<html>fixture</html>');
		for (const name of [
			'00.json',
			'10.json',
			'99.json',
			'metadata.json',
			'notes.txt',
		]) {
			await writeFile(join(root, 'dist/data/zipcode', name), '[]');
		}
		await writeFile(join(root, 'dist/data/other.json'), '[]');
		await writeFile(join(root, 'dist/models/model.onnx'), 'model');
		await writeFile(
			join(root, 'public/sw.js'),
			await readFile(new URL('../../public/sw.js', import.meta.url)),
		);
		const generate = async () => {
			const result = spawnSync(
				process.execPath,
				[
					fileURLToPath(
						new URL('../../scripts/generate-sw.mjs', import.meta.url),
					),
				],
				{ cwd: root, encoding: 'utf8' },
			);
			assert.equal(result.status, 0, result.stderr);
			return readFile(join(root, 'dist/sw.js'), 'utf8');
		};
		const output = await generate();
		const match = /const ALL_ASSETS = (\[[\s\S]*?\]);/.exec(output);
		assert.ok(match);
		const assets: string[] = JSON.parse(match[1]);
		assert.deepEqual(
			assets.filter((url) => url.startsWith('/data/')),
			[
				'/data/zipcode/00.json',
				'/data/zipcode/10.json',
				'/data/zipcode/99.json',
			],
		);
		assert.equal(
			assets.some((url) => url.startsWith('/models/')),
			false,
		);
		assert.equal(new Set(assets).size, assets.length);
		// #1099: 固定URLの郵便番号データは、内容のハッシュを持つ
		const revisionsOf = (sw: string): Record<string, string> =>
			JSON.parse(/const REVISIONS = (\{[\s\S]*?\});/.exec(sw)?.[1] ?? 'null');
		const before = revisionsOf(output);
		assert.match(before['/data/zipcode/10.json'], /^[0-9a-f]{8}$/);
		await writeFile(
			join(root, 'dist/data/zipcode/10.json'),
			JSON.stringify([['1000001', '東京都', '千代田区', '千代田']]),
		);
		const updated = await generate();
		assert.notEqual(
			updated.match(/const BUILD_ID = '([^']+)'/)?.[1],
			output.match(/const BUILD_ID = '([^']+)'/)?.[1],
		);
		// 変えたファイルのハッシュだけが変わる
		const after = revisionsOf(updated);
		assert.notEqual(
			after['/data/zipcode/10.json'],
			before['/data/zipcode/10.json'],
		);
		assert.deepEqual(
			{ ...after, '/data/zipcode/10.json': '' },
			{ ...before, '/data/zipcode/10.json': '' },
		);
	} finally {
		assert.equal(dirname(resolve(root)), resolve(tmpdir()));
		await rm(root, { recursive: true, force: true });
	}
});

test('#1099: 固定URLのファイルに内容のハッシュを、保存対象の合計の大きさを入れる', async () => {
	const root = await mkdtemp(join(tmpdir(), 'generate-sw-revisions-'));
	try {
		for (const name of [
			'public',
			'dist/hash',
			'dist/_astro',
			'dist/data/zipcode',
		])
			await mkdir(join(root, name), { recursive: true });
		const files: Record<string, string> = {
			'dist/index.html': '<html>home</html>',
			'dist/hash/index.html': '<html>hash</html>',
			// 名前に内容のハッシュがある。URL が同じなら中身も同じ
			'dist/_astro/app.DkX3_a-9.js': 'export{}',
			'dist/_astro/pdf.worker-BgH7xQ2z.mjs': 'worker',
			// 名前にハッシュがないものは、内容のハッシュを持たせる
			'dist/_astro/plain.js': 'plain',
			// 末尾の8文字が単語かハッシュか見分けられないものも、内容のハッシュを持たせる（#1118）
			'dist/_astro/chunk-settings.js': 'settings',
			'dist/_astro/page.abc-defg.css': 'css',
			'dist/data/zipcode/10.json': '[]',
		};
		for (const [name, content] of Object.entries(files))
			await writeFile(join(root, name), content);
		await writeFile(
			join(root, 'public/sw.js'),
			await readFile(new URL('../../public/sw.js', import.meta.url)),
		);
		const generate = async () => {
			const result = spawnSync(
				process.execPath,
				[
					fileURLToPath(
						new URL('../../scripts/generate-sw.mjs', import.meta.url),
					),
				],
				{ cwd: root, encoding: 'utf8' },
			);
			assert.equal(result.status, 0, result.stderr);
			return readFile(join(root, 'dist/sw.js'), 'utf8');
		};
		const read = (sw: string) => ({
			build: sw.match(/const BUILD_ID = '([^']+)'/)?.[1],
			revisions: JSON.parse(
				/const REVISIONS = (\{[\s\S]*?\});/.exec(sw)?.[1] ?? 'null',
			) as Record<string, string>,
			bytes: Number(sw.match(/const PRECACHE_BYTES = (\d+);/)?.[1]),
			assets: JSON.parse(
				/const ALL_ASSETS = (\[[\s\S]*?\]);/.exec(sw)?.[1] ?? 'null',
			) as string[],
		});
		const first = read(await generate());
		assert.deepEqual(Object.keys(first.revisions).sort(), [
			'/',
			'/_astro/chunk-settings.js',
			'/_astro/page.abc-defg.css',
			'/_astro/plain.js',
			'/data/zipcode/10.json',
			'/hash/',
		]);
		for (const revision of Object.values(first.revisions))
			assert.match(revision, /^[0-9a-f]{8}$/);
		// 文字起こしの ONNX Runtime（R2 から配信。dist/ にはない）の大きさも合計に入る
		const { RUNTIME_ARTIFACT, listAllowedRuntimePaths } = await import(
			'../../src/lib/transcribe/model-manifest.ts'
		);
		const runtimeBytes = RUNTIME_ARTIFACT.files.reduce(
			(sum, file) => sum + file.bytes,
			0,
		);
		assert.equal(
			first.bytes,
			Object.values(files).reduce(
				(sum, content) => sum + Buffer.byteLength(content),
				0,
			) + runtimeBytes,
		);
		for (const path of listAllowedRuntimePaths()) {
			assert.ok(first.assets.includes(path));
			assert.equal(path in first.revisions, false);
		}

		// ページの中身が変わると、そのページのハッシュとビルドの識別子だけが変わる
		await writeFile(join(root, 'dist/hash/index.html'), '<html>hash v2</html>');
		const second = read(await generate());
		assert.notEqual(second.build, first.build);
		assert.notEqual(second.revisions['/hash/'], first.revisions['/hash/']);
		assert.equal(second.revisions['/'], first.revisions['/']);

		// 名前にハッシュのあるファイルが入れ替わると、ビルドの識別子が変わる
		await rm(join(root, 'dist/_astro/app.DkX3_a-9.js'));
		await writeFile(join(root, 'dist/_astro/app.Zz9_yX-1.js'), 'export{}');
		const third = read(await generate());
		assert.notEqual(third.build, second.build);
		assert.deepEqual(third.revisions, second.revisions);
	} finally {
		assert.equal(dirname(resolve(root)), resolve(tmpdir()));
		await rm(root, { recursive: true, force: true });
	}
});
