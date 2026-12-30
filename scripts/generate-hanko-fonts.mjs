// generate-hanko-fonts.mjs
// 電子印鑑（/denshi-inkan）で使う字形データを、フォントから作って public/data/hanko/ に置く。
//
// - 出力はリポジトリに入れる（郵便番号データと同じ扱い）。ビルドでは動かさない。
// - フォントと解析ライブラリは、版と integrity を固定して npm のレジストリから取得する。
//   package.json には足さない（配るのは変換した結果だけで、実行時にはどちらも使わない）。
// - 字形は変えない。TrueType の座標を2倍にして、省略された中間点も整数で持つ。
// - 書体ごとに basic（第1水準＋人名でよく使う字）と extra（残り）の2ファイルに分ける。
//   字ごとにファイルを分けると、入力した氏名の字が通信から推測できるため、細かく分けない。
//
// 使い方:
//   node scripts/generate-hanko-fonts.mjs           # 作り直す
//   node scripts/generate-hanko-fonts.mjs --check   # 作り直した結果が今のファイルと同じか確かめる

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'scripts/.cache/hanko');
const DEST = join(ROOT, 'public/data/hanko');
const MANIFEST = join(ROOT, 'src/lib/tools/denshi-inkan-font-files.ts');
const checkOnly = process.argv.includes('--check');

/** 字形データの座標の細かさ（1em あたり） */
const UNITS_PER_EM = 2000;

const PARSER = {
	name: 'opentype.js',
	version: '2.0.2',
	integrity:
		'sha512-LliKRkSHBh8+muxnIv+d+C09WDH8KOJWttdsbRDpekgfSet0KkhbVVFPci+W8D+ijV52VhPvTipL+6FuYL0F+w==',
};
const FONTS = [
	{
		id: 'zen-antique',
		version: '5.3.2',
		integrity: 'sha512-IsqxeUR3QRFv0hux95MynLYikg9jFCRgGuOlB/KQHqUM9LRuMR1OISTxAeaAW1XBfet3p1FdmCYDD+AX0vTXew==',
	},
	{
		id: 'yuji-syuku',
		version: '5.3.2',
		integrity: 'sha512-ohrKEU5iy9F3hYWtqEpdaE/xy9u9qjrcz9RUz5ZKrbhN/iabQAdTPeQfUTYEa5CHk49PaUZcWGDKRdftwAQ2uA==',
	},
	{
		id: 'shippori-antique',
		version: '5.3.1',
		integrity: 'sha512-qfH5D3cUdx8LjqjSZEUVc8CB7brMAVdgG65yz3TOaOkCEqko/wFFY7ReaB0VhUQaNL9zGGIZsMxzNquwijxRsQ==',
	},
];

// 第1水準にはないが、氏名・社名でよく使う字。basic に入れて、読み込みを1回で済ませる。
const COMMON_NAME_CHARS =
	'髙﨑齋齊邉邊濵濱瀨德𠮷塚桒栁靑淸眞槇廣國惠榮壽彌龍瀧澤櫻嶋冨祐嶌嶽峯埜渕萬與會濟寶靜曾條縣實圓豐藏穗祿禮乘淨眞顯曻昻晧煌煕熙凛凜檜椙槙遙瑤堯奧莊莉菫蓮薗藪籔杦梛椛珈琲';

async function download({ name, version, integrity }) {
	const base = name.split('/').pop();
	const dir = join(CACHE, `${base}-${version}`);
	const tarball = join(CACHE, `${base}-${version}.tgz`);
	mkdirSync(CACHE, { recursive: true });
	if (!existsSync(tarball)) {
		const url = `https://registry.npmjs.org/${name}/-/${base}-${version}.tgz`;
		const response = await fetch(url);
		if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
		writeFileSync(tarball, Buffer.from(await response.arrayBuffer()));
	}
	const actual = `sha512-${createHash('sha512').update(readFileSync(tarball)).digest('base64')}`;
	if (actual !== integrity) {
		throw new Error(`${name}@${version} の integrity が違います: ${actual}`);
	}
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir);
	execFileSync('tar', ['xzf', tarball, '-C', dir, '--strip-components=1']);
	return dir;
}

