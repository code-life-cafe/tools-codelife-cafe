import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// Issue #900: テキスト入出力系ツールの WebMCP 対応（第1弾）。
// 実ページで document.modelContext.registerTool に登録された実ツールを実行し、
// 結果・UIへの非干渉・入力が通信や保存に出ないことを確認する。
// 登録されるツール名の一致は webmcp-coverage.spec.ts、ロジックの網羅は unit で確認する。

type RegisteredTool = {
	name: string;
	inputSchema: Record<string, unknown>;
	annotations?: Record<string, unknown>;
	execute: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
};
type McpWindow = Window & {
	__mcpTools: RegisteredTool[];
	__outbound: string[];
};

const CANARY = 'canary_marker_7f3a';

// ページスクリプトより先に document.modelContext を差し替え、登録された実ツールを捕捉する。
// 通信は共通fixtureの遮断に頼らず、ページ内のAPI呼び出しを直接記録する。
async function installProbes(page: Page) {
	await page.addInitScript(() => {
		const state = window as unknown as McpWindow;
		state.__mcpTools = [];
		state.__outbound = [];
		Object.defineProperty(document, 'modelContext', {
			configurable: true,
			value: {
				registerTool(tool: RegisteredTool) {
					state.__mcpTools.push(tool);
					return Promise.resolve();
				},
			},
		});
		const record = (kind: string, url: unknown, body: unknown) =>
			state.__outbound.push(`${kind} ${String(url)} ${String(body ?? '')}`);
		const originalFetch = window.fetch.bind(window);
		window.fetch = (input, init) => {
			record('fetch', input instanceof Request ? input.url : input, init?.body);
			return originalFetch(input, init);
		};
		const originalSend = XMLHttpRequest.prototype.send;
		XMLHttpRequest.prototype.send = function (body) {
			record('xhr', '', body);
			return originalSend.call(this, body);
		};
		const originalBeacon = navigator.sendBeacon?.bind(navigator);
		navigator.sendBeacon = (url, data) => {
			record('beacon', url, data);
			return originalBeacon ? originalBeacon(url, data) : false;
		};
	});
}

async function openWithTools(
	page: Page,
	createToolPage: (path: string) => { goto: () => Promise<unknown> },
	path: string,
	names: string[],
) {
	await installProbes(page);
	await createToolPage(path).goto();
	await expect
		.poll(async () =>
			[
				...new Set(
					await page.evaluate(() =>
						(window as unknown as McpWindow).__mcpTools.map((t) => t.name),
					),
				),
			].sort(),
		)
		.toEqual([...names].sort());
}

async function execute(
	page: Page,
	name: string,
	input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
	return page.evaluate(
		async ({ name, input }) => {
			const tool = (window as unknown as McpWindow).__mcpTools.find(
				(entry) => entry.name === name,
			);
			if (!tool) throw new Error('登録されていません');
			return tool.execute(input);
		},
		{ name, input },
	);
}

// 画面の入力欄の値と、永続領域（localStorage / sessionStorage / URL）のスナップショット
async function snapshot(page: Page) {
	return page.evaluate(() => {
		const read = (storage: Storage) =>
			Object.fromEntries(
				Array.from({ length: storage.length }, (_, i) => {
					const key = storage.key(i) as string;
					return [key, storage.getItem(key)];
				}),
			);
		return {
			url: location.href,
			fields: Array.from(
				document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
					'main input, main textarea',
				),
			).map((el) =>
				el instanceof HTMLInputElement && el.type === 'checkbox'
					? String(el.checked)
					: el.value,
			),
			local: read(localStorage),
			session: read(sessionStorage),
		};
	});
}

async function expectNoLeak(page: Page) {
	const { outbound, stored } = await page.evaluate(() => ({
		outbound: (window as unknown as McpWindow).__outbound,
		stored: JSON.stringify([
			{ ...localStorage },
			{ ...sessionStorage },
			location.href,
			document.cookie,
		]),
	}));
	expect(outbound.filter((entry) => entry.includes(CANARY))).toEqual([]);
	expect(stored).not.toContain(CANARY);
}

