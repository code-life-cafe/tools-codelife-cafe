// 公開後の読み取りsmokeの判定部分（ネットワーク・時間は注入可能にしてunit testする）。
// 対象は固定の公開URLだけ。ユーザー入力・秘密・書き込みは扱わない。

import { withTimeout } from './with-timeout.mjs';

const FULL_SHA = /^[0-9a-f]{40}$/;
const ALLOWED_HOSTS = [
	/^tools\.codelife\.cafe$/,
	/^[0-9a-f]{8}\.tools-codelife-cafe\.pages\.dev$/,
];

// allowLocal はローカル検証専用（workflowでは指定しない）。http://localhost / 127.0.0.1 だけ許可する。
export function assertAllowedBaseUrl(raw, { allowLocal = false } = {}) {
	let u;
	try {
		u = new URL(raw);
	} catch {
		throw new Error(`URLが不正: ${raw}`);
	}
	if (
		allowLocal &&
		u.protocol === 'http:' &&
		['localhost', '127.0.0.1'].includes(u.hostname) &&
		!u.username &&
		!u.password
	) {
		return u.origin;
	}
	if (
		u.protocol !== 'https:' ||
		u.port ||
		u.username ||
		u.password ||
		(u.pathname !== '/' && u.pathname !== '')
	) {
		throw new Error(`許可されない公開URL: ${raw}`);
	}
	if (!ALLOWED_HOSTS.some((re) => re.test(u.hostname)))
		throw new Error(`許可されないホスト: ${u.hostname}`);
	return u.origin;
}

const HEADERS = { 'X-CLC-Synthetic': '1' };

