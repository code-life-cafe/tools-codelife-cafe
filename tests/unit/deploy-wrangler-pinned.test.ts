import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

// 公開（.github/workflows/deploy.yml の cloudflare/wrangler-action）は、`npm ci` で入った
// wrangler があればそれを使い、無ければその場で新しい版を入れる。wrangler を devDependencies と
// lock で固定しておくと、公開に使う版が Dependabot・7日のクールダウン・npm audit の対象になる。
// アプリのコードからは使っていないが、未使用の依存として消さないこと。
type Manifest = { devDependencies?: Record<string, string> };
type Lock = {
	packages: Record<
		string,
		{
			version?: string;
			resolved?: string;
			integrity?: string;
			devDependencies?: Record<string, string>;
		}
	>;
};

const EXACT_VERSION = /^\d+\.\d+\.\d+$/;

/** 公開に使う wrangler の固定が外れている点を、文で返す。固定されていれば空。 */
export function findWranglerPinProblems(
	manifest: Manifest,
	lock: Lock,
): string[] {
	const spec = manifest.devDependencies?.wrangler;
	if (spec === undefined) {
		return ['package.json の devDependencies に wrangler がない'];
	}
	const problems: string[] = [];
	if (!EXACT_VERSION.test(spec)) {
		problems.push(`wrangler の版が完全一致の指定ではない: ${spec}`);
	}
	if (lock.packages['']?.devDependencies?.wrangler !== spec) {
		problems.push('package-lock.json の指定が package.json と食い違う');
	}
	const locked = lock.packages['node_modules/wrangler'];
	if (!locked) {
		problems.push('package-lock.json に wrangler がない');
		return problems;
	}
	if (EXACT_VERSION.test(spec) && locked.version !== spec) {
		problems.push(
			`package-lock.json の wrangler が別の版: ${locked.version ?? 'なし'}`,
		);
	}
	if (!locked.resolved?.startsWith('https://registry.npmjs.org/wrangler/-/')) {
		problems.push('wrangler の取得元が npm の公式レジストリではない');
	}
	if (!locked.integrity?.startsWith('sha512-')) {
		problems.push('wrangler の integrity がない');
	}
	return problems;
}

const lockOf = (
	spec: string | undefined,
	entry?: Lock['packages'][string],
): Lock => ({
	packages: {
		'': { devDependencies: spec === undefined ? {} : { wrangler: spec } },
		...(entry ? { 'node_modules/wrangler': entry } : {}),
	},
});
const entryOf = (version: string): Lock['packages'][string] => ({
	version,
	resolved: `https://registry.npmjs.org/wrangler/-/wrangler-${version}.tgz`,
	integrity: 'sha512-AAAA',
});

test('findWranglerPinProblems: 固定されていれば空を返す', () => {
	assert.deepEqual(
		findWranglerPinProblems(
			{ devDependencies: { wrangler: '4.1.2' } },
			lockOf('4.1.2', entryOf('4.1.2')),
		),
		[],
	);
});

test('findWranglerPinProblems: 固定が外れた形を見つける', () => {
	const problems = (
		spec: string | undefined,
		lock: Lock = lockOf(spec, entryOf('4.1.2')),
	) =>
		findWranglerPinProblems(
			{ devDependencies: spec === undefined ? {} : { wrangler: spec } },
			lock,
		);

	assert.deepEqual(problems(undefined), [
		'package.json の devDependencies に wrangler がない',
	]);
	assert.deepEqual(findWranglerPinProblems({}, lockOf(undefined)), [
		'package.json の devDependencies に wrangler がない',
	]);
	for (const loose of ['^4.1.2', '~4.1.2', '4', '4.x', 'latest', '>=4.1.2']) {
		assert.deepEqual(
			problems(loose),
			[`wrangler の版が完全一致の指定ではない: ${loose}`],
			loose,
		);
	}
	assert.deepEqual(problems('4.1.2', lockOf('4.1.1', entryOf('4.1.2'))), [
		'package-lock.json の指定が package.json と食い違う',
	]);
	assert.deepEqual(problems('4.1.2', lockOf('4.1.2')), [
		'package-lock.json に wrangler がない',
	]);
	assert.deepEqual(problems('4.1.2', lockOf('4.1.2', entryOf('4.1.3'))), [
		'package-lock.json の wrangler が別の版: 4.1.3',
	]);
	assert.deepEqual(
		problems(
			'4.1.2',
			lockOf('4.1.2', {
				version: '4.1.2',
				resolved: 'https://example.com/wrangler-4.1.2.tgz',
			}),
		),
		[
			'wrangler の取得元が npm の公式レジストリではない',
			'wrangler の integrity がない',
		],
	);
});

test('公開に使う wrangler が devDependencies と lock で固定されている', () => {
	const read = (name: string) =>
		JSON.parse(readFileSync(join(process.cwd(), name), 'utf8'));
	assert.deepEqual(
		findWranglerPinProblems(
			read('package.json') as Manifest,
			read('package-lock.json') as Lock,
		),
		[],
	);
});
