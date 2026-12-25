import { expect, test } from './fixtures/base';

// 共通の fixture の goto と reload が、React の準備の終わりまで待つこと（Issue #1044）。
// 早く入力すると、文字が初めの値に戻されて消える。遅い環境でだけ起きるので、CPU を制限して確かめる
for (const { path, shown } of [
	{ path: '/jwt-decoder/', shown: 'デコードできません' },
	{ path: '/mermaid/', shown: '文字数: 9 字' },
]) {
	for (const open of ['goto', 'reload'] as const) {
		test(`${path} を ${open} で開いてすぐに入力しても、入力した文字が消えない`, async ({
			page,
		}) => {
			if (open === 'reload') await page.goto(path);
			const session = await page.context().newCDPSession(page);
			await session.send('Emulation.setCPUThrottlingRate', { rate: 6 });
			await (open === 'reload' ? page.reload() : page.goto(path));
			const input = page.getByRole('main').getByRole('textbox').first();
			await input.fill('すぐに入力した文字');
			await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });
			// 入力が React に届いて、画面の表示が変わる
			await expect(page.getByText(shown, { exact: true })).toBeVisible();
			await expect(input).toHaveValue('すぐに入力した文字');
		});
	}
}
