import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isAnalyticsDisabledTool } from '../../src/lib/analytics-policy.ts';
import { toolCatalog } from '../../src/lib/tools/catalog.ts';

const read = (path: string) =>
	readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const privacy = read('src/pages/privacy.astro');

// 受け付けるイベントごとに、プライバシーポリシーで説明している見出し。
// イベントを増やしたら、ポリシーに説明を足してからここに対応を書く。
const DESCRIBED_AS: Record<string, string> = {
	tool_run: 'ツールのページを操作したとき、ツールを実行したとき',
	tool_engage: 'ツールのページを操作したとき、ツールを実行したとき',
	shared_url_open: '共有URLや保存済みの設定でツールを開いたとき',
	settings_restore: '共有URLや保存済みの設定でツールを開いたとき',
	related_click: 'サイト内のツールへのリンクを選んだとき',
	top_block_click: 'サイト内のツールへのリンクを選んだとき',
	search_empty: 'サイト内の検索で該当するツールがなかったとき',
	page_view: 'ページを表示したとき',
};

test('計測で受け付けるイベントは、すべてプライバシーポリシーに説明がある', () => {
	const list = read('functions/api/event.ts').match(
		/const ALLOWED_EVENTS = new Set\(\[([\s\S]*?)\]\)/,
	)?.[1];
	assert.ok(list, 'ALLOWED_EVENTS が見つかること');
	const events = [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);

	assert.deepEqual(
		[...events, 'page_view'].sort(),
		Object.keys(DESCRIBED_AS).sort(),
	);
	for (const [event, heading] of Object.entries(DESCRIBED_AS)) {
		assert.ok(privacy.includes(heading), `${event} の説明があること`);
	}
});

test('計測を行わないページは、プライバシーポリシーの一覧と一致する', () => {
	const section = privacy.match(
		/計測を行わないページ<\/h3>([\s\S]*?)<\/ul>/,
	)?.[1];
	assert.ok(section, '「計測を行わないページ」の節があること');
	const listed = [
		...section.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g),
	].map((m) => `${m[1]} ${m[2]}`);
	const disabled = toolCatalog
		.filter((tool) => isAnalyticsDisabledTool(tool.id))
		.map((tool) => `${tool.href} ${tool.title}`);

	assert.ok(disabled.length > 0);
	assert.deepEqual(listed.sort(), disabled.sort());
});
