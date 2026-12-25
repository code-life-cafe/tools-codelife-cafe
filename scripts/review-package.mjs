#!/usr/bin/env node
// 独立レビューに渡す資料を1コマンドで作る（Issue #1014）。GitHubへの書き込みはしない。
// 使い方: node scripts/review-package.mjs <PR番号> --out <新しいディレクトリ>
//   [--issue N]...   PR本文の Closes / Refs 以外に含めるIssue
//   [--prev <SHA>]   前のroundで見たhead（そこからの差分を加える）
//   [--log <file>]... ローカル検証の生の出力（終了コードを含めておく）
// 片付け: git worktree remove --force <out>/head && rm -r <out>
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createGhClient, getAll } from './lib/gh-client.mjs';
import { REQUIRED_CHECKS } from './lib/pr-gate.mjs';
import {
	BASE_RULE_FILES,
	clipLog,
	headRows,
	isFullSha,
	linkedIssues,
	missingChecks,
	renderIndex,
	resultLines,
} from './lib/review-package.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const runGit = (...args) =>
	execFileSync('git', args, {
		cwd: ROOT,
		encoding: 'utf8',
		maxBuffer: 512 * 1024 * 1024,
		stdio: ['ignore', 'pipe', 'pipe'],
	});

/**
 * 資料一式を out に作り、項目の一覧（作れなかったものは error つき）を返す。
 * @param {{ number: number, out: string, repo: string, prev?: string, issues?: number[], logs?: string[], gh: any, git?: (...args: string[]) => string }} opts
 */
