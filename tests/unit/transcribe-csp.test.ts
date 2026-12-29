import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TRANSCRIBE_CSP } from '../../src/lib/transcribe/csp.ts';
import { pagesHeadersForPath } from '../helpers/pages-headers.ts';

// Issue #1145: /transcribe は共通CSPを解除し、専用CSPだけを配る。共通CSPが重なると、
// media-src のない共通側の default-src 'self' が blob の音声を止め、長さの事前確認が働かない。
const headers = readFileSync('public/_headers', 'utf8');
const cspFor = (path: string) =>
	pagesHeadersForPath(headers, path).get('Content-Security-Policy') ?? '';

const parse = (policy: string) =>
	new Map(
		policy.split(';').map((part): [string, string[]] => {
			const [name, ...values] = part.trim().split(/\s+/);
			return [name, values];
		}),
	);

/** 指示子が無いときに代わりに効くもの（CSP Level 3 の fallback list） */
const FALLBACK: Record<string, string[]> = {
	'script-src': ['default-src'],
	'style-src': ['default-src'],
	'img-src': ['default-src'],
	'media-src': ['default-src'],
	'font-src': ['default-src'],
	'connect-src': ['default-src'],
	'manifest-src': ['default-src'],
	'object-src': ['default-src'],
	'frame-src': ['child-src', 'default-src'],
	'worker-src': ['child-src', 'script-src', 'default-src'],
	'base-uri': [],
	'form-action': [],
	'frame-ancestors': [],
};

/** 下の緩さの比較で見ていない指示子。足されたら FALLBACK に加えて比べる */
const uncovered = (policy: Map<string, string[]>) =>
	[...policy.keys()].filter(
		(name) => name !== 'default-src' && !Object.hasOwn(FALLBACK, name),
	);

function effective(policy: Map<string, string[]>, name: string): string[] {
	const found = [name, ...FALLBACK[name]].find((d) => policy.has(d));
	assert.ok(found, `${name} を制限する指示子がない`);
	return (policy.get(found) ?? []).filter((value) => value !== "'none'");
}

test('/transcribe のヘッダーは、ページの meta と同じ専用CSP（＋frame-ancestors）だけ', () => {
	for (const path of [
		'/transcribe',
		'/transcribe/',
		'/transcribe/index.html',
	]) {
		// frame-ancestors は meta では働かないので、ヘッダーだけに付ける。
		assert.equal(
			cspFor(path),
			`${TRANSCRIBE_CSP}; frame-ancestors 'self'`,
			path,
		);
	}
});

test('/transcribe の専用CSPが共通CSPより緩いのは、blob の音声だけ', () => {
	const common = parse(cspFor('/'));
	const own = parse(cspFor('/transcribe/'));
	const looser = Object.keys(FALLBACK).flatMap((name) => {
		const allowed = effective(common, name);
		return effective(own, name)
			.filter((value) => !allowed.includes(value))
			.map((value) => `${name} ${value}`);
	});
	assert.deepEqual(looser, ['media-src blob:']);
});

test('共通CSPに、上の比較で見ていない指示子がない', () => {
	const common = cspFor('/');
	assert.deepEqual(uncovered(parse(common)), []);
	// 見張りが実際に働くこと: 一覧外の指示子が足されたら見つける
	assert.deepEqual(
		uncovered(
			parse(`${common}; script-src-attr 'none'; upgrade-insecure-requests`),
		),
		['script-src-attr', 'upgrade-insecure-requests'],
	);
});

test('/transcribe の接続先は同一オリジンだけ', () => {
	assert.deepEqual(parse(cspFor('/transcribe/')).get('connect-src'), [
		"'self'",
	]);
	assert.doesNotMatch(cspFor('/transcribe/'), /https?:/);
});
