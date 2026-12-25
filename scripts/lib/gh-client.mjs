// クラウドのスレッド用のGitHub取得クライアント。認証済みの `gh api` をGETだけで呼ぶ。
// クラウドではNodeのfetchに使えるトークンがなく（401）、GraphQLも使えない（403）ため、
// scripts/pr-gate-status.mjs の collect が使う { get, graphql } と同じ形をここで用意する（Issue #1014）。
import { execFile } from 'node:child_process';

const PAGE_LIMIT = 100;

/** `gh api -X GET <path>` を実行して標準出力を返す。引数はシェルを通さない。 */
function runGh(path, { timeoutMs }) {
	return new Promise((resolve, reject) => {
		execFile(
			'gh',
			['api', '-X', 'GET', path],
			{ timeout: timeoutMs, maxBuffer: 512 * 1024 * 1024 },
			(error, stdout, stderr) => {
				if (error) {
					const why = error.killed
						? `${timeoutMs}msでタイムアウト`
						: (stderr || error.message).trim().slice(0, 200);
					reject(new Error(`GET ${path}: ${why}`));
				} else resolve(stdout);
			},
		);
	});
}

/** 全ページを取得する。上限に達しても終わらない場合は例外（不完全な一覧を返さない）。 */
export async function getAll(client, path, pick = (x) => x) {
	const out = [];
	const sep = path.includes('?') ? '&' : '?';
	for (let page = 1; page <= PAGE_LIMIT; page++) {
		const chunk = pick(
			await client.get(`${path}${sep}per_page=100&page=${page}`),
		);
		if (!Array.isArray(chunk)) throw new Error(`${path}: 未知の応答形式`);
		out.push(...chunk);
		if (chunk.length < 100) return out;
	}
	throw new Error(`${path}: ${PAGE_LIMIT}ページ上限に到達(不完全)`);
}

/**
 * スレッド一覧がすべてのレビューコメントを含むことを確かめ、GraphQLのreviewThreadsと同じ形にする。
 * 形が不明・コメントが漏れている場合は例外にする（未解決を0件と誤認しない）。
 */
export function toReviewThreads(threads, comments) {
	if (
		!Array.isArray(threads) ||
		!threads.every(
			(t) => typeof t?.resolved === 'boolean' && Array.isArray(t.comment_ids),
		)
	)
		throw new Error('review_threads: 未知の応答形式');
	const covered = new Set(threads.flatMap((t) => t.comment_ids));
	const missing = comments.filter((c) => !covered.has(c.id));
	if (missing.length)
		throw new Error(
			`review_threads: ${missing.length}件のレビューコメントが一覧にない(不完全)`,
		);
	return {
		pageInfo: { hasNextPage: false, endCursor: null },
		nodes: threads.map((t) => ({ isResolved: t.resolved })),
	};
}

/** @param {{ run?: (path: string, opts: { timeoutMs: number }) => Promise<string>, timeoutMs?: number, totalMs?: number, now?: () => number }} [opts] */
export function createGhClient({
	run = runGh,
	timeoutMs = 30_000,
	totalMs = 180_000,
	now = Date.now,
} = {}) {
	// 1回ごとの上限に加えて全体にも上限を設け、応答が遅いときに長引かせない。
	const startedAt = now();
	const call = async (path, ms) => {
		const left = totalMs - (now() - startedAt);
		if (left <= 0) throw new Error(`GET ${path}: 全体期限(${totalMs}ms)超過`);
		return run(path, { timeoutMs: Math.min(ms, left) });
	};
	const client = {
		async get(path) {
			return JSON.parse(await call(path, timeoutMs));
		},
		/** JSONでない応答（ジョブのログなど）を文字列のまま返す */
		text(path) {
			return call(path, 120_000);
		},
		// collect が送るのは未解決threadのqueryだけ。RESTで読める同じ情報に置き換え、ほかは拒否する。
		async graphql(query, { o, r, n }) {
			if (!/^\s*query\b/.test(query) || !query.includes('reviewThreads('))
				throw new Error('未解決threadのqueryだけに対応');
			const pull = `/repos/${o}/${r}/pulls/${n}`;
			const [threads, comments] = await Promise.all([
				client.get(`${pull}/ccr/review_threads`),
				getAll(client, `${pull}/comments`),
			]);
			return {
				repository: {
					pullRequest: { reviewThreads: toReviewThreads(threads, comments) },
				},
			};
		},
	};
	return client;
}
