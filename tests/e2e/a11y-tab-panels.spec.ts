import { expect, test } from './fixtures/base';
import {
	findTabPanelProblems,
	findUnnamedTablists,
} from './helpers/tab-panels';

// 切替だけに使っているタブが、存在しないパネルを aria-controls で指さないこと（Issue #747 の5、axe aria-valid-attr-value）。
// タブは切り替わる領域（パネル）を指し、パネルは選択中のタブで名前付けされる。矢印キーでの切替も維持する。
// 画像の投入が必要な /favicon/ と /image-mosaic/ は、それぞれの spec で検証する。
type Case = {
	path: string;
	/** 矢印キーで切り替える tablist の位置（0始まり） */
	tablistIndex?: number;
	/** モバイル幅だけでタブを出すページ */
	mobile?: boolean;
	/** sm 以上の幅だけでタブを出す切替 */
	desktop?: boolean;
	/** 検査の前に押すタブ（入れ子のタブの外側など） */
	before?: string;
};

const CASES: Case[] = [
	{ path: '/cipher/' },
	{ path: '/cipher/caesar-hiragana/' },
	{ path: '/cipher/morse/' },
	{ path: '/dummy-data/' },
	{ path: '/mojibake/' },
	{ path: '/ogp/' },
	{ path: '/qr-reader/' },
	{ path: '/qr-encrypt/', before: 'QRを読み取って復号', tablistIndex: 1 },
	{ path: '/tax/' },
	{ path: '/tax/', tablistIndex: 1 },
	{ path: '/text-diff/' },
	{ path: '/text-diff/', tablistIndex: 1, desktop: true },
	{ path: '/unix-time/' },
	{ path: '/url-encoder/' },
	{ path: '/wareki-converter/' },
	{ path: '/markdown/', mobile: true },
	{ path: '/mermaid/', mobile: true },
];

test.describe('切替タブとパネルの対応（#747）', () => {
	for (const c of CASES) {
		const index = c.tablistIndex ?? 0;
		test(`${c.path} のタブ（${index + 1}つ目の切替）がパネルを指し、矢印キーで切り替えられる`, async ({
			page,
		}) => {
			if (c.mobile) await page.setViewportSize({ width: 375, height: 800 });
			if (c.desktop) await page.setViewportSize({ width: 1280, height: 800 });
			await page.goto(c.path);
			await expect(
				page.locator('astro-island[ssr][client="load"]'),
			).toHaveCount(0);
			if (c.before) {
				await page.getByRole('tab', { name: c.before }).click();
			}

			expect(await findTabPanelProblems(page)).toEqual([]);
			expect(await findUnnamedTablists(page)).toEqual([]);

			const tablist = page.getByRole('tablist').nth(index);
			const selected = tablist.getByRole('tab', { selected: true });
			await expect(selected).toHaveCount(1);
			const before = await selected.getAttribute('id');
			await selected.focus();
			await page.keyboard.press('ArrowRight');
			await expect(selected).not.toHaveAttribute('id', before ?? '');
			const next = tablist.getByRole('tab', { selected: true });
			await expect(next).toBeFocused();

			expect(await findTabPanelProblems(page)).toEqual([]);
			// 選択中のタブが指すパネルが表示され、そのタブの名前で読まれる
			const panelId = await next.getAttribute('aria-controls');
			const panel = page.locator(`[id="${panelId}"]`);
			await expect(panel).toBeVisible();
			await expect(panel).toHaveAccessibleName(
				(await next.textContent())?.trim() ?? '',
			);
		});
	}
});

// タブの並びに、何を切り替えるかが分かる名前があること（Issue #983）。
// 上の CASES のページは同じテストの中で確かめる。ここは CASES にないページ。
// ファイルの投入が必要な /favicon/・/image-mosaic/・/pdf-split/ は、それぞれの spec で検証する。
const NAMED_TABLISTS: { path: string; names: string[] }[] = [
	{ path: '/base64/', names: ['変換する対象'] },
	{ path: '/char-count/', names: ['文字数制限の種類'] },
	{ path: '/csv-editor/', names: ['編集画面の切り替え'] },
	{ path: '/drip-coffee-guide/', names: ['画面の切り替え'] },
	{ path: '/hash/', names: ['入力の方法'] },
	{ path: '/image-base64/', names: ['変換の向き'] },
	{ path: '/json-csv/', names: ['変換の向き'] },
	{ path: '/phone-formatter/', names: ['入力モード切り替え'] },
	{ path: '/uuid/', names: ['生成と判定の切り替え'] },
	{ path: '/zipcode/', names: ['検索の方法'] },
	// 同じページに2つある切替は、名前で区別できる
	{ path: '/tax/', names: ['計算する対象', '税込・税抜の変換の向き'] },
	{ path: '/text-diff/', names: ['比較モード', '差分の表示形式'] },
];

test.describe('切替タブの並びの名前（#983）', () => {
	for (const { path, names } of NAMED_TABLISTS) {
		test(`${path} の切替に「${names.join('」「')}」の名前がある`, async ({
			page,
		}) => {
			await page.goto(path);
			const tablists = page.locator('[role="tablist"]');
			await expect(tablists).toHaveCount(names.length);
			for (const [index, name] of names.entries()) {
				await expect(tablists.nth(index)).toHaveAttribute('aria-label', name);
			}
			expect(await findUnnamedTablists(page)).toEqual([]);
		});
	}
});
