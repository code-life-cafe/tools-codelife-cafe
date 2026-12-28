import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolCatalog } from '../../src/lib/tools/catalog.ts';
import {
	getPopularTools,
	POPULAR_TOOL_SLUGS,
} from '../../src/lib/tools/popularity.ts';

test('「よく使われるツール」は8件で、重複がなく、すべてカタログにある', () => {
	assert.equal(POPULAR_TOOL_SLUGS.length, 8);
	assert.equal(new Set(POPULAR_TOOL_SLUGS).size, POPULAR_TOOL_SLUGS.length);
	const ids = new Set(toolCatalog.map((tool) => tool.id));
	for (const slug of POPULAR_TOOL_SLUGS) {
		assert.ok(ids.has(slug), `${slug} がカタログにあること`);
	}
});

test('getPopularTools は、一覧の順のままカタログの項目を返す', () => {
	assert.deepEqual(
		getPopularTools(toolCatalog).map((tool) => tool.id),
		[...POPULAR_TOOL_SLUGS],
	);
});

test('getPopularTools は、カタログにないツールを足さず、カタログの並びに左右されない', () => {
	const reversed = [...toolCatalog].reverse();
	assert.deepEqual(
		getPopularTools(reversed).map((tool) => tool.id),
		[...POPULAR_TOOL_SLUGS],
	);
	const withoutFirst = toolCatalog.filter(
		(tool) => tool.id !== POPULAR_TOOL_SLUGS[0],
	);
	assert.deepEqual(
		getPopularTools(withoutFirst).map((tool) => tool.id),
		POPULAR_TOOL_SLUGS.slice(1),
	);
	assert.deepEqual(getPopularTools([]), []);
});
