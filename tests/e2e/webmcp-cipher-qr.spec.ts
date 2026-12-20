import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

// Issue #925: /cipher/ とQRコード生成の WebMCP 対応。
// 実ページで document.modelContext.registerTool に登録された実ツールを実行し、
// 結果・UIへの非干渉・入力と出力が通信や保存に出ないことを確認する。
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
	__pendingBeacons: number;
};

const CANARY = 'canarymarkerqz';

// ページスクリプトより先に document.modelContext を差し替え、登録された実ツールを捕捉する。
// 通信は共通fixtureの遮断に頼らず、ページ内のAPI呼び出しを直接記録する。
async function installProbes(page: Page) {
	await page.addInitScript(() => {
		const state = window as unknown as McpWindow;
		state.__mcpTools = [];
		state.__outbound = [];
		state.__pendingBeacons = 0;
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
			// 計測（#923）の本文は Blob。String() では "[object Blob]" になり中身を確かめられないため、読んでから記録する
			if (data instanceof Blob) {
				state.__pendingBeacons += 1;
				void data.text().then((text) => {
					record('beacon', url, text);
					state.__pendingBeacons -= 1;
				});
			} else {
				record('beacon', url, data);
			}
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
			// 計測のセッションID（#923 で WebMCP 実行も計測する）は入力と無関係なので除く
			session: Object.fromEntries(
				Object.entries(read(sessionStorage)).filter(
					([key]) => key !== 'clc_analytics_session_id',
				),
			),
		};
	});
}

/** WebMCP実行の計測（tool_run、source=api）の本文を、読み終わるのを待って返す。 */
async function readRunEvents(
	page: Page,
	expectedCount: number,
): Promise<Record<string, unknown>[]> {
	await expect
		.poll(() =>
			page.evaluate(() => {
				const state = window as unknown as McpWindow;
				return state.__pendingBeacons === 0
					? state.__outbound.filter((entry) =>
							entry.startsWith('beacon /api/event '),
						).length
					: -1;
			}),
		)
		.toBeGreaterThanOrEqual(expectedCount);
	const entries = await page.evaluate(() =>
		(window as unknown as McpWindow).__outbound.filter((entry) =>
			entry.startsWith('beacon /api/event '),
		),
	);
	return entries
		.map(
			(entry) =>
				JSON.parse(entry.slice('beacon /api/event '.length)) as Record<
					string,
					unknown
				>,
		)
		.filter((body) => body.event === 'tool_run')
		.filter(
			(body) =>
				(body.props as { source?: string } | undefined)?.source === 'api',
		);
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

test.describe('WebMCP 暗号・QRコード生成（#925）', () => {
	test('暗号: 変換・復号・総当たりを実行でき、画面は変わらず、入力も結果も外へ出ない', async ({
		page,
		createToolPage,
	}) => {
		await openWithTools(page, createToolPage, 'cipher', [
			'convert_cipher',
			'crack_caesar',
		]);
		await page.getByRole('textbox').first().fill('画面の入力');
		const before = await snapshot(page);

		const encoded = await execute(page, 'convert_cipher', {
			text: CANARY,
			method: 'caesar',
			shift: 3,
		});
		expect(encoded).toEqual({ output: 'fdqdubpdunhutc', notes: [] });
		// 復号の結果（= 目印）も通信や保存に出ないことを確かめるため、暗号文から目印を作る
		expect(
			await execute(page, 'convert_cipher', {
				text: 'fdqdubpdunhutc',
				method: 'caesar',
				shift: 3,
				direction: 'decode',
			}),
		).toEqual({ output: CANARY, notes: [] });
		expect(
			await execute(page, 'convert_cipher', { text: 'SOS', method: 'morse' }),
		).toEqual({ output: '... --- ...', notes: [] });
		expect(
			await execute(page, 'convert_cipher', {
				text: 'こんにちは',
				method: 'kana-grid',
			}),
		).toEqual({ output: '25 03 52 42 61', notes: [] });

		const cracked = (await execute(page, 'crack_caesar', {
			text: 'fdqdubpdunhutc',
			limit: 25,
		})) as {
			candidates: { shift: number; output: string }[];
			totalShifts: number;
		};
		expect(cracked.totalShifts).toBe(25);
		expect(cracked.candidates).toContainEqual(
			expect.objectContaining({ shift: 3, output: CANARY }),
		);

		const missingShift = await execute(page, 'convert_cipher', {
			text: CANARY,
			method: 'caesar',
		});
		expect(missingShift.isError).toBe(true);
		expect(String(missingShift.error)).not.toContain(CANARY);

		// 実行ごとに計測が1件送られ、本文はページ名・経路・重複防止キーだけ（入力・出力・関数名なし）
		const runs = await readRunEvents(page, 6);
		expect(runs).toHaveLength(6);
		for (const run of runs) {
			expect(Object.keys(run.props as object).sort()).toEqual([
				'dedupeKey',
				'source',
				'tool',
			]);
			expect(run.props).toMatchObject({ tool: 'cipher', source: 'api' });
		}
		expect(await snapshot(page)).toEqual(before);
		await expectNoLeak(page);
	});

	test('暗号: ひらがなシーザー・モールスの専用ページでも同じツールが登録される', async ({
		page,
		createToolPage,
	}) => {
		for (const path of ['cipher/caesar-hiragana', 'cipher/morse']) {
			await openWithTools(page, createToolPage, path, [
				'convert_cipher',
				'crack_caesar',
			]);
			expect(
				await execute(page, 'convert_cipher', {
					text: 'あいう',
					method: 'caesar',
					shift: 45,
				}),
			).toEqual({ output: 'んあい', notes: [] });
		}
	});

	test('QRコード生成: SVGを返し、画面のQRコードと入力欄は変わらない', async ({
		page,
		createToolPage,
	}) => {
		await openWithTools(page, createToolPage, 'qr-generator', [
			'generate_qr_code',
		]);
		const before = await snapshot(page);
		const result = await execute(page, 'generate_qr_code', {
			text: `https://example.com/${CANARY}`,
			errorCorrection: 'H',
		});
		expect(String(result.svg)).toMatch(
			/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/,
		);
		expect(String(result.svg)).not.toContain(CANARY);
		await expect(page.getByRole('img', { name: /QR/ })).toHaveCount(0);

		const tooLong = await execute(page, 'generate_qr_code', {
			text: CANARY + 'あ'.repeat(2000),
			errorCorrection: 'H',
		});
		expect(tooLong.isError).toBe(true);
		expect(String(tooLong.error)).toContain('入りきりません');
		expect(String(tooLong.error)).not.toContain(CANARY);
		expect(
			(await execute(page, 'generate_qr_code', { text: ' ' })).isError,
		).toBe(true);

		// 実行ごとに計測が1件送られ、本文はページ名・経路・重複防止キーだけ（入力・出力・関数名なし）
		const runs = await readRunEvents(page, 3);
		expect(runs).toHaveLength(3);
		for (const run of runs) {
			expect(Object.keys(run.props as object).sort()).toEqual([
				'dedupeKey',
				'source',
				'tool',
			]);
			expect(run.props).toMatchObject({ tool: 'qr-generator', source: 'api' });
		}
		expect(await snapshot(page)).toEqual(before);
		await expectNoLeak(page);
	});
});
