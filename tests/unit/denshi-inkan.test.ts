import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import {
	arrangeSquareLines,
	DEFAULT_SEAL_SETTINGS,
	formatSealDate,
	type GlyphLookup,
	layoutChars,
	layoutSeal,
	type PlacedChar,
	placeLine,
	renderSealSvg,
	SEAL_FONT_IDS,
	type SealContent,
	type SealGlyph,
	type SealLayout,
	type SealSettings,
	sanitizeSealSettings,
	sealFileName,
	splitChars,
} from '../../src/lib/tools/denshi-inkan.ts';
import { HANKO_FONT_FILES } from '../../src/lib/tools/denshi-inkan-font-files.ts';

const DATA = new URL('../../public/data/hanko/', import.meta.url);

const content = (values: Partial<SealContent>): SealContent => ({
	roundText: '',
	squareText: '',
	dateTop: '',
	date: '2026-12-30',
	dateBottom: '',
	...values,
});
const settings = (values: Partial<SealSettings>): SealSettings => ({
	...DEFAULT_SEAL_SETTINGS,
	...values,
});
function layoutOf(
	values: Partial<SealContent>,
	options: Partial<SealSettings>,
): SealLayout {
	const result = layoutSeal(content(values), settings(options));
	assert.ok(result.ok, JSON.stringify(result));
	return result.layout;
}
function errorOf(
	values: Partial<SealContent>,
	options: Partial<SealSettings>,
): string {
	const result = layoutSeal(content(values), settings(options));
	assert.ok(!result.ok && result.reason === 'invalid', JSON.stringify(result));
	return result.error;
}

const readFont = (file: string) =>
	JSON.parse(readFileSync(new URL(file, DATA), 'utf8')) as {
		license: string;
		unitsPerEm: number;
		glyphs: Record<string, SealGlyph>;
	};
const fonts = Object.fromEntries(
	SEAL_FONT_IDS.map((id) => {
		const basic = readFont(HANKO_FONT_FILES[id].basic.file);
		const extra = readFont(HANKO_FONT_FILES[id].extra.file);
		return [id, { basic, extra }];
	}),
);
const lookup = (id: string): GlyphLookup => ({
	unitsPerEm: fonts[id].basic.unitsPerEm,
	get: (char) => fonts[id].basic.glyphs[char] ?? fonts[id].extra.glyphs[char],
});

/** 字の枠の四隅が、枠線の内側（円または正方形）に入っているか */
function farthestCorner({ cx, cy, width, height }: PlacedChar): number {
	return Math.hypot(
		Math.abs(cx - 500) + width / 2,
		Math.abs(cy - 500) + height / 2,
	);
}

/** 字形の輪郭の点（相対座標の m l q t z）を、絶対座標で返す。曲線は制御点を含める */
function outlinePoints(path: string): [number, number][] {
	const points: [number, number][] = [];
	let [x, y, startX, startY] = [0, 0, 0, 0];
	let control: [number, number] | null = null;
	for (const [, command, rest] of path.matchAll(/([mlqtz])([^mlqtz]*)/g)) {
		const numbers = (rest.match(/-?\d+/g) ?? []).map(Number);
		if (command === 'z') [x, y] = [startX, startY];
		const step = command === 'q' ? 4 : 2;
		for (let i = 0; i < numbers.length; i += step) {
			let next: [number, number] | null = null;
			if (command === 'q') next = [x + numbers[i], y + numbers[i + 1]];
			if (command === 't') {
				next = control ? [2 * x - control[0], 2 * y - control[1]] : [x, y];
			}
			if (next) points.push(next);
			control = next;
			x += numbers[i + step - 2];
			y += numbers[i + step - 1];
			points.push([x, y]);
			if (command === 'm' && i === 0) [startX, startY] = [x, y];
		}
	}
	return points;
}

/** SVG の中の字の輪郭が、中心から縦横にどこまで届くか */
function inkReach(svg: string): number {
	let reach = 0;
	for (const [, matrix, path] of svg.matchAll(
		/transform="matrix\(([^)]+)\)" d="([^"]+)"/g,
	)) {
		const [a, b, c, d, e, f] = matrix.split(' ').map(Number);
		for (const [x, y] of outlinePoints(path)) {
			reach = Math.max(
				reach,
				Math.abs(a * x + c * y + e - 500),
				Math.abs(b * x + d * y + f - 500),
			);
		}
	}
	return reach;
}

