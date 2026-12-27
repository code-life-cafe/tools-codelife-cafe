#!/usr/bin/env node
// 公開後の読み取りsmoke（既存deploy.ymlのproduction-smokeジョブから実行）。
// 固定の公開URLに対して HTTP / 公開SHA(build-info.json) / 既知の短いダミー入力でのwordcloud生成・再生成 を確認し、
// 結果を証拠ファイルに保存する。失敗は終了コード1（=公開確認失敗）。秘密・ユーザー入力・書き込みなし。
// 解析計測を汚さないよう X-CLC-Synthetic を付け、計測系リクエストはブラウザ側で遮断する。
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	assertAllowedBaseUrl,
	checkHttp,
	evaluatePageCheck,
	relevantConsoleErrors,
	SMOKE_PAGES,
	summarize,
	waitForBuildInfo,
} from './lib/production-smoke.mjs';

const env = process.env;
const baseUrl = assertAllowedBaseUrl(
	env.SMOKE_BASE_URL ?? 'https://tools.codelife.cafe',
	{ allowLocal: env.SMOKE_LOCAL_TEST === '1' },
);
const outDir = env.SMOKE_OUT_DIR ?? 'production-smoke';
const result = {
	ok: false,
	baseUrl,
	expectedSha: env.EXPECTED_SHA ?? '',
	runId: env.SMOKE_RUN_ID ?? '',
	runAttempt: env.SMOKE_RUN_ATTEMPT ?? '',
	startedAt: new Date().toISOString(),
	http: null,
	buildInfo: null,
	operation: null,
	pages: null,
};

const FIRST = '吾輩は猫である。名前はまだ無い。名前は猫である。';
const SECOND =
	'確認用の文章です。確認用の文章を再び解析して、確認結果を表示します。';

async function waitForSvgWord(page, word, absentWord = null) {
	await page.waitForFunction(
		({ w, absent }) => {
			const svg = document.querySelector(
				'[data-testid="wordcloud-canvas"] svg',
			);
			if (!svg) return false;
			const r = svg.getBoundingClientRect();
			if (r.width <= 0 || r.height <= 0) return false;
			const texts = [...svg.querySelectorAll('text')].map(
				(t) => t.textContent ?? '',
			);
			return (
				texts.some((t) => t.includes(w)) &&
				!(absent && texts.some((t) => t.includes(absent)))
			);
		},
		{ w: word, absent: absentWord },
		{ timeout: 30_000 },
	);
}

// client:load の astro-island の、React の準備の終わりまで待つ。
// Astro は終わりを待たずに ssr 属性を消すので、属性だけを見てすぐ入力すると、入力が消えることがある（#1044・#1051）。
// 見方は tests/e2e/fixtures/base.ts の waitForClientLoadIslands と同じ（ルートの isDehydrated が false）。
// React の更新で内部の印が変わって見分けられないときは、時間切れを待たずに、理由の分かるエラーで止まる。
function waitForHydration(page) {
	return page.waitForFunction(
		() =>
			[...document.querySelectorAll('astro-island[client="load"]')].every(
				(island) => {
					if (island.hasAttribute('ssr')) return false;
					const key = Object.keys(island).find((name) =>
						name.startsWith('__reactContainer$'),
					);
					const root = key && Reflect.get(island, key)?.stateNode?.current;
					const isDehydrated = root?.memoizedState?.isDehydrated;
					if (typeof isDehydrated !== 'boolean') {
						throw new Error(
							'React の準備の終わりを見分けられません。React の更新で内部の印が変わっていないか確かめてください（#1044）',
						);
					}
					return !isDehydrated;
				},
			),
		null,
		{ timeout: 30_000 },
	);
}

// 主要ツールのページを開き、HTTP・ハイドレーション・ページエラー/コンソールエラーを確認する。
// 結果は渡された配列へ1件ずつ足す（全体期限で打ち切られても、確認済みのページは証拠に残る）。
async function checkPages(context, blocked, results) {
	for (const path of SMOKE_PAGES) {
		const page = await context.newPage();
		page.setDefaultTimeout(30_000);
		page.setDefaultNavigationTimeout(30_000);
		const pageErrors = [];
		const consoleMessages = [];
		page.on('pageerror', (e) => pageErrors.push(String(e?.message ?? e)));
		page.on('console', (m) => {
			if (m.type() === 'error')
				consoleMessages.push({ text: m.text(), url: m.location()?.url ?? '' });
		});
		let status = null;
		let hydrated = false;
		let error = null;
		try {
			const resp = await page.goto(`${baseUrl}${path}`, { waitUntil: 'load' });
			status = resp?.status() ?? null;
			await waitForHydration(page);
			hydrated = true;
			// 読み込み直後の非同期エラーも拾う
			await page.waitForTimeout(1_000);
		} catch (e) {
			error = String(e?.message ?? e);
		} finally {
			await page.close();
		}
		results.push(
			evaluatePageCheck({
				path,
				status,
				hydrated,
				pageErrors,
				consoleErrors: relevantConsoleErrors(baseUrl, consoleMessages, blocked),
				error,
			}),
		);
	}
	return results.every((r) => r.ok);
}

