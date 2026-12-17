import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

// ダウンロードは共通の downloadBlob（src/lib/download.ts。click 後に遅延して object URL を
// revoke する）を通す。各ツールが a 要素を手書きすると、click 直後の revoke で
// ダウンロードが失敗するブラウザがある（Issue #880 の2）。
const SRC_DIR = join(import.meta.dirname, '..', '..', 'src');

// 手書きを認める場所。data URL を使い、object URL を作らないものだけ。
const ALLOWED = new Set([
	'lib/download.ts',
	// PNG の data URL をそのままダウンロードする（object URL なし）。
	'lib/tools/qr-generator.ts',
	// 設定の書き出し。data URL（object URL なし）。
	'components/tools/drip-coffee-guide/BrewLogSettings.tsx',
]);

function listSources(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return listSources(path);
		return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
	});
}

/** a 要素の download 属性をスクリプトから設定している箇所の数。 */
export function countManualDownloads(source: string): number {
	return (
		source.match(/\.download\s*=[^=]|setAttribute\(\s*['"]download['"]/g)
			?.length ?? 0
	);
}

test('countManualDownloads: download 属性の代入と setAttribute を数える', () => {
	assert.equal(countManualDownloads("a.download = 'x.csv';"), 1);
	assert.equal(countManualDownloads("a.setAttribute('download', name);"), 1);
	assert.equal(countManualDownloads('if (a.download === name) {}'), 0);
	assert.equal(countManualDownloads('<a href={url} download={name}>'), 0);
});

test('ダウンロード用の a 要素を手書きせず、downloadBlob を使う', () => {
	const offenders = listSources(SRC_DIR)
		.map((path) => ({
			path: relative(SRC_DIR, path).replaceAll('\\', '/'),
			count: countManualDownloads(readFileSync(path, 'utf-8')),
		}))
		.filter((item) => item.count > 0 && !ALLOWED.has(item.path));
	assert.deepEqual(offenders, []);
});

test('object URL を作らない例外の場所では、revoke 忘れ・早すぎる revoke が起きない', () => {
	for (const path of ['lib/tools/qr-generator.ts']) {
		const source = readFileSync(join(SRC_DIR, path), 'utf-8');
		assert.equal(source.includes('URL.createObjectURL'), false, path);
		assert.equal(source.includes('URL.revokeObjectURL'), false, path);
	}
	const brewLog = readFileSync(
		join(SRC_DIR, 'components/tools/drip-coffee-guide/BrewLogSettings.tsx'),
		'utf-8',
	);
	assert.equal(brewLog.includes('URL.createObjectURL'), false);
});