describe('splitChars', () => {
	test('空白・改行・異体字セレクターを除き、サロゲートペアを1字にする', () => {
		assert.deepEqual(splitChars(' 佐　藤\t'), ['佐', '藤']);
		assert.deepEqual(splitChars('葛\u{e0100}城'), ['葛', '城']);
		assert.deepEqual(splitChars('𠮷田'), ['𠮷', '田']);
		assert.deepEqual(splitChars('佐\u200b\ufeff\u0007藤'), ['佐', '藤']);
	});
	test('外字と未割り当ての字は、黙って消さずに「書体にない字」として返す', () => {
		assert.deepEqual(splitChars('\ue000田\u{323b0}\u{3fffd}'), [
			'\ue000',
			'田',
			'\u{323b0}',
			'\u{3fffd}',
		]);
		for (const id of SEAL_FONT_IDS) {
			const layout = layoutOf({ roundText: '\ue000田' }, {});
			assert.deepEqual(renderSealSvg(layout, lookup(id), '#d3381c').missing, [
				'\ue000',
			]);
		}
	});
	test('濁点が分かれた字は1字にまとめ、人名の旧字は置き換えない', () => {
		assert.deepEqual(splitChars('か\u3099'), ['が']);
		assert.deepEqual(splitChars('\ufa19'), ['\ufa19']);
	});
});

describe('丸印', () => {
	test('1行は上から下へ、2行目は左の列に並ぶ', () => {
		const one = layoutOf({ roundText: '佐藤' }, {});
		assert.equal(one.shape, 'circle');
		assert.deepEqual(
			one.chars.map((item) => item.char),
			['佐', '藤'],
		);
		assert.equal(one.chars[0].cx, 500);
		assert.ok(one.chars[0].cy < one.chars[1].cy);
		const two = layoutOf({ roundText: '佐藤\n花子' }, {});
		assert.ok(two.chars[0].cx > 500 && two.chars[2].cx < 500);
	});

	test('どの字数・枠の太さでも、字の枠が円の内側にほぼ収まる', () => {
		for (const frame of [0, 4, 10]) {
			for (const roundText of [
				'佐',
				'佐藤',
				'長谷川',
				'勅使河原',
				'あいうえおか',
				'長谷川\nゆう子',
			]) {
				const layout = layoutOf({ roundText }, { frame });
				const inner = 500 - 6 - frame * 10;
				for (const item of layout.chars) {
					assert.ok(
						farthestCorner(item) <= inner * 1.04,
						`${roundText} ${frame}: ${farthestCorner(item)} > ${inner}`,
					);
				}
			}
		}
	});

	test('空なら empty、3行・7文字はエラー、6文字は通る', () => {
		assert.deepEqual(
			layoutSeal(content({ roundText: ' \n　' }), settings({})),
			{
				ok: false,
				reason: 'empty',
			},
		);
		assert.match(errorOf({ roundText: '佐\n藤\n花' }, {}), /2行まで/);
		assert.match(errorOf({ roundText: 'あいうえおかき' }, {}), /6文字まで/);
		assert.equal(layoutOf({ roundText: 'あいうえおか' }, {}).chars.length, 6);
		assert.equal(layoutOf({ roundText: '佐藤\n\n花子\n' }, {}).chars.length, 4);
	});

	test('縦書きでは、長音を横に倒し、小さい字を右上へ寄せる', () => {
		const [sa, bar] = layoutOf({ roundText: 'サー' }, {}).chars;
		assert.equal(sa.rotate, false);
		assert.equal(bar.rotate, true);
		const [ki, small] = layoutOf({ roundText: 'キャ' }, {}).chars;
		assert.ok(small.cx > ki.cx);
	});
});

