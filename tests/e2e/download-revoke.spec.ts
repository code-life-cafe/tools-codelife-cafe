import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// ダウンロード用の object URL を click と同じタスク内で revoke すると、
// ブラウザによってはダウンロードが始まる前にデータが解放されて失敗する（Issue #880 の2）。
// 共通の downloadBlob（遅延 revoke）を通っていることを、実際のボタン操作で確かめる。

type RecordedDownload = { name: string; revokedEarly: boolean };

async function recordDownloads(page: Page) {
	await page.addInitScript(() => {
		const revoked = new Set<string>();
		const downloads: { name: string; revokedEarly: boolean }[] = [];
		const originalRevoke = URL.revokeObjectURL.bind(URL);
		URL.revokeObjectURL = (url: string) => {
			revoked.add(url);
			originalRevoke(url);
		};
		const originalClick = HTMLAnchorElement.prototype.click;
		HTMLAnchorElement.prototype.click = function click() {
			const { href, download } = this;
			originalClick.call(this);
			if (!download || !href.startsWith('blob:')) return;
			// click の次のタスクの時点で revoke 済みなら「早すぎる解放」。
			setTimeout(() => {
				downloads.push({ name: download, revokedEarly: revoked.has(href) });
			}, 0);
		};
		Object.assign(window, { __recordedDownloads: downloads });
	});
}

function recorded(page: Page): Promise<RecordedDownload[]> {
	return page.evaluate(
		() =>
			(window as unknown as { __recordedDownloads: RecordedDownload[] })
				.__recordedDownloads,
	);
}

test('ワードクラウドの CSV / SVG / PNG は、ダウンロード開始前に object URL を解放しない', async ({
	page,
	createToolPage,
}) => {
	await recordDownloads(page);
	await createToolPage('wordcloud').goto();
	await page
		.getByLabel('解析対象テキスト')
		.fill('吾輩は猫である。名前はまだ無い。吾輩は猫である。');
	await expect(page.getByRole('table')).toContainText('猫');

	for (const kind of ['CSV', 'SVG', 'PNG']) {
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: `${kind} ダウンロード` }).click();
		await downloadPromise;
	}
	await expect.poll(async () => (await recorded(page)).length).toBe(3);
	const downloads = await recorded(page);
	expect(downloads.map((item) => item.name.split('.').pop())).toEqual([
		'csv',
		'svg',
		'png',
	]);
	expect(downloads.filter((item) => item.revokedEarly)).toEqual([]);
});

test('電話番号フォーマッタの CSV は、ダウンロード開始前に object URL を解放しない', async ({
	page,
	createToolPage,
}) => {
	await recordDownloads(page);
	await createToolPage('phone-formatter').goto();
	await page.getByRole('tab', { name: '一括入力' }).click();
	await page
		.getByLabel('電話番号一覧（1行1件）')
		.fill('03-1234-5678\n090-1234-5678');
	await page.getByRole('button', { name: '変換' }).click();
	await expect(page.getByText('合計: 2件')).toBeVisible();

	const downloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: 'CSVをダウンロード' }).click();
	const download = await downloadPromise;
	expect(download.suggestedFilename()).toBe('phone-numbers.csv');
	await expect.poll(async () => (await recorded(page)).length).toBe(1);
	expect(await recorded(page)).toEqual([
		{ name: 'phone-numbers.csv', revokedEarly: false },
	]);
});