async function operate() {
	const { chromium } = await import('@playwright/test');
	const browser = await chromium.launch({
		timeout: 30_000,
		executablePath: env.SMOKE_CHROMIUM_PATH || undefined,
	});
	const blocked = [];
	try {
		const context = await browser.newContext({
			serviceWorkers: 'block',
			extraHTTPHeaders: { 'X-CLC-Synthetic': '1' },
		});
		for (const pattern of [
			'**/api/event',
			'**/*cloudflareinsights.com/**',
			'**/cdn-cgi/rum*',
			'**/*googletagmanager*',
		]) {
			await context.route(pattern, (route) => {
				blocked.push(route.request().url());
				return route.abort();
			});
		}
		const page = await context.newPage();
		page.setDefaultTimeout(30_000);
		page.setDefaultNavigationTimeout(30_000);
		try {
			result.operation = await operateWordcloud(page);
		} catch (e) {
			result.operation = { ok: false, error: String(e?.message ?? e) };
		}
		result.operation.blockedAnalyticsRequests = blocked.length;
		result.pages = { ok: false, results: [] };
		try {
			result.pages.ok = await checkPages(
				context,
				blocked,
				result.pages.results,
			);
		} catch (e) {
			result.pages = { ok: false, error: String(e?.message ?? e), results: [] };
		}
	} finally {
		await browser.close();
	}
}

async function operateWordcloud(page) {
	const resp = await page.goto(`${baseUrl}/wordcloud/`, {
		waitUntil: 'load',
	});
	const status = resp?.status() ?? null;
	if (status !== 200) throw new Error(`/wordcloud/ HTTP ${status}`);
	await waitForHydration(page);
	const input = page.getByLabel('解析対象テキスト');
	const table = page.getByRole('table');
	const heights = [];
	const card = page.getByTestId('wordcloud-canvas');
	await input.fill(FIRST);
	await table.getByText('猫').first().waitFor({ timeout: 30_000 });
	// 頻度表はレイアウト計算より先に出るため、SVGが表示され期待語を含むまで待ってから記録する。
	await waitForSvgWord(page, '猫');
	heights.push(Math.round((await card.boundingBox())?.height ?? 0));
	await input.fill(SECOND);
	await table.getByText('確認').first().waitFor({ timeout: 30_000 });
	// 再生成後のSVGが2つ目の入力の語を含み、1つ目の語が残っていない（旧結果ではない）ことを確認する。
	await waitForSvgWord(page, '確認', '猫');
	heights.push(Math.round((await card.boundingBox())?.height ?? 0));
	const svgCount = await page
		.locator('[data-testid="wordcloud-canvas"] svg')
		.count();
	if (svgCount < 1) throw new Error('ワードクラウドのSVGが表示されない');
	return {
		ok: true,
		status,
		firstInput: FIRST,
		secondInput: SECOND,
		cardHeights: heights,
		svgCount,
	};
}

// 全体の期限。通信やブラウザ操作が止まっても、期限切れの失敗証拠を保存して必ず終了する。
const deadlineMs = Number(env.SMOKE_DEADLINE_MS ?? 600_000);
const watchdog = setTimeout(() => {
	result.ok = false;
	result.error = `全体期限(${deadlineMs}ms)超過`;
	writeEvidence();
	process.exit(1);
}, deadlineMs);

try {
	result.http = await checkHttp({ url: `${baseUrl}/`, attempts: 5 });
	result.buildInfo = await waitForBuildInfo({
		baseUrl,
		expectedSha: result.expectedSha,
		runId: result.runId,
		runAttempt: result.runAttempt,
	});
	if (result.http.ok && result.buildInfo.ok) {
		try {
			await operate();
		} catch (e) {
			result.operation ??= { ok: false, error: String(e?.message ?? e) };
			result.pages ??= {
				ok: false,
				error: String(e?.message ?? e),
				results: [],
			};
		}
	}
	result.ok = Boolean(
		result.http.ok &&
			result.buildInfo.ok &&
			result.operation?.ok &&
			result.pages?.ok,
	);
} catch (e) {
	result.error = String(e?.message ?? e);
}
function writeEvidence() {
	result.finishedAt = new Date().toISOString();
	mkdirSync(outDir, { recursive: true });
	writeFileSync(
		join(outDir, 'smoke-result.json'),
		`${JSON.stringify(result, null, 2)}\n`,
	);
	const summary = summarize(result);
	writeFileSync(join(outDir, 'smoke-summary.md'), summary);
	if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
	console.log(summary);
	console.log(JSON.stringify(result));
}

writeEvidence();
clearTimeout(watchdog);
process.exit(result.ok ? 0 : 1);
