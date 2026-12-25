import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// #1009: 背景の幕がヘッダーの大きさ（backdrop-filter が fixed の基準になる）に縮み、
// 本文を押しても閉じず、背後の本文が押せていた。

async function openSearch(page: Page, isMobile: boolean): Promise<Locator> {
	const trigger = page.locator('#search-trigger');
	if (isMobile) await trigger.tap();
	else await trigger.click();
	const dialog = page.getByRole('dialog', { name: 'ツールを検索' });
	await expect(dialog.getByRole('combobox')).toBeFocused();
	return dialog;
}

/** 幕の範囲と、画面の四隅でいちばん手前にある要素が幕かどうか */
function backdropState(dialog: Locator) {
	return dialog.evaluate((el) => {
		const backdrop = el.parentElement;
		if (!backdrop) throw new Error('幕がない');
		const { left, top, right, bottom } = backdrop.getBoundingClientRect();
		const width = document.documentElement.clientWidth;
		const height = window.innerHeight;
		const corners = [
			[4, 4],
			[width - 4, 4],
			[4, height - 4],
			[width - 4, height - 4],
		].map(([x, y]) => document.elementFromPoint(x, y) === backdrop);
		return {
			covers: left <= 0 && top <= 0 && right >= width && bottom >= height,
			corners,
		};
	});
}

test.describe('サイト内検索の背景の幕（#1009）', () => {
	for (const scrolled of [false, true]) {
		test(`幕が画面全体を覆い、下のほうを押すと閉じる（${scrolled ? 'スクロール後' : 'ページの先頭'}）`, async ({
			page,
			isMobile,
		}) => {
			await page.goto('/hash/');
			if (scrolled) {
				await page.evaluate(() => window.scrollTo(0, 600));
				await expect
					.poll(() => page.evaluate(() => window.scrollY))
					.toBeGreaterThan(300);
			}
			const dialog = await openSearch(page, isMobile);
			expect(await backdropState(dialog)).toEqual({
				covers: true,
				corners: [true, true, true, true],
			});

			const viewport = page.viewportSize();
			if (!viewport) throw new Error('画面の大きさがない');
			const x = 8;
			const y = viewport.height - 8;
			if (isMobile) await page.touchscreen.tap(x, y);
			else await page.mouse.click(x, y);
			await expect(dialog).toBeHidden();
			await expect(page.locator('#search-trigger')).toBeFocused();
		});
	}

	test('幕の下にあるリンクは押せず、検索だけが閉じる', async ({
		page,
		isMobile,
	}) => {
		await page.goto('/');
		// 幕を出す前に、画面の下のほうに見えている本文のリンクの位置を取る
		const point = await page.evaluate(() => {
			for (let y = window.innerHeight - 4; y > window.innerHeight / 2; y -= 4) {
				for (let x = 4; x < document.documentElement.clientWidth; x += 8) {
					if (document.elementFromPoint(x, y)?.closest('main a[href]')) {
						// 検索の枠と重ならない、画面のいちばん下のほう
						return { x, y };
					}
				}
			}
			return null;
		});
		if (!point) throw new Error('画面の下のほうにリンクがない');
		const url = page.url();
		const dialog = await openSearch(page, isMobile);
		if (isMobile) await page.touchscreen.tap(point.x, point.y);
		else await page.mouse.click(point.x, point.y);
		await expect(dialog).toBeHidden();
		expect(page.url()).toBe(url);
	});

	test('検索の枠の中を押しても閉じず、Esc で閉じて検索ボタンへ戻る', async ({
		page,
		isMobile,
	}) => {
		await page.goto('/hash/');
		const dialog = await openSearch(page, isMobile);
		await dialog.getByRole('combobox').click();
		await expect(dialog).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		await expect(page.locator('#search-trigger')).toBeFocused();
	});

	test('Tab は検索の枠の中にとどまり、候補を選ぶと移動する', async ({
		page,
		isMobile,
	}) => {
		await page.goto('/hash/');
		const dialog = await openSearch(page, isMobile);
		const input = dialog.getByRole('combobox');
		await page.keyboard.press('Tab');
		await expect(input).toBeFocused();
		await input.fill('文字数カウント');
		await dialog.getByTestId('search-result').first().click();
		await expect(page).toHaveURL(/\/char-count\/$/);
	});

	// 確認ダイアログの上に検索が見えたまま押せない状態になると、裏に隠れた「すべて消去する」が押される
	test('確認ダイアログを開いている間は、Ctrl+K で検索を開かない', async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, 'キーボードショートカットはPCのみ');
		await page.goto('/csv-editor/');
		const input = page.getByRole('textbox').first();
		await input.fill('a,b\n1,2');
		const search = page.getByPlaceholder(/ツールを検索/);
		const confirm = page.getByRole('dialog').filter({ hasText: '消去する' });

		// 検索の本体を読み込む前
		await page.getByRole('button', { name: /^全消去/ }).click();
		await expect(confirm).toBeVisible();
		await page.keyboard.press('Control+k');
		await page.waitForLoadState('networkidle');
		await expect(search).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(confirm).toBeHidden();

		// 閉じれば開ける
		await page.keyboard.press('Control+k');
		await expect(search).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(search).toBeHidden();

		// 検索の本体を読み込んだ後
		await page.getByRole('button', { name: /^全消去/ }).click();
		await expect(confirm).toBeVisible();
		await page.keyboard.press('Control+k');
		await expect(search).toHaveCount(0);
		await expect(confirm).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(confirm).toBeHidden();
		await expect(input).toHaveValue('a,b\n1,2');
	});
});

