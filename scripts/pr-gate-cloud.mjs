#!/usr/bin/env node
// PR進行照合をクラウドのスレッドから動かす入口（読み取り専用、Issue #1014）。
// 判定は scripts/pr-gate-status.mjs の collect と scripts/lib/pr-gate.mjs の evaluate をそのまま使い、
// 取得だけを `gh api` のGETに置き換える。Mergeの許可ではない。
// 使い方: node scripts/pr-gate-cloud.mjs <PR番号> [--repo owner/name] [--issue <番号>] [--allow-local-gate]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createGhClient } from './lib/gh-client.mjs';
import { evaluate } from './lib/pr-gate.mjs';
import { collect } from './pr-gate-status.mjs';

// 判定に使うファイル。PRが自分の判定を書き換えて通らないよう、mainの版と同じことを確かめる（Issue #721）。
export const GATE_FILES = [
	'scripts/lib/pr-gate.mjs',
	'scripts/pr-gate-status.mjs',
	'scripts/lib/with-timeout.mjs',
	'scripts/lib/gh-client.mjs',
	'scripts/pr-gate-cloud.mjs',
];

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const git = (...args) =>
	execFileSync('git', args, {
		cwd: ROOT,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'ignore'],
	}).trim();

/** 手元の版がmainの版と違う（またはmainにない）ファイルを返す */
export function changedGateFiles(
	local = (f) => git('hash-object', f),
	main = (f) => git('rev-parse', `origin/main:${f}`),
) {
	return GATE_FILES.filter((f) => {
		try {
			return local(f) !== main(f);
		} catch {
			return true;
		}
	});
}

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			repo: { type: 'string' },
			issue: { type: 'string' },
			'allow-local-gate': { type: 'boolean' },
		},
	});
	const number = Number(positionals[0]);
	if (!Number.isInteger(number) || number < 1) {
		console.error(
			'usage: node scripts/pr-gate-cloud.mjs <PR番号> [--repo owner/name] [--issue N] [--allow-local-gate]',
		);
		process.exit(2);
	}
	const changed = changedGateFiles();
	if (changed.length && !values['allow-local-gate']) {
		console.error(
			`判定に使うファイルがorigin/mainと違います: ${changed.join(', ')}\n` +
				'`git fetch origin main` のあと、mainの作業ツリーから実行してください（動作確認だけなら --allow-local-gate）。',
		);
		process.exit(2);
	}
	const snapshot = await collect(createGhClient(), {
		repo: values.repo,
		number,
		issue: values.issue,
	});
	console.log(
		JSON.stringify(
			{
				number,
				...evaluate(snapshot),
				errors: snapshot.errors,
				...(changed.length ? { localGate: changed } : {}),
			},
			null,
			2,
		),
	);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