describe('角印', () => {
	const lines = (name: string, suffix = '') =>
		arrangeSquareLines([...name], [...suffix]).map((line) => line.join(''));

	test('会社の種類の語で行を分け、末尾の字を足す', () => {
		assert.deepEqual(lines('株式会社丸山商事', '之印'), [
			'株式会社',
			'丸山商事',
			'之印',
		]);
		assert.deepEqual(lines('丸山商事株式会社', '之印'), [
			'丸山商事',
			'株式会社',
			'之印',
		]);
		assert.deepEqual(lines('株式会社山田', '之印'), ['株式会社', '山田之印']);
		assert.deepEqual(lines('株式会社'), ['株式', '会社']);
	});
	test('会社の種類の語がなければ正方形に近づける', () => {
		assert.deepEqual(lines('東京都立中央図書館'), [
			'東京都',
			'立中央',
			'図書館',
		]);
		assert.deepEqual(lines('山田太郎', '印'), ['山田太', '郎印']);
		assert.deepEqual(lines('印'), ['印']);
	});
	test('どの長さでも、字を失わず、順番を変えない', () => {
		for (let length = 1; length <= 60; length++) {
			for (const prefix of ['', '株式会社']) {
				const name = prefix + 'あ'.repeat(length);
				assert.equal(lines(name, '之印').join(''), `${name}之印`);
				assert.equal(
					lines(`${'あ'.repeat(length)}${prefix}`, '印').join(''),
					`${'あ'.repeat(length)}${prefix}印`,
				);
			}
		}
	});
	test('改行があればその位置で分け、向きに合わせて並べる', () => {
		const vertical = layoutOf(
			{ squareText: '有限会社\nABC工業' },
			{ kind: 'square', suffix: 'in' },
		);
		assert.equal(vertical.shape, 'square');
		assert.equal(vertical.chars.at(-1)?.char, '印');
		assert.ok(vertical.chars[0].cx > 500 && vertical.chars[4].cx < 500);
		const horizontal = layoutOf(
			{ squareText: '有限会社\nABC工業' },
			{ kind: 'square', direction: 'horizontal' },
		);
		assert.ok(horizontal.chars[0].cy < 500 && horizontal.chars[4].cy > 500);
		assert.ok(horizontal.chars[0].cx < horizontal.chars[1].cx);
	});
	test('枠からはみ出さない', () => {
		for (const squareText of ['印', '株式会社丸山商事', 'あ'.repeat(30)]) {
			const layout = layoutOf({ squareText }, { kind: 'square', frame: 10 });
			for (const { cx, cy, width, height } of layout.chars) {
				assert.ok(Math.abs(cx - 500) + width / 2 <= 394);
				assert.ok(Math.abs(cy - 500) + height / 2 <= 394);
			}
		}
	});
	test('7行・13文字はエラーになる', () => {
		assert.match(
			errorOf({ squareText: 'あ\nい\nう\nえ\nお\nか\nき' }, { kind: 'square' }),
			/6行まで/,
		);
		assert.match(
			errorOf(
				{ squareText: `${'あ'.repeat(12)}\nい${'う'.repeat(11)}` },
				{ kind: 'square', suffix: 'in' },
			),
			/12文字まで/,
		);
	});
});

describe('画像の端', () => {
	test('字数・枠の太さ・文字の大きさのどの組み合わせでも、字が画像の端で切れない', () => {
		const cases: [Partial<SealContent>, Partial<SealSettings>][] = [];
		for (let length = 1; length <= 6; length++) {
			const line = '国'.repeat(length);
			cases.push([{ roundText: line }, { kind: 'round' }]);
			cases.push([{ roundText: `${line}\n${line}` }, { kind: 'round' }]);
		}
		for (const squareText of ['国', '国'.repeat(8), '国'.repeat(30)]) {
			for (const direction of ['vertical', 'horizontal'] as const) {
				cases.push([{ squareText }, { kind: 'square', direction }]);
			}
		}
		// 枠を越えて伸びる字。字形データから選び、一覧の漏れも見つける
		const overhanging = new Set<string>();
		for (const id of SEAL_FONT_IDS) {
			const { basic, extra } = fonts[id];
			for (const [char, [advance, path]] of [
				...Object.entries(basic.glyphs),
				...Object.entries(extra.glyphs),
			]) {
				const em = basic.unitsPerEm;
				if (
					outlinePoints(path).some(
						([x, y]) =>
							Math.abs(x - advance / 2) > em * 0.505 ||
							Math.abs(y + em * 0.38) > em * 0.505,
					)
				) {
					overhanging.add(char);
				}
			}
		}
		assert.ok(overhanging.has('g') && overhanging.size < 60);
		for (const char of overhanging) {
			cases.push([{ roundText: char.repeat(2) }, { kind: 'round' }]);
			for (const direction of ['vertical', 'horizontal'] as const) {
				cases.push([{ squareText: char }, { kind: 'square', direction }]);
				cases.push([
					{ squareText: `AB\n${char}${char}` },
					{ kind: 'square', direction },
				]);
			}
		}
		cases.push([
			{ dateTop: '国'.repeat(12), dateBottom: '国国' },
			{ kind: 'date' },
		]);
		let checked = 0;
		for (const id of SEAL_FONT_IDS) {
			for (const [values, options] of cases) {
				for (const frame of [0, 1, 4, 10]) {
					for (const textScale of [60, 100, 115]) {
						const layout = layoutOf(values, { ...options, frame, textScale });
						const { svg, missing } = renderSealSvg(
							layout,
							lookup(id),
							'#d3381c',
						);
						if (missing.length > 0) continue;
						const reach = inkReach(svg);
						const name = `${id} ${JSON.stringify([values, options, frame, textScale])}: ${reach}`;
						assert.ok(reach > 0 && reach <= 500, name);
						checked++;
					}
				}
			}
		}
		assert.ok(checked > 3000, String(checked));
	});
	test('短い名前では、文字の大きさを100%より大きくできる', () => {
		const heightAt = (textScale: number) =>
			layoutOf({ roundText: '佐藤' }, { textScale }).chars[0].height;
		assert.ok(heightAt(115) > heightAt(100) * 1.1);
	});
});

