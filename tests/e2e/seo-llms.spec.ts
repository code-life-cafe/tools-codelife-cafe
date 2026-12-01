import { expect, test } from './fixtures/base';

test.describe('Phase 3h: llms.txt & schema.org JSON-LD E2E', () => {
	test('GET /llms.txt が 200 OK で text/plain を返し、主要テキストを含むこと', async ({
		request,
	}) => {
		const response = await request.get('/llms.txt');
		expect(response.status()).toBe(200);
		expect(response.headers()['content-type']).toContain('text/plain');
		const body = await response.text();
		expect(body).toContain('# tools.codelife.cafe');
		expect(body).toContain('## Tools');
		expect(body).toContain('消費税・税込計算');
	});

	test('GET /llms-full.txt が 200 OK で text/plain を返し、詳細リファレンスを含むこと', async ({
		request,
	}) => {
		const response = await request.get('/llms-full.txt');
		expect(response.status()).toBe(200);
		expect(response.headers()['content-type']).toContain('text/plain');
		const body = await response.text();
		expect(body).toContain('# tools.codelife.cafe — Full Reference');
		expect(body).toContain('ハッシュ値計算');
		expect(body).toContain('用途:');
	});

	test('llms.txt に WebMCP の対応範囲が実数で載り、対応ツールの行にツール名が付くこと', async ({
		request,
	}) => {
		const body = await (await request.get('/llms.txt')).text();
		const summary = body.match(
			/WebMCP（document\.modelContext\.registerTool）対応: 公開ツール(\d+)件のうち(\d+)件/,
		);
		expect(summary).not.toBeNull();
		const total = Number(summary?.[1]);
		const supported = Number(summary?.[2]);
		expect(supported).toBeGreaterThan(0);
		expect(supported).toBeLessThan(total);
		expect(body).not.toContain('全対応');
		expect(body).toContain('list_tools / search_tools');

		const toolLines = body.split('\n').filter((line) => line.startsWith('- ['));
		expect(toolLines).toHaveLength(total);
		expect(toolLines.filter((line) => line.includes('[WebMCP: '))).toHaveLength(
			supported,
		);
		expect(toolLines.find((line) => line.includes('/hash/)'))).toContain(
			'[WebMCP: generate_hash]',
		);
		expect(
			toolLines.find((line) => line.includes('/image-merge/)')),
		).not.toContain('[WebMCP:');
	});

	test('llms-full.txt の対応ツールの節にだけ WebMCP 行が出ること', async ({
		request,
	}) => {
		const body = await (await request.get('/llms-full.txt')).text();
		const sections = body.split('\n## ').slice(1);
		const section = (url: string) =>
			sections.find((s) =>
				s.includes(`- URL: https://tools.codelife.cafe${url}\n`),
			);
		expect(section('/tax/')).toContain('- WebMCP: calc_tax');
		expect(section('/json-csv/')).toContain(
			'- WebMCP: json_to_csv, csv_to_json',
		);
		expect(section('/image-merge/')).toBeDefined();
		expect(section('/image-merge/')).not.toContain('WebMCP:');
	});

	test('ツールページ（/hash, /tax）に schema.org JSON-LD script が存在すること', async ({
		page,
	}) => {
		for (const path of ['/hash', '/tax']) {
			await page.goto(path);
			const jsonLdScripts = page.locator('script[type="application/ld+json"]');
			const count = await jsonLdScripts.count();
			expect(count).toBeGreaterThan(0);

			let foundSoftwareApp = false;
			for (let i = 0; i < count; i++) {
				const content = await jsonLdScripts.nth(i).textContent();
				if (content?.includes('SoftwareApplication')) {
					foundSoftwareApp = true;
					break;
				}
			}
			expect(foundSoftwareApp).toBe(true);
		}
	});
});
