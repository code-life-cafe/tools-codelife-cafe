// 文字化け変換の「欠けた文字の推定」で使う、文字のつながりの表を作る。
// 材料は、このリポジトリの日本語の文章だけ（外部の文章やデータは使わない）。
// 使い方: node scripts/generate-mojibake-guess-model.mjs のあと、npm run lint:fix で整形する。
// 文章が少し変わるたびに作り直す必要はない。作り直したら、単体テストで正解率を確かめる。
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import {
	GUESS_END,
	GUESS_START,
	guessModelKey,
} from '../src/lib/tools/mojibake-guess.ts';

const OUTPUT = 'src/lib/tools/mojibake-guess-model.json';
/** この回数より少ないつながりは、表に入れない。 */
const MIN_PAIR_COUNT = Number(process.env.MIN_PAIR_COUNT ?? 2);

const files = execFileSync('git', ['ls-files', 'src', 'docs', 'README.md'], {
	encoding: 'utf8',
})
	.split('\n')
	.filter((file) => /\.(md|ts|tsx|astro)$/.test(file))
	// 文字化けの例を多く含むファイルは、文章の材料にしない。
	.filter((file) => !/mojibake/i.test(file));

const sentences = new Set();
for (const file of files) {
	for (const line of readFileSync(file, 'utf8').split(/\r?\n|"|'|`/)) {
		for (const part of line.split(/(?<=。)/)) {
			const sentence = part.trim();
			if (
				sentence.length >= 5 &&
				/[\u3041-\u3093]/.test(sentence) &&
				!/縺|繧|繝|\ufffd/.test(sentence)
			) {
				sentences.add(sentence);
			}
		}
	}
}

const chars = new Map();
const pairs = new Map();
const add = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
for (const sentence of sentences) {
	let prev = GUESS_START;
	add(chars, prev);
	for (const char of [...sentence, GUESS_END]) {
		const key = guessModelKey(char);
		add(chars, key);
		if (!pairs.has(prev)) pairs.set(prev, new Map());
		add(pairs.get(prev), key);
		prev = key;
	}
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const pack = (map, min) =>
	[...map]
		.filter(([, count]) => count >= min)
		.sort((a, b) => b[1] - a[1] || compare(a[0], b[0]))
		.map(([char, count]) => `${char}${count}`)
		.join('');
const data = { chars: pack(chars, 1), pairs: {} };
for (const [char, next] of [...pairs].sort((a, b) => compare(a[0], b[0]))) {
	const packed = pack(next, MIN_PAIR_COUNT);
	if (packed) data.pairs[char] = packed;
}
const json = `${JSON.stringify(data)}\n`;
writeFileSync(OUTPUT, json);
console.log(
	`${OUTPUT}: 文 ${sentences.size}、文字 ${chars.size}、${Buffer.byteLength(json)} バイト`,
);
