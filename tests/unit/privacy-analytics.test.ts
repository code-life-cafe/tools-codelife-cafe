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

// 引用符の中の名前をそのまま拾う（文字の種類を絞ると、数字などを含む名前を見落とす）。
const quotedNames = (source: string) =>
	[...source.matchAll(/'([^']+)'/g)].map((m) => m[1]);

/** functions/api/event.ts が受け付けるイベント名 */
function allowedEvents(source: string): string[] {
	const list = source.match(
		/const ALLOWED_EVENTS = new Set\(\[([\s\S]*?)\]\)/,
	)?.[1];
	assert.ok(list, 'ALLOWED_EVENTS が見つかること');
	return quotedNames(list);
}

/** functions/_middleware.ts が直接書き込むイベント名（indexes の値） */
function writtenEvents(source: string): string[] {
	const calls = source.split(/\.writeDataPoint\(/).slice(1);
	assert.ok(calls.length > 0, 'writeDataPoint の呼び出しが見つかること');
	return calls.map((call) => {
		// 名前を変数で渡す書き方に変わったら、見落とさずにここで失敗させる。
		const name = call.match(/^\{[^}]*?\bindexes: \['([^']+)'\]/)?.[1];
		assert.ok(name, 'indexes にイベント名が直接書かれていること');
		return name;
	});
}

test('計測で受け付けるイベントは、すべてプライバシーポリシーに説明がある', () => {
	const events = new Set([
		...allowedEvents(read('functions/api/event.ts')),
		...writtenEvents(read('functions/_middleware.ts')),
	]);

	assert.deepEqual([...events].sort(), Object.keys(DESCRIBED_AS).sort());
	for (const [event, heading] of Object.entries(DESCRIBED_AS)) {
		assert.ok(privacy.includes(heading), `${event} の説明があること`);
	}
});

test('イベント名の読み取りは、数字を含む名前と、middleware に増えた名前を見落とさない', () => {
	assert.deepEqual(
		allowedEvents("const ALLOWED_EVENTS = new Set(['tool_run', 'copy_v2']);"),
		['tool_run', 'copy_v2'],
	);
	const write = (name: string) =>
		`events.writeDataPoint({ blobs: [${name}, path], indexes: [${name}] });`;
	assert.deepEqual(writtenEvents(write("'page_view'") + write("'error_404'")), [
		'page_view',
		'error_404',
	]);
	assert.throws(() => writtenEvents(write("'page_view'") + write('name')));
});

test('設定の説明は、共有URLを開くと値がサーバーに届くことと矛盾しない（#1039）', () => {
	const section = privacy.match(
		/>5\. Cookie・ローカルストレージ・共有URL<\/h2>([\s\S]*?)<\/section>/,
	)?.[1];
	assert.ok(section, '5章があること');
	assert.doesNotMatch(section, /サーバーへ送信されません/);
	assert.match(section, /共有URLを開くと、[^。]*設定の値が、[^。]*届きます。/);
	// cron式チェッカーの共有URLは、式を「#」より後ろに入れる（#1055）。
	// 確かめられた範囲（ページを取得するリクエストには含まれない）だけを書く。
	// 本番のアクセス解析のスクリプトが送る中身は確かめられていないので、「届かない」とは言い切らない。
	// 以前の形（「?」以降に式が入るもの）を開いた場合は届く、と書く。
	assert.match(
		section,
		/cron式チェッカーの共有URLは、入力した式をURLの「#」より後ろに入れます。「#」より後ろは、ページを取得するリクエストには含まれません。/,
	);
	assert.doesNotMatch(section, /式はサーバーに届きません/);
	assert.match(
		section,
		/以前の形の共有URL（式が「\?」以降に含まれるもの）を開いた場合は、その式が同じように届きます。/,
	);
	// 入力データの章も、以前の形の共有URLを例外として書き、5章の見出しを正しく指す。
	const input = privacy.match(
		/>2\. 入力データの取り扱い<\/h2>([\s\S]*?)<\/section>/,
	)?.[1];
	assert.match(
		input ?? '',
		/cron式チェッカーの以前の形の共有URL（入力した式がURLの「\?」以降に含まれるもの）を開いた場合は、[^。]*「5\. Cookie・ローカルストレージ・共有URL」/,
	);
});

test('cron式チェッカーのFAQは、共有URLの動きと合っている（#1055）', () => {
	const faq = read('src/content/tools/cron-checker.md');
	const answer = faq.match(
		/q: "入力したcron式や日本語の内容は外部に送信されますか？"\n\s+a: "([^"]+)"/,
	)?.[1];
	assert.ok(answer, 'FAQ があること');
	assert.match(
		answer,
		/式を「#」より後ろに入れます。「#」より後ろは、ページを取得するリクエストには含まれません/,
	);
	assert.doesNotMatch(answer, /式はサーバーに届きません/);
	assert.match(
		answer,
		/以前の形の「\?expr=」を含む共有URLを開いた場合は、式がサーバーに届きます/,
	);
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
