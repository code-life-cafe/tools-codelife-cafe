import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import {
	BASE_RULE_FILES,
	clipLog,
	headRows,
	linkedIssues,
	renderIndex,
	resultLines,
} from '../../scripts/lib/review-package.mjs';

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
