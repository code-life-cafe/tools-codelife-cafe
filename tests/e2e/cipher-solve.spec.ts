import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// 種類がわからない暗号の「まとめて解読」（#1184）
const input = (page: Page) => page.getByRole('textbox').first();
const output = (page: Page) =>
	page.getByPlaceholder('下の候補を選ぶと、全文がここに表示されます');
const candidates = (page: Page) =>
	page.getByRole('list', { name: '復号の候補' }).getByRole('button');
const status = (page: Page) => page.getByTestId('cipher-solve-status');
const openSolve = (page: Page) =>
	page.getByRole('tab', { name: 'まとめて解読' }).click();

test.describe('暗号のまとめて解読（#1184）', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/cipher/');
	});

	test('方式を選ばずに、どの方式の暗号も先頭の候補で読める', async ({
		page,
	}) => {
		await openSolve(page);
		for (const [cipher, label, plain] of [
			['すうのとへ', 'シーザー暗号（シフト3）', 'こんにちは'],
			['はちにんこ', '文字列反転', 'こんにちは'],
			['---- .-.-. -.-. ..-. -...', 'モールス信号（和文）', 'コンニチハ'],
			['.... . .-.. .-.. ---', 'モールス信号（欧文）', 'HELLO'],
			['25 03 52 42 61', '五十音座標', 'こんにちは'],
			['8-5-12-12-15', '文字↔数字（英字）', 'HELLO'],
			['Uryyb Jbeyq', 'シーザー暗号（シフト13）・ROT13', 'Hello World'],
		]) {
			await input(page).fill(cipher);
			await expect(candidates(page).first()).toContainText(label);
			await expect(candidates(page).first()).toContainText('推測: 有力');
			await expect(candidates(page).first()).toHaveAttribute(
				'aria-pressed',
				'true',
			);
			await expect(output(page)).toHaveValue(plain);
			await expect(status(page)).toContainText('推測');
		}
		await expect(page.getByTestId('cipher-solve-skipped')).toContainText(
			'モールス信号',
		);
	});

	test('有力な候補がないときは結果欄を埋めず、キーボードで選ぶと全文が出る', async ({
		page,
	}) => {
		await openSolve(page);
		await input(page).fill('ねこ');
		await expect(status(page)).toContainText(
			'はっきり読めそうな候補はありません',
		);
		await expect(output(page)).toHaveValue('');
		await expect(candidates(page)).toHaveCount(10);

		const second = candidates(page).nth(1);
		await second.focus();
		await page.keyboard.press('Enter');
		await expect(second).toHaveAttribute('aria-pressed', 'true');
		await expect(second).toBeFocused();
		await expect(output(page)).not.toHaveValue('');

		await page.getByRole('button', { name: /残りの\d+件も表示/ }).click();
		await expect(candidates(page)).toHaveCount(46);

		// 入力が変わったら、前の選択と開いた状態を持ち越さない
		await input(page).fill('ねこね');
		await expect(candidates(page)).toHaveCount(10);
		await expect(output(page)).toHaveValue('');
	});

	test('そのまま読める文・戻せない文には、その旨を出す', async ({ page }) => {
		await openSolve(page);
		await expect(page.getByTestId('cipher-solve')).toHaveCount(0);
		await input(page).fill('こんにちは');
		await expect(status(page)).toContainText('そのままでも読めるようです');
		await expect(output(page)).toHaveValue('');
		await input(page).fill('99 99');
		await expect(status(page)).toContainText('戻せる候補がありません');
		await expect(candidates(page)).toHaveCount(0);
	});

	test('シーザーの画面から、入力とフォーカスを引き継いで移れる', async ({
		page,
	}) => {
		await input(page).fill('はちにんこ');
		await page
			.getByRole('button', { name: '暗号の種類もわからないとき：まとめて解読' })
			.click();
		const tab = page.getByRole('tab', { name: 'まとめて解読' });
		await expect(tab).toHaveAttribute('aria-selected', 'true');
		await expect(tab).toBeFocused();
		await expect(input(page)).toHaveValue('はちにんこ');
		await expect(output(page)).toHaveValue('こんにちは');

		// ほかのタブへ移るときは、これまでどおり入力を空にする
		await page.getByRole('tab', { name: 'ROT13' }).click();
		await expect(input(page)).toHaveValue('');
	});

	test('入力した文を通信に含めない', async ({ page }) => {
		const bodies: string[] = [];
		page.on('request', (request) => {
			bodies.push(`${decodeURIComponent(request.url())} ${request.postData()}`);
		});
		await page.evaluate(() => {
			const sent: string[] = [];
			(window as unknown as { __sent: string[] }).__sent = sent;
			navigator.sendBeacon = (url, data) => {
				if (data instanceof Blob) {
					data.text().then((text) => sent.push(`${url} ${text}`));
				} else sent.push(`${url} ${String(data)}`);
				return true;
			};
		});
		await openSolve(page);
		await input(page).fill('すうのとへ');
		await expect(output(page)).toHaveValue('こんにちは');
		const sent = () =>
			page.evaluate(() => (window as unknown as { __sent: string[] }).__sent);
		// 計測（ツール名だけ）が送られるまで待ってから、本文がないことを見る
		await expect.poll(async () => (await sent()).join()).toContain('tool_run');
		const all = [...bodies, ...(await sent())].join('\n');
		expect(all).not.toContain('すうのとへ');
		expect(all).not.toContain('こんにちは');
		expect(all).not.toContain('\\u3053');
	});

	for (const width of [320, 375, 1440]) {
		test(`横にはみ出さず、axe の A/AA 違反がない (${width}px)`, async ({
			page,
		}) => {
			await page.setViewportSize({ width, height: 800 });
			// 結果欄の出現中の薄い色を測らないよう、切り替えの動きを止める
			await page.addStyleTag({
				content: '*, *::before, *::after { transition: none !important; }',
			});
			await openSolve(page);
			await input(page).fill('すうのとへ'.repeat(40));
			await expect(candidates(page)).toHaveCount(10);
			const overflow = await page.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth,
			);
			expect(overflow).toBeLessThanOrEqual(0);
			const { violations } = await new AxeBuilder({ page })
				.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
				.analyze();
			expect(
				violations.map((v) => ({
					rule: v.id,
					targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')),
				})),
			).toEqual([]);
		});
	}
});
