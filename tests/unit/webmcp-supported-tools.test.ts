import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { toolCatalog } from '../../src/lib/tools/catalog.ts';
import {
	getWebMcpToolNamesByToolId,
	siteWebMcpToolNames,
} from '../../src/lib/webmcp/supported-tools.ts';

const publishedIds = new Set(
	toolCatalog.filter((t) => t.published !== false).map((t) => t.id),
);

function listFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = path.join(dir, entry.name);
		return entry.isDirectory() ? listFiles(full) : [full];
	});
}

test('supported-tools: 対応表のidはすべて公開カタログに存在する', () => {
	for (const toolId of getWebMcpToolNamesByToolId().keys()) {
		assert.ok(publishedIds.has(toolId), `${toolId} が公開カタログにない`);
	}
});

test('supported-tools: ツール名はページ間で重複せず、各ページに1つ以上ある', () => {
	const all: string[] = [];
	for (const [toolId, names] of getWebMcpToolNamesByToolId()) {
		assert.ok(names.length > 0, `${toolId} にツール名がない`);
		all.push(...names);
	}
	assert.equal(new Set(all).size, all.length);
	for (const name of siteWebMcpToolNames) {
		assert.ok(!all.includes(name), `${name} がツールページ側と重複`);
	}
});

test('supported-tools: 既知の対応ページとツール名を含む', () => {
	const map = getWebMcpToolNamesByToolId();
	assert.deepEqual(map.get('hash'), ['generate_hash']);
	assert.deepEqual(map.get('tax'), ['calc_tax']);
	assert.deepEqual(map.get('unix-time'), ['convert_unix_time']);
	assert.deepEqual(map.get('json-csv'), ['json_to_csv', 'csv_to_json']);
	assert.equal(map.has('image-merge'), false);
	assert.deepEqual([...siteWebMcpToolNames], ['list_tools', 'search_tools']);
});

test('supported-tools: WebMCPを登録するツールコンポーネント数と対応ページ数が一致する', () => {
	// 新しいページで WebMCP を登録したのに対応表（registry など）へ載せ忘れると、
	// llms.txt の対応数が実態より少なくなる。その取りこぼしをここで検知する。
	// ページのコンポーネントは src/components/tools 以外（zipcode・phone-formatter など）にもある
	const componentsDir = path.join(process.cwd(), 'src', 'components');
	const registering = listFiles(componentsDir).filter(
		(file) =>
			/\.(tsx?|astro)$/.test(file) &&
			/provideTools(FromFactory)?\(/.test(readFileSync(file, 'utf8')),
	);
	assert.equal(registering.length, getWebMcpToolNamesByToolId().size);
});
