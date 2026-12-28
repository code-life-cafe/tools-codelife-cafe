import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { toolCatalog } from '../../src/lib/tools/catalog.ts';
import {
	getToolSourceUrl,
	REPOSITORY_URL,
} from '../../src/lib/tools/source-link.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const inRepo = (rel: string) => existsSync(`${root}${rel}`);
const only =
	(...paths: string[]) =>
	(rel: string) =>
		paths.includes(rel);

test('ロジックのファイルがあれば、そのファイルへ向ける', () => {
	assert.equal(
		getToolSourceUrl(
			'hash',
			only('src/lib/tools/hash.ts', 'src/pages/hash.astro'),
		),
		`${REPOSITORY_URL}/blob/main/src/lib/tools/hash.ts`,
	);
});

test('ロジックが同名のフォルダなら、フォルダへ向ける', () => {
	assert.equal(
		getToolSourceUrl(
			'wordcloud',
			only('src/lib/tools/wordcloud', 'src/pages/wordcloud.astro'),
		),
		`${REPOSITORY_URL}/tree/main/src/lib/tools/wordcloud`,
	);
});

test('同名のロジックがなければ、ページのファイルへ向ける', () => {
	assert.equal(
		getToolSourceUrl('cipher', only('src/pages/cipher.astro')),
		`${REPOSITORY_URL}/blob/main/src/pages/cipher.astro`,
	);
});

test('どのファイルもなければ、リポジトリのトップへ向ける', () => {
	assert.equal(
		getToolSourceUrl('no-such-tool', () => false),
		REPOSITORY_URL,
	);
});

test('slug でない文字列では、ファイルを探さずにトップへ向ける', () => {
	for (const id of ['', '../secret', 'a/b', 'A', 'a b', 'a--b', '-a', 'a.ts']) {
		let asked = 0;
		const url = getToolSourceUrl(id, () => {
			asked++;
			return true;
		});
		assert.equal(url, REPOSITORY_URL, JSON.stringify(id));
		assert.equal(asked, 0, JSON.stringify(id));
	}
});

test('カタログの全ツールで、リンク先のファイルがリポジトリに実在する', () => {
	const toPage: string[] = [];
	for (const tool of toolCatalog) {
		const url = getToolSourceUrl(tool.id, inRepo);
		const rel = url.match(/\/(?:blob|tree)\/main\/(.+)$/)?.[1];
		assert.ok(rel, `${tool.id} のリンク先がファイルであること（${url}）`);
		assert.ok(inRepo(rel), `${rel} が実在すること`);
		if (rel.startsWith('src/pages/')) toPage.push(tool.id);
	}
	// ロジックが同じ名前でないツール。増減したら、案内先が意図どおりかを見直す
	assert.deepEqual(toPage.sort(), [
		'cipher',
		'pdf-merge',
		'pdf-split',
		'phone-formatter',
	]);
});