test.describe('WebMCP テキスト入出力系ツール（#900）', () => {
	test('和暦変換: 西暦→和暦・和暦→西暦を実行でき、画面は変わらない', async ({
		page,
		createToolPage,
	}) => {
		await openWithTools(page, createToolPage, 'wareki-converter', [
			'western_year_to_wareki',
			'wareki_to_western_year',
		]);
		const before = await snapshot(page);

		const toWareki = await execute(page, 'western_year_to_wareki', {
			year: 2019,
			month: 5,
			day: 1,
			referenceDate: '2026-12-17',
		});
		expect(toWareki).toMatchObject({
			westernYear: 2019,
			wareki: '令和元年',
			zodiac: '亥',
			age: '7歳',
			referenceDate: '2026-12-17',
		});

		const toWestern = await execute(page, 'wareki_to_western_year', {
			wareki: '昭和60年',
			referenceDate: '2026-12-17',
		});
		expect(toWestern).toMatchObject({ westernYear: 1985, zodiac: '丑' });

		const invalid = await execute(page, 'wareki_to_western_year', {
			wareki: CANARY,
		});
		expect(invalid.isError).toBe(true);
		expect(String(invalid.error)).not.toContain(CANARY);

		expect(await snapshot(page)).toEqual(before);
		await expectNoLeak(page);
	});

	test('営業日計算: 祝日を考慮した結果を返し、不正な入力は部分結果なしでエラーになる', async ({
		page,
		createToolPage,
	}) => {
		await openWithTools(page, createToolPage, 'business-days', [
			'count_business_days',
			'add_business_days',
		]);
		const before = await snapshot(page);

		const counted = await execute(page, 'count_business_days', {
			start: '2026-12-25',
			end: '2027-01-08',
		});
		expect(counted).toMatchObject({
			from: '2026-12-26',
			to: '2027-01-08',
			businessDays: 9,
			otherClosedDays: [{ date: '2027-01-01', label: '元日' }],
		});

		const added = await execute(page, 'add_business_days', {
			start: '2026-12-28',
			offset: 5,
			excludeYearEnd: true,
		});
		expect(added).toMatchObject({ date: '2027-01-08', weekday: '金' });

		const invalid = await execute(page, 'count_business_days', {
			start: '2026-12-25',
			end: '2027-01-08',
			customHolidays: CANARY,
		});
		expect(invalid.isError).toBe(true);
		expect(invalid.businessDays).toBeUndefined();
		expect(String(invalid.error)).not.toContain(CANARY);

		expect(await snapshot(page)).toEqual(before);
		await expectNoLeak(page);
	});

	test('SQL整形: 整形ライブラリを実行時に読み込んで整形し、画面の入力欄は変わらない', async ({
		page,
		createToolPage,
	}) => {
		await openWithTools(page, createToolPage, 'sql-formatter', ['format_sql']);
		const before = await snapshot(page);

		const formatted = await execute(page, 'format_sql', {
			sql: `select id, name from users where note = '${CANARY}'`,
			uppercase: true,
		});
		expect(formatted.output).toBe(
			`SELECT\n  id,\n  name\nFROM\n  users\nWHERE\n  note = '${CANARY}'`,
		);

		const invalid = await execute(page, 'format_sql', { sql: 'select (' });
		expect(invalid.isError).toBe(true);
		expect(String(invalid.error).length).toBeLessThan(300);

		expect(await snapshot(page)).toEqual(before);
		await expectNoLeak(page);
	});

	test('かな・ケース・JSON・XML: 各ページの登録ツールが結果を返す', async ({
		page,
		createToolPage,
	}) => {
		await openWithTools(page, createToolPage, 'kana-converter', [
			'convert_kana',
		]);
		expect(
			await execute(page, 'convert_kana', {
				text: `らーめん ${CANARY}`,
				mode: 'hira-to-kata',
			}),
		).toEqual({ result: `ラーメン ${CANARY}` });
		// schema にない値は実行時にも拒否する
		expect(
			(await execute(page, 'convert_kana', { text: 'あ', mode: 'x' })).isError,
		).toBe(true);
		await expectNoLeak(page);

		await createToolPage('case-converter').goto();
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(window as unknown as McpWindow).__mcpTools.filter(
							(t) => t.name === 'generate_slug',
						).length,
				),
			)
			.toBeGreaterThan(0);
		expect(
			await execute(page, 'convert_case', {
				text: `user profile ${CANARY}`,
				format: 'kebab',
			}),
		).toEqual({ result: `user-profile-${CANARY.replaceAll('_', '-')}` });
		expect(
			await execute(page, 'generate_slug', { text: `Hello, ${CANARY}!` }),
		).toEqual({ result: `hello-${CANARY.replaceAll('_', '-')}` });
		await expectNoLeak(page);

		await createToolPage('json-diff').goto();
		await expect
			.poll(() =>
				page.evaluate(() =>
					(window as unknown as McpWindow).__mcpTools.some(
						(t) => t.name === 'diff_json',
					),
				),
			)
			.toBe(true);
		expect(
			await execute(page, 'diff_json', {
				before: '{"a":1}',
				after: `{"a":1,"b":"${CANARY}"}`,
			}),
		).toMatchObject({ identical: false, added: 1, removed: 0, changed: 0 });
		await expectNoLeak(page);

		await createToolPage('json-to-types').goto();
		await expect
			.poll(() =>
				page.evaluate(() =>
					(window as unknown as McpWindow).__mcpTools.some(
						(t) => t.name === 'json_to_types',
					),
				),
			)
			.toBe(true);
		const types = await execute(page, 'json_to_types', {
			json: `{"id":1,"${CANARY}":"x"}`,
			rootName: 'user',
		});
		expect(String(types.code)).toContain('User');
		expect(String(types.code)).toContain('id: number');
		expect(String(types.code)).toContain(`${CANARY}: string`);
		await expectNoLeak(page);

		await createToolPage('xml-formatter').goto();
		await expect
			.poll(() =>
				page.evaluate(() =>
					(window as unknown as McpWindow).__mcpTools.some(
						(t) => t.name === 'format_xml',
					),
				),
			)
			.toBe(true);
		expect(
			await execute(page, 'format_xml', {
				text: `<a><b>${CANARY}</b></a>`,
			}),
		).toEqual({ output: `<a>\n  <b>${CANARY}</b>\n</a>` });
		expect((await execute(page, 'format_xml', { text: '<a>' })).isError).toBe(
			true,
		);
		await expectNoLeak(page);
	});
});
