import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// Issue #1089 の小さな不具合の回帰テスト（ページをまたぐもの）

test.describe('幅 320px で横にはみ出さない（WCAG 1.4.10。#1089）', () => {
	for (const slug of ['regex-tester', 'cipher']) {
		test(`/${slug}/`, async ({ page, createToolPage }) => {
			await page.setViewportSize({ width: 320, height: 800 });
			await createToolPage(slug).goto();
			await expect
				.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
				.toBeLessThanOrEqual(320);
		});
	}
});

// 表示中の見出しを、文書の順に集める。
// ボタンなどの中に置いた見出しは、読み上げでは見出しとして扱われない（中身が文字だけになる役割）ので、別に数える
const collectHeadings = (page: Page) =>
	page.evaluate(() => {
		const flattened =
			'button,[role="button"],[role="tab"],[role="option"],[role="checkbox"],[role="radio"],[role="switch"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="img"]';
		return [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')]
			.filter((h) => h.getClientRects().length > 0)
			.map((h) => ({
				level: Number(h.tagName.slice(1)),
				text: (h.textContent ?? '').trim().slice(0, 20),
				flattened: h.closest(flattened) !== null,
			}));
	});

type HeadingCase = {
	place: string;
	path: string;
	// 見出しが後から出る状態まで進める（ファイルの読み込み、タブの切り替えなど）
	ready?: (page: Page) => Promise<void>;
	// その状態で出ているはずの見出し。出る前に測って通ることがないように、先に待つ
	headings: { name: string | RegExp; level: number }[];
};

const openCoffeeTab = async (page: Page, name: string) => {
	const tab = page.getByRole('tab', { name, exact: true });
	await tab.click();
	await expect(tab).toHaveAttribute('aria-selected', 'true');
};

const HEADING_CASES: HeadingCase[] = [
	{
		place: 'シーザー暗号',
		path: '/cipher/',
		headings: [
			{ name: 'ブルートフォース（全パターン表示）', level: 2 },
			{ name: '対応表', level: 2 },
			{ name: 'このアルゴリズムについて', level: 2 },
		],
	},
	{
		place: 'ひらがなのシーザー暗号',
		path: '/cipher/caesar-hiragana/',
		headings: [
			{ name: 'ブルートフォース（全パターン表示）', level: 2 },
			{ name: '対応表', level: 2 },
			{ name: 'このアルゴリズムについて', level: 2 },
		],
	},
	{
		place: 'モールス信号',
		path: '/cipher/morse/',
		headings: [
			{ name: '対応表', level: 2 },
			{ name: 'このアルゴリズムについて', level: 2 },
		],
	},
	{
		place: 'ファイルを選ぶ前',
		path: '/csv-fixer/',
		headings: [{ name: /CSVファイルをドラッグ/, level: 2 }],
	},
	{
		place: 'ファイルを読み込んだ後',
		path: '/csv-fixer/',
		ready: (page) =>
			page
				.locator('input[type="file"]')
				.setInputFiles(
					path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'shift_jis.csv'),
				),
		headings: [
			{ name: 'ファイルの確認', level: 2 },
			{ name: '出力とダウンロード', level: 2 },
		],
	},
	{
		// 「マッチ詳細」は、Worker の結果が返ってから出る
		place: 'マッチ詳細が出た後',
		path: '/regex-tester/',
		headings: [{ name: /マッチ詳細/, level: 2 }],
	},
	{
		place: 'オフラインの案内',
		path: '/offline/',
		headings: [{ name: 'オフライン時の動作について', level: 2 }],
	},
	{
		place: '抽出のタブ',
		path: '/drip-coffee-guide/',
		ready: (page) =>
			page
				.getByRole('list', { name: 'レシピ一覧' })
				.getByRole('button', { name: /Hoffmann/ })
				.click(),
		// 選択中のレシピ名
		headings: [{ name: /Hoffmann/, level: 2 }],
	},
	{
		place: '履歴のタブ',
		path: '/drip-coffee-guide/',
		ready: (page) => openCoffeeTab(page, '履歴'),
		headings: [],
	},
	{
		place: 'レシピのタブ',
		path: '/drip-coffee-guide/',
		ready: (page) => openCoffeeTab(page, 'レシピ'),
		headings: [
			{ name: 'プリセット', level: 2 },
			{ name: /Hoffmann/, level: 3 },
			{ name: 'マイレシピ', level: 2 },
		],
	},
	{
		place: '設定のタブ',
		path: '/drip-coffee-guide/',
		ready: (page) => openCoffeeTab(page, '設定'),
		headings: [
			{ name: 'バックアップ', level: 2 },
			{ name: '効果音', level: 2 },
		],
	},
];

