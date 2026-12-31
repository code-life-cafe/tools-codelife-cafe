import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

/** 章の見出しから、その章の本文を取り出す */
function chapter(page: string, heading: string): string {
	const start = page.indexOf(`>${heading}</h2>`);
	assert.ok(start >= 0, `「${heading}」の章があること`);
	return page.slice(start, page.indexOf('</section>', start));
}

const privacy = read('src/pages/privacy.astro');
const storage = chapter(privacy, '5. Cookie・ローカルストレージ・共有URL');

// ブラウザの保存領域へ書き込むファイルと、書き込む箇所の数、プライバシーポリシー5章の説明。
// 書き込みを増やしたら、ポリシーに説明を足してからここに書く。
const DESCRIBED_AS: Record<string, [count: number, phrases: string[]]> = {
	'src/components/common/ThemeToggle.tsx': [1, ['ダークモード']],
	'src/components/layout/OfflineBadge.tsx': [1, ['オフライン保存:']],
	'src/components/phone-formatter/ModeToggle.tsx': [1, ['ツール設定:']],
	'src/components/tool/SideNav.astro': [1, ['サイドメニューの開閉']],
	'src/components/tool/ToolLayout.astro': [1, ['最近使ったツール:']],
	'src/lib/analytics.ts': [1, ['同じタブでの操作をまとめて数えるため']],
	'src/lib/hooks/useToolSettings.ts': [1, ['ツール設定:']],
	'src/lib/settings/storage.ts': [1, ['ツール設定:']],
	'src/lib/tools/drip-coffee-guide-store.ts': [
		2,
		['ドリップコーヒーのレシピと記録:', '抽出中の進み具合'],
	],
	'src/lib/tools/qr-reader.ts': [3, ['QRコード読み取りの結果:', 'ツール設定:']],
};

test('ブラウザの保存領域への書き込みは、すべてプライバシーポリシーに説明がある', () => {
	const found: Record<string, number> = {};
	for (const file of readdirSync(new URL('src/', root), {
		recursive: true,
		encoding: 'utf8',
	})) {
		if (!/\.(ts|tsx|astro)$/.test(file)) continue;
		const path = `src/${file.replaceAll('\\', '/')}`;
		const count = read(path).match(/Storage\s*\.setItem\(/g)?.length ?? 0;
		if (count > 0) found[path] = count;
	}
	const expected = Object.fromEntries(
		Object.entries(DESCRIBED_AS).map(([path, [count]]) => [path, count]),
	);
	assert.deepEqual(found, expected);
	for (const [path, [, phrases]] of Object.entries(DESCRIBED_AS)) {
		for (const phrase of phrases) {
			assert.ok(storage.includes(phrase), `${path} の「${phrase}」の説明`);
		}
	}
});

test('入力データの章は、内容を保存する2つのツールを例外として書く', () => {
	const input = chapter(privacy, '2. 入力データの取り扱い');
	// 例外は名指しで指す（「次の項目」と書くと、項目の並びで指す先が変わる）
	assert.match(
		input,
		/下の「内容を保存するツール」を除いて、[^。]*破棄されます/,
	);
	assert.match(input, /内容を保存するツール:<\/strong> 設定のほかに、/);
	assert.match(input, /QRコード読み取り（自動保存をオンにした場合だけ）/);
	assert.match(input, /ドリップコーヒー抽出ガイド（マイレシピ、抽出記録/);
});

test('保存する内容の要点が、5章に書いてある', () => {
	for (const phrase of [
		'設定の欄に入力した値（営業日計算の独自の休業日、',
		'4件まで保存します',
		'自動保存」をオンにした場合だけ',
		'最初はオフです',
		'暗号化せずに保存し',
		'画像のファイル名',
	]) {
		assert.ok(storage.includes(phrase), `「${phrase}」の説明`);
	}
});

test('プライバシーポリシーが指す利用規約の章が、利用規約にある', () => {
	const names = [
		...chapter(privacy, '6. 免責事項').matchAll(/「(\d+\. [^」]+)」/g),
	].map((m) => m[1]);
	assert.equal(names.length, 2);
	for (const name of names) chapter(read('src/pages/terms.astro'), name);
});
