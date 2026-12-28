import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pagesHeadersForPath } from '../helpers/pages-headers.ts';

// 共通CSPの補強（Issue #726）。default-src では既定値が決まらない指示子を明示し、
// 万一HTML注入が起きたときの <base> 差し替え・外部へのフォーム送信・プラグイン埋め込み・
// 他サイトからのフレーム表示を塞ぐ。
const headers = readFileSync('public/_headers', 'utf8');
const REQUIRED = [
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
	"frame-ancestors 'self'",
];

function directives(policy: string): string[] {
	return policy.split(';').map((d) => d.trim());
}

test('共通CSPは object-src / base-uri / form-action / frame-ancestors を制限する', () => {
	for (const path of ['/', '/json-formatter/', '/bg-remove/', '/upscale/']) {
		const csp = pagesHeadersForPath(headers, path).get(
			'Content-Security-Policy',
		);
		assert.ok(csp, `${path} にCSPがない`);
		for (const directive of REQUIRED) {
			assert.ok(directives(csp).includes(directive), `${path}: ${directive}`);
		}
	}
});

test('共通CSPの許可は使っている配信元・計測だけ（#751 で jsDelivr・Google Fonts、#1068 で画像の https: を外した）', () => {
	const csp = pagesHeadersForPath(headers, '/').get('Content-Security-Policy');
	assert.equal(
		csp,
		"default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob: https://models.tools.codelife.cafe https://huggingface.co https://*.huggingface.co https://*.hf.co https://*.xethub.hf.co https://cloudflareinsights.com; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
	);
});

test('専用CSPのページでも補強した制限が外れない', () => {
	// /transcribe は共通CSPに専用CSPが連結される（両方が適用される）。
	const transcribe =
		pagesHeadersForPath(headers, '/transcribe').get(
			'Content-Security-Policy',
		) ?? '';
	for (const directive of REQUIRED) {
		assert.ok(transcribe.includes(directive), `/transcribe: ${directive}`);
	}
	// /mermaid は共通CSPを解除して専用CSPだけを設定する。専用側が同じ制限を持つ。
	const mermaid =
		pagesHeadersForPath(headers, '/mermaid').get('Content-Security-Policy') ??
		'';
	for (const directive of REQUIRED) {
		assert.ok(
			directives(mermaid).includes(directive),
			`/mermaid: ${directive}`,
		);
	}
});

test('どのページのCSPも jsDelivr・Google Fonts を許可しない（#751）', () => {
	for (const path of [
		'/',
		'/upscale/',
		'/bg-remove/',
		'/transcribe',
		'/mermaid',
	]) {
		const csp =
			pagesHeadersForPath(headers, path).get('Content-Security-Policy') ?? '';
		assert.ok(csp, `${path} にCSPがない`);
		for (const host of [
			'cdn.jsdelivr.net',
			'fonts.googleapis.com',
			'fonts.gstatic.com',
		]) {
			assert.ok(!csp.includes(host), `${path}: ${host}`);
		}
	}
});

// Issue #1068: 外部の画像を読み込む機能はない。画像の読み込みを、外部へ送る経路として残さない。
test('どのページのCSPも、外部の画像の読み込みを許可しない（#1068）', () => {
	for (const path of [
		'/',
		'/json-formatter/',
		'/markdown/',
		'/qr-reader/',
		'/bg-remove/',
		'/upscale/',
		'/transcribe',
		'/transcribe/',
		'/mermaid',
		'/mermaid/',
	]) {
		const all =
			pagesHeadersForPath(headers, path).get('Content-Security-Policy') ?? '';
		assert.ok(all, `${path} にCSPがない`);
		const imgSrc = directives(all).filter((d) => d.startsWith('img-src'));
		assert.ok(imgSrc.length > 0, `${path} に img-src がない`);
		for (const directive of imgSrc) {
			assert.equal(directive, "img-src 'self' data: blob:", path);
		}
	}
});

// Issue #1068: 最初の1回を平文で受けないよう、ブラウザに HTTPS だけで接続させる。
// このホスト名だけに効かせ、ほかのサブドメインに影響させない。
test('どのページにも HSTS が付き、includeSubDomains・preload は付けない（#1068）', () => {
	for (const path of [
		'/',
		'/json-formatter/',
		'/transcribe',
		'/transcribe/',
		'/mermaid',
		'/mermaid/',
		'/video-compress',
		'/video-compress/',
		'/models/transcribe/x',
		'/sw.js',
		'/no-such-page',
	]) {
		assert.equal(
			pagesHeadersForPath(headers, path).get('Strict-Transport-Security'),
			'max-age=31536000',
			path,
		);
	}
});