test.describe('見出しの段が飛ばない（#1089）', () => {
	for (const { place, path: pagePath, ready, headings } of HEADING_CASES) {
		test(`${pagePath} ${place}`, async ({ page }) => {
			await page.goto(pagePath);
			await expect(page.locator('h1')).toHaveCount(1);
			await expect(page.locator('h1')).toBeVisible();
			await ready?.(page);
			for (const { name, level } of headings) {
				await expect(
					page.getByRole('heading', { name, level }).first(),
				).toBeVisible();
			}
			const levels = await collectHeadings(page);
			// PC の幅では、h1 より前にサイドメニューの見出しがある。本文は h1 から後ろを見る
			const start = levels.findIndex((h) => h.level === 1);
			expect(start).toBeGreaterThanOrEqual(0);
			const body = levels.slice(start);
			expect(body.length).toBeGreaterThan(1);
			// ボタンなどの中の見出しは、読み上げでは見出しにならない。段を合わせたように見えるだけなので、置かない
			expect(
				body.filter((h) => h.flattened),
				'ボタンなどの中に見出しがある',
			).toEqual([]);
			const skipped = body.filter(
				(h, i) => i > 0 && h.level > body[i - 1].level + 1,
			);
			expect(skipped, `段が飛んでいる: ${JSON.stringify(skipped)}`).toEqual([]);
		});
	}
});

test('/cron-checker/: 6フィールドの「* * * * * *」は、解説も「毎秒実行」になる（#1089）', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('cron-checker').goto();
	await page.getByLabel('cron式', { exact: true }).fill('* * * * * *');
	await expect(page.getByTestId('cron-description')).toContainText('毎秒実行');
	await expect(page.getByTestId('cron-description')).not.toContainText(
		'毎分実行',
	);
});

// 入力欄（textarea）は末尾の改行のあとに空の行を描くが、色付けを重ねる div は描かない。
// 重ね書きが1行低いと、末尾までスクロールしたときに色の帯が1行ずれる。
// 行の高さが入力欄と違っても、行が増えるほどずれる（/regex-tester/ は、狭い幅で入力欄だけ 21px だった）
test.describe('色付けの重ね書きが、改行で終わる文章でも入力欄からずれない（#1089）', () => {
	for (const target of [
		{
			slug: 'masking',
			textarea: '#masking-input-textarea',
			overlay: '#mask-highlight-overlay',
			// 行番号はない（重ね書きと同じものを見る）
			gutter: '#mask-highlight-overlay',
			line: 'taro@example.com 090-1234-5678',
		},
		{
			slug: 'regex-tester',
			textarea: '#regex-test-string-textarea',
			overlay: '#highlight-overlay',
			gutter: '#regex-line-numbers',
			line: '郵便番号: 100-0001',
		},
	]) {
		test(`/${target.slug}/`, async ({ page, createToolPage }) => {
			await createToolPage(target.slug).goto();
			const body = Array.from(
				{ length: 40 },
				(_, i) => `${i + 1}: ${target.line}`,
			).join('\n');

			// 改行なし（比較の基準）、改行1つ、改行2つ
			for (const tail of ['', '\n', '\n\n']) {
				await page.locator(target.textarea).fill(body + tail);
				// 末尾までスクロールし、同じ読み取りの中で、入力欄と重ね書きの位置を比べる。
				// 重ね書きは入力より後に描かれることがあるので、中身がそろうまで待つ
				await expect
					.poll(() =>
						page.evaluate(
							([textareaSelector, overlaySelector, gutterSelector]) => {
								const textarea = document.querySelector(
									textareaSelector,
								) as HTMLTextAreaElement;
								const overlay = document.querySelector(
									overlaySelector,
								) as HTMLElement;
								const gutter = document.querySelector(
									gutterSelector,
								) as HTMLElement;
								textarea.scrollTop = textarea.scrollHeight;
								textarea.dispatchEvent(new Event('scroll'));
								return {
									drawn: overlay.textContent === textarea.value,
									scrolled: textarea.scrollTop > 0,
									gap: Math.round(textarea.scrollTop - overlay.scrollTop),
									// 行番号も、入力欄と同じ位置までスクロールできる
									gutterGap: Math.round(textarea.scrollTop - gutter.scrollTop),
								};
							},
							[target.textarea, target.overlay, target.gutter],
						),
					)
					.toEqual({ drawn: true, scrolled: true, gap: 0, gutterGap: 0 });
			}
		});
	}
});
