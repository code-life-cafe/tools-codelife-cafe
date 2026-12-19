import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolCatalog } from '../../src/lib/tools/catalog.ts';
import {
	buildSideNav,
	getNavLabel,
	getSideNavIndex,
	SIDE_NAV_VISIBLE_LIMIT,
} from '../../src/lib/tools/side-nav.ts';

test('getNavLabel: navTitle があればそれを使う', () => {
	assert.equal(
		getNavLabel({ title: 'Base64エンコード/デコード', navTitle: 'Base64変換' }),
		'Base64変換',
	);
});

test('getNavLabel: 末尾の括弧書き（全角・半角）だけを省く', () => {
	assert.equal(getNavLabel({ title: 'JSON diff（構造比較）' }), 'JSON diff');
	assert.equal(getNavLabel({ title: 'ツール (beta)' }), 'ツール');
	// 途中の括弧は題名の一部なので残す
	assert.equal(
		getNavLabel({ title: '画像（PNG）を圧縮' }),
		'画像（PNG）を圧縮',
	);
	// 括弧書きだけの題名は空にしない
	assert.equal(getNavLabel({ title: '（仮）' }), '（仮）');
});

test('buildSideNav: 現在のツールが先頭で、今のカテゴリの全ツールを過不足なく載せる', () => {
	for (const tool of toolCatalog) {
		const model = buildSideNav(tool.id);
		assert.ok(model.current, `${tool.id}: current がない`);
		const { visible, hidden, total, name } = model.current;
		assert.equal(name, tool.categories[0]);
		assert.equal(visible[0].id, tool.id, `${tool.id}: 先頭が現在地でない`);
		const ids = [...visible, ...hidden].map((t) => t.id);
		const expected = toolCatalog
			.filter((t) => t.categories[0] === tool.categories[0])
			.map((t) => t.id);
		assert.deepEqual([...ids].sort(), [...expected].sort());
		assert.equal(total, expected.length);
		assert.ok(visible.length <= SIDE_NAV_VISIBLE_LIMIT + 1);
		// 1件だけを「すべて表示」に隠さない
		assert.notEqual(hidden.length, 1, `${tool.id}: 1件だけ隠している`);
	}
});

test('buildSideNav: 件数の多いカテゴリは上限までを見せ、残りを hidden に回す', () => {
	const model = buildSideNav('json-formatter');
	assert.ok(model.current);
	assert.equal(model.current.visible.length, SIDE_NAV_VISIBLE_LIMIT);
	assert.equal(
		model.current.hidden.length,
		model.current.total - SIDE_NAV_VISIBLE_LIMIT,
	);
});

test('buildSideNav: 同カテゴリの関連ツールは現在地の直後に並ぶ', () => {
	const self = toolCatalog.find((t) => t.id === 'json-formatter');
	assert.ok(self?.related?.length);
	const sameCategoryRelated = self.related.filter((id) => {
		const tool = toolCatalog.find((t) => t.id === id);
		return tool?.categories[0] === self.categories[0];
	});
	assert.ok(
		sameCategoryRelated.length > 0,
		'前提: 同カテゴリの関連ツールがある',
	);
	const model = buildSideNav('json-formatter');
	assert.equal(model.current?.visible[1].id, sameCategoryRelated[0]);
});

test('buildSideNav: 全ツールがちょうど1回ずつ載る（current と others の重複なし）', () => {
	const model = buildSideNav('base64');
	assert.ok(model.current);
	const ids = [
		...model.current.visible,
		...model.current.hidden,
		...model.others.flatMap((group) => group.tools),
	].map((t) => t.id);
	assert.equal(ids.length, toolCatalog.length);
	assert.equal(new Set(ids).size, toolCatalog.length);
	assert.ok(model.others.every((group) => group.name !== model.current?.name));
});

test('buildSideNav: カタログにないツールでは current を出さず、全カテゴリを others に出す', () => {
	const model = buildSideNav('no-such-tool');
	assert.equal(model.current, null);
	assert.equal(
		model.others.flatMap((group) => group.tools).length,
		toolCatalog.length,
	);
});

test('メニューの表示名は空でなく、同じ名前のツールがない', () => {
	const index = getSideNavIndex();
	const labels = Object.values(index).map((entry) => entry.label);
	assert.equal(labels.length, toolCatalog.length);
	for (const label of labels) assert.ok(label.trim().length > 0);
	assert.equal(new Set(labels).size, labels.length, '表示名が重複している');
});
