// 実行方法: npm run test:unit（Node 22 の型ストリッピングで .ts を直接実行）
// 単体実行: node --test tests/unit/toggle-contrast.test.ts
//
// #874: 共通の Toggle / ToggleGroupItem で、選択中（data-[state=on]）と outline の
// ホバー時の文字と背景のコントラストが、ライト・ダークとも WCAG AA の 4.5:1 以上に
// なることを、toggle.tsx のクラスと global.css のトークン値から検証する。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { hexToRgb, type Rgb } from '../../src/lib/tools/color.ts';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const read = (rel: string) =>
	fs.readFileSync(path.join(repoRoot, rel), 'utf-8');
const globalCss = read('src/styles/global.css');
const toggleSrc = read('src/components/ui/toggle.tsx');

function requireHex(hex: string): Rgb {
	const rgb = hexToRgb(hex);
	assert.ok(rgb, `hex color must parse: ${hex}`);
	return rgb as Rgb;
}

function cssVar(block: ':root' | '.dark', name: string): Rgb {
	const blockMatch = globalCss.match(
		new RegExp(`${block.replace('.', '\\.')}\\s*\\{([^}]*)\\}`),
	);
	assert.ok(blockMatch, `CSS block ${block} must exist`);
	const m = blockMatch[1].match(
		new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})\\b`),
	);
	assert.ok(m, `--${name} must be defined in ${block}`);
	return requireHex(m[1]);
}

function luminance(rgb: Rgb): number {
	const ch = (c: number) => {
		const v = c / 255;
		return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * ch(rgb.r) + 0.7152 * ch(rgb.g) + 0.0722 * ch(rgb.b);
}

function contrast(a: Rgb, b: Rgb): number {
	const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (l1 + 0.05) / (l2 + 0.05);
}

/** クラス群から、テーマに合う `<prefix>bg-*` / `<prefix>text-*` を色へ解決する（ダークは dark: 付きを優先） */
function resolve(
	tokens: string[],
	prefix: string,
	kind: 'bg' | 'text',
	theme: ':root' | '.dark',
): Rgb {
	const pick = (p: string) => tokens.find((t) => t.startsWith(`${p}${kind}-`));
	const token =
		(theme === '.dark' ? pick(`dark:${prefix}`) : undefined) ?? pick(prefix);
	assert.ok(token, `${theme} の ${prefix}${kind}-* が toggle.tsx にない`);
	const value = token.slice(
		token.indexOf(`${prefix}${kind}-`) + `${prefix}${kind}-`.length,
	);
	const arbitrary = value.match(/^\[(#[0-9A-Fa-f]{6})\]$/);
	return arbitrary ? requireHex(arbitrary[1]) : cssVar(theme, value);
}

const baseTokens = (toggleSrc.match(/cva\(\s*"([^"]*)"/)?.[1] ?? '').split(
	/\s+/,
);
const outlineTokens = (
	toggleSrc.match(/outline:\s*'([^']*)'/)?.[1] ?? ''
).split(/\s+/);

const CASES = [
	{
		label: '選択中（data-[state=on]）',
		tokens: baseTokens,
		prefix: 'data-[state=on]:',
	},
	{ label: 'outline のホバー', tokens: outlineTokens, prefix: 'hover:' },
];

for (const theme of [':root', '.dark'] as const) {
	for (const { label, tokens, prefix } of CASES) {
		test(`${theme === ':root' ? 'ライト' : 'ダーク'}: ${label}の文字と背景が4.5:1以上（#874）`, () => {
			assert.ok(tokens.length > 1, 'toggle.tsx のクラスを読み取れること');
			const ratio = contrast(
				resolve(tokens, prefix, 'text', theme),
				resolve(tokens, prefix, 'bg', theme),
			);
			assert.ok(ratio >= 4.5, `${ratio.toFixed(2)}:1`);
		});
	}
}