/** JIS X 0208 の指定した区の文字 */
function jisRows(from, to) {
	const decoder = new TextDecoder('euc-jp');
	const chars = [];
	for (let row = from; row <= to; row++) {
		for (let cell = 1; cell <= 94; cell++) {
			const text = decoder.decode(Uint8Array.of(0xa0 + row, 0xa0 + cell));
			if ([...text].length === 1 && text !== '\ufffd') chars.push(text);
		}
	}
	return chars;
}

const BASIC = new Set([
	// ASCII（空白を除く）
	...Array.from({ length: 0x7e - 0x21 + 1 }, (_, i) =>
		String.fromCharCode(0x21 + i),
	),
	...jisRows(1, 5), // 記号・英数字・ひらがな・カタカナ
	...jisRows(16, 47), // 第1水準
	...COMMON_NAME_CHARS,
	...'㈱㈲',
]);
BASIC.delete('\u3000');

/** 相対座標の数の並びを、区切りを省いた SVG の path の書き方にする */
function joinNumbers(values) {
	return values
		.map((value, index) => (index > 0 && value >= 0 ? ` ${value}` : `${value}`))
		.join('');
}

function encodePath(commands, scale) {
	let out = '';
	let last = '';
	let x = 0;
	let y = 0;
	let startX = 0;
	let startY = 0;
	let control = null;
	const round = (value) => Math.round(value * scale);
	const put = (letter, values) => {
		const text = joinNumbers(values);
		if (letter === last && letter !== 'm') {
			out += text.startsWith('-') ? text : ` ${text}`;
		} else {
			out += letter + text;
		}
		last = letter;
	};
	for (const command of commands) {
		if (command.type === 'Z') {
			out += 'z';
			last = '';
			x = startX;
			y = startY;
			control = null;
			continue;
		}
		const toX = round(command.x);
		const toY = round(-command.y);
		if (command.type === 'M') {
			put('m', [toX - x, toY - y]);
			startX = toX;
			startY = toY;
			control = null;
		} else if (command.type === 'L') {
			if (toX !== x || toY !== y) put('l', [toX - x, toY - y]);
			control = null;
		} else if (command.type === 'Q') {
			const cx = round(command.x1);
			const cy = round(-command.y1);
			// 制御点が前の制御点の点対称なら、t で省略できる（座標が整数なので誤差は出ない）
			if (control && 2 * x - control[0] === cx && 2 * y - control[1] === cy) {
				put('t', [toX - x, toY - y]);
			} else {
				put('q', [cx - x, cy - y, toX - x, toY - y]);
			}
			control = [cx, cy];
		} else {
			throw new Error(`想定外の path コマンド: ${command.type}`);
		}
		x = toX;
		y = toY;
	}
	return out;
}

function readGlyphs(parse, dir, id) {
	const glyphs = new Map();
	const files = readdirSync(join(dir, 'files'))
		.filter((file) => /-(\d+|latin|latin-ext)-400-normal\.woff$/.test(file))
		.sort();
	for (const file of files) {
		const data = readFileSync(join(dir, 'files', file));
		const font = parse(
			data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
		);
		const scale = UNITS_PER_EM / font.unitsPerEm;
		for (let i = 0; i < font.glyphs.length; i++) {
			const glyph = font.glyphs.get(i);
			for (const unicode of glyph.unicodes ?? []) {
				const char = String.fromCodePoint(unicode);
				if (glyphs.has(char)) continue;
				const advance = Math.round(glyph.advanceWidth * scale);
				const path = encodePath(glyph.path.commands, scale);
				// 幅が 0 の字（前の字に重ねる濁点など）は、1字では置けないので入れない
				if (path && advance > 0) glyphs.set(char, [advance, path]);
			}
		}
	}
	if (glyphs.size < 6000) throw new Error(`${id}: 字が少なすぎます`);
	return glyphs;
}

