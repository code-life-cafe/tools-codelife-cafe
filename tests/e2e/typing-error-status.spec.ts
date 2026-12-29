import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

/**
 * 入力中に出るエラーは、入力が止まってから1回だけ role="status" で伝える（#880 候補9）。
 * 時間は page.clock で進め、打鍵中（1秒未満の間隔）は読み上げ領域に入らないことも確かめる。
 */

type Case = {
	name: string;
	path: string;
	/** 読み上げる文 */
	message: string | RegExp;
	setup?: (page: Page) => Promise<void>;
	/** 続けて打ったときの2つの不正な入力と、直したあとの入力 */
	invalid: [string, string];
	valid: string;
	input: (page: Page) => ReturnType<Page['locator']>;
	/** 打鍵ごとに Worker で判定する */
	usesWorker?: boolean;
};

const firstTextbox = (page: Page) => page.getByRole('textbox').first();

const loadPdf = async (page: Page) => {
	await page
		.locator('input[type="file"]')
		.setInputFiles('tests/e2e/fixtures/sample-3pages.pdf');
};

const CASES: Case[] = [
	{
		name: 'JSON整形',
		path: 'json-formatter',
		// 位置は「（N行目 M文字目付近）」の形で、文の中に入る（#1135）
		message: /JSON構文エラー.*（1行目 \d+文字目付近）/,
		invalid: ['{"a":', '{"a":1'],
		valid: '{"a":1}',
		input: (page) => page.locator('#json-input-textarea'),
	},
	{
		name: '正規表現',
		usesWorker: true,
		path: 'regex-tester',
		message: /正規表現の構文が正しくありません/,
		invalid: ['(', '(a'],
		valid: '(a)',
		input: (page) => page.getByPlaceholder('\\d{3}-\\d{4}'),
	},
	{
		name: 'SQL整形',
		path: 'sql-formatter',
		message: /^SQLの構文エラー:\s+Parse error/,
		invalid: ["SELECT 'a", "SELECT 'ab"],
		valid: "SELECT 'ab'",
		input: (page) => page.getByPlaceholder(/SELECT \* FROM users/),
	},
	{
		name: '和暦',
		path: 'wareki-converter',
		message: '元号を認識できませんでした',
		setup: (page) => page.getByRole('switch', { name: /和暦から西暦/ }).click(),
		invalid: ['あ', 'ああ'],
		valid: '昭和45年',
		input: (page) => page.locator('#wareki-wareki-input'),
	},
	{
		name: 'ダミーデータ',
		path: 'dummy-data',
		message: '生成件数は 1〜1000 件の範囲で指定してください。',
		invalid: ['0', '00'],
		valid: '5',
		input: (page) => page.locator('#dummy-data-count'),
	},
	{
		name: 'URLエンコード',
		path: 'url-encoder',
		message: '不正なURLエスケープ形式です。デコードできません。',
		invalid: ['%', '%E'],
		valid: '%20',
		input: firstTextbox,
	},
	{
		name: 'Unicode変換',
		path: 'unicode-converter',
		message: 'デコードに失敗しました。',
		setup: (page) =>
			page.getByRole('switch', { name: '変換モード切替' }).click(),
		invalid: ['\\u{110000}', '\\u{110001}'],
		valid: '\\u65e5',
		input: firstTextbox,
	},
	{
		name: 'Base64',
		path: 'base64',
		message: 'デコードに失敗しました。',
		setup: (page) => page.locator('#base64-direction').click(),
		invalid: ['!', '!!'],
		valid: 'YQ==',
		input: (page) => page.locator('#base64-text-input'),
	},
	{
		name: 'PDF画像変換のページ指定',
		path: 'pdf-to-image',
		message: '変換するページを入力してください。',
		setup: loadPdf,
		invalid: ['', ' '],
		valid: '1',
		input: (page) => page.locator('#pdf-to-image-range'),
	},
	{
		name: 'PDFテキスト抽出のページ指定',
		path: 'pdf-to-text',
		message: '抽出するページを入力してください。',
		setup: loadPdf,
		invalid: ['', ' '],
		valid: '1',
		input: (page) => page.locator('#pdf-to-text-range'),
	},
];

