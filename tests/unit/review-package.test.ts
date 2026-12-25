import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
	BASE_RULE_FILES,
	clipLog,
	headRows,
	isFullSha,
	linkedIssues,
	missingChecks,
	renderIndex,
	resultLines,
} from '../../scripts/lib/review-package.mjs';
import { buildPackage } from '../../scripts/review-package.mjs';

test('base版として渡すファイルは、すべて実在する（大文字小文字も一致）', () => {
	for (const f of BASE_RULE_FILES) assert.ok(existsSync(f), f);
});

test('linkedIssues: Closes / Refs などに続く番号だけを、重複なしで返す', () => {
	assert.deepEqual(
		linkedIssues(
			'- 対応Issue: Closes #979、#989 / Refs #991\nfixes: #997\n#5 は無関係。Refs #979',
		),
		[979, 989, 991, 997],
	);
	assert.deepEqual(linkedIssues('prefix #12'), []);
	assert.deepEqual(linkedIssues(null), []);
});

test('clipLog: 上限を超える行だけを切り、切った数を返す。色指定は除く', () => {
	const r = clipLog(
		`\u001b[32mok\u001b[39m\n${'a'.repeat(10)}\n${'b'.repeat(11)}`,
		10,
	);
	assert.equal(r.clipped, 1);
	const [first, second, third] = r.text.split('\n');
	assert.equal(first, 'ok');
	assert.equal(second, 'a'.repeat(10));
	assert.match(third, /^b{10} …\[11文字を10文字で切った\]$/);
});

test('resultLines: Playwright・node:test・Biome・astro check の結果の行を拾う', () => {
	const hit = [
		'2026-12-25T01:15:03Z Running 1646 tests using 4 workers, shard 1 of 2',
		'2026-12-25T01:24:26Z   1629 passed (9.5m)',
		'2026-12-25T01:24:26Z   2 failed',
		'2026-12-25T01:24:26Z   1 flaky',
		'2026-12-25T01:16:22Z - 0 errors',
		'2026-12-25T01:16:22Z ℹ fail 0',
		'2026-12-25T01:16:22Z # pass 3000',
		'2026-12-25T01:16:22Z ##[error]Process completed with exit code 1.',
	];
	assert.deepEqual(resultLines([...hit, 'build done', ''].join('\n')), hit);
});

test('headRows: CIが動いたheadだけを残し、取り込みのコミットと実行中を区別する', () => {
	const c = (sha: string, parents: number) => ({
		sha,
		parents: Array(parents).fill({}),
		commit: { message: `${sha} 題名\n\n本文` },
	});
	assert.deepEqual(
		headRows([c('a', 1), c('b', 1), c('m', 2)], {
			a: [{ name: 'e2e', status: 'completed', conclusion: 'failure' }],
			b: [],
			m: [{ name: 'e2e', status: 'in_progress', conclusion: null }],
		}),
		[
			{ sha: 'a', merge: false, subject: 'a 題名', checks: ['e2e: failure'] },
			{
				sha: 'm',
				merge: true,
				subject: 'm 題名',
				checks: ['e2e: in_progress'],
			},
		],
	);
});

test('renderIndex: 作れなかった項目を「欠けているもの」に理由つきで載せる', () => {
	const md = renderIndex({
		number: 7,
		head: 'h',
		base: 'b',
		items: [
			{ path: 'diff/full.diff', note: '差分' },
			{ path: 'ci/e2e.log', error: '404' },
		],
	});
	const [ok, missing] = md.split('## 欠けているもの');
	assert.match(ok, /`diff\/full\.diff`: 差分/);
	assert.doesNotMatch(ok, /e2e\.log/);
	assert.match(missing, /`ci\/e2e\.log`: 404/);
});

test('headRows: 対象のheadは、checkが0件でも残す', () => {
	const c = { sha: 'h', parents: [{}], commit: { message: '題名' } };
	assert.deepEqual(headRows([c], { h: [] }, 'h'), [
		{ sha: 'h', merge: false, subject: '題名', checks: [] },
	]);
});

test('missingChecks: 一覧にない必須checkだけを返す', () => {
	const required = ['lint', 'e2e'];
	assert.deepEqual(missingChecks([], required), required);
	assert.deepEqual(
		missingChecks([{ name: 'lint' }, { name: 'e2e (shard 1/4)' }], required),
		['e2e'],
	);
});

test('isFullSha: 40桁のSHAだけを受け付ける', () => {
	assert.equal(isFullSha('a'.repeat(40)), true);
	for (const v of [
		'a'.repeat(39),
		`${'a'.repeat(40)}\n`,
		'--output=/tmp/x',
		'HEAD',
	])
		assert.equal(isFullSha(v), false, v);
});

