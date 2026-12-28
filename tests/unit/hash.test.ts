// 実行方法: npm run test:unit（Node 22 の型ストリッピングで .ts を直接実行）
// 単体実行: node --test tests/unit/hash.test.ts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { crc32 as nodeCrc32 } from 'node:zlib';
import {
	compareHash,
	createCrc32,
	createMd5,
	detectAlgorithmByLength,
	hashFile,
	hashText,
	normalizeHash,
	parseExpectedHash,
	validateHashFile,
} from '../../src/lib/tools/hash.ts';

const MB = 1024 * 1024;

function nodeHash(algorithm: string, data: string | Uint8Array): string {
	return createHash(algorithm).update(data).digest('hex');
}

test('MD5: 既知のテストベクトル', async () => {
	const vectors: [string, string][] = [
		['', 'd41d8cd98f00b204e9800998ecf8427e'],
		['abc', '900150983cd24fb0d6963f7d28e17f72'],
		['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
	];
	for (const [input, expected] of vectors) {
		const { md5 } = await hashText(input, ['md5']);
		assert.equal(md5, expected, `MD5("${input}")`);
	}
});

test('MD5: パディング境界の入力長 55/56/57/64/65 bytes', async () => {
	for (const n of [55, 56, 57, 64, 65]) {
		const input = 'a'.repeat(n);
		const { md5 } = await hashText(input, ['md5']);
		assert.equal(md5, nodeHash('md5', input), `length=${n}`);
	}
});

test('MD5: インクリメンタル計算がチャンクサイズに依存しない', () => {
	const data = new TextEncoder().encode(`${'x'.repeat(1000)}こんにちは🍣`);
	const expected = nodeHash('md5', data);
	for (const chunkSize of [1, 3, 63, 64, 65, data.length]) {
		const hasher = createMd5();
		for (let i = 0; i < data.length; i += chunkSize) {
			hasher.update(data.subarray(i, i + chunkSize));
		}
		assert.equal(hasher.digest(), expected, `chunkSize=${chunkSize}`);
	}
});

test('MD5: ランダムデータで node:crypto とクロスチェック', () => {
	for (const len of [0, 1, 100, 4096, 100_000]) {
		const data = new Uint8Array(len);
		for (let i = 0; i < len; i++) data[i] = (i * 31 + 7) % 256;
		const hasher = createMd5();
		hasher.update(data);
		assert.equal(hasher.digest(), nodeHash('md5', data), `length=${len}`);
	}
});

test('CRC32: 既知のテストベクトル（ゼロ埋め8桁・小文字）', () => {
	const vectors: [string, string][] = [
		['', '00000000'],
		['abc', '352441c2'],
		['123456789', 'cbf43926'],
	];
	for (const [input, expected] of vectors) {
		const hasher = createCrc32();
		hasher.update(new TextEncoder().encode(input));
		const result = hasher.digest();
		assert.equal(result, expected, `CRC32("${input}")`);
		assert.equal(result.length, 8, '常に8桁');
		assert.match(result, /^[0-9a-f]{8}$/, '小文字hex・負値にならない');
	}
});

test('hashText: SHA系の既知ベクトル', async () => {
	const results = await hashText('abc', ['sha1', 'sha256', 'sha512']);
	assert.equal(results.sha1, 'a9993e364706816aba3e25717850c26c9cd0d89d');
	assert.equal(
		results.sha256,
		'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
	);
	assert.equal(results.sha512, nodeHash('sha512', 'abc'));
});

test('hashText: 空文字列・日本語・絵文字で全アルゴリズム一致', async () => {
	for (const input of [
		'',
		'こんにちは世界',
		'絵文字🍣🎉テスト',
		'mixed 日本語 text',
	]) {
		const results = await hashText(input, [
			'md5',
			'sha1',
			'sha256',
			'sha512',
			'crc32',
		]);
		const bytes = new TextEncoder().encode(input);
		assert.equal(results.md5, nodeHash('md5', bytes), `md5("${input}")`);
		assert.equal(results.sha1, nodeHash('sha1', bytes), `sha1("${input}")`);
		assert.equal(
			results.sha256,
			nodeHash('sha256', bytes),
			`sha256("${input}")`,
		);
		assert.equal(
			results.sha512,
			nodeHash('sha512', bytes),
			`sha512("${input}")`,
		);
		assert.match(results.crc32 ?? '', /^[0-9a-f]{8}$/);
	}
});

test('hashFile: チャンク経路とフルバッファ経路が hashText と一致', async () => {
	const content = 'CODE:LIFE hash test データ🍣'.repeat(10);
	const file = new File([content], 'test.txt');
	const fromFile = await hashFile(
		file,
		['md5', 'sha1', 'sha256', 'sha512', 'crc32'],
		undefined,
		7, // 小さいチャンクサイズでバッファ境界を跨がせる
	);
	const fromText = await hashText(content, [
		'md5',
		'sha1',
		'sha256',
		'sha512',
		'crc32',
	]);
	assert.deepEqual(fromFile, fromText);
});

test('hashFile: 計算の分割（読み取りチャンク・計算スライスの境界）でも結果が変わらず、途中で主スレッドへ戻る', async () => {
	const content = 'CODE:LIFE hash test データ🍣'.repeat(10);
	const file = new File([content], 'test.txt');
	let yields = 0;
	const fromFile = await hashFile(
		file,
		['md5', 'sha1', 'sha256', 'sha512', 'crc32'],
		undefined,
		7, // 読み取りチャンク
		{
			sliceSize: 3, // 7バイトのチャンクを 3・3・1 に分けて計算する
			yieldIntervalMs: 0,
			yieldToMain: async () => {
				yields++;
			},
		},
	);
	const fromText = await hashText(content, [
		'md5',
		'sha1',
		'sha256',
		'sha512',
		'crc32',
	]);
	assert.deepEqual(fromFile, fromText);
	const size = new TextEncoder().encode(content).length;
	const fullChunks = Math.floor(size / 7);
	const rest = size % 7;
	const expectedSlices = fullChunks * 3 + Math.ceil(rest / 3);
	// MD5/CRC32 はスライスごと、SHA系は digest の前に1回ずつ（3種）戻る
	assert.equal(yields, expectedSlices + 3);
});

test('hashFile: 既定の分割で数MBの入力が node:crypto・zlib と一致する', async () => {
	// 256KiB スライス・1MiB+1 チャンクの両方の境界を跨ぐ長さ
	const size = 3 * MB + 12345;
	const bytes = new Uint8Array(size);
	let x = 0x12345678;
	for (let i = 0; i < size; i++) {
		x = (Math.imul(x, 1103515245) + 12345) | 0;
		bytes[i] = x >>> 24;
	}
	const file = new File([bytes], 'big.bin');
	const results = await hashFile(file, ['md5', 'crc32'], undefined, MB + 1);
	assert.equal(results.md5, nodeHash('md5', bytes));
	assert.equal(
		results.crc32,
		(nodeCrc32(bytes) >>> 0).toString(16).padStart(8, '0'),
	);
});

test('hashFile: 前回から間隔が空くまでは主スレッドへ戻さない', async () => {
	const file = new File(['a'.repeat(100)], 'interval.txt');
	let clock = 0;
	let yields = 0;
	const results = await hashFile(file, ['md5'], undefined, 100, {
		sliceSize: 10,
		yieldIntervalMs: 50,
		now: () => clock,
		yieldToMain: async () => {
			yields++;
		},
	});
	assert.equal(yields, 0, '時間が進まなければ戻さない');
	assert.equal(results.md5, nodeHash('md5', 'a'.repeat(100)));

	clock = 0;
	yields = 0;
	await hashFile(file, ['md5'], undefined, 100, {
		sliceSize: 10,
		yieldIntervalMs: 50,
		now: () => {
			clock += 20; // 呼ぶたびに20ms進む
			return clock;
		},
		yieldToMain: async () => {
			yields++;
		},
	});
	assert.ok(yields > 0 && yields < 10, `間引いて戻す（${yields}回）`);
});

test('hashFile: SHA系だけなら計算スライスでは戻らず、digest の前に1回戻る', async () => {
	const file = new File(['b'.repeat(100)], 'sha-only.txt');
	let yields = 0;
	const results = await hashFile(file, ['sha256'], undefined, 100, {
		sliceSize: 10,
		yieldIntervalMs: 0,
		yieldToMain: async () => {
			yields++;
		},
	});
	assert.equal(yields, 1);
	assert.equal(results.sha256, nodeHash('sha256', 'b'.repeat(100)));
});

test('hashFile: 空ファイル', async () => {
	const file = new File([], 'empty.txt');
	const results = await hashFile(file, ['md5', 'sha256', 'crc32']);
	assert.equal(results.md5, 'd41d8cd98f00b204e9800998ecf8427e');
	assert.equal(results.crc32, '00000000');
	assert.equal(results.sha256, nodeHash('sha256', new Uint8Array(0)));
});

test('hashFile: onProgress が単調増加し最後に100になる', async () => {
	const file = new File(['a'.repeat(1000)], 'progress.txt');
	const values: number[] = [];
	await hashFile(file, ['md5', 'sha256'], (p) => values.push(p), 100);
	assert.ok(values.length > 0);
	for (let i = 1; i < values.length; i++) {
		assert.ok(values[i] >= values[i - 1], '単調増加');
	}
	assert.equal(values[values.length - 1], 100);
});

test('validateHashFile: 256MB上限と警告段階', () => {
	assert.deepEqual(validateHashFile({ size: 99 * MB }), {
		ok: true,
		warnLevel: 'none',
	});
	assert.deepEqual(validateHashFile({ size: 150 * MB }), {
		ok: true,
		warnLevel: 'large',
	});
	assert.deepEqual(validateHashFile({ size: 250 * MB }), {
		ok: true,
		warnLevel: 'huge',
	});
	assert.deepEqual(validateHashFile({ size: 257 * MB }), {
		ok: false,
		reason: 'too-large-file',
	});
	// 境界値: ちょうど100MB/200MB/256MBは超過扱いにしない
	assert.deepEqual(validateHashFile({ size: 100 * MB }), {
		ok: true,
		warnLevel: 'none',
	});
	assert.deepEqual(validateHashFile({ size: 200 * MB }), {
		ok: true,
		warnLevel: 'large',
	});
	assert.deepEqual(validateHashFile({ size: 256 * MB }), {
		ok: true,
		warnLevel: 'huge',
	});
});

test('normalizeHash / compareHash: 大文字小文字・空白・ハイフンの揺れを吸収', () => {
	assert.equal(normalizeHash('  AB-CD ef\t12  '), 'abcdef12');
	assert.ok(compareHash('ABCDEF12', 'ab-cd-ef-12'));
	assert.ok(
		compareHash(
			'900150983cd24fb0d6963f7d28e17f72',
			' 90015098 3CD24FB0 D6963F7D 28E17F72 ',
		),
	);
	assert.ok(!compareHash('abcdef12', 'abcdef13'));
});

test('detectAlgorithmByLength: 長さによる判定', () => {
	assert.equal(detectAlgorithmByLength('352441c2'), 'crc32');
	assert.equal(
		detectAlgorithmByLength('900150983cd24fb0d6963f7d28e17f72'),
		'md5',
	);
	assert.equal(detectAlgorithmByLength('a'.repeat(40)), 'sha1');
	assert.equal(detectAlgorithmByLength('A'.repeat(64)), 'sha256');
	assert.equal(detectAlgorithmByLength('f'.repeat(128)), 'sha512');
	assert.equal(detectAlgorithmByLength('abc'), null);
	assert.equal(detectAlgorithmByLength('z'.repeat(32)), null, '非hexはnull');
	assert.equal(detectAlgorithmByLength(''), null);
});

const ABC_SHA256 =
	'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

test('parseExpectedHash: 裸のハッシュ値は従来どおり（大文字・区切り・前後空白・改行）', () => {
	assert.deepEqual(parseExpectedHash(`  ${ABC_SHA256.toUpperCase()}\n`), {
		ok: true,
		hash: ABC_SHA256,
		algorithm: 'sha256',
		fileName: null,
	});
	const grouped = parseExpectedHash(' 90015098 3CD24FB0 D6963F7D 28E17F72 ');
	assert.ok(grouped.ok && grouped.algorithm === 'md5' && !grouped.fileName);
});

test('parseExpectedHash: GNU形式（テキスト・バイナリ）の1行からハッシュとファイル名を抽出', () => {
	assert.deepEqual(parseExpectedHash(`${ABC_SHA256}  sample.txt`), {
		ok: true,
		hash: ABC_SHA256,
		algorithm: 'sha256',
		fileName: 'sample.txt',
	});
	assert.deepEqual(parseExpectedHash(`${ABC_SHA256} *sample file.bin\r\n`), {
		ok: true,
		hash: ABC_SHA256,
		algorithm: 'sha256',
		fileName: 'sample file.bin',
	});
	const upper = parseExpectedHash(`${ABC_SHA256.toUpperCase()}  日本語.txt`);
	assert.ok(
		upper.ok && upper.hash === ABC_SHA256 && upper.fileName === '日本語.txt',
	);
	// ファイル名が16進文字だけでもGNU形式として扱う
	const hexName = parseExpectedHash(`${ABC_SHA256}  deadbeef`);
	assert.ok(hexName.ok && hexName.fileName === 'deadbeef');
	// HTML風の文字列は抽出値としてそのまま返す（描画側でエスケープ）
	const html = parseExpectedHash(`${ABC_SHA256}  <img src=x onerror=1>`);
	assert.ok(html.ok && html.fileName === '<img src=x onerror=1>');
});

test('parseExpectedHash: GNUのエスケープ形式（行頭 \\ ・ファイル名内の \\\\ と \\n）', () => {
	// sha256sum は ファイル名に \\ や改行を含むと行頭に \\ を付けて出力する
	const backslash = parseExpectedHash(`\\${ABC_SHA256}  dir\\\\file.txt`);
	assert.ok(backslash.ok && backslash.hash === ABC_SHA256);
	assert.ok(backslash.ok && backslash.fileName === 'dir\\file.txt');
	const newline = parseExpectedHash(`\\${ABC_SHA256}  a\\nb.txt`);
	assert.ok(newline.ok && newline.fileName === 'a\nb.txt');
	// エスケープ印なしの \\ はファイル名の一部としてそのまま扱う
	const literal = parseExpectedHash(`${ABC_SHA256}  a\\nb.txt`);
	assert.ok(literal.ok && literal.fileName === 'a\\nb.txt');
	// 未定義のエスケープは拒否
	assert.deepEqual(parseExpectedHash(`\\${ABC_SHA256}  a\\xb.txt`), {
		ok: false,
		reason: 'invalid-line',
	});
});

test('parseExpectedHash: 16進のみのファイル名でも別アルゴリズムに化けない（GNU優先）', () => {
	const md5 = '900150983cd24fb0d6963f7d28e17f72';
	// MD5(32桁) + 「  deadbeef」= 40桁になってもSHA-1ではなくMD5として扱う
	const collide = parseExpectedHash(`${md5}  deadbeef`);
	assert.ok(collide.ok && collide.algorithm === 'md5');
	assert.ok(
		collide.ok && collide.hash === md5 && collide.fileName === 'deadbeef',
	);
	// 標準入力の出力（ファイル名 -）はファイル名として残る
	for (const hash of [md5, ABC_SHA256]) {
		const stdin = parseExpectedHash(`${hash}  -`);
		assert.ok(stdin.ok && stdin.hash === hash && stdin.fileName === '-');
	}
	// SHA-256(64桁) + 空白 + 64桁 = 128桁でもSHA-512にならない
	const long = parseExpectedHash(`${ABC_SHA256}  ${ABC_SHA256}`);
	assert.ok(
		long.ok && long.algorithm === 'sha256' && long.fileName === ABC_SHA256,
	);
	// 区切りが空白1個の16進グループは従来どおり裸のハッシュ
	const grouped = parseExpectedHash(`${md5.slice(0, 8)} ${md5.slice(8)}`);
	assert.ok(
		grouped.ok && grouped.algorithm === 'md5' && grouped.fileName === null,
	);
});

test('parseExpectedHash: 先頭が空白のファイル名はそのまま保持する', () => {
	// 実際の sha256sum ' leading.txt' の出力（digest + 空白2個 + 空白で始まるファイル名）
	const leading = parseExpectedHash(`${ABC_SHA256}   leading.txt`);
	assert.ok(leading.ok && leading.hash === ABC_SHA256);
	assert.ok(leading.ok && leading.fileName === ' leading.txt');
	const binary = parseExpectedHash(`${ABC_SHA256} * leading.txt`);
	assert.ok(binary.ok && binary.fileName === ' leading.txt');
});

test('parseExpectedHash: 実際のsha256sum出力の \\r エスケープ・末尾空白・空白のみ・タブのファイル名', () => {
	const cr = parseExpectedHash(`\\${ABC_SHA256}  a\\rb`);
	assert.ok(cr.ok && cr.fileName === 'a\rb');
	const trailing = parseExpectedHash(`${ABC_SHA256}  trail `);
	assert.ok(trailing.ok && trailing.fileName === 'trail ');
	const spaceOnly = parseExpectedHash(`${ABC_SHA256}   `);
	assert.ok(spaceOnly.ok && spaceOnly.hash === ABC_SHA256);
	assert.ok(spaceOnly.ok && spaceOnly.fileName === ' ');
	const tab = parseExpectedHash(`${ABC_SHA256}  t\tab`);
	assert.ok(tab.ok && tab.fileName === 't\tab');
	// 裸のハッシュの前後空白（2個以下の末尾空白）は従来どおり裸として扱う
	for (const raw of [` ${ABC_SHA256} `, `${ABC_SHA256}  `, `${ABC_SHA256}\t`]) {
		const bare = parseExpectedHash(raw);
		assert.ok(bare.ok && bare.hash === ABC_SHA256 && bare.fileName === null);
	}
});

test('parseExpectedHash: 実際のsha256sum出力のU+2028/U+2029を含むファイル名', () => {
	const ls = parseExpectedHash(`${ABC_SHA256}  a\u2028b`);
	assert.ok(ls.ok && ls.hash === ABC_SHA256 && ls.fileName === 'a\u2028b');
	const ps = parseExpectedHash(`${ABC_SHA256}  a\u2029b`);
	assert.ok(ps.ok && ps.fileName === 'a\u2029b');
	const escaped = parseExpectedHash(`\\${ABC_SHA256}  a\u2028\\nb`);
	assert.ok(escaped.ok && escaped.fileName === 'a\u2028\nb');
});

test('parseExpectedHash: GNUがそのまま出力する制御文字（BEL・FF・ESC・DEL）を含むファイル名', () => {
	// 実際の sha256sum 出力: x\x07y / x\x0cy / x\x1by / x\x7fy
	for (const ch of ['\u0007', '\u000c', '\u001b', '\u007f']) {
		const parsed = parseExpectedHash(`${ABC_SHA256}  x${ch}y`);
		assert.ok(parsed.ok && parsed.hash === ABC_SHA256);
		assert.ok(parsed.ok && parsed.fileName === `x${ch}y`);
	}
});

test('parseExpectedHash: 複数行マニフェストは成功扱いにしない', () => {
	assert.deepEqual(
		parseExpectedHash(`${ABC_SHA256}  a.txt\n${ABC_SHA256}  b.txt`),
		{ ok: false, reason: 'multi-line' },
	);
	assert.deepEqual(parseExpectedHash(`${ABC_SHA256}\r\n${ABC_SHA256}`), {
		ok: false,
		reason: 'multi-line',
	});
});

test('parseExpectedHash: 空・不正形式・不正文字列は拒否する', () => {
	assert.deepEqual(parseExpectedHash(' \n '), { ok: false, reason: 'empty' });
	// 長さ不一致
	assert.deepEqual(parseExpectedHash(`${ABC_SHA256.slice(1)}  a.txt`), {
		ok: false,
		reason: 'invalid-line',
	});
	// 非16進文字
	assert.deepEqual(parseExpectedHash(`${'g'.repeat(64)}  a.txt`), {
		ok: false,
		reason: 'invalid-line',
	});
	// ファイル名なし／区切りが空白1個（*なし）の不完全行
	assert.equal(
		parseExpectedHash(`${ABC_SHA256} `).ok,
		true,
		'末尾空白のみは裸',
	);
	assert.deepEqual(parseExpectedHash(`${ABC_SHA256} a.txt`), {
		ok: false,
		reason: 'invalid-line',
	});
	assert.deepEqual(parseExpectedHash(`${ABC_SHA256} *`), {
		ok: false,
		reason: 'invalid-line',
	});
	// 無関係な文章中のハッシュは拾わない
	assert.deepEqual(parseExpectedHash(`sha256 is ${ABC_SHA256}  a.txt`), {
		ok: false,
		reason: 'invalid-line',
	});
	// 従来の判定不能（長さ不正の裸）
	assert.deepEqual(parseExpectedHash('abcdef1234'), {
		ok: false,
		reason: 'unknown-length',
	});
});

// --- 名前つきの値と BSD 形式（#1087） ---

test('parseExpectedHash: 「sha256:」などの名前が付いた値は、名前からアルゴリズムを決める（#1087）', () => {
	for (const [input, name] of [
		[`sha256:${ABC_SHA256}`, 'sha256'],
		[`SHA256:${ABC_SHA256.toUpperCase()}`, 'SHA256'],
		[`SHA-256: ${ABC_SHA256}`, 'SHA-256'],
		[`sha256=${ABC_SHA256}`, 'sha256'],
		[`  sha256:${ABC_SHA256}\n`, 'sha256'],
	] as const) {
		assert.deepEqual(
			parseExpectedHash(input),
			{
				ok: true,
				hash: ABC_SHA256,
				algorithm: 'sha256',
				fileName: null,
				declaredName: name,
			},
			input,
		);
	}
	const md5 = '900150983cd24fb0d6963f7d28e17f72';
	assert.deepEqual(parseExpectedHash(`md5:${md5}`), {
		ok: true,
		hash: md5,
		algorithm: 'md5',
		fileName: null,
		declaredName: 'md5',
	});
});

test('parseExpectedHash: 名前と桁数が食い違う値は、食い違いとして断る（#1087）', () => {
	// SHA-256 と書いてあるのに40桁（途中で切れた値）
	assert.deepEqual(parseExpectedHash(`sha256:${ABC_SHA256.slice(0, 40)}`), {
		ok: false,
		reason: 'algorithm-mismatch',
		declaredName: 'sha256',
		declared: 'sha256',
		digestLength: 40,
	});
	// 長さだけなら SHA-256 として通る値でも、名前が違えば通さない
	assert.deepEqual(parseExpectedHash(`sha1:${ABC_SHA256}`), {
		ok: false,
		reason: 'algorithm-mismatch',
		declaredName: 'sha1',
		declared: 'sha1',
		digestLength: 64,
	});
	assert.deepEqual(parseExpectedHash(`MD5 (abc.txt) = ${ABC_SHA256}`), {
		ok: false,
		reason: 'algorithm-mismatch',
		declaredName: 'MD5',
		declared: 'md5',
		digestLength: 64,
	});
	// 対応していない名前の BSD 形式
	assert.deepEqual(parseExpectedHash(`SHA384 (abc.txt) = ${ABC_SHA256}`), {
		ok: false,
		reason: 'algorithm-mismatch',
		declaredName: 'SHA384',
		declared: null,
		digestLength: 64,
	});
});

test('parseExpectedHash: BSD 形式の1行（SHA256 (file) = …）を読む（#1087）', () => {
	for (const line of [
		`SHA256 (abc.txt) = ${ABC_SHA256}`,
		`SHA2-256(abc.txt)= ${ABC_SHA256}`,
		`sha256 (abc.txt) = ${ABC_SHA256.toUpperCase()}`,
	]) {
		const parsed = parseExpectedHash(line);
		assert.ok(parsed.ok, line);
		assert.equal(parsed.hash, ABC_SHA256);
		assert.equal(parsed.algorithm, 'sha256');
		assert.equal(parsed.fileName, 'abc.txt');
	}
});

test('parseExpectedHash: 名前つきの形に見えても、知らない名前や値のない行は従来どおり断る（#1087）', () => {
	for (const input of [
		`sha384:${ABC_SHA256}`,
		'sha256:',
		'sha256:zz',
		'abc: def',
		`constructor:${ABC_SHA256}`,
		`__proto__:${ABC_SHA256}`,
	]) {
		const parsed = parseExpectedHash(input);
		assert.equal(parsed.ok, false, input);
		assert.notEqual(
			parsed.ok ? '' : parsed.reason,
			'algorithm-mismatch',
			input,
		);
	}
	// GNU 形式のファイル名に「sha256:…」が入っていても、GNU 形式として読む
	const gnu = parseExpectedHash(`${ABC_SHA256}  sha256:${ABC_SHA256}`);
	assert.ok(gnu.ok);
	assert.equal(gnu.fileName, `sha256:${ABC_SHA256}`);
	assert.equal(gnu.declaredName, undefined);
});
