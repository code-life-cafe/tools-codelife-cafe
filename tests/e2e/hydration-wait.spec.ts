import { expect, test } from './fixtures/base';

// 共通の fixture の goto が、React の準備の終わりまで待つこと（Issue #1044）。
// 早く入力すると、文字が初めの値に戻されて消える。遅い環境でだけ起きるので、CPU を制限して確かめる
for (const path of ['/jwt-decoder/', '/mermaid/']) {
	test(`${path} を開いてすぐに入力しても、入力した文字が消えない`, async ({
		page,
	}) => {
		const session = await page.context().newCDPSession(page);
		await session.send('Emulation.setCPUThrottlingRate', { rate: 6 });
		await page.goto(path);
		const input = page.getByRole('main').getByRole('textbox').first();
		await input.fill('すぐに入力した文字');
		await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });
		// 入力は受け付けられ、しばらくしても残っている
		await expect(
			page.getByRole('main').getByRole('button', { name: 'クリア' }).first(),
		).toBeEnabled();
		await expect(input).toHaveValue('すぐに入力した文字');
	});
}