/** 読み上げ領域のうち、エラー文が入っているもの */
const announced = (page: Page, message: string | RegExp) =>
	page.getByRole('status').filter({ hasText: message });

async function gotoWithPausedClock(page: Page, path: string) {
	const start = new Date('2026-01-01T00:00:00Z');
	await page.clock.install({ time: start });
	await page.goto(`/${path}`);
	await page.clock.pauseAt(new Date(start.getTime() + 60_000));
}

test.describe('入力中のエラーの読み上げ', () => {
	for (const c of CASES) {
		test(`${c.name}: 入力が止まってから伝え、直すと空になる`, async ({
			page,
		}) => {
			await gotoWithPausedClock(page, c.path);
			await c.setup?.(page);
			const input = c.input(page);
			await expect(input).toBeVisible();
			const status = announced(page, c.message);
			// 目に見えるエラーは今までどおりすぐ出る。読み上げ領域の分を除いて数える
			const visibleError = page
				.getByText(c.message)
				.and(page.locator(':not([role="status"])'));

			for (const value of c.invalid) {
				const spawned = c.usesWorker ? page.waitForEvent('worker') : null;
				await input.fill(value);
				// 判定の前に時間を進めると、判定のタイムアウトが先に来る
				if (spawned) {
					const worker = await spawned;
					await expect.poll(() => page.workers().includes(worker)).toBe(false);
				}
				// 非同期の判定（正規表現・SQL）があるので、画面に出てから時間を進める
				await expect(visibleError.first()).toBeVisible();
				await page.clock.runFor(900);
				await expect(status).toHaveCount(0);
			}
			await page.clock.runFor(200);
			await expect(status).toHaveCount(1);

			await input.fill(c.valid);
			await expect(status).toHaveCount(0);
			await page.clock.runFor(2000);
			await expect(status).toHaveCount(0);
		});
	}

	test('同じエラーが続く間は、読み上げ領域を書き換えない', async ({ page }) => {
		await gotoWithPausedClock(page, 'base64');
		await page.locator('#base64-direction').click();
		const input = page.locator('#base64-text-input');
		await input.fill('!');
		await page.clock.runFor(1100);
		const status = announced(page, 'デコードに失敗しました。');
		await expect(status).toHaveCount(1);
		await status.evaluate((el) => {
			el.setAttribute('data-changes', '0');
			new MutationObserver((records) => {
				el.setAttribute(
					'data-changes',
					String(Number(el.getAttribute('data-changes')) + records.length),
				);
			}).observe(el, { childList: true, characterData: true, subtree: true });
		});

		await input.fill('!!');
		await page.clock.runFor(1100);
		await input.fill('!!!');
		await page.clock.runFor(1100);

		await expect(status).toHaveAttribute('data-changes', '0');
	});

	for (const c of [
		{
			path: 'json-formatter',
			input: '#json-input-textarea',
			invalid: '{',
			valid: '{}',
		},
		{
			path: 'sql-formatter',
			input: 'textarea',
			invalid: "SELECT 'a",
			valid: "SELECT 'a'",
		},
	]) {
		test(`${c.path}: エラーの間だけ入力欄が aria-invalid になり、説明がエラー文を指す`, async ({
			page,
		}) => {
			await page.goto(`/${c.path}`);
			const input = page.locator(c.input).first();
			await input.fill(c.invalid);
			await expect(input).toHaveAttribute('aria-invalid', 'true');
			await expect(input).toHaveAccessibleDescription(/構文エラー/);
			await input.fill(c.valid);
			await expect(input).not.toHaveAttribute('aria-invalid', 'true');
			await expect(input).not.toHaveAttribute('aria-describedby', /.+/);
		});
	}

	test('sql-formatter: 長いエラーは全文を画面に出し、入力欄の説明と読み上げは先頭だけにする', async ({
		page,
	}) => {
		await page.goto('/sql-formatter');
		const input = page.locator('textarea').first();
		await input.fill('SELECT )');
		// パーサーの内部状態の一覧。数万字になることがある
		const details = /Instead, I was expecting/;
		await expect(
			page.getByText(details).and(page.locator(':not([role="status"])')),
		).toBeVisible();
		await expect(input).toHaveAccessibleDescription(
			/^SQLの構文エラー:\s+Parse error[^\n]{0,200}$/,
		);
		await expect(input).not.toHaveAccessibleDescription(details);
		await expect(announced(page, 'SQLの構文エラー')).toHaveCount(1);
		await expect(announced(page, details)).toHaveCount(0);
	});

	test('CSV編集: 絞り込みの条件エラーを、何番目の条件かと一緒に伝える（#1025）', async ({
		page,
	}) => {
		await page.goto('/csv-editor');
		await page.getByRole('textbox').first().fill('id\n1\n2');
		await page.getByRole('button', { name: 'パースして編集へ' }).click();
		await page.getByRole('tab', { name: /絞込・ソート/ }).click();
		await page.getByRole('button', { name: /条件を追加/ }).click();
		await expect(announced(page, '条件1: 条件の値が必要です。')).toHaveCount(1);
		await page.getByPlaceholder('値', { exact: true }).fill('1');
		await expect(announced(page, '条件の値が必要です。')).toHaveCount(0);

		await page.getByRole('button', { name: /条件を追加/ }).click();
		await expect(announced(page, /^条件2: 条件の値が必要です。$/)).toHaveCount(
			1,
		);
	});

	test('PDFテキスト抽出: 結果を空にすると、コピー・保存できないことを伝える（#1025）', async ({
		page,
	}) => {
		await page.goto('/pdf-to-text');
		await loadPdf(page);
		await page.getByRole('button', { name: 'テキストを抽出' }).click();
		const output = page.getByTestId('pdf-to-text-output');
		await expect(output).toBeVisible();
		const message = 'テキストが空のため、コピー・保存できません。';
		await output.fill('');
		await expect(page.getByTestId('pdf-to-text-output-empty')).toHaveText(
			message,
		);
		await expect(page.getByTestId('pdf-to-text-output-empty')).toBeVisible();
		await expect(announced(page, message)).toHaveCount(1);
		await output.fill('a');
		await expect(announced(page, message)).toHaveCount(0);
	});

	test('QR暗号化: 上限を超えたバイト数を伝える（#1025）', async ({ page }) => {
		await page.goto('/qr-encrypt');
		const input = page.getByPlaceholder(
			'QRコードにして共有したい秘密のメッセージを入力してください',
		);
		const message =
			/上限を[\d,]+バイト超過しています。テキストを短くしてください。/;
		// 圧縮で縮まない文字列にする
		let seed = 1;
		const text = Array.from({ length: 5000 }, () => {
			seed = (seed * 48271) % 2147483647;
			return String.fromCharCode(33 + (seed % 90));
		}).join('');
		await input.fill(text);
		await expect(page.getByTestId('qr-encrypt-over-limit')).toHaveText(message);
		await expect(page.getByTestId('qr-encrypt-over-limit')).toBeVisible();
		await expect(announced(page, message)).toHaveCount(1);
		await input.fill('短い');
		await expect(announced(page, message)).toHaveCount(0);
	});

	test('cronチェッカー: 変換できない形式だけを伝える（#1025）', async ({
		page,
	}) => {
		await page.goto('/cron-checker');
		const input = page.getByRole('textbox').first();
		await input.fill('*/10 * * * * *');
		const status = announced(page, '秒フィールドに対応していません');
		await expect(status).toHaveCount(1);
		await expect(status).toContainText('GitHub Actions');
		await expect(status).toContainText('AWS EventBridge');
		await input.fill('0 9 * * *');
		await expect(status).toHaveCount(0);
	});
});