// 一時的な失敗（CDN反映中・接続断）に備えて数回再試行する。最後の結果と履歴を返し、200以外が続けば失敗。
export async function checkHttp({
	fetchImpl = fetch,
	url,
	requestTimeoutMs = 15_000,
	attempts = 1,
	intervalMs = 5_000,
	sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
	/** @type {any} */
	let last = null;
	const history = [];
	for (let i = 1; i <= attempts; i++) {
		try {
			const status = await withTimeout(
				async (signal) =>
					(
						await fetchImpl(url, {
							headers: HEADERS,
							cache: 'no-store',
							redirect: 'manual',
							signal,
						})
					).status,
				requestTimeoutMs,
				'HTTP確認',
			);
			last = { url, status, ok: status === 200 };
		} catch (e) {
			last = { url, status: null, ok: false, error: String(e?.message ?? e) };
		}
		history.push(last.status ?? last.error);
		if (last.ok) break;
		if (i < attempts) await sleep(intervalMs);
	}
	return { ...last, attempts: history.length, history };
}

// 公開側が目的のSHAを返すまで（CDN反映待ち）再試行する。1回ごとの通信（本文読取を含む）と全体に上限があり、
// 一致しない/取得できない/形式不明/期限切れは失敗。
export async function waitForBuildInfo({
	fetchImpl = fetch,
	baseUrl,
	expectedSha,
	runId,
	runAttempt,
	attempts = 30,
	intervalMs = 10_000,
	requestTimeoutMs = 15_000,
	deadlineMs = 300_000,
	now = Date.now,
	sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
	if (!FULL_SHA.test(expectedSha ?? ''))
		throw new Error('EXPECTED_SHA が40桁の小文字16進ではありません');
	const startedAt = now();
	const history = [];
	for (let i = 1; i <= attempts; i++) {
		if (i > 1 && now() - startedAt >= deadlineMs) {
			return { ok: false, matched: null, history, deadlineExceeded: true };
		}
		const url = `${baseUrl}/build-info.json?run=${runId}-${runAttempt}-${i}`;
		const entry = { attempt: i, url, status: null, sha: null, error: null };
		try {
			await withTimeout(
				async (signal) => {
					const res = await fetchImpl(url, {
						headers: HEADERS,
						cache: 'no-store',
						redirect: 'manual',
						signal,
					});
					entry.status = res.status;
					if (res.status === 200) {
						const body = await res.json();
						entry.sha = typeof body?.sha === 'string' ? body.sha : null;
						entry.runId = body?.runId ?? null;
					}
				},
				requestTimeoutMs,
				'build-info取得',
			);
		} catch (e) {
			entry.error = String(e?.message ?? e);
		}
		history.push(entry);
		if (entry.status === 200 && entry.sha === expectedSha)
			return { ok: true, matched: entry, history };
		if (i < attempts) await sleep(intervalMs);
	}
	return { ok: false, matched: null, history };
}

// 公開後に表示を確かめる主要ツール（固定）。ユーザー入力は使わず、ページを開くだけ。
// 本番だけで起きる不具合（配信・CSP・アセット欠落・ハイドレーション失敗）の検知が目的。
export const SMOKE_PAGES = [
	'/',
	'/json-formatter/',
	'/char-count/',
	'/qr-generator/',
	'/image-compress/',
	'/zipcode/',
	'/password-generator/',
	'/text-diff/',
];

// コンソールエラーのうち、本番確認で失敗として数えるものだけを返す。
// 同一オリジン（または発生元URL不明）のエラーを数え、smokeが自分で遮断した計測リクエストの失敗は除く。
export function relevantConsoleErrors(baseUrl, messages, blockedUrls = []) {
	const origin = new URL(baseUrl).origin;
	const blocked = new Set(blockedUrls);
	return messages.filter((m) => {
		if (m.url && blocked.has(m.url)) return false;
		if (!m.url) return true;
		try {
			return new URL(m.url).origin === origin;
		} catch {
			return true;
		}
	});
}

// 1ページの確認結果。HTTP 200・client:loadのハイドレーション完了・ページエラー0件・
// 数えるべきコンソールエラー0件をすべて満たしたときだけ成功にする。
/**
 * @param {{ path: string, status: number | null, hydrated: boolean,
 *   pageErrors?: string[], consoleErrors?: { text: string, url: string }[],
 *   error?: string | null }} input
 */
export function evaluatePageCheck({
	path,
	status,
	hydrated,
	pageErrors = [],
	consoleErrors = [],
	error = null,
}) {
	const problems = [];
	if (error) problems.push(`確認できない: ${error}`);
	if (status !== 200) problems.push(`HTTP ${status ?? '応答なし'}`);
	if (hydrated !== true) problems.push('ハイドレーションが完了しない');
	if (pageErrors.length > 0)
		problems.push(`ページエラー${pageErrors.length}件`);
	if (consoleErrors.length > 0)
		problems.push(`コンソールエラー${consoleErrors.length}件`);
	return {
		path,
		ok: problems.length === 0,
		status: status ?? null,
		hydrated: hydrated === true,
		pageErrors,
		consoleErrors,
		problems,
	};
}

export function summarize(result) {
	const lines = [
		`### 公開後smoke: ${result.ok ? '成功' : '失敗'}`,
		`- 対象: ${result.baseUrl}`,
		`- merge SHA: \`${result.expectedSha}\``,
		`- run: ${result.runId} / attempt ${result.runAttempt}`,
		`- HTTP(/): ${result.http?.status ?? '未実行'}`,
		`- 公開SHA(build-info): ${result.buildInfo?.matched?.sha ?? '不一致/未取得'}(試行${result.buildInfo?.history?.length ?? 0}回)`,
		`- 操作(wordcloud): ${result.operation ? (result.operation.ok ? '成功' : `失敗: ${result.operation.error}`) : '未実行'}`,
		`- 主要ページ: ${pagesLine(result.pages)}`,
	];
	for (const p of result.pages?.results ?? []) {
		if (!p.ok) lines.push(`  - ${p.path}: ${p.problems.join(' / ')}`);
	}
	return `${lines.join('\n')}\n`;
}

function pagesLine(pages) {
	if (!pages) return '未実行';
	if (pages.error) return `失敗: ${pages.error}`;
	const results = pages.results ?? [];
	const okCount = results.filter((p) => p.ok).length;
	return `${pages.ok ? '成功' : '失敗'}(${okCount}/${results.length}件)`;
}