test('--prev にgitのオプションを渡すと、何も作らず終了コード2になる', () => {
	const dir = mkdtempSync(join(tmpdir(), 'review-package-'));
	try {
		const r = spawnSync(
			process.execPath,
			[
				'scripts/review-package.mjs',
				'7',
				'--out',
				join(dir, 'out'),
				`--prev=--output=${join(dir, 'leak')}`,
			],
			{ encoding: 'utf8' },
		);
		assert.equal(r.status, 2);
		assert.match(r.stderr, /40桁/);
		assert.equal(existsSync(join(dir, 'out')), false);
		assert.equal(existsSync(join(dir, 'leak')), false);
	} finally {
		rmSync(dir, { recursive: true });
	}
});

const HEAD = 'a'.repeat(40);
const MAIN = 'b'.repeat(40);
const job = (name: string, over = {}) => ({
	id: 5,
	name,
	status: 'completed',
	conclusion: 'success',
	app: { slug: 'github-actions' },
	...over,
});

// GitHubとgitを差し替えて、資料の組み立て全体を動かす。
async function build(headChecks: unknown[], opts: { logs?: string[] } = {}) {
	const dir = mkdtempSync(join(tmpdir(), 'review-package-'));
	const out = join(dir, 'out');
	const gitCalls: string[][] = [];
	try {
		const items = await buildPackage({
			number: 7,
			out,
			repo: 'o/r',
			...opts,
			gh: {
				get: async (path: string) => {
					if (path.endsWith('/pulls/7'))
						return { title: 'PR題名', body: 'Closes #3', head: { sha: HEAD } };
					if (path.endsWith('/issues/3'))
						return { title: 'Issue題名', state: 'open', body: 'AC' };
					if (path.includes('/check-runs')) return { check_runs: headChecks };
					if (path.includes('/pulls/7/reviews'))
						return [
							{
								id: 1,
								user: { login: 'u' },
								state: 'CHANGES_REQUESTED',
								body: '直してください',
							},
						];
					// headが含まれないコミット一覧（上限を超えたPR）
					if (path.includes('/pulls/7/commits')) return [];
					if (path.includes('/issues/3/comments')) throw new Error('HTTP 502');
					return [];
				},
				text: async () => 'x\n  12 passed (1.0m)\n',
			},
			git: (...args: string[]) => {
				gitCalls.push(args);
				if (args[0] === 'rev-parse') return `${MAIN}\n`;
				if (args[0] === 'merge-base') return `${MAIN}\n`;
				return args.join(' ');
			},
		});
		const read = (p: string) => readFileSync(join(out, p), 'utf8');
		return {
			gitCalls,
			missing: items.filter((i) => i.error).map((i) => i.path),
			index: read('INDEX.md'),
			reviews: read('github/pr-reviews.json'),
			summary: existsSync(join(out, 'ci/e2e.summary.txt'))
				? read('ci/e2e.summary.txt')
				: null,
		};
	} finally {
		rmSync(dir, { recursive: true });
	}
}

test('buildPackage: CIが1件も始まっていなければ、必須checkを欠けとして一覧に出す', async () => {
	const r = await build([]);
	assert.deepEqual(r.missing, [
		'github/issue-3-comments.json',
		'ci/lint.log',
		'ci/e2e.log',
		'local/',
	]);
	assert.match(r.index.split('## 欠けているもの')[1], /ci\/e2e\.log.*まだない/);
});

test('buildPackage: 完了したCIのログ・PRレビュー・取得できない項目を正しく分ける', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'review-log-'));
	const log = join(dir, 'unit.txt');
	writeFileSync(log, 'exit=0');
	try {
		const r = await build(
			[job('e2e'), job('lint', { status: 'in_progress', conclusion: null })],
			{ logs: [log] },
		);
		assert.deepEqual(r.missing, [
			'github/issue-3-comments.json',
			'ci/lint.log',
		]);
		assert.equal(r.summary, 'conclusion: success\n  12 passed (1.0m)\n');
		assert.match(r.reviews, /CHANGES_REQUESTED/);
		assert.match(r.reviews, /直してください/);
	} finally {
		rmSync(dir, { recursive: true });
	}
});

test('buildPackage: 差分の起点は origin/main ではなく、取得したmainから求める', async () => {
	const { gitCalls } = await build([]);
	const names = gitCalls.map((a) => a.join(' '));
	const at = (s: string) => names.indexOf(s);
	assert.ok(at('fetch --quiet origin main') >= 0);
	assert.equal(at('rev-parse FETCH_HEAD'), at('fetch --quiet origin main') + 1);
	assert.ok(at(`merge-base ${MAIN} ${HEAD}`) > 0);
	assert.ok(!names.some((n) => n.includes('origin/main')));
});
