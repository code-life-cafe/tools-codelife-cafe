// 単体実行: node --test tests/unit/tool-analytics-coverage.test.ts
//
// カタログにあるツールの画面の部品が、利用の計測（useToolAnalytics）を呼んでいることを
// 確かめる（#1115）。新しいツールで呼び忘れると、そのツールだけ tool_engage・tool_run が
// 送られず、集計でいつも 0 になる（2026-10 に足した3ツールで、2か月気づかなかった）。
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isAnalyticsDisabledTool } from '../../src/lib/analytics-policy.ts';
import { toolCatalog } from '../../src/lib/tools/catalog.ts';

const COMPONENTS_DIR = join(
	import.meta.dirname,
	'..',
	'..',
	'src',
	'components',
);

/** useToolAnalytics に文字列で渡している slug（改行をはさむ書き方も拾う） */
export function analyticsSlugs(source: string): string[] {
	return [...source.matchAll(/useToolAnalytics\(\s*'([^']+)'/g)].map(
		(m) => m[1],
	);
}

function componentSources(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return componentSources(path);
		return entry.name.endsWith('.tsx') ? [readFileSync(path, 'utf8')] : [];
	});
}

test('カタログのツールは、計測を止めているものを除き、部品が useToolAnalytics を呼ぶ', () => {
	const tracked = new Set(
		componentSources(COMPONENTS_DIR).flatMap(analyticsSlugs),
	);
	const missing = toolCatalog
		.map((tool) => tool.id)
		.filter((id) => !isAnalyticsDisabledTool(id) && !tracked.has(id));
	assert.deepEqual(missing, []);
});

test('計測を止めているツール・カタログにない名前では、計測を呼ばない', () => {
	const ids = new Set(toolCatalog.map((tool) => tool.id));
	const tracked = new Set(
		componentSources(COMPONENTS_DIR).flatMap(analyticsSlugs),
	);
	for (const slug of tracked) {
		assert.ok(ids.has(slug), `${slug} はカタログにあること`);
		assert.equal(
			isAnalyticsDisabledTool(slug),
			false,
			`${slug} は停止対象でないこと`,
		);
	}
});

test('slug の読み取りは、改行をはさむ書き方と、設定つきの書き方を見落とさない', () => {
	assert.deepEqual(
		analyticsSlugs(
			"useToolAnalytics('base64');\nuseToolAnalytics(\n\t'cron-checker',\n\t{ requireInteractionForAutoRun: true },\n);",
		),
		['base64', 'cron-checker'],
	);
	// 変数で渡す書き方は拾えない。その書き方が増えたら、この検査を直す
	assert.deepEqual(analyticsSlugs('useToolAnalytics(slug)'), []);
});