export async function buildPackage({
	number,
	out,
	repo,
	prev,
	issues = [],
	logs = [],
	gh,
	git = runGit,
}) {
	const api = `/repos/${repo}`;
	/** @type {{ path: string, note?: string, error?: string }[]} */
	const items = [];

	/** 1件ずつ作り、失敗したら欠けた項目として一覧に残す（黙って抜かない） */
	async function add(path, note, make) {
		try {
			const content = await make();
			const file = join(out, path);
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(
				file,
				typeof content === 'string'
					? content
					: JSON.stringify(content, null, 2),
			);
			items.push({ path, note });
			return content;
		} catch (e) {
			const error = (e.stderr || e.message || String(e)).toString().trim();
			items.push({ path, error: error.slice(0, 300) });
			return null;
		}
	}

	const pull = await gh.get(`${api}/pulls/${number}`);
	const head = pull.head.sha;
	// cloneの設定によっては origin/main が更新されないため、取得した結果（FETCH_HEAD）を使う。
	git('fetch', '--quiet', 'origin', 'main');
	const main = git('rev-parse', 'FETCH_HEAD').trim();
	git('fetch', '--quiet', 'origin', `pull/${number}/head`);
	const base = git('merge-base', main, head).trim();
	mkdirSync(out, { recursive: true });

	for (const f of BASE_RULE_FILES)
		await add(`base-rules/${f}`, '判定基準（base版）', () =>
			git('show', `${base}:${f}`),
		);
	await add('diff/full.diff', 'baseからheadまで', () =>
		git('diff', base, head),
	);
	await add('diff/files.txt', '変更ファイルと行数', () =>
		git('diff', '--stat=200', base, head),
	);
	if (prev) {
		await add('diff/since-prev.diff', `前回のhead ${prev} から`, () =>
			git('diff', prev, head),
		);
		await add('diff/since-prev-commits.txt', '前回のheadからのコミット', () =>
			git('log', '--format=%H %P%n  %s', `${prev}..${head}`),
		);
	}
	try {
		git('worktree', 'add', '--quiet', '--detach', join(out, 'head'), head);
		items.push({
			path: 'head/',
			note: 'headの作業ツリー（周辺のコードを読む用）',
		});
	} catch (e) {
		items.push({ path: 'head/', error: String(e.stderr || e.message).trim() });
	}

	await add(
		'github/pr.md',
		'PRの題名と本文',
		() => `# ${pull.title}\n\n${pull.body ?? ''}\n`,
	);
	const comments = (path) => async () =>
		(await getAll(gh, path)).map((c) => ({
			id: c.id,
			user: c.user?.login,
			createdAt: c.created_at,
			updatedAt: c.updated_at,
			path: c.path,
			body: c.body,
		}));
	await add(
		'github/pr-comments.json',
		'PRのコメント',
		comments(`${api}/issues/${number}/comments`),
	);
	await add(
		'github/pr-review-comments.json',
		'コードへのコメント',
		comments(`${api}/pulls/${number}/comments`),
	);
	await add('github/pr-reviews.json', 'PRレビューの状態と本文', async () =>
		(await getAll(gh, `${api}/pulls/${number}/reviews`)).map((r) => ({
			id: r.id,
			user: r.user?.login,
			state: r.state,
			submittedAt: r.submitted_at,
			commit: r.commit_id,
			body: r.body,
		})),
	);
	const issueNumbers = new Set([...linkedIssues(pull.body), ...issues]);
	if (!issueNumbers.size)
		items.push({
			path: 'github/issue-*.md',
			error: '対応Issueが本文から見つからない（--issue で指定）',
		});
	for (const n of issueNumbers) {
		await add(`github/issue-${n}.md`, 'Issueの題名と本文', async () => {
			const i = await gh.get(`${api}/issues/${n}`);
			return `# ${i.title}（${i.state}）\n\n${i.body ?? ''}\n`;
		});
		await add(
			`github/issue-${n}-comments.json`,
			'Issueのコメント',
			comments(`${api}/issues/${n}/comments`),
		);
	}

	const checks = {};
	await add('ci/heads.json', 'これまでにCIが動いた全headの結果', async () => {
		const commits = await getAll(gh, `${api}/pulls/${number}/commits`);
		// コミットの一覧には上限があるため、対象のheadは一覧になくても取得する。
		await Promise.all(
			[...new Set([...commits.map((c) => c.sha), head])].map(async (sha) => {
				checks[sha] = await getAll(
					gh,
					`${api}/commits/${sha}/check-runs`,
					(d) => d.check_runs,
				);
			}),
		);
		return headRows(commits, checks, head);
	});
	for (const name of missingChecks(checks[head] ?? [], REQUIRED_CHECKS))
		items.push({
			path: `ci/${name}.log`,
			error: '対象headのcheckがまだない（未起動か、取得できていない）',
		});
	for (const job of checks[head] ?? []) {
		if (job.app?.slug !== 'github-actions') continue;
		const name = job.name.replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '');
		if (job.status !== 'completed') {
			items.push({ path: `ci/${name}.log`, error: `CIが${job.status}` });
			continue;
		}
		let note = '';
		const log = await add(`ci/${name}.log`, 'CIのログ', async () => {
			const c = clipLog(await gh.text(`${api}/actions/jobs/${job.id}/logs`));
			note = `CIのログ（${job.conclusion}。${c.clipped}行を切った）`;
			return c.text;
		});
		if (log === null) continue;
		items.at(-1).note = note;
		await add(`ci/${name}.summary.txt`, '上のログの結果の行だけ', () =>
			[`conclusion: ${job.conclusion}`, ...resultLines(log), ''].join('\n'),
		);
	}

	for (const [i, f] of logs.entries()) {
		const path = `local/${i + 1}-${basename(f)}`;
		try {
			mkdirSync(join(out, 'local'), { recursive: true });
			copyFileSync(f, join(out, path));
			items.push({ path, note: '実装者のローカル検証の出力' });
		} catch (e) {
			items.push({ path, error: e.message });
		}
	}
	if (!logs.length)
		items.push({
			path: 'local/',
			error: 'ローカル検証の出力が渡されていない（--log）',
		});

	writeFileSync(
		join(out, 'INDEX.md'),
		renderIndex({ number, head, base, items }),
	);
	return items;
}

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			repo: { type: 'string', default: 'code-life-cafe/tools-codelife-cafe' },
			out: { type: 'string' },
			issue: { type: 'string', multiple: true, default: [] },
			prev: { type: 'string' },
			log: { type: 'string', multiple: true, default: [] },
		},
	});
	const number = Number(positionals[0]);
	const issues = values.issue.map(Number);
	const isId = (n) => Number.isInteger(n) && n > 0;
	if (!isId(number) || !values.out || !issues.every(isId)) {
		console.error(
			'usage: node scripts/review-package.mjs <PR番号> --out <dir> [--issue N]... [--prev SHA] [--log file]...',
		);
		process.exit(2);
	}
	if (values.prev !== undefined && !isFullSha(values.prev)) {
		console.error('--prev は40桁のSHAで指定してください');
		process.exit(2);
	}
	const out = resolve(values.out);
	if (existsSync(out)) {
		console.error(
			`${out} はすでにあります。新しいディレクトリを指定してください`,
		);
		process.exit(2);
	}
	const items = await buildPackage({
		number,
		out,
		repo: values.repo,
		prev: values.prev,
		issues,
		logs: values.log,
		gh: createGhClient({ totalMs: 600_000 }),
	});
	const missing = items.filter((i) => i.error);
	console.log(`${join(out, 'INDEX.md')}（${items.length - missing.length}件）`);
	for (const m of missing) console.log(`欠け: ${m.path}: ${m.error}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
