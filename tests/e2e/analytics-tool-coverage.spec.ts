import type { Page } from '@playwright/test';
import { expect, test, waitForClientLoadIslands } from './fixtures/base';

// 2026-10 に足した3ツールだけ、利用の計測が送られていなかった（#1115）。
// 最初の操作で tool_engage、実行で tool_run が、ほかのツールと同じ形で送られることを確かめる。

type Payload = {
	event: string;
	props: Record<string, unknown>;
	sessionId: string;
	timestamp: number;
	webdriver: boolean;
};

async function collectEvents(page: Page) {
	const events: Payload[] = [];
	await page.route('**/api/event', async (route) => {
		events.push(JSON.parse(route.request().postData() ?? '{}'));
		await route.fulfill({ status: 204 });
	});
	return events;
}

const toolEvents = (events: Payload[]) =>
	events.filter((event) => ['tool_run', 'tool_engage'].includes(event.event));

const SECRET = '秘密の入力';

const samples = [
	{
		slug: 'random-sort',
		source: 'button',
		act: async (page: Page) => {
			await page.locator('#random-sort-input').fill(`${SECRET}1\n${SECRET}2`);
			await page
				.getByRole('button', { name: '並べ替える', exact: true })
				.click();
		},
	},
	{
		slug: 'url-parser',
		source: 'debounced-input',
		act: async (page: Page) => {
			await page
				.locator('#url-parser-input')
				.fill(`https://example.com/path?token=${SECRET}#frag`);
		},
	},
	{
		slug: 'log-time-analyzer',
		source: 'debounced-input',
		act: async (page: Page) => {
			await page
				.locator('textarea')
				.first()
				.fill(
					`2026-10-06T09:00:00.000Z ${SECRET}\n2026-10-06T09:00:01.250Z ${SECRET}`,
				);
		},
	},
];

for (const sample of samples) {
	test(`${sample.slug}: 開いただけでは送らず、操作で tool_engage、実行で tool_run を既存の形で送る`, async ({
		page,
	}) => {
		const events = await collectEvents(page);
		await page.goto(`/${sample.slug}/`);
		await waitForClientLoadIslands(page);
		expect(toolEvents(events)).toEqual([]);

		await sample.act(page);
		await expect
			.poll(() => events.filter((event) => event.event === 'tool_run').length)
			.toBe(1);

		const runs = events.filter((event) => event.event === 'tool_run');
		expect(runs[0].props).toEqual({
			tool: sample.slug,
			source: sample.source,
			dedupeKey: expect.any(String),
		});
		expect(Object.keys(runs[0]).sort()).toEqual([
			'event',
			'props',
			'sessionId',
			'timestamp',
			'webdriver',
		]);
		const engages = events.filter((event) => event.event === 'tool_engage');
		expect(engages).toHaveLength(1);
		expect(engages[0].props).toEqual({ tool: sample.slug });
		// 送るのはツール名と実行のきっかけだけ。入力した文字や URL の中身は送らない
		const sent = JSON.stringify(events);
		expect(sent).not.toContain(SECRET);
		expect(sent).not.toContain('example.com');
		expect(sent).not.toContain('2026-10-06');
	});
}

test('url-parser: 解析できない入力では tool_run を送らず、解析できたときに1回だけ送る', async ({
	page,
}) => {
	const events = await collectEvents(page);
	const runCount = () =>
		events.filter((event) => event.event === 'tool_run').length;
	// 500ms のまとめ送りを待たずに確かめるため、ページの時計を手で進める
	await page.clock.install();
	await page.goto('/url-parser/');
	await waitForClientLoadIslands(page);

	await page.locator('#url-parser-input').fill('これはURLではない');
	await expect(page.locator('#url-parser-status')).toContainText(/.+/);
	await page.clock.runFor(2000);
	expect(runCount()).toBe(0);

	await page.locator('#url-parser-input').fill('https://example.com/?a=1');
	await expect(page.getByTestId('url-parser-parts')).toBeVisible();
	await page.clock.runFor(2000);
	await expect.poll(runCount).toBe(1);
});