describe('日付印', () => {
	test('日付の書き方と、和暦の境目', () => {
		assert.equal(formatSealDate('2026-01-05', 'full'), '2026.1.5');
		assert.equal(formatSealDate('2026-01-05', 'short'), "'26.1.5");
		assert.equal(formatSealDate('2026-12-30', 'wareki'), 'R8.12.30');
		assert.equal(formatSealDate('2019-05-01', 'wareki'), 'R1.5.1');
		assert.equal(formatSealDate('2019-04-30', 'wareki'), 'H31.4.30');
		assert.equal(formatSealDate('1989-01-08', 'wareki'), 'H1.1.8');
	});
	test('読めない日付・範囲外は受け付けない', () => {
		for (const date of [
			'',
			'2026-02-30',
			'1989-01-07',
			'2100-01-01',
			'20261-01-01',
		]) {
			assert.equal(formatSealDate(date, 'full'), null, date);
		}
		assert.match(errorOf({ date: '' }, { kind: 'date' }), /日付を/);
	});
	test('上段・下段は12文字まで。空でも日付だけで作れる', () => {
		assert.equal(layoutOf({}, { kind: 'date' }).lines.length, 1);
		assert.equal(
			layoutOf({ dateTop: '承認', dateBottom: '佐藤' }, { kind: 'date' }).lines
				.length,
			3,
		);
		assert.match(
			errorOf({ dateTop: 'あ'.repeat(13) }, { kind: 'date' }),
			/12文字まで/,
		);
	});
	test('どの書体・字数・枠の太さでも、字が円からはみ出さず、区切り線に重ならない', () => {
		for (const id of SEAL_FONT_IDS) {
			for (const frame of [0, 4, 10]) {
				for (const textScale of [60, 100, 115]) {
					for (const text of ['佐', '営業部', 'A.Smith', 'あ'.repeat(12)]) {
						const layout = layoutOf(
							{ dateTop: text, dateBottom: text },
							{ kind: 'date', frame, textScale },
						);
						for (const line of layout.lines) {
							const placed = placeLine(line, lookup(id));
							assert.equal(placed.length, line.chars.length);
							for (const item of placed) {
								const advance =
									((lookup(id).get(item.char)?.[0] ?? 0) / 2000) * item.width;
								const x = Math.abs(item.cx - 500) + advance / 2;
								// 字の上下には余白があるので、枠の高さの84%で比べる
								const y = Math.abs(item.cy - 500) + item.height * 0.42;
								const label = `${id} ${frame} ${textScale} ${text}`;
								if (line.cy !== 500) {
									assert.ok(Math.hypot(x, y) <= 494 - frame * 10, label);
									assert.ok(
										Math.abs(item.cy - 500) - item.height * 0.42 >= 125,
										label,
									);
								} else {
									assert.ok(item.height * 0.42 <= 125 - 20, label);
								}
							}
						}
					}
				}
			}
		}
	});
});

