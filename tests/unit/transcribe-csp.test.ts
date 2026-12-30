import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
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

// Worker には、ページではなく Worker のファイル自身の応答の CSP が効く。
test('推論 Worker のファイルにも専用CSPだけを配り、ほかの /_astro/ には広げない（ビルド後）', () => {
	const built = readFileSync('dist/_headers', 'utf8');
	const files = readdirSync('dist/_astro').map((name) => `/_astro/${name}`);
	const policyOf = (path: string) =>
		pagesHeadersForPath(built, path).get('Content-Security-Policy');
	const own = files.filter((path) => policyOf(path) !== policyOf('/'));
	assert.equal(own.length, 1, own.join(', '));
	assert.match(own[0], /^\/_astro\/transcribe-inference\.worker-.+\.js$/);
	assert.equal(policyOf(own[0]), policyOf('/transcribe/'));
	// ほかのヘッダー（長いキャッシュ・エッジに残さない指定・COEP など）は、同じ場所のファイルと変わらない
	const rest = (path: string) =>
		[...pagesHeadersForPath(built, path)].filter(
			([name]) => name !== 'content-security-policy',
		);
	assert.deepEqual(
		rest(own[0]),
		rest(files.find((path) => path !== own[0]) ?? ''),
	);
	// ページが実際に読み込む Worker が、この規則の当たるファイルであること
	const client = files.filter(
		(path) =>
			path.endsWith('.js') &&
			path !== own[0] &&
			readFileSync(`dist${path}`, 'utf8').includes(
				own[0].slice('/_astro/'.length),
			),
	);
	assert.ok(client.length > 0, 'Worker を読み込む JS がない');
});

// 推論 Worker の ONNX Runtime は、同一オリジンのローダーを blob から import し、WASM を実行する。
test('専用CSPは、推論に必要な読み込みと実行を許す', () => {
	const scripts = parse(TRANSCRIBE_CSP).get('script-src') ?? [];
	for (const value of ["'self'", 'blob:', "'wasm-unsafe-eval'"]) {
		assert.ok(scripts.includes(value), value);
	}
});

// Worker のファイルの応答は端末に最長1年残る。CSP だけを変えても、名前が同じなら届かない。
test('専用CSPを変えたら、推論 Worker のファイル名も変える', () => {
	const client = readFileSync('src/lib/transcribe/client.ts', 'utf8');
	assert.deepEqual(
		{
			worker: client.match(/workers\/([\w-]+)\.worker\.ts/)?.[1],
			csp: createHash('sha256')
				.update(TRANSCRIBE_CSP)
				.digest('hex')
				.slice(0, 12),
		},
		{ worker: 'transcribe-inference', csp: 'e0d6d6b64bc9' },
		'CSP を変えたら Worker のファイル名（_headers の規則も）を変え、この組を両方とも更新する',
	);
});