// #1017: 検索の一覧・本文の横ずれ・Esc
test.describe('サイト内検索の細かな動き（#1017）', () => {
	/** 選んでいる候補が、一覧の見えている範囲に収まっているか */
	const activeIsVisible = (dialog: Locator) =>
		dialog.evaluate((el) => {
			const active = el.querySelector('[role="option"][aria-selected="true"]');
			const list = el.querySelector('[role="listbox"]')?.parentElement;
			if (!active || !list) return false;
			const a = active.getBoundingClientRect();
			const l = list.getBoundingClientRect();
			return a.top >= l.top - 1 && a.bottom <= l.bottom + 1;
		});

	test('矢印で選んだ候補が、いつも一覧の中に見えている', async ({
		page,
		isMobile,
	}) => {
		await page.goto('/hash/');
		const dialog = await openSearch(page, isMobile);
		const selected = dialog.locator('[role="option"][aria-selected="true"]');
		const firstId = await selected.getAttribute('id');
		for (let i = 1; i <= 15; i++) {
			await page.keyboard.press('ArrowDown');
			await expect(selected).not.toHaveAttribute('id', firstId ?? '');
			expect(await activeIsVisible(dialog), `${i}回目`).toBe(true);
		}
		// 先頭へ戻り、そこから上へ回り込んで末尾へ
		for (let i = 1; i <= 15; i++) await page.keyboard.press('ArrowUp');
		await expect(selected).toHaveAttribute('id', firstId ?? '');
		expect(await activeIsVisible(dialog)).toBe(true);
		await page.keyboard.press('ArrowUp');
		await expect(dialog.getByTestId('search-result').last()).toHaveAttribute(
			'aria-selected',
			'true',
		);
		expect(await activeIsVisible(dialog)).toBe(true);

		// 下のほうを見ている間に入力を変えると、先頭の候補から見える
		await dialog.getByRole('combobox').fill('変換');
		expect(await activeIsVisible(dialog)).toBe(true);
	});

	test('一覧が動いても、置いたままのマウスの下の候補へ選択が飛ばない', async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, 'マウスの操作はPCだけ');
		await page.goto('/hash/');
		const dialog = await openSearch(page, isMobile);
		const options = dialog.getByTestId('search-result');
		await options.nth(2).hover();
		await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true');
		for (let i = 1; i <= 10; i++) {
			await page.keyboard.press('ArrowDown');
			await expect(options.nth(2 + i)).toHaveAttribute('aria-selected', 'true');
			// スクロールの後に届くマウスのイベントを待つ
			await page.evaluate(
				() =>
					new Promise((resolve) =>
						requestAnimationFrame(() => requestAnimationFrame(resolve)),
					),
			);
			await expect(options.nth(2 + i)).toHaveAttribute('aria-selected', 'true');
		}
	});

	test('ホイールで動かすと、マウスの下に来た候補が選ばれる', async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, 'マウスの操作はPCだけ');
		await page.goto('/hash/');
		const dialog = await openSearch(page, isMobile);
		const options = dialog.getByTestId('search-result');
		await options.nth(2).hover();
		// 選択が画面に出る前に矢印を押すと、前の選択から動く
		await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true');
		// 矢印で動かした後でも、ホイールを使えばマウスの下が優先になる
		await page.keyboard.press('ArrowDown');
		await expect(options.nth(3)).toHaveAttribute('aria-selected', 'true');
		await page.mouse.wheel(0, 900);
		await expect(options.nth(3)).toHaveAttribute('aria-selected', 'false');
		// 止まる位置によっては候補の上端が一覧の端で切れるので、全体が見えるかではなく、マウスの下にあるかを見る
		await expect(
			dialog.locator('[role="option"][aria-selected="true"]:hover'),
		).toHaveCount(1);
	});

	test('Mermaidの全画面で検索を開き、Esc 1回では検索だけが閉じる', async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, 'キーボードショートカットはPCのみ');
		await page.goto('/mermaid/');
		await page.getByRole('button', { name: /全画面/ }).click();
		const fullscreen = page.getByRole('dialog', { name: /プレビュー|全画面/ });
		await expect(fullscreen).toBeVisible();
		await page.keyboard.press('Control+k');
		const search = page.getByPlaceholder(/ツールを検索/);
		await expect(search).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(search).toBeHidden();
		await expect(fullscreen).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(fullscreen).toBeHidden();
	});
});