describe('renderSealSvg', () => {
	const svgOf = (
		values: Partial<SealContent>,
		options: Partial<SealSettings>,
		color = '#d3381c',
	) => {
		const layout = layoutOf(values, options);
		return renderSealSvg(layout, lookup('zen-antique'), color, 400);
	};

	test('文字は輪郭で書き、入力した文字列を SVG に入れない', () => {
		const { svg, missing } = svgOf({ roundText: '佐藤' }, {});
		assert.deepEqual(missing, []);
		assert.equal(svg.match(/<path /g)?.length, 2);
		assert.match(
			svg,
			/^<svg [^>]*width="400" height="400" viewBox="0 0 1000 1000">/,
		);
		assert.doesNotMatch(svg, /佐|藤|<text|NaN|undefined|Infinity/);
	});
	test('マークアップを入れても、輪郭だけになる', () => {
		const { svg } = svgOf({ squareText: '<script>"&' }, { kind: 'square' });
		assert.doesNotMatch(svg, /<script|&/);
		assert.equal(svg.match(/<path /g)?.length, 10);
	});
	test('色の形式が違えば既定の色にする', () => {
		const { svg } = svgOf({ roundText: '佐' }, {}, '"/><script>');
		assert.doesNotMatch(svg, /script/);
		assert.match(svg, /fill="#d3381c"/);
	});
	test('枠なしなら枠を描かず、日付印の区切り線は残す', () => {
		assert.match(svgOf({ roundText: '佐' }, {}).svg, /<circle/);
		assert.doesNotMatch(
			svgOf({ roundText: '佐' }, { frame: 0 }).svg,
			/<circle/,
		);
		const date = svgOf({}, { kind: 'date', frame: 0 }).svg;
		assert.equal(date.match(/<rect /g)?.length, 2);
	});
	test('書体にない字は、描かずに知らせる', () => {
		const { svg, missing } = svgOf({ roundText: '𠮷\u{1f600}' }, {});
		assert.deepEqual(missing, ['𠮷', '\u{1f600}']);
		assert.doesNotMatch(svg, /<path/);
	});
});

describe('設定とファイル名', () => {
	test('壊れた値・範囲外の値は直し、入力した内容は受け付けない', () => {
		assert.deepEqual(
			sanitizeSealSettings(
				{
					kind: 'x',
					font: 1,
					color: 'red',
					frame: 99,
					textScale: Number.NaN,
					pngSize: 3,
					roundText: '佐藤',
				},
				DEFAULT_SEAL_SETTINGS,
			),
			{ ...DEFAULT_SEAL_SETTINGS, frame: 10 },
		);
		assert.deepEqual(
			sanitizeSealSettings(null, DEFAULT_SEAL_SETTINGS),
			DEFAULT_SEAL_SETTINGS,
		);
	});
	test('保存名は固定で、氏名を含まない', () => {
		assert.equal(sealFileName('round', 'png'), 'denshi-inkan-round.png');
	});
});

describe('字形データ', () => {
	test('一覧・ファイル名のハッシュ・大きさ・字数が実物と合う', () => {
		const listed: string[] = [];
		for (const id of SEAL_FONT_IDS) {
			for (const part of ['basic', 'extra'] as const) {
				const { file, bytes, count } = HANKO_FONT_FILES[id][part];
				listed.push(file);
				const data = readFileSync(new URL(file, DATA));
				const hash = createHash('sha256')
					.update(data)
					.digest('hex')
					.slice(0, 10);
				assert.equal(file, `${id}-${part}.${hash}.json`);
				assert.equal(data.length, bytes);
				assert.equal(Object.keys(fonts[id][part].glyphs).length, count);
			}
			listed.push(`OFL-${id}.txt`);
		}
		assert.deepEqual(readdirSync(DATA).sort(), listed.sort());
	});
	test('ライセンスの原文と著作権表示が付いている', () => {
		for (const id of SEAL_FONT_IDS) {
			const text = readFileSync(new URL(`OFL-${id}.txt`, DATA), 'utf8');
			assert.match(text, /^Copyright 202\d The .+ Project Authors/);
			assert.match(text, /SIL OPEN FONT LICENSE Version 1\.1/);
			for (const part of ['basic', 'extra'] as const) {
				assert.match(
					fonts[id][part].license,
					/^Copyright .+SIL Open Font License 1\.1/,
				);
			}
		}
	});
	test('よくある氏名・社名・日付の字は、追加の読み込みなしで書ける', () => {
		const chars =
			"佐藤鈴木高橋田中伊渡辺山本村小林加吉齋齊斎邉邊髙﨑濵瀨德株式会社有限之印承認済0123456789.'RHあんアンヴー々ヶ";
		for (const id of SEAL_FONT_IDS) {
			for (const char of chars) {
				assert.ok(fonts[id].basic.glyphs[char], `${id} ${char}`);
			}
		}
	});
	test('path は決めた書き方だけでできている', () => {
		for (const id of SEAL_FONT_IDS) {
			for (const part of ['basic', 'extra'] as const) {
				for (const [char, [advance, path]] of Object.entries(
					fonts[id][part].glyphs,
				)) {
					assert.ok(advance > 0 && advance <= 4000, `${id} ${char} ${advance}`);
					assert.match(path, /^m[-0-9 mlqtz]+z$/, `${id} ${char}`);
				}
			}
		}
	});
	test('使う字の一覧は重複しない', () => {
		assert.deepEqual(layoutChars(layoutOf({ roundText: '佐佐\n木' }, {})), [
			'佐',
			'木',
		]);
	});
});