const parserDir = await download(PARSER);
const opentype = await import(
	pathToFileURL(join(parserDir, 'dist/opentype.mjs')).href
);
const parse = opentype.parse ?? opentype.default.parse;

const sources = [];
for (const font of FONTS) {
	const dir = await download({ ...font, name: `@fontsource/${font.id}` });
	sources.push({
		...font,
		license: readFileSync(join(dir, 'LICENSE'), 'utf8').replaceAll('\r\n', '\n'),
		glyphs: readGlyphs(parse, dir, font.id),
	});
}

// extra は、第2水準と、3書体のうち2つ以上にある漢字。1書体だけの珍しい字で大きくしない。
const level2 = new Set(jisRows(48, 84));
const inTwoFonts = (char) =>
	sources.filter((source) => source.glyphs.has(char)).length >= 2;
const isExtra = (char) =>
	!BASIC.has(char) &&
	(level2.has(char) || (/\p{Script=Han}/u.test(char) && inTwoFonts(char)));

const outputs = new Map();
const manifest = {};
for (const { id, license, glyphs } of sources) {
	const copyright = license.split('\n')[0].trim();
	manifest[id] = {};
	const parts = {
		basic: (char) => BASIC.has(char),
		extra: isExtra,
	};
	for (const [part, filter] of Object.entries(parts)) {
		const entries = [...glyphs]
			.filter(([char]) => filter(char))
			.sort(([a], [b]) => a.codePointAt(0) - b.codePointAt(0));
		const text = JSON.stringify({
			license: `${copyright} / SIL Open Font License 1.1 (/data/hanko/OFL-${id}.txt)`,
			unitsPerEm: UNITS_PER_EM,
			glyphs: Object.fromEntries(entries),
		});
		const hash = createHash('sha256').update(text).digest('hex').slice(0, 10);
		const file = `${id}-${part}.${hash}.json`;
		outputs.set(file, text);
		manifest[id][part] = {
			file,
			bytes: Buffer.byteLength(text),
			count: entries.length,
		};
	}
	outputs.set(`OFL-${id}.txt`, license);
}

const manifestText = `// scripts/generate-hanko-fonts.mjs が作るファイル。手で変えない。
// ファイル名に中身のハッシュが入るので、URL が同じなら中身も同じ。

export const HANKO_FONT_BASE_PATH = '/data/hanko/';

export const HANKO_FONT_FILES = {
${Object.entries(manifest)
	.map(
		([id, parts]) =>
			`\t'${id}': {\n${Object.entries(parts)
				.map(
					([part, { file, bytes, count }]) =>
						`\t\t${part}: {\n\t\t\tfile: '${file}',\n\t\t\tbytes: ${bytes},\n\t\t\tcount: ${count},\n\t\t},`,
				)
				.join('\n')}\n\t},`,
	)
	.join('\n')}
} as const;
`;

if (checkOnly) {
	const problems = [];
	const existing = existsSync(DEST) ? readdirSync(DEST).sort() : [];
	const expected = [...outputs.keys()].sort();
	if (existing.join() !== expected.join()) {
		problems.push(`ファイルの一覧が違います: ${existing} / ${expected}`);
	}
	for (const [file, text] of outputs) {
		if (
			existing.includes(file) &&
			readFileSync(join(DEST, file), 'utf8') !== text
		) {
			problems.push(`${file} の中身が違います`);
		}
	}
	if (readFileSync(MANIFEST, 'utf8') !== manifestText) {
		problems.push('denshi-inkan-font-files.ts が違います');
	}
	if (problems.length) throw new Error(problems.join('\n'));
	console.log('[hanko-fonts] 今のファイルと一致しました');
} else {
	rmSync(DEST, { recursive: true, force: true });
	mkdirSync(DEST, { recursive: true });
	for (const [file, text] of outputs) writeFileSync(join(DEST, file), text);
	writeFileSync(MANIFEST, manifestText);
	console.log(JSON.stringify(manifest, null, 2));
}
