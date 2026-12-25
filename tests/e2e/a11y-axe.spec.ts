import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// #748: 公開ページを読み込み直後の状態で axe（WCAG 2.x の A / AA）点検する。
// 対象はビルド成果物のサイトマップから取るため、ページを追加すると自動で点検対象になる。
// 既知の違反を除外する場合は、ページ・ルール・理由・Issue番号を EXCLUSIONS に書く（理由必須）。
const sitemap = readFileSync('dist/sitemap-0.xml', 'utf8');
const pages = [
	...sitemap.matchAll(/<loc>https?:\/\/[^/]+(\/[^<]*)<\/loc>/g),
].map((m) => m[1]);

// スマホ幅で表示が変わる代表ページ（ヘッダーの省略表示、ツール本体の縦並び）
const MOBILE_PAGES = ['/', '/char-count/', '/phone-formatter/', '/unix-time/'];

// 読み込み直後に一時的な表示（描画中の点滅など）が出るページは、通常の表示になるまで待つ
const READY: Record<string, (page: Page) => Promise<void>> = {
	'/mermaid/': async (page) => {
		// 描き始める前にも「描画中...」は出ていない。図が出てから点検する
		await expect(page.locator('svg[id^="mermaid-render-"]')).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.getByText('描画中...')).toHaveCount(0);
	},
};

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const EXCLUSIONS: {
	page: string;
	rule: string;
	reason: string;
	issue: string;
}[] = [];

/** 表示が落ち着くのを待って axe を実行し、違反を返す */
async function findViolations(page: Page) {
	// 読み込み後に自動で動く処理（ダミーデータの生成など）は、点検の途中で終わることがある。
	// 有効に変わる途中のボタンを薄い色で測らないよう、遷移をなくしてすぐ変わるようにする（#981）
	await page.addStyleTag({
		content: '*, *::before, *::after { transition: none !important; }',
	});
	// 表示直後のフェードイン・色の遷移の途中だと、コントラストを中間色で誤判定する。
	// 終わりのあるアニメーション（無限ループの点滅・回転は除く）が終わるまで待つ。
	await page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getTiming().iterations !== Infinity)
				.map((a) => a.finished.catch(() => undefined)),
		),
	);
	const { violations } = await new AxeBuilder({ page })
		.withTags(TAGS)
		.analyze();
	return violations.map((v) => ({
		rule: v.id,
		impact: v.impact,
		help: v.help,
		helpUrl: v.helpUrl,
		count: v.nodes.length,
		targets: v.nodes.slice(0, 5).map((n) => ({
			target: n.target.join(' '),
			html: n.html.slice(0, 200),
			fix: n.failureSummary,
		})),
	}));
}

async function expectNoViolations(page: Page, path: string) {
	await page.goto(path);
	await READY[path]?.(page);
	const summary = (await findViolations(page)).filter(
		(v) => !EXCLUSIONS.some((e) => e.page === path && e.rule === v.rule),
	);
	expect(
		summary,
		`${path} の axe 違反:\n${JSON.stringify(summary, null, 2)}`,
	).toEqual([]);
}

test.describe('axe アクセシビリティ点検', () => {
	test('サイトマップから点検対象のページを取得できる', () => {
		expect(pages.length).toBeGreaterThan(50);
		expect(pages).toContain('/');
		for (const path of MOBILE_PAGES) expect(pages).toContain(path);
		for (const e of EXCLUSIONS) {
			expect(pages).toContain(e.page);
			expect(e.reason.length).toBeGreaterThan(0);
			expect(e.issue).toMatch(/^#\d+$/);
		}
	});

	test('違反があれば検出して失敗の内容を出す（点検の動作確認）', async ({
		page,
	}) => {
		await page.goto('/about/');
		await page.evaluate(() => {
			const input = document.createElement('input');
			input.type = 'text';
			input.id = 'axe-self-check';
			document.querySelector('main')?.append(input);
		});
		const { violations } = await new AxeBuilder({ page })
			.withTags(TAGS)
			.analyze();
		const label = violations.find((v) => v.id === 'label');
		expect(label?.nodes.map((n) => n.target.join(' '))).toEqual([
			'#axe-self-check',
		]);
		expect(label?.helpUrl).toMatch(/^https:\/\/dequeuniversity\.com\//);
	});

	test('点検の途中で有効になったボタンを、薄いままのボタンと区別する（点検の動作確認、#981）', async ({
		page,
	}) => {
		await page.goto('/about/');
		await page.evaluate(() => {
			const add = (id: string, className: string) => {
				const button = document.createElement('button');
				button.id = id;
				button.textContent = 'コピー';
				button.className = className;
				document.querySelector('main')?.append(button);
				return button;
			};
			add('always-dim', 'opacity-50');
			// 共通のボタンと同じく、無効の間は薄く、有効になると遷移しながら濃くなる
			const button = add('enabled-later', 'transition-all disabled:opacity-50');
			button.disabled = true;
			// axe がこのボタンのスタイルを読む時点で有効にする
			const { getComputedStyle } = window;
			window.getComputedStyle = (element, pseudo) => {
				if (element === button) button.disabled = false;
				return getComputedStyle.call(window, element, pseudo);
			};
		});
		const violations = await findViolations(page);
		await expect(page.locator('#enabled-later')).toBeEnabled();
		expect(
			violations.map((v) => [v.rule, v.targets.map((t) => t.target)]),
		).toEqual([['color-contrast', ['#always-dim']]]);
	});

	for (const path of pages) {
		test(`${path} に A/AA 違反がない`, async ({ page, isMobile }) => {
			test.skip(
				isMobile && !MOBILE_PAGES.includes(path),
				'スマホ幅は代表ページだけ点検する',
			);
			await expectNoViolations(page, path);
		});
	}
});
