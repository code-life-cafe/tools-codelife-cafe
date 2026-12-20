import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// Issue #900: テキスト入出力系ツールの WebMCP 対応（第1弾〜第3弾）。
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
			// 匿名計測のタブ限りのID（WebMCP実行の計測で作られる、#923）は入力・結果ではないので比較しない
			session: Object.fromEntries(
				Object.entries(read(sessionStorage)).filter(
					([key]) => key !== 'clc_analytics_session_id',
				),
			),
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

	test('カラー・URL解析: 結果を返し、入力したURLへはアクセスしない', async ({
		page,
		createToolPage,
	}) => {
		const requested: string[] = [];
		page.on('request', (request) => requested.push(request.url()));

		await openWithTools(page, createToolPage, 'color', ['convert_color']);
		const before = await snapshot(page);
		expect(await execute(page, 'convert_color', { color: '#0d9488' })).toEqual({
			inputFormat: 'hex',
			hex: '#0d9488',
			rgb: 'rgb(13, 148, 136)',
			hsl: 'hsl(174.7, 83.9%, 31.6%)',
			cmyk: 'cmyk(91.2%, 0%, 8.1%, 42%)',
		});
		expect(
			(await execute(page, 'convert_color', { color: CANARY })).isError,
		).toBe(true);
		expect(await snapshot(page)).toEqual(before);
		// ページを移ると送信の記録が消えるので、移る前に確かめる
		await expectNoLeak(page);

		await openWithTools(page, createToolPage, 'url-parser', ['parse_url']);
		const beforeUrl = await snapshot(page);
		const parsed = await execute(page, 'parse_url', {
			url: `https://${CANARY}.example/path?q=%E6%97%A5%E6%9C%AC&x=1#top`,
		});
		expect(parsed).toMatchObject({
			hostname: `${CANARY}.example`,
			pathname: '/path',
			hash: '#top',
			params: [
				{ key: 'q', value: '日本', decoded: true },
				{ key: 'x', value: '1', decoded: true },
			],
		});
		expect(await snapshot(page)).toEqual(beforeUrl);
		await expectNoLeak(page);
		expect(requested.filter((url) => url.includes(CANARY))).toEqual([]);
	});

	test('ログ時間差・ランダム並べ替え: 結果を返し、画面は変わらない', async ({
		page,
		createToolPage,
	}) => {
		await openWithTools(page, createToolPage, 'log-time-analyzer', [
			'analyze_log_time_gaps',
		]);
		const before = await snapshot(page);
		const analyzed = await execute(page, 'analyze_log_time_gaps', {
			text: `2026-12-17T09:00:00Z ${CANARY}\n2026-12-17T09:00:02.500Z next\nbroken`,
		});
		expect(analyzed).toMatchObject({
			totalLines: 3,
			validCount: 2,
			invalidCount: 1,
			intervalCount: 1,
			longest: [{ fromLine: 1, toLine: 2, diffMs: '2500' }],
		});
		// ログ本文は結果に含めない（時刻の部分だけを返す）
		expect(JSON.stringify(analyzed)).not.toContain(CANARY);
		expect(await snapshot(page)).toEqual(before);
		await expectNoLeak(page);

		await openWithTools(page, createToolPage, 'random-sort', [
			'shuffle_lines',
			'split_into_random_groups',
		]);
		const beforeSort = await snapshot(page);
		const shuffled = await execute(page, 'shuffle_lines', {
			text: `a\nb\n\n${CANARY}`,
		});
		expect(shuffled.itemCount).toBe(3);
		expect(String(shuffled.result).split('\n').sort()).toEqual(
			['a', 'b', CANARY].sort(),
		);
		const grouped = await execute(page, 'split_into_random_groups', {
			text: 'a\nb\nc\nd\ne',
			groupCount: 2,
		});
		expect((grouped.groups as string[][]).map((group) => group.length)).toEqual(
			[3, 2],
		);
		expect(
			(
				await execute(page, 'split_into_random_groups', {
					text: 'a\nb',
					groupCount: 3,
				})
			).isError,
		).toBe(true);
		expect(await snapshot(page)).toEqual(beforeSort);
		await expectNoLeak(page);
	});

	test('ブックマークレット・ダミーデータ: 変換するだけでコードは実行せず、生成結果を返す', async ({
		page,
		createToolPage,
	}) => {
		await openWithTools(page, createToolPage, 'bookmarklet', [
			'convert_bookmarklet',
		]);
		const before = await snapshot(page);
		const encoded = await execute(page, 'convert_bookmarklet', {
			code: `window.__executed = '${CANARY}';`,
		});
		expect(encoded.direction).toBe('encode');
		expect(String(encoded.output)).toMatch(/^javascript:/);
		const decoded = await execute(page, 'convert_bookmarklet', {
			code: String(encoded.output),
		});
		expect(decoded.direction).toBe('decode');
		expect(String(decoded.output)).toContain(CANARY);
		expect(
			await page.evaluate(
				() => (window as unknown as { __executed?: string }).__executed,
			),
		).toBeUndefined();
		expect(await snapshot(page)).toEqual(before);
		await expectNoLeak(page);

		await openWithTools(page, createToolPage, 'dummy-data', [
			'generate_dummy_data',
		]);
		const generated = await execute(page, 'generate_dummy_data', {
			fields: 'name,email',
			count: 3,
			format: 'csv',
		});
		const lines = String(generated.output).split('\n');
		expect(lines[0]).toBe('氏名,メールアドレス');
		expect(lines).toHaveLength(4);
		expect(
			(await execute(page, 'generate_dummy_data', { fields: 'ssn' })).isError,
		).toBe(true);
	});

	test('文字化け復元: 候補を返し、画面は変わらない', async ({
		page,
		createToolPage,
	}) => {
		await openWithTools(page, createToolPage, 'mojibake', ['restore_mojibake']);
		const before = await snapshot(page);
		const restored = await execute(page, 'restore_mojibake', {
			text: `縺薙ｓ縺ｫ縺｡縺ｯ縲∽ｸ也阜 ${CANARY}`,
		});
		expect(restored.found).toBe(true);
		expect(restored.candidates).toMatchObject([
			{
				text: `こんにちは、世界 ${CANARY}`,
				actualEncoding: 'UTF-8',
				shownAsEncoding: 'Shift_JIS',
				lostCount: 0,
			},
		]);
		expect(
			await execute(page, 'restore_mojibake', { text: CANARY }),
		).toMatchObject({ found: false, candidates: [] });
		expect(
			(await execute(page, 'restore_mojibake', { text: ' ' })).isError,
		).toBe(true);
		expect(await snapshot(page)).toEqual(before);
		await expectNoLeak(page);
	});

	test('郵便番号: 住所を返し、読み込むのは上2桁の静的ファイルだけ', async ({
		page,
		createToolPage,
	}) => {
		const requested: string[] = [];
		page.on('request', (request) => requested.push(request.url()));
		await openWithTools(page, createToolPage, 'zipcode', ['lookup_zipcode']);
		const before = await snapshot(page);
		const beforeCount = requested.length;

		expect(
			await execute(page, 'lookup_zipcode', { zipcode: '〒100-0001' }),
		).toEqual({
			zipcode: '1000001',
			found: true,
			addresses: [
				{
					prefecture: '東京都',
					city: '千代田区',
					town: '千代田',
					address: '東京都千代田区千代田',
				},
			],
		});
		// 形式が違う入力は通信せずにエラーになる
		expect(
			(await execute(page, 'lookup_zipcode', { zipcode: CANARY })).isError,
		).toBe(true);

		// ツールの実行で増えた通信は、同じサイトの上2桁のファイル1件だけ。
		// WebMCP実行の匿名計測（/api/event、#923）は除いて数える。下の検査はURLの確認で、計測本文に入力が入らないことは webmcp-native.spec.ts で確かめる
		const added = requested
			.slice(beforeCount)
			.map((url) => new URL(url))
			.filter((url) => url.pathname !== '/api/event');
		expect(added.map((url) => url.pathname)).toEqual(['/data/zipcode/10.json']);
		expect(added[0].origin).toBe(new URL(page.url()).origin);
		expect(added[0].search).toBe('');
		// 郵便番号の全桁・下5桁は、URLにも送信内容にも出ない
		const outbound = await page.evaluate(
			() => (window as unknown as McpWindow).__outbound,
		);
		for (const entry of [...outbound, ...requested]) {
			expect(entry).not.toContain('1000001');
			expect(entry).not.toContain('00001');
		}
		expect(await snapshot(page)).toEqual(before);
		await expectNoLeak(page);
	});

	test('電話番号: 解析ライブラリを実行時に読み込んで変換し、画面は変わらない', async ({
		page,
		createToolPage,
	}) => {
		const requested: string[] = [];
		page.on('request', (request) => requested.push(request.url()));
		await openWithTools(page, createToolPage, 'phone-formatter', [
			'format_phone_number',
		]);
		const before = await snapshot(page);

		expect(
			await execute(page, 'format_phone_number', { number: '03-1234-5678' }),
		).toEqual({
			e164: '+81312345678',
			international: '+81 3-1234-5678',
			national: '03-1234-5678',
			rfc3966: 'tel:+81-3-1234-5678',
			numberType: 'fixed',
			numberTypeLabel: '固定電話',
			regionName: '東京23区',
			countryCode: 'JP',
		});
		const invalid = await execute(page, 'format_phone_number', {
			number: CANARY,
		});
		expect(invalid.isError).toBe(true);
		expect(JSON.stringify(invalid)).not.toContain(CANARY);

		// 番号はURLにも送信内容にも出ない
		for (const url of requested) {
			expect(url).not.toContain('312345678');
			expect(url).not.toContain(CANARY);
		}
		const outbound = await page.evaluate(
			() => (window as unknown as McpWindow).__outbound,
		);
		expect(outbound.filter((entry) => entry.includes('312345678'))).toEqual([]);
		expect(await snapshot(page)).toEqual(before);
		await expectNoLeak(page);
	});
});
