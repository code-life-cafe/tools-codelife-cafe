import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { pngSize, svgToPngBlob, toSvgBlob } from '../../src/lib/svg-export.ts';

describe('toSvgBlob', () => {
	it('XML で使えない制御文字だけを取り除く', async () => {
		const blob = toSvgBlob(
			'<svg>\u0000\u0008\u000b\u000c\u000e\u001f\ufffe\uffff猫\t\r\n😀</svg>',
		);
		assert.equal(await blob.text(), '<svg>猫\t\r\n😀</svg>');
		assert.equal(blob.type, 'image/svg+xml;charset=utf-8');
	});
});

describe('pngSize', () => {
	for (const [title, width, height, scale, expected] of [
		['等倍', 800, 450, 1, { width: 800, height: 450 }],
		['端数は四捨五入する', 234.53, 100.3, 2, { width: 469, height: 201 }],
		['1辺の上限に収める', 20_000, 1_000, 2, { width: 16_384, height: 819 }],
		['画素数の上限に収める', 5_000, 5_000, 2, { width: 4_000, height: 4_000 }],
	] as const) {
		it(`${title}（${width}×${height} の${scale}倍）`, () => {
			assert.deepEqual(pngSize(width, height, scale), expected);
		});
	}
});

describe('svgToPngBlob', () => {
	const globals = globalThis as Record<string, unknown>;
	const originals = ['FileReader', 'Image', 'document'].map(
		(key) => [key, globals[key]] as const,
	);
	afterEach(() => {
		for (const [key, value] of originals) globals[key] = value;
	});

	const png = new Blob(['png'], { type: 'image/png' });

	function stubBrowser({
		imageLoads = true,
		hasContext = true,
		result = png,
	}: {
		imageLoads?: boolean;
		hasContext?: boolean;
		result?: Blob | null;
	}) {
		const calls: unknown[][] = [];
		globals.FileReader = class {
			result = '';
			onload = () => {};
			async readAsDataURL(blob: Blob) {
				const base64 = Buffer.from(await blob.arrayBuffer()).toString('base64');
				this.result = `data:${blob.type};base64,${base64}`;
				this.onload();
			}
		};
		globals.Image = class {
			onload = () => {};
			onerror = () => {};
			set src(url: string) {
				calls.push(['src', url]);
				if (imageLoads) this.onload();
				else this.onerror();
			}
		};
		const context = {
			fillStyle: '',
			fillRect(...rect: number[]) {
				calls.push(['fillRect', this.fillStyle, ...rect]);
			},
			drawImage: (_: unknown, ...rect: number[]) =>
				calls.push(['drawImage', ...rect]),
		};
		globals.document = {
			createElement: () => ({
				getContext: () => (hasContext ? context : null),
				toBlob: (callback: (blob: Blob | null) => void) => callback(result),
			}),
		};
		return calls;
	}

	it('data: URL で読み込み、背景の上に図を描く', async () => {
		const calls = stubBrowser({});
		const options = { width: 30, height: 20, scale: 2, background: '#fff' };
		assert.equal(await svgToPngBlob('<svg>猫\u0002</svg>', options), png);
		const base64 = Buffer.from('<svg>猫</svg>').toString('base64');
		assert.deepEqual(calls, [
			['src', `data:image/svg+xml;charset=utf-8;base64,${base64}`],
			['fillRect', '#fff', 0, 0, 60, 40],
			['drawImage', 0, 0, 60, 40],
		]);
	});

	it('背景を省略すると塗らない（透過のまま）', async () => {
		const calls = stubBrowser({});
		await svgToPngBlob('<svg/>', { width: 30, height: 20 });
		assert.deepEqual(calls.slice(1), [['drawImage', 0, 0, 30, 20]]);
	});

	for (const [title, stub] of [
		['SVG を読み込めない', { imageLoads: false }],
		['canvas を使えない', { hasContext: false }],
		['PNG に変換できない', { result: null }],
	] as const) {
		it(`${title}ときは reject する`, async () => {
			stubBrowser(stub);
			await assert.rejects(svgToPngBlob('<svg/>', { width: 30, height: 20 }));
		});
	}
});

// SVG ファイルの Blob を各ツールで手書きすると、制御文字の除去が抜けて
// 「保存した SVG が開けない」不具合が戻る（#880 候補2）
describe('SVG の書き出し口', () => {
	const SRC_DIR = join(import.meta.dirname, '..', '..', 'src');
	const writesSvgBlob = (source: string) =>
		/new Blob\([^;]*image\/svg\+xml/.test(source);

	it('toSvgBlob を通さずに SVG の Blob を作る場所を増やさない', () => {
		assert.equal(
			writesSvgBlob("new Blob([svg], {\n\ttype: 'image/svg+xml' })"),
			true,
		);
		const writers = readdirSync(SRC_DIR, { recursive: true, encoding: 'utf-8' })
			.filter((path) => /\.tsx?$/.test(path))
			.filter((path) =>
				writesSvgBlob(readFileSync(join(SRC_DIR, path), 'utf-8')),
			)
			.map((path) => path.replaceAll('\\', '/'))
			.sort();
		assert.deepEqual(writers, [
			'lib/svg-export.ts',
			// QRコードの図形だけで、入力した文字は入らない
			'lib/tools/qr-generator.ts',
		]);
	});
});
