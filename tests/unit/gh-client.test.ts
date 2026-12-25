import assert from 'node:assert/strict';
import {
	chmodSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import {
	createGhClient,
	getAll,
	toReviewThreads,
} from '../../scripts/lib/gh-client.mjs';
import { evaluate, PROTECTED_PATHS } from '../../scripts/lib/pr-gate.mjs';
import { changedGateFiles, GATE_FILES } from '../../scripts/pr-gate-cloud.mjs';
import { collect } from '../../scripts/pr-gate-status.mjs';

const REPO = 'code-life-cafe/tools-codelife-cafe';
const HEAD = 'a'.repeat(40);
const BASE = 'c'.repeat(40);
const pages = (path: string, rows: unknown[]) =>
	/[?&]page=1$/.test(path) ? rows : [];

const RECORD = {
	repository: REPO,
	pullRequestNumber: 7,
	headSha: HEAD,
	reviewerRef: 'subagent:review-agent-001',
	makerRef: 'thread:cmsg_maker_001',
	round: 1,
	status: 'completed',
	scope: { code: true, tests: true, security: true, classification: true },
	findings: [],
	unverified: [],
	classification: {
		class: 'A',
		risk: 'R1',
		approvalStatus: 'not-required',
		approvalRef: null,
		unapprovedScope: [],
	},
};

// 全条件がそろったPR。threads / reviewComments だけを変えて、判定への影響を見る。
function fakeRun(threads: unknown, reviewComments: unknown[] = []) {
	const paths: string[] = [];
	const answer = (path: string): unknown => {
		if (path.endsWith('/ccr/review_threads')) return threads;
		if (path.includes('/pulls/7/comments')) return pages(path, reviewComments);
		if (path.includes('/pulls/7/reviews')) return [];
		if (path.includes('/pulls/7/files'))
			return pages(path, [{ filename: 'src/a.ts', status: 'modified' }]);
		if (path.endsWith('/pulls/7'))
			return {
				number: 7,
				state: 'open',
				draft: false,
				merged: false,
				head: { sha: HEAD },
				base: { ref: 'main', sha: BASE },
				mergeable_state: 'clean',
				body: '修正ループ: 0/3',
				changed_files: 1,
			};
		if (path.includes('/issues/7/comments'))
			return pages(path, [
				{
					id: 1,
					user: { login: 'maru0014', type: 'User' },
					author_association: 'MEMBER',
					created_at: '2026-12-25T00:00:00Z',
					updated_at: '2026-12-25T00:00:00Z',
					body: `<!-- claude-review:v1 ${JSON.stringify(RECORD)} -->`,
				},
			]);
		if (path.includes('/check-runs'))
			return {
				total_count: 2,
				check_runs: ['lint', 'e2e'].map((name) => ({
					name,
					status: 'completed',
					conclusion: 'success',
					head_sha: HEAD,
					started_at: '2026-12-25T00:00:00Z',
					app: { id: 15368 },
				})),
			};
		if (path.includes('/compare/')) return { behind_by: 0 };
		if (path.includes('/rulesets/'))
			return { enforcement: 'active', bypass_actors: [] };
		if (path.includes('/rules/branches/'))
			return [
				{
					type: 'required_status_checks',
					ruleset_id: 1,
					parameters: {
						strict_required_status_checks_policy: true,
						required_status_checks: [
							{ context: 'lint', integration_id: 15368 },
							{ context: 'e2e', integration_id: 15368 },
						],
					},
				},
			];
		if (path.includes('/commits/'))
			return { commit: { committer: { date: '2026-12-25T00:00:00Z' } } };
		throw new Error(`GET ${path}: 404`);
	};
	return {
		paths,
		client: createGhClient({
			run: async (path) => {
				paths.push(path);
				return JSON.stringify(answer(path));
			},
		}),
	};
}
const judge = async (threads: unknown, comments: unknown[] = []) =>
	evaluate(
		await collect(fakeRun(threads, comments).client, { repo: REPO, number: 7 }),
	);

test('未解決threadが0件なら merge-ready、1件なら blocked', async () => {
	assert.equal((await judge([])).state, 'merge-ready');
	const resolved = { resolved: true, comment_ids: [11] };
	assert.equal((await judge([resolved], [{ id: 11 }])).state, 'merge-ready');
	const open = await judge(
		[resolved, { resolved: false, comment_ids: [12] }],
		[{ id: 11 }, { id: 12 }],
	);
	assert.equal(open.state, 'blocked');
	assert.match(open.reasons[0], /未解決thread 1件/);
});

test('threadの取得失敗・未知の形・コメントの漏れは、0件とみなさず blocked(retriable)', async () => {
	for (const [threads, comments] of [
		[{ message: 'Not Found' }, []],
		[[{ is_resolved: false, comment_ids: [1] }], []],
		[[{ resolved: true }], []],
		[[], [{ id: 99 }]],
	] as [unknown, unknown[]][]) {
		const v = await judge(threads, comments);
		assert.equal(v.state, 'blocked', JSON.stringify(threads));
		assert.equal(v.retriable, true);
	}
});

test('graphql は未解決threadのquery以外を拒否する', async () => {
	const { client, paths } = fakeRun([]);
	const vars = { o: 'x', r: 'y', n: 7 };
	await assert.rejects(client.graphql('mutation { reviewThreads(', vars));
	await assert.rejects(client.graphql('query { viewer { login } }', vars));
	assert.deepEqual(paths, []);
});

test('toReviewThreads: コメントが全部含まれる一覧だけを受け入れる', () => {
	const t = [{ resolved: false, comment_ids: [1, 2] }];
	assert.deepEqual(toReviewThreads(t, [{ id: 1 }, { id: 2 }]).nodes, [
		{ isResolved: false },
	]);
	assert.throws(() => toReviewThreads(t, [{ id: 3 }]), /不完全/);
});

test('getAll: 100件ちょうどのページの次も読み、配列でない応答は例外', async () => {
	const rows = Array.from({ length: 100 }, (_, i) => i);
	const seen: string[] = [];
	const got = await getAll(
		{
			get: async (p: string) => {
				seen.push(p);
				return p.endsWith('&page=1') ? rows : [100];
			},
		},
		'/x?a=1',
	);
	assert.equal(got.length, 101);
	assert.deepEqual(seen, [
		'/x?a=1&per_page=100&page=1',
		'/x?a=1&per_page=100&page=2',
	]);
	await assert.rejects(getAll({ get: async () => ({}) }, '/x'), /未知/);
});

test('changedGateFiles: mainと違う版・mainにないファイルを返す', () => {
	const same = () => 'sha';
	assert.deepEqual(changedGateFiles(same, same), []);
	assert.deepEqual(
		changedGateFiles(same, (f: string) => (f === GATE_FILES[0] ? 'x' : 'sha')),
		[GATE_FILES[0]],
	);
	assert.deepEqual(
		changedGateFiles(same, () => {
			throw new Error('mainにない');
		}),
		GATE_FILES,
	);
});

// 偽の `gh` をPATHの先頭に置き、実際の子プロセスの引数・失敗・タイムアウトを確かめる。
async function withFakeGh(script: string, fn: (dir: string) => Promise<void>) {
	const dir = mkdtempSync(join(tmpdir(), 'fake-gh-'));
	const path = process.env.PATH;
	writeFileSync(join(dir, 'gh'), `#!/bin/sh\n${script}\n`);
	chmodSync(join(dir, 'gh'), 0o755);
	process.env.PATH = `${dir}${delimiter}${path}`;
	try {
		await fn(dir);
	} finally {
		process.env.PATH = path;
		rmSync(dir, { recursive: true });
	}
}

test('gh はGETを明示した引数だけで呼び、パスをシェルに解釈させない', async () => {
	await withFakeGh(
		`printf '%s\\n' "$@" > "$(dirname "$0")/args"; echo '{"ok":true}'`,
		async (dir) => {
			const path = '/repos/x/y?a=$(touch pwned)&b=1';
			assert.deepEqual(await createGhClient().get(path), { ok: true });
			assert.deepEqual(
				readFileSync(join(dir, 'args'), 'utf8').trimEnd().split('\n'),
				['api', '-X', 'GET', path],
			);
		},
	);
});

test('gh の非0終了・JSONでない応答・タイムアウトは例外になる', async () => {
	await withFakeGh("echo '{}'; echo 'HTTP 403' >&2; exit 1", async () => {
		await assert.rejects(createGhClient().get('/x'), /GET \/x: HTTP 403/);
	});
	await withFakeGh("echo 'not json'", async () => {
		await assert.rejects(createGhClient().get('/x'), SyntaxError);
	});
	await withFakeGh('exec sleep 5', async () => {
		await assert.rejects(
			createGhClient({ timeoutMs: 50 }).get('/x'),
			/50msでタイムアウト/,
		);
	});
});

test('全体の期限: 残り時間で1回の上限を縮め、過ぎたら呼ばずに例外', async () => {
	let clock = 0;
	const limits: number[] = [];
	const client = createGhClient({
		timeoutMs: 30,
		totalMs: 100,
		now: () => clock,
		run: async (_path, { timeoutMs }) => {
			limits.push(timeoutMs);
			return '{}';
		},
	});
	await client.get('/a');
	clock = 90;
	await client.get('/b');
	await client.text('/log');
	clock = 100;
	await assert.rejects(client.get('/c'), /全体期限\(100ms\)超過/);
	await assert.rejects(client.text('/c'), /全体期限/);
	assert.deepEqual(limits, [30, 10, 10]);
});

test('照合に使うファイルは、すべて保護対象パスに入っている', () => {
	for (const f of GATE_FILES) assert.ok(PROTECTED_PATHS.includes(f), f);
});
