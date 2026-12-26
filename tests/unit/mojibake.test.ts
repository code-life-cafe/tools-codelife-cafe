import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
	analyzeMojibake,
	GARBLE_PATTERNS,
	GARBLE_REASON_MESSAGES,
	type GarbledText,
	garbleNotes,
	garbleRestoreLabel,
	garbleSkippedNote,
	garbleText,
	japaneseScore,
	MAX_GARBLE_INPUT_LENGTH,
	MAX_MOJIBAKE_CANDIDATES,
	MAX_MOJIBAKE_INPUT_LENGTH,
	MOJIBAKE_REASON_MESSAGES,
} from '../../src/lib/tools/mojibake.ts';

const utf8 = (text: string) => new TextEncoder().encode(text);
const readAs = (label: string, bytes: Uint8Array | number[]) =>
	new TextDecoder(label).decode(Uint8Array.from(bytes));

// 「こんにちは」の各文字コードでのバイト列（文字コード表から書き起こした固定値）。
const HELLO = 'こんにちは';
const HELLO_SJIS = [0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd];
const HELLO_EUC = [0xa4, 0xb3, 0xa4, 0xf3, 0xa4, 0xcb, 0xa4, 0xc1, 0xa4, 0xcf];

function top(input: string) {
	return analyzeMojibake(input).candidates[0];
}

test('UTF-8 を Shift_JIS として読んだ文字化けを戻す（実際に見かける表示の固定値）', () => {
	const result = analyzeMojibake('縺薙ｓ縺ｫ縺｡縺ｯ縲∽ｸ也阜');
	assert.equal(result.candidates.length, 1);
	const [candidate] = result.candidates;
	assert.equal(candidate.text, 'こんにちは、世界');
	assert.equal(candidate.id, 'utf-8@shift_jis');
	assert.equal(candidate.actual, 'utf-8');
	assert.equal(candidate.shownAs, 'shift_jis');
	assert.equal(candidate.lostCount, 0);
	assert.equal(
		candidate.description,
		'UTF-8 の文章を Shift_JIS として読み込んだ文字化け',
	);
	assert.deepEqual(result.reasons, []);
});

test('UTF-8 を Windows-1252 として読んだ文字化けを戻す', () => {
	// 「日本語」= E6 97 A5 E6 9C AC E8 AA 9E。すべて Windows-1252 で表示できるバイト。
	const candidate = top('æ—¥æœ¬èªž');
	assert.equal(candidate.text, '日本語');
	assert.equal(candidate.id, 'utf-8@windows-1252');
	assert.equal(candidate.lostCount, 0);
	assert.match(candidate.description, /Windows-1252（ISO-8859-1） として/);
	// ひらがなは 0x81（Windows-1252 で未定義）を含む。制御文字 U+0081 が残っていれば戻る。
	const hello = readAs('windows-1252', utf8(HELLO));
	assert.ok(hello.includes('\u0081'));
	assert.equal(top(hello).text, HELLO);
});

test('Windows-1252 の文字化けから制御文字が抜けた場合は、誤った候補を出さずに理由を返す', () => {
	const stripped = readAs('windows-1252', utf8(HELLO)).replaceAll('\u0081', '');
	assert.equal(stripped, 'ã“ã‚“ã«ã¡ã¯');
	const result = analyzeMojibake(stripped);
	assert.deepEqual(result.candidates, []);
	assert.deepEqual(result.reasons, ['latin-incomplete']);
});

test('ISO-8859-1 として読まれ、0x80〜0x9F が制御文字になった文字化けも戻す', () => {
	// 「あ」= E3 81 82。0x81 は Windows-1252 では未定義で、U+0081 として残る。
	const mojibake = String.fromCharCode(0xe3, 0x81, 0x82, 0xe3, 0x81, 0x84);
	const candidate = top(mojibake);
	assert.equal(candidate.text, 'あい');
	assert.equal(candidate.id, 'utf-8@windows-1252');
});

test('Shift_JIS・EUC-JP を Windows-1252 として読んだ文字化けを戻す', () => {
	const sjis = top(readAs('windows-1252', HELLO_SJIS));
	assert.equal(sjis.text, HELLO);
	assert.equal(sjis.id, 'shift_jis@windows-1252');
	const euc = top(readAs('windows-1252', HELLO_EUC));
	assert.equal(euc.text, HELLO);
	assert.equal(euc.id, 'euc-jp@windows-1252');
});

test('EUC-JP を Shift_JIS として読んだ文字化け（半角カタカナの並び）を戻す', () => {
	const mojibake = readAs('shift_jis', HELLO_EUC);
	assert.match(mojibake, /^[\uff61-\uff9f]/, '半角カタカナで始まる');
	const candidate = top(mojibake);
	assert.equal(candidate.text, HELLO);
	assert.equal(candidate.id, 'euc-jp@shift_jis');
	assert.equal(candidate.lostCount, 0);
});

test('Shift_JIS を EUC-JP として読んだ文字化けは、EUC-JP として成立する並びなら戻す', () => {
	// 「実写」= Shift_JIS で 8E C0 8E CA。EUC-JP では 8E が半角カタカナの印なので「ﾀﾊ」と読まれる。
	const mojibake = readAs('euc-jp', [0x8e, 0xc0, 0x8e, 0xca]);
	assert.equal(mojibake, 'ﾀﾊ');
	const result = analyzeMojibake(mojibake);
	const candidate = result.candidates.find(
		(item) => item.id === 'shift_jis@euc-jp',
	);
	assert.equal(candidate?.text, '実写');
	assert.equal(candidate?.lostCount, 0);
});

test('UTF-8 を EUC-JP として読んだ文字化けは、EUC-JP として成立する並びなら戻す', () => {
	// 「漢海」= UTF-8 で E6 BC A2 E6 B5 B7。全バイトが A1 以上なので EUC-JP の3文字として読める。
	const mojibake = readAs('euc-jp', [0xe6, 0xbc, 0xa2, 0xe6, 0xb5, 0xb7]);
	assert.equal(mojibake.length, 3);
	assert.ok(!mojibake.includes('\ufffd'));
	const result = analyzeMojibake(mojibake);
	const candidate = result.candidates.find(
		(item) => item.id === 'utf-8@euc-jp',
	);
	assert.equal(candidate?.text, '漢海');
	assert.equal(candidate?.lostCount, 0);
	assert.equal(result.candidates[0].id, 'utf-8@euc-jp');
});

test('紹介文に載せている Windows-1252 の例（制御文字を含まない）をそのまま戻せる', () => {
	assert.equal(readAs('windows-1252', utf8('日本語')), 'æ—¥æœ¬èªž');
	assert.equal(top('æ—¥æœ¬èªž').text, '日本語');
	assert.equal(top('‚±‚ñ‚É‚¿‚Í').text, HELLO);
});

test('入力に「�」がなくても、欠けのある候補には復元できない理由を返す', () => {
	// サンプルの末尾1文字が抜けた入力（文字の途中までをコピーした場合）。
	const result = analyzeMojibake('縺薙ｓ縺ｫ縺｡縺');
	assert.equal(result.candidates[0].text, 'こんにち\ufffd');
	assert.equal(result.candidates[0].lostCount, 1);
	assert.deepEqual(result.reasons, ['partial-loss']);
	assert.ok(
		MOJIBAKE_REASON_MESSAGES['partial-loss'].includes('復元できません'),
	);
});

test('Windows が読めないバイトを「・」に置き換えた文字化けでは、誤った文字を候補にしない', () => {
	// 「テスト」を Windows が Shift_JIS として読むと「繝・せ繝・」。「・」は失われた2バイト。
	const all = analyzeMojibake('繝・せ繝・');
	assert.deepEqual(all.candidates, []);
	assert.deepEqual(all.reasons, ['has-middle-dot']);
	// 「テストです」= 繝・せ繝医〒縺・（末尾の「す」も欠ける）。読める部分だけを戻す。
	const partial = analyzeMojibake('繝・せ繝医〒縺・');
	assert.equal(partial.candidates[0].text, '\ufffdトで\ufffd');
	assert.ok(partial.reasons.includes('has-middle-dot'));
	for (const candidate of partial.candidates) {
		assert.ok(!candidate.text.includes('チE'), candidate.text);
	}
});

test('文末の1バイトだけが「・」になった文字化けでも、誤った文字を「欠けなし」で出さない', () => {
	// 「リスト」を Windows が Shift_JIS として読むと「繝ｪ繧ｹ繝・」（末尾の 0x88 が「・」）。
	const list = analyzeMojibake('繝ｪ繧ｹ繝・');
	assert.equal(list.candidates[0].text, 'リス\ufffd');
	assert.equal(list.candidates[0].lostCount, 1);
	assert.deepEqual(list.reasons, ['has-middle-dot']);
	// 「テストです」の末尾「す」（E3 81 99）も同じ形で「縺・」になる。
	const desu = analyzeMojibake('縺薙ｓ縺ｫ縺｡縺ｯ縺ｧ縺・');
	assert.equal(desu.candidates[0].text, 'こんにちはで\ufffd');
	for (const candidate of [...list.candidates, ...desu.candidates]) {
		assert.ok(!/[チぁ]E/.test(candidate.text), candidate.text);
	}
});

test('本物の「・」（UTF-8 の 81 45）は置き換えと区別できないので、欠けとして示す', () => {
	// 「マッチE」は「繝槭ャ繝・」になり、Windows が表示した「マット」などと同じ文字列になる。
	const mojibake = readAs('shift_jis', utf8('マッチE'));
	assert.equal(mojibake, '繝槭ャ繝・');
	const result = analyzeMojibake(mojibake);
	assert.equal(result.candidates[0].text, 'マッ\ufffd');
	assert.deepEqual(result.reasons, ['has-middle-dot']);
});

test('閉じのない「$B」が大量に並んでも短時間で終わる', () => {
	const input = '$B'.repeat(MAX_MOJIBAKE_INPUT_LENGTH / 2);
	const started = performance.now();
	const result = analyzeMojibake(input);
	const elapsed = performance.now() - started;
	assert.deepEqual(result.candidates, []);
	assert.ok(elapsed < 500, `${elapsed}ms`);
	// 閉じのある並びが後ろにあれば、手前に閉じのない並びがあっても戻す。
	const mixed = analyzeMojibake(`${'$B'.repeat(50)} $B$3$s$K$A$O(B`);
	assert.ok(mixed.candidates[0].text.endsWith('こんにちは'));
});

test('UTF-8 を Windows-1252 として読む取り違えが2回・3回重なったものを戻す', () => {
	const once = readAs('windows-1252', utf8('文字化けテスト'));
	const twice = readAs('windows-1252', utf8(once));
	const thrice = readAs('windows-1252', utf8(twice));
	const second = top(twice);
	assert.equal(second.text, '文字化けテスト');
	assert.equal(second.id, 'utf-8@windows-1252x2');
	assert.equal(second.times, 2);
	assert.match(second.description, /（2回重なったもの）$/);
	const third = top(thrice);
	assert.equal(third.text, '文字化けテスト');
	assert.equal(third.times, 3);
});

test('BOM 付き UTF-8 を読み違えた場合、BOM を結果に残さない', () => {
	const mojibake = readAs(
		'windows-1252',
		Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8('請求書')]),
	);
	assert.ok(mojibake.startsWith('ï»¿'));
	assert.equal(top(mojibake).text, '請求書');
});

test('ISO-2022-JP の制御文字が抜けた表示を戻す（ASCIIとの混在・ESCが残る場合）', () => {
	const result = analyzeMojibake('Re: $B$3$s$K$A$O(B (test) $B@$3&(B');
	assert.equal(result.candidates.length, 1);
	assert.equal(result.candidates[0].text, 'Re: こんにちは (test) 世界');
	assert.equal(result.candidates[0].id, 'iso-2022-jp@utf-8');
	assert.match(result.candidates[0].description, /ISO-2022-JP（JIS）/);
	assert.equal(
		top('\u001b$B$3$s$K$A$O\u001b(B').text,
		HELLO,
		'ESC が残っていても同じ結果',
	);
	// 「$B」があっても2バイト文字の並びが続かなければ候補にしない。
	assert.deepEqual(analyzeMojibake('price: $B').candidates, []);
	// 閉じの「(B」がない並びは、普通の英数字（$Bill など）と区別できないので候補にしない。
	assert.deepEqual(analyzeMojibake('$B$3$s$K$A$O').candidates, []);
	assert.deepEqual(
		analyzeMojibake('Total: $Billing (B) $Bxyzw').candidates,
		[],
	);
});

test('欠けのある文字化けは「�」を残して部分的に戻し、理由を返す', () => {
	// 実際に見かける表示。「う」「す」「。」などが Shift_JIS で不正な並びになり欠けている。
	const result = analyzeMojibake(
		'縺ゅｊ縺後→縺�＃縺悶＞縺ｾ縺吶�ゅユ繧ｹ繝医〒縺�',
	);
	const [candidate] = result.candidates;
	assert.equal(candidate.id, 'utf-8@shift_jis');
	assert.ok(candidate.lostCount > 0);
	assert.equal(candidate.text, 'ありがと�ざいます�テストで�');
	assert.ok(candidate.text.includes('�'));
	assert.ok(!/�{2}/.test(candidate.text), '連続する欠けは1つにまとめる');
	assert.equal(candidate.lostCount, candidate.text.split('�').length - 1);
	assert.deepEqual(result.reasons, ['has-replacement']);
});

test('欠けたあとで2バイトの区切りがずれても、後ろの文を戻す（EUC-JP を Shift_JIS として読んだ場合）', () => {
	// 「結果をコピーして保存」の EUC-JP バイト列を Shift_JIS として読み、
	// 先頭の2バイトが欠けたものとして「�」に置き換える。
	const eucBytes = [
		0xb7, 0xeb, 0xb2, 0xcc, 0xa4, 0xf2, 0xa5, 0xb3, 0xa5, 0xd4, 0xa1, 0xbc,
		0xa4, 0xb7, 0xa4, 0xc6, 0xca, 0xdd, 0xc2, 0xb8,
	];
	assert.equal(readAs('euc-jp', eucBytes), '結果をコピーして保存');
	// 0xEB を1バイトだけ欠けさせると、残りは1バイトずれた位置から始まる。
	const mojibake = `${readAs('shift_jis', [0xb7])}�${readAs(
		'shift_jis',
		eucBytes.slice(2),
	)}`;
	const candidate = top(mojibake);
	assert.equal(candidate.id, 'euc-jp@shift_jis');
	assert.ok(
		candidate.text.endsWith('果をコピーして保存'),
		`後ろが戻っていない: ${candidate.text}`,
	);
	assert.equal(candidate.lostCount, 1);
});

test('正常な日本語・英数字だけ・空の入力では候補を出さない', () => {
	for (const text of [
		'こんにちは、世界。',
		'株式会社コードライフ 御中',
		'東京都港区芝公園4丁目2-8',
		'ﾊﾝｶｸｶﾀｶﾅ と 全角カタカナ',
		'価格は￥1,200（税込）です。',
		'絵文字😀と記号「…—」を含む文',
	]) {
		const result = analyzeMojibake(text);
		assert.deepEqual(result.candidates, [], text);
		assert.deepEqual(result.reasons, ['no-pattern'], text);
	}
	assert.deepEqual(analyzeMojibake('Hello, world! 123').reasons, [
		'ascii-only',
	]);
	assert.deepEqual(analyzeMojibake('').reasons, ['empty']);
	assert.deepEqual(analyzeMojibake(' \n\t').reasons, ['empty']);
	// 全角スペースだけの入力も、空として扱う。
	assert.deepEqual(analyzeMojibake('　').reasons, ['empty']);
});

test('「?」「�」に置き換わって戻せない入力は、理由を返す', () => {
	const replaced = analyzeMojibake('�����');
	assert.deepEqual(replaced.candidates, []);
	assert.deepEqual(replaced.reasons, ['has-replacement']);
	const question = analyzeMojibake('?????? ????');
	assert.deepEqual(question.candidates, []);
	assert.deepEqual(question.reasons, ['has-question-marks']);
	const both = analyzeMojibake('�� ???');
	assert.deepEqual(both.reasons, ['has-replacement', 'has-question-marks']);
	// 「?」が2つまでなら、普通の文として扱う。
	assert.deepEqual(analyzeMojibake('本当?? そうです').reasons, ['no-pattern']);
});

test('入力長の上限: ちょうどは解析し、1文字超えると解析しない', () => {
	const unit = '縺薙ｓ縺ｫ縺｡縺ｯ'; // 9文字 → こんにちは（5文字）
	const count = Math.floor(MAX_MOJIBAKE_INPUT_LENGTH / unit.length);
	const padding = 'a'.repeat(MAX_MOJIBAKE_INPUT_LENGTH - count * unit.length);
	const exact = unit.repeat(count) + padding;
	assert.equal(exact.length, MAX_MOJIBAKE_INPUT_LENGTH);
	const ok = analyzeMojibake(exact);
	assert.equal(ok.candidates[0].text, HELLO.repeat(count) + padding);
	const over = analyzeMojibake(`${exact}a`);
	assert.deepEqual(over.candidates, []);
	assert.deepEqual(over.reasons, ['too-long']);
	assert.match(MOJIBAKE_REASON_MESSAGES['too-long'], /20,000文字以内/);
});

test('候補は日本語らしい順で、上限件数を超えず、入力と同じ文は含めない', () => {
	// 漢字だけの語は、別の読み方でも漢字の並びになり複数の候補が出る。
	const mojibake = readAs(
		'shift_jis',
		[0xbb, 0xb3, 0xc5, 0xc4, 0xc2, 0xc0, 0xcf, 0xba],
	); // 「山田太郎」の EUC-JP
	const result = analyzeMojibake(mojibake);
	assert.ok(result.candidates.length >= 1);
	assert.ok(result.candidates.length <= MAX_MOJIBAKE_CANDIDATES);
	assert.ok(result.candidates.some((item) => item.text === '山田太郎'));
	for (const candidate of result.candidates) {
		assert.notEqual(candidate.text, mojibake);
		assert.ok(candidate.score > result.inputScore);
	}
	const ids = result.candidates.map((item) => item.id);
	assert.equal(new Set(ids).size, ids.length);
});

test('かなを含む正しい候補を、漢字だけが続く誤った候補より上に出す', () => {
	const eucBytes = [
		0xa5, 0xc7, 0xa1, 0xbc, 0xa5, 0xbf, 0xa4, 0xf2, 0xca, 0xdd, 0xc2, 0xb8,
		0xa4, 0xb7, 0xa4, 0xde, 0xa4, 0xb7, 0xa4, 0xbf,
	];
	assert.equal(readAs('euc-jp', eucBytes), 'データを保存しました');
	const candidate = top(readAs('shift_jis', eucBytes));
	assert.equal(candidate.id, 'euc-jp@shift_jis');
	assert.ok(candidate.text.startsWith('データを'));
});

test('2バイトの並びが偶然 UTF-8 として成立しても、日本語の候補を上に出す', () => {
	// 「表」の EUC-JP（C9 BD）は UTF-8 の「ɽ」としても成立する。
	const mojibake = `Markdown${readAs('windows-1252', [0xc9, 0xbd])}`;
	const result = analyzeMojibake(mojibake);
	assert.equal(result.candidates[0].text, 'Markdown表');
	assert.equal(result.candidates[0].id, 'euc-jp@windows-1252');
});

test('日本語以外（café）も、UTF-8 として欠けなく読めれば候補に含める', () => {
	const result = analyzeMojibake('cafÃ©');
	assert.ok(
		result.candidates.some(
			(item) => item.text === 'café' && item.id === 'utf-8@windows-1252',
		),
	);
});

test('入力は変更せず、同じ入力には同じ結果を返す', () => {
	const input = '縺薙ｓ縺ｫ縺｡縺ｯ';
	const first = analyzeMojibake(input);
	const second = analyzeMojibake(input);
	assert.deepEqual(first, second);
	assert.equal(input, '縺薙ｓ縺ｫ縺｡縺ｯ');
});

test('japaneseScore: かな > 漢字 > 文字化けに多い文字、の順になる', () => {
	assert.equal(japaneseScore('abc 123'), 0);
	assert.equal(japaneseScore('こんにちは'), 3);
	assert.equal(japaneseScore('テスト'), 2);
	assert.equal(japaneseScore('東京'), 1.5);
	assert.ok(japaneseScore('縺薙ｓ縺ｫ縺｡縺ｯ') < 0);
	assert.ok(japaneseScore('ã“ã‚“') < 0);
	assert.equal(japaneseScore('�'), 0, '欠けは採点の対象外');
	// 漢字だけが5文字以上続くと、5文字目以降の点数が下がる。
	assert.equal(japaneseScore('東京都港区'), (1.5 * 4 + 0.25) / 5);
	assert.equal(japaneseScore('東京都港の区'), (1.5 * 5 + 3) / 6);
});

test('理由のメッセージは空でない（empty を除く）', () => {
	for (const [reason, message] of Object.entries(MOJIBAKE_REASON_MESSAGES)) {
		if (reason === 'empty') continue;
		assert.ok(message.length > 10, reason);
	}
});

// ---------------------------------------------------------------------------
// Issue #973: EUC-JP の文章を Shift_JIS として読んだ文字化け（半角カタカナが並ぶ表示）の復元
// ---------------------------------------------------------------------------

let eucJpBytesByChar: Map<string, number[]> | undefined;

/** 文章を EUC-JP のバイト列にする（TextDecoder の逆引き。ASCII はそのまま）。 */
function eucJp(text: string): number[] {
	if (!eucJpBytesByChar) {
		eucJpBytesByChar = new Map();
		for (let lead = 0xa1; lead <= 0xfe; lead++) {
			for (let trail = 0xa1; trail <= 0xfe; trail++) {
				const char = readAs('euc-jp', [lead, trail]);
				if (char !== '\ufffd' && [...char].length === 1) {
					if (!eucJpBytesByChar.has(char)) {
						eucJpBytesByChar.set(char, [lead, trail]);
					}
				}
			}
		}
	}
	const bytes: number[] = [];
	for (const char of text) {
		const mapped =
			char < '\u0080' ? [char.charCodeAt(0)] : eucJpBytesByChar.get(char);
		assert.ok(mapped, `EUC-JP にない文字: ${char}`);
		bytes.push(...mapped);
	}
	return bytes;
}

/**
 * バイト列を、ブラウザ（WHATWG Encoding）と同じ手順で Shift_JIS として読む。
 * Node.js の TextDecoder は、読めない組の扱いがブラウザと違う（先頭バイトのあとの FD・FE を
 * 別の「�」にする、など）。画面に出るのと同じ表示を作るために、読めない組の扱いだけを仕様のとおりに書く:
 * 先頭バイトと次のバイトの組が文字にならないとき、次のバイトが ASCII なら「�」は先頭の1バイト分、
 * ASCII でなければ2バイト分。
 */
function readAsShiftJisInBrowser(bytes: number[]): string {
	let text = '';
	for (let i = 0; i < bytes.length; ) {
		const lead = bytes[i];
		const isLead =
			(lead >= 0x81 && lead <= 0x9f) || (lead >= 0xe0 && lead <= 0xfc);
		if (!isLead) {
			text += lead === 0x80 ? '\u0080' : readAs('shift_jis', [lead]);
			i++;
			continue;
		}
		const trail = bytes[i + 1];
		const char =
			trail === undefined ? '\ufffd' : readAs('shift_jis', [lead, trail]);
		if (char !== '\ufffd' && [...char].length === 1) {
			text += char;
			i += 2;
			continue;
		}
		text += '\ufffd';
		i += trail !== undefined && trail >= 0x80 ? 2 : 1;
	}
	return text;
}

/** EUC-JP で保存した文章を、ブラウザが Shift_JIS として読んだときの表示。 */
function eucJpShownAsShiftJis(source: string): string {
	return readAsShiftJisInBrowser(eucJp(source));
}

describe('analyzeMojibake: EUC-JP の文章を Shift_JIS として読んだ文字化け（#973）', () => {
	test('2バイト目が FA〜FC の漢字が IBM拡張漢字として表示されていても、欠けなく戻して最上位に出す', () => {
		// 「字」= BB FA、「化」= B2 BD。Shift_JIS として読むと FA B2 が「嵂」になる。
		// 「嵂」は Shift_JIS に ED 96 と FA B2 の2つのバイト列があり、FA B2 に戻さないと読み直せない。
		const display = eucJpShownAsShiftJis('文字化けのテストです。');
		assert.equal(display, 'ﾊｸｻ嵂ｽ､ｱ､ﾎ･ﾆ･ｹ･ﾈ､ﾇ､ｹ｡｣');
		const result = analyzeMojibake(display);
		assert.equal(result.candidates[0].text, '文字化けのテストです。');
		assert.equal(result.candidates[0].id, 'euc-jp@shift_jis');
		assert.equal(result.candidates[0].lostCount, 0);
		assert.deepEqual(result.reasons, []);
	});

	test('「�」のとなりに、元の文章にない文字を出さない（1バイトの欠けと2バイトの欠けを区別する）', () => {
		const source = 'やセル内改行を自動で判定';
		const display = eucJpShownAsShiftJis(source);
		// 「ル」の2バイト目と「内」の1バイト目（EB C6）、「改」の2バイト目（FE）、「定」の2バイト目（EA）が「�」になる。
		// 「を」の2バイト目と「自」の1バイト目（F2 BC）は、私用領域の文字（U+E1F3）になる。
		assert.equal(display, '､茹ｻ･\ufffd箚\ufffdｹﾔ､\ue1f3ｫﾆｰ､ﾇﾈｽﾄ\ufffd');
		const candidate = analyzeMojibake(display).candidates.find(
			(item) => item.id === 'euc-jp@shift_jis',
		);
		assert.ok(candidate, '同じ取り違えの候補がない');
		assert.ok(
			isSourceWithGaps(candidate.text, source),
			`元の文章にない文字がある: ${candidate.text}`,
		);
		// 片方のバイトしか残っていない「ル」「内」「改」「定」だけが「�」になり、ほかは読める。
		assert.equal(candidate.text, 'やセ\ufffd行を自動で判\ufffd');
		assert.equal(candidate.lostCount, 2);
	});

	test('2つの文章が同じ表示になる箇所は、どちらの文字も出さずに「�」にする', () => {
		// 「誤り」（B8 ED・A4 EA）と「効占」（B8 FA・C0 EA）は、どちらも「ｸ惕熙」と表示される
		// （Shift_JIS では ED A4 と FA C0 が同じ「惕」になるため）。表示からは区別できない。
		const display = eucJpShownAsShiftJis('誤りが');
		assert.equal(display, 'ｸ惕熙ｬ');
		assert.equal(eucJpShownAsShiftJis('効占が'), display);
		assert.deepEqual(
			analyzeMojibake(display).candidates.map((item) => [
				item.id,
				item.text,
				item.lostCount,
			]),
			[['euc-jp@shift_jis', '\ufffdが', 1]],
		);
	});

	test('2通りに読める箇所で、片方の読み方だけがまれな文字（第2水準の漢字・ギリシャ文字・キリル文字）になるときは、もう片方で読む', () => {
		// [元の文章, 同じ表示になるもう1つの文章]。もう1つのほうは、2通りに読める箇所の2文字目が、
		// 第2水準の漢字（「罟」「椪」「圦」「萓」）か、ギリシャ文字・キリル文字になる。
		const pairs = [
			['博物館', '縛罟館'],
			['作成', '笹椪'],
			['神奈川県', '神奈旋圦'],
			['小川明', '小旋萓'],
			['既存', '喜Ω'],
			['建築', '訣й'],
			['寺谷', '試Й'],
		];
		for (const [source, other] of pairs) {
			const display = eucJpShownAsShiftJis(source);
			assert.equal(
				eucJpShownAsShiftJis(other),
				display,
				`「${source}」と「${other}」が同じ表示にならない`,
			);
			const result = analyzeMojibake(display);
			assert.deepEqual(
				result.candidates.map((item) => [item.id, item.text, item.lostCount]),
				[['euc-jp@shift_jis', source, 0]],
				source,
			);
			assert.deepEqual(result.reasons, [], source);
		}
	});

	test('2通りに読める箇所で、どちらの読み方もまれな文字にならないときは選ばずに「�」にし、理由を知らせる', () => {
		const read = (source: string) => {
			const result = analyzeMojibake(eucJpShownAsShiftJis(source));
			return {
				candidates: result.candidates.map((item) => [
					item.id,
					item.text,
					item.lostCount,
				]),
				reasons: result.reasons,
			};
		};
		// 「作り」と「笹占」: かなと第1水準の漢字で、どちらもありふれた文字。
		assert.equal(
			eucJpShownAsShiftJis('笹占ます'),
			eucJpShownAsShiftJis('作ります'),
		);
		assert.deepEqual(read('作ります'), {
			candidates: [['euc-jp@shift_jis', '\ufffdます', 1]],
			reasons: ['ambiguous-reading'],
		});
		// 「月─」と「憲帖」: 罫線は表や区切りにふつうに使われるので、まれな文字として扱わない。
		assert.equal(eucJpShownAsShiftJis('憲帖火'), eucJpShownAsShiftJis('月─火'));
		assert.deepEqual(read('月─火'), {
			candidates: [['euc-jp@shift_jis', '\ufffd火', 1]],
			reasons: ['ambiguous-reading'],
		});
		// 決められない箇所しかない表示は、候補を出さない（「注①」と「丁鼻」、「建設」と「訣み」、「引用」と「壱英」）。
		// 丸数字などの機種依存の記号も、まれな文字として扱わない。
		for (const [source, other] of [
			['注①', '丁鼻'],
			['建設', '訣み'],
			['引用', '壱英'],
		]) {
			assert.equal(
				eucJpShownAsShiftJis(other),
				eucJpShownAsShiftJis(source),
				`「${source}」と「${other}」が同じ表示にならない`,
			);
			assert.deepEqual(
				read(source),
				{ candidates: [], reasons: ['ambiguous-reading'] },
				source,
			);
		}
		assert.ok(MOJIBAKE_REASON_MESSAGES['ambiguous-reading'].includes('2通り'));
	});

	test('2通りに読める箇所で、片方の読み方だけが規格の外の文字（IBM拡張漢字）になるときは、第2水準の漢字のほうで読む', () => {
		// [元の文章, 同じ表示になるもう1つの文章]。もう1つのほうの2文字目（「皞」「晗」）は、JIS X 0208 にない文字。
		for (const [source, other] of [
			['野澤', '愉皞'],
			['川渕', '旋晗'],
		]) {
			const display = eucJpShownAsShiftJis(source);
			assert.equal(
				eucJpShownAsShiftJis(other),
				display,
				`「${source}」と「${other}」が同じ表示にならない`,
			);
			const result = analyzeMojibake(display);
			assert.deepEqual(
				result.candidates.map((item) => [item.id, item.text, item.lostCount]),
				[['euc-jp@shift_jis', source, 0]],
				source,
			);
			assert.deepEqual(result.reasons, [], source);
		}
		// どちらの読み方も第2水準の漢字になるとき（「川嵜」と「旋鮨」）は、選ばない。
		assert.equal(eucJpShownAsShiftJis('旋鮨'), eucJpShownAsShiftJis('川嵜'));
		const tie = analyzeMojibake(eucJpShownAsShiftJis('川嵜'));
		assert.deepEqual(tie.candidates, []);
		assert.deepEqual(tie.reasons, ['ambiguous-reading']);
	});

	test('2通りに読める箇所がちょうど1文字に当たるときは、第2水準の漢字で読む（もう片方は規格の外の文字）', () => {
		// [元の文章, 同じ表示になるもう1つの文章]。1バイト目が ED・EE の漢字（「邊」「邉」「遽」「輌」「邁」）は、
		// 2バイトがそのまま IBM拡張漢字として表示される。違うのはその1文字だけで、もう1つのほうは
		// JIS X 0208 にない文字（「綷」「綠」「精」の異体字 U+FA1D、「澈」「絈」）になる。
		for (const [source, other] of [
			['渡邊', '渡綷'],
			['渡邉', '渡綠'],
			['急遽', '急\ufa1d'],
			['車輌', '車澈'],
			['邁進', '絈進'],
			['急遽、予定を変更しました。', '急\ufa1d、予定を変更しました。'],
			['業務に邁進してまいります。', '業務に絈進してまいります。'],
		]) {
			const display = eucJpShownAsShiftJis(source);
			assert.equal(
				eucJpShownAsShiftJis(other),
				display,
				`「${source}」と「${other}」が同じ表示にならない`,
			);
			assert.ok(!display.includes('\ufffd'), display);
			const result = analyzeMojibake(display);
			assert.deepEqual(
				result.candidates.map((item) => [item.id, item.text, item.lostCount]),
				[['euc-jp@shift_jis', source, 0]],
				source,
			);
			assert.deepEqual(result.reasons, [], source);
		}
	});

	test('「�」が複数あって文字の区切りが決まらない範囲は「�」にし、ASCII で区切られた別の範囲は読む', () => {
		// 「日本語」の範囲は、「�」が1バイトか2バイトかで2通りに読めて、どちらも EUC-JP の文章として成り立つ。
		// 半角スペースのあとは、新しい文字から始まるので、前の範囲に関係なく読める。
		const display = eucJpShownAsShiftJis('日本語 (EUC-JP) のテストです。');
		assert.equal(display, 'ﾆ\ufffdﾜｸ\ufffd (EUC-JP) ､ﾎ･ﾆ･ｹ･ﾈ､ﾇ､ｹ｡｣');
		const result = analyzeMojibake(display);
		assert.equal(result.candidates[0].id, 'euc-jp@shift_jis');
		assert.equal(result.candidates[0].text, '\ufffd (EUC-JP) のテストです。');
		assert.equal(result.candidates[0].lostCount, 1);
	});

	test('欠けのあとの区切りが2通りに読めても、かなの数がはっきり違えば、かなの多い読み方で読む', () => {
		// 「応」の2バイト目（FE）が「�」になると、後ろは「していませ」とも、1バイトずれた漢字の並びとも読める
		// （どちらも EUC-JP の文章として成り立つ）。ずれた読み方では、かなは「い」の位置の1文字しか現れない。
		// かなが4文字以上少ない読み方は、元の文章ではないとみなして捨てる。
		const display = eucJpShownAsShiftJis('対応していません');
		assert.equal(display, 'ﾂﾐｱ\ufffd､ｷ､ﾆ､､､ﾞ､ｻ､\ufffd');
		assert.deepEqual(
			analyzeMojibake(display).candidates.map((item) => [
				item.id,
				item.text,
				item.lostCount,
			]),
			[['euc-jp@shift_jis', '対\ufffdしていませ\ufffd', 2]],
		);

		// 欠けのあとに長い部分が続く文章で、その部分がまるごと「�」にならない。
		const long = eucJpShownAsShiftJis('入力内容はブラウザ内だけで処理し');
		assert.equal(
			analyzeMojibake(long).candidates[0].text,
			'\ufffd力内容はブラウザ内だけで処\ufffdし',
		);
	});

	test('かなの数の差が小さいときは読み方を選ばずに、区切りの決まらない部分を「�」にする', () => {
		// 「りませ」の3文字ぶんの差では決めない。
		const short = analyzeMojibake(
			eucJpShownAsShiftJis('は入りません'),
		).candidates.find((item) => item.id === 'euc-jp@shift_jis');
		assert.equal(short?.text, 'は\ufffd');

		// 漢字だけが続く部分では、ずれた読み方のほうにかなが現れることがある（2バイト目が A4・A5 の
		// 「海」「造」「船」の直後）。かなの数の差が3のこの例で、ずれた読み方（「こ安ちソ」）を選ばない。
		const source = '理海外造船所';
		const display = eucJpShownAsShiftJis(source);
		assert.equal(display, 'ﾍ\ufffdｳ､ｳｰﾂ､ﾁ･ｽ\ufffd');
		for (const item of analyzeMojibake(display).candidates) {
			if (item.id !== 'euc-jp@shift_jis') continue;
			assert.ok(
				isSourceWithGaps(item.text, source),
				`元の文章にない文字がある: ${item.text}`,
			);
		}
	});

	test('EUC-JP の3バイトの文字（「é」など）があっても、後ろの文字の区切りを合わせて読む', () => {
		// 「é」は EUC-JP で 8F AB B1。Shift_JIS として読むと、8F AB が「将」、B1 が「ｱ」になる。
		const bytes = [...eucJp('caf'), 0x8f, 0xab, 0xb1, ...eucJp(' の文字化け')];
		assert.equal(readAs('euc-jp', bytes), 'café の文字化け');
		const display = readAsShiftJisInBrowser(bytes);
		assert.equal(display, 'caf将ｱ ､ﾎﾊｸｻ嵂ｽ､ｱ');
		const result = analyzeMojibake(display);
		assert.equal(result.candidates[0].id, 'euc-jp@shift_jis');
		assert.equal(result.candidates[0].text, 'café の文字化け');
		assert.equal(result.candidates[0].lostCount, 0);
	});

	test('サイトの紹介文の語句で、候補の「�」以外の部分が元の文章と一致する', () => {
		// どれも、直す前は「�」のとなりや IBM拡張漢字のあとに、元の文章にない漢字が出ていた語句。
		const sources = [
			'文字数',
			'既存の',
			'の日付を',
			'セル修正',
			'種類判定',
			'処理命令',
			'非対応文字',
			'英字A-Z',
			'になるため',
			'安全に伏字',
			'画像への文字入れ',
			'ファイル名や文字の内容を通信',
			'一部の漢字や絵文字は4バイト',
			'変更をJSONパス付きで一覧表示する無料ツール',
			'写真などでは文字のない部分から誤った文字が出ることもあるため',
		];
		for (const source of sources) {
			const candidate = analyzeMojibake(
				eucJpShownAsShiftJis(source),
			).candidates.find((item) => item.id === 'euc-jp@shift_jis');
			// 欠けが多くて候補にならない語句があってもよい。候補を出すなら、元の文章にない文字を入れない。
			if (!candidate) continue;
			assert.ok(
				isSourceWithGaps(candidate.text, source),
				`${source}: 元の文章にない文字がある: ${candidate.text}`,
			);
		}
	});

	test('半角カタカナと記号だけの表示で、逆向きの読み方の漢字だけの候補を、正しい候補より上に出さない', () => {
		const source = 'GitHub Flavored Markdown（GFM）。';
		const display = eucJpShownAsShiftJis(source);
		assert.equal(display, 'GitHub Flavored Markdown｡ﾊGFM｡ﾋ｡｣');
		const result = analyzeMojibake(display);
		assert.equal(result.candidates[0].text, source);
		assert.equal(result.candidates[0].id, 'euc-jp@shift_jis');
		assert.deepEqual(
			result.candidates.filter((item) => item.id === 'shift_jis@euc-jp'),
			[],
			'半角カタカナから作った漢字だけの候補は出さない',
		);

		// 正しい候補が点数の下限に届かない文章でも、半角カタカナから作った漢字だけの候補は出さない。
		const range = analyzeMojibake(eucJpShownAsShiftJis('±3／±5／±10年'));
		assert.deepEqual(
			range.candidates.filter((item) => item.id === 'shift_jis@euc-jp'),
			[],
		);
	});

	test('半角カタカナに漢字や外字がまじる表示でも、半角カタカナから作った漢字の候補を、正しい候補より上に出さない', () => {
		// 「約」の2バイト目と「書」の1バイト目（F3 BD）は、私用領域の文字（U+E2B0）になる。
		const contract = eucJpShownAsShiftJis('契約書');
		assert.equal(contract, 'ｷﾀﾌ\ue2b0\ufffd');
		assert.deepEqual(
			analyzeMojibake(contract).candidates.map((item) => [item.id, item.text]),
			[['euc-jp@shift_jis', '契約\ufffd']],
		);

		// 欠けがなく、漢字が2文字以内の短い表示では、逆向きの読み方の候補も出すが、正しい候補より下に置く。
		const hours = eucJpShownAsShiftJis('9:00\uff5e18:00');
		assert.equal(hours, '9:00｡ﾁ18:00');
		assert.deepEqual(
			analyzeMojibake(hours).candidates.map((item) => [item.id, item.text]),
			[
				['euc-jp@shift_jis', '9:00\uff5e18:00'],
				['shift_jis@euc-jp', '9:00治蔀18:00'],
			],
		);
		// 既存の動き（「席」が上、「実写」が下）は変えない。
		assert.deepEqual(
			analyzeMojibake('ﾀﾊ').candidates.map((item) => [item.id, item.text]),
			[
				['euc-jp@shift_jis', '席'],
				['shift_jis@euc-jp', '実写'],
			],
		);
	});

	test('半角カタカナと「�」だけの入力から、漢字だけの候補を作らない', () => {
		const japanese = eucJpShownAsShiftJis('日本語');
		assert.equal(japanese, 'ﾆ\ufffdﾜｸ\ufffd');
		for (const input of [japanese, '\ufffdｽ', '\ufffdｽ abc \ufffdｽ']) {
			const result = analyzeMojibake(input);
			assert.deepEqual(
				result.candidates.map((item) => `${item.id}: ${item.text}`),
				[],
				input,
			);
			assert.ok(result.reasons.includes('has-replacement'), input);
		}
	});

	test('「�」が1つだけの範囲では、あとに「2バイト目を英字として読める漢字」があっても、「�」のとなりの文字だけが欠ける', () => {
		// 「辣」（EE EC）「逞」（EE F0）「邂」（EE F2）「逅」（EE EF）は、Shift_JIS として読むと、前後の文字のバイトと
		// 組になって IBM拡張漢字として表示される。その表示の文字には Shift_JIS のバイト列が2つあり、片方は2バイト目が
		// ASCII の範囲なので、「2バイト目が FA〜FC の文字のあとに英字が続く」という読み方もできる。この読み方を
		// 成り立つものとして数えると、「�」が1バイトか2バイトかが決まらなくなり、そこまでの文字がまとめて欠けていた。
		const cases = [
			['時には辛辣な意見も必要です。', '\ufffdには辛辣な意見も必要です。'],
			['京都の逞しい職人', '\ufffd都の逞しい職人'],
			['京都で邂逅した。', '\ufffd都で邂逅した。'],
			['満点でも辛辣な評価でした。', '\ufffd点でも辛辣な評価でした。'],
		];
		for (const [source, expected] of cases) {
			const display = eucJpShownAsShiftJis(source);
			assert.equal(display.split('\ufffd').length - 1, 1, source);
			const result = analyzeMojibake(display);
			assert.deepEqual(
				result.candidates.map((item) => [item.id, item.text, item.lostCount]),
				[['euc-jp@shift_jis', expected, 1]],
				source,
			);
		}
	});

	test('「�」のある範囲で、英字が隠れている読み方のほうがかなが多いときは、どちらとも決めずに「�」にする', () => {
		// 「字」（BB FA）のあとの「A」は、Shift_JIS として読むと FA 41 で1文字（「ⅱ」）になり、英字が表示から消える。
		// 範囲の終わりの「�」（「件」の2バイト目）のせいで、「ⅱ」を ED・EE の側のバイト列で読む読み方（英字なし）も
		// 成り立つが、そちらは「の」が別の漢字になる。かなの多い「文字Aの件」の読み方を捨てない。
		const display = eucJpShownAsShiftJis('文字Aの件');
		assert.equal(display, 'ﾊｸｻⅱ､ﾎｷ\ufffd');
		assert.deepEqual(
			analyzeMojibake(display).candidates.map((item) => [item.id, item.text]),
			[['euc-jp@shift_jis', '文\ufffd']],
		);
		// 「�」が別の範囲（ASCII で区切られた前の部分）にあるときは、英字が隠れている読み方しか成り立たない。
		const sentence = eucJpShownAsShiftJis('これは文字Aです。');
		assert.equal(
			analyzeMojibake(sentence).candidates[0].text,
			'こ\ufffd文字Aです。',
		);
	});

	test('英字が隠れている箇所が3つ以上あっても、読み直しをやめずに、ASCII で区切られた範囲ごとに読む', () => {
		// 検証（4回目）の指摘。隠れた英字を 2 までしか数えていなかったので、3つ目で成り立つ読み方がなくなり、
		// 文章全体が、これまでの読み方（「数試」「南」などの誤った文字が入る）に戻っていた。
		const top = (source: string) =>
			analyzeMojibake(eucJpShownAsShiftJis(source)).candidates[0];
		for (const source of [
			'数字A 数字A 数字A',
			'1日AM 2日AM 3日AM',
			'数字Aを数字Bに、数字Cを数字Dに置き換えます。',
		]) {
			assert.equal(top(source).id, 'euc-jp@shift_jis', source);
			assert.equal(top(source).text, source, source);
		}
		// 決められない箇所は「�」になり、ほかの範囲の読み方には響かない。元の文章にない文字は出さない。
		assert.equal(
			top(
				'月曜日AM、火曜日AM、水曜日AMは不在です。今月の予定は文字列で送ります。',
			).text,
			'月曜日AM、火曜日AM、水曜日AMは不在です。今\ufffd予定は文\ufffdで送ります。',
		);
		assert.equal(top('文字a 文字b 文字c').text, '文\ufffd 文\ufffd 文\ufffd');
		// 1つでも3つでも、同じ読み方になる（本番は「自作PC」と読む。決められない形として「�」にする）。
		assert.equal(top('自作PC').text, '自\ufffdC');
		assert.equal(
			top('自作PC 自作PC 自作PC').text,
			'自\ufffdC 自\ufffdC 自\ufffdC',
		);
	});

	test('英字が隠れている読み方のできる文字が、区切りなしに大量に並んでも短時間で終わる', () => {
		// 独立レビューの指摘。「字A」（BB FA 41）は表示では2文字になり、ASCII の区切りがないまま続く。
		// 隠れた英字の数ごとに読み方を持つので、処理の量が「文字数 × その数」に比例して増えていた
		// （入力の上限の長さで、約3.4秒・約2.9GB）。
		const dense = eucJpShownAsShiftJis(
			'字A'.repeat(MAX_MOJIBAKE_INPUT_LENGTH / 2),
		);
		assert.equal(dense.length, MAX_MOJIBAKE_INPUT_LENGTH);
		const started = performance.now();
		analyzeMojibake(dense);
		const elapsed = performance.now() - started;
		assert.ok(elapsed < 500, `${elapsed}ms`);
		// 上限ぎりぎりの範囲が、ASCII で区切られて並ぶ入力（「字A」220 回 + 半角空白、を 45 回）。
		const ranges = eucJpShownAsShiftJis(`${'字A'.repeat(220)} `.repeat(45));
		const rangesStarted = performance.now();
		analyzeMojibake(ranges);
		const rangesElapsed = performance.now() - rangesStarted;
		assert.ok(rangesElapsed < 500, `${rangesElapsed}ms`);
		// 上限に届かない長さの文章（ASCII の区切りのない表示に、該当する箇所が 60）は、これまでどおり読み直す。
		const paragraph = 'これは文字Aです。'.repeat(60);
		const result = analyzeMojibake(eucJpShownAsShiftJis(paragraph));
		assert.equal(result.candidates[0].id, 'euc-jp@shift_jis');
		// 「れ」の2バイト目は「�」になるので、「れは」は欠ける。「文字A」は、どの回も読み直される。
		assert.equal(result.candidates[0].text, 'こ\ufffd文字Aです。'.repeat(60));
	});

	test('限界: 「�」と、辣と同じ形のあいだにかながないと、あいだの文字は欠ける', () => {
		const top = (source: string) =>
			analyzeMojibake(eucJpShownAsShiftJis(source)).candidates[0]?.text;
		// 「牛蒡」（B5 ED・E8 BD）は、2字にまたがって辣と同じ形になる。すぐあとの「を」の2バイト目が「�」になる
		// （本番は「この牛蒡�3本」と読む）。
		assert.equal(top('この牛蒡を3本'), 'この\ufffd3本');
		// あいだにかながあれば、欠けない。
		assert.equal(top('この牛蒡は3本'), 'この牛蒡は3本');
		// 辣と同じ形が1つの範囲に2つあると、2つ目までが欠ける（本番は「�点辛辣で逞しい評価」と読む）。
		assert.equal(top('満点辛辣で逞しい評価'), '\ufffdしい評価');
	});

	test('「�」のある範囲で、英字が隠れている読み方と隠れていない読み方のかなの数が同じときは、どちらとも決めずに「�」にする', () => {
		// 「数字A件」の表示は、「数試襍」＋欠けた1文字、とも読める（本番は、こちらの文字を出す）。かなが1つもなく、
		// 手がかりがないので、元の文章にない文字を出さない。
		const display = eucJpShownAsShiftJis('数字A件');
		// 「数」の2バイト目と「字」の1バイト目（F4 BB）は、私用領域の文字（U+E36A）になる。
		assert.equal(display, 'ｿ\ue36aⅱｷ\ufffd');
		assert.deepEqual(
			analyzeMojibake(display).candidates.map((item) => [item.id, item.text]),
			[['euc-jp@shift_jis', '数\ufffd']],
		);
		// 限界: 「�」と「辣」のあいだにかながないときも、同じ理由で決められず、そこまでの文字が欠ける
		// （本番は「�点辛辣評価」と読む）。
		const kanjiOnly = eucJpShownAsShiftJis('満点辛辣評価');
		assert.equal(kanjiOnly.split('\ufffd').length - 1, 1);
		assert.deepEqual(
			analyzeMojibake(kanjiOnly).candidates.map((item) => [item.id, item.text]),
			[['euc-jp@shift_jis', '\ufffd評価']],
		);
	});

	test('2通りに読めて決められない箇所があるときは、逆向きの読み方の候補だけを出さない', () => {
		// 「月」（B7 EE）のあとの「A」は、EE 41 で1文字（「猤」）になる。「猤」には FA 5D のバイト列もあり、
		// 「2バイト目が FA の文字＋]」とも読めるので、決められない。正しい向きの候補が出ないのに、
		// 半角カタカナから作った漢字の候補（「10執裵M」）だけを、欠けのない候補として出していた。
		for (const source of ['10月AM', '月A']) {
			const result = analyzeMojibake(eucJpShownAsShiftJis(source));
			assert.deepEqual(result.candidates, [], source);
			assert.deepEqual(result.reasons, ['ambiguous-reading'], source);
		}
	});

	test('「￢」や、半角カタカナから変わった漢字（1バイト目が 8E）がまじる表示でも、逆向きの読み方の候補を出さない', () => {
		// 「字T」（BB FA 54）の FA 54 は「￢」になる。「￢」の復元用のバイト列は 81 CA で、E0 以上で始まらない。
		const withNot = eucJpShownAsShiftJis('文字Tの件');
		assert.equal(withNot, 'ﾊｸｻ￢､ﾎｷ\ufffd');
		assert.deepEqual(
			analyzeMojibake(withNot).candidates.map((item) => [item.id, item.text]),
			[['euc-jp@shift_jis', '文\ufffd']],
		);
		// EUC-JP の半角カタカナ「ｱ」（8E B1）は、Shift_JIS として読むと「竺」になる。
		const withHalfWidth = readAsShiftJisInBrowser([
			0x8e,
			0xb1,
			...eucJp('の京の件'),
		]);
		assert.equal(withHalfWidth, '竺､ﾎｵ\ufffd､ﾎｷ\ufffd');
		assert.deepEqual(
			analyzeMojibake(withHalfWidth).candidates.map((item) => [
				item.id,
				item.text,
			]),
			[['euc-jp@shift_jis', 'ｱの\ufffd']],
		);
	});
});

// ---------------------------------------------------------------------------
// Issue #965: 文字化けを作る（garbleText）と、復元側の理由 replacement-garbled
// ---------------------------------------------------------------------------

// 「こんにちは」の UTF-8 のバイト列（文字コード表から書き起こした固定値）。
const HELLO_UTF8 = [
	0xe3, 0x81, 0x93, 0xe3, 0x82, 0x93, 0xe3, 0x81, 0xab, 0xe3, 0x81, 0xa1, 0xe3,
	0x81, 0xaf,
];

/** 作る組み合わせ（保存した文字コード@読み違えた文字コード）。よく見かける順。 */
const GARBLE_IDS = [
	'utf-8@shift_jis',
	'utf-8@windows-1252',
	'shift_jis@windows-1252',
	'euc-jp@windows-1252',
	'euc-jp@shift_jis',
	'shift_jis@utf-8',
	'euc-jp@utf-8',
];

/** かな・漢字・カタカナ・英数字まじり・住所・短い語・半角カタカナ・記号を含む文例。 */
const GARBLE_CORPUS = [
	'こんにちは、世界',
	'文字化けのテストです。',
	'請求書を送付します',
	'東京都港区芝公園4丁目2-8',
	'テスト',
	'お世話になっております。',
	'Hello 日本語 123',
	'山田太郎',
	'東京',
	'メモ',
	'マッチE',
	'①㈱髙﨑 〜～−－😀',
	'café',
	'ｶﾀｶﾅ',
	'あ',
	'日本語',
	'株式会社サンプル 営業部\n担当: 佐藤（内線 1234）',
	'価格は￥1,200（税込）です！',
	// EUC-JP を Shift_JIS として読んだ表示が「笹占ます」と同じになり、決められない箇所が欠ける（#973）。
	'作ります',
];

function garbled(source: string, id: string): GarbledText {
	const item = garbleText(source).results.find((result) => result.id === id);
	assert.ok(item, `${source} の ${id} がない`);
	return item;
}

/** 連続する「�」を1か所と数える。 */
function countLostRuns(text: string): number {
	return text.match(/\ufffd+/g)?.length ?? 0;
}

/** 目に見えない文字や空白と見分けにくい文字（U+0080〜U+00A0、U+00AD）の数。 */
function countHiddenChars(text: string): number {
	let count = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (
			(code >= 0x80 && code <= 0xa0) ||
			code === 0xad ||
			(code >= 0xe000 && code <= 0xf8ff)
		) {
			count++;
		}
	}
	return count;
}

/**
 * text が「source から何か所かが欠けたもの」になっているか。
 * 「�」で区切った部分が、source のなかに同じ順で現れ、欠けていない端は source の端と一致すること。
 */
function isSourceWithGaps(text: string, source: string): boolean {
	const parts = text.split(/\ufffd+/);
	if (!source.startsWith(parts[0])) return false;
	if (!source.endsWith(parts[parts.length - 1])) return false;
	let from = 0;
	for (const part of parts) {
		const at = source.indexOf(part, from);
		if (at === -1) return false;
		from = at + part.length;
	}
	return true;
}

describe('garbleText: 文字化けを作る（#965）', () => {
	test('7通りの取り違えを、固定のバイト列を読み違えた表示と同じ文字列で返す', () => {
		// 前提: 固定のバイト列が、それぞれの文字コードの「こんにちは」であること。
		assert.equal(readAs('utf-8', HELLO_UTF8), HELLO);
		assert.equal(readAs('shift_jis', HELLO_SJIS), HELLO);
		assert.equal(readAs('euc-jp', HELLO_EUC), HELLO);

		const { results, reason } = garbleText(HELLO);
		assert.equal(reason, null);
		assert.deepEqual(
			results.map(({ id, actual, shownAs, text, description }) => ({
				id,
				actual,
				shownAs,
				text,
				description,
			})),
			[
				{
					id: 'utf-8@shift_jis',
					actual: 'utf-8',
					shownAs: 'shift_jis',
					text: readAs('shift_jis', HELLO_UTF8),
					description: 'UTF-8 の文章を Shift_JIS として読み込んだ文字化け',
				},
				{
					id: 'utf-8@windows-1252',
					actual: 'utf-8',
					shownAs: 'windows-1252',
					text: readAs('windows-1252', HELLO_UTF8),
					description:
						'UTF-8 の文章を Windows-1252（ISO-8859-1） として読み込んだ文字化け',
				},
				{
					id: 'shift_jis@windows-1252',
					actual: 'shift_jis',
					shownAs: 'windows-1252',
					text: readAs('windows-1252', HELLO_SJIS),
					description:
						'Shift_JIS の文章を Windows-1252（ISO-8859-1） として読み込んだ文字化け',
				},
				{
					id: 'euc-jp@windows-1252',
					actual: 'euc-jp',
					shownAs: 'windows-1252',
					text: readAs('windows-1252', HELLO_EUC),
					description:
						'EUC-JP の文章を Windows-1252（ISO-8859-1） として読み込んだ文字化け',
				},
				{
					id: 'euc-jp@shift_jis',
					actual: 'euc-jp',
					shownAs: 'shift_jis',
					text: readAs('shift_jis', HELLO_EUC),
					description: 'EUC-JP の文章を Shift_JIS として読み込んだ文字化け',
				},
				{
					id: 'shift_jis@utf-8',
					actual: 'shift_jis',
					shownAs: 'utf-8',
					text: readAs('utf-8', HELLO_SJIS),
					description: 'Shift_JIS の文章を UTF-8 として読み込んだ文字化け',
				},
				{
					id: 'euc-jp@utf-8',
					actual: 'euc-jp',
					shownAs: 'utf-8',
					text: readAs('utf-8', HELLO_EUC),
					description: 'EUC-JP の文章を UTF-8 として読み込んだ文字化け',
				},
			],
		);

		// 実際に見かける表示の固定値（目に見える文字だけのもの）。
		assert.equal(results[0].text, '縺薙ｓ縺ｫ縺｡縺ｯ');
		assert.equal(results[2].text, '‚±‚ñ‚É‚¿‚Í');
		assert.equal(results[3].text, '¤³¤ó¤Ë¤Á¤Ï');
		// 目に見えない文字（U+0081）を含むものは、エスケープで書いた固定値と比べる。
		assert.equal(
			results[1].text,
			'\u00e3\u0081\u201c\u00e3\u201a\u201c\u00e3\u0081\u00ab\u00e3\u0081\u00a1\u00e3\u0081\u00af',
		);
		// UTF-8 として読むと、読めないバイトは「�」になる。
		assert.equal(
			results[5].text,
			'\ufffd\ufffd\ufffd\ufffd\u0242\ufffd\ufffd\ufffd',
		);
		assert.equal(
			results[6].text,
			'\ufffd\ufffd\ufffd\ufffd\u02e4\ufffd\ufffd\ufffd',
		);
	});

	test('組み合わせの並びと id は GARBLE_PATTERNS の順（保存@読み違え）', () => {
		assert.deepEqual(
			GARBLE_PATTERNS.map(({ actual, shownAs }) => `${actual}@${shownAs}`),
			GARBLE_IDS,
		);
		for (const source of GARBLE_CORPUS) {
			const ids = garbleText(source).results.map((item) => item.id);
			// 出さない組み合わせがあっても、並びは GARBLE_PATTERNS の順のまま。
			assert.deepEqual(
				ids,
				GARBLE_IDS.filter((id) => ids.includes(id)),
				source,
			);
			assert.equal(new Set(ids).size, ids.length, source);
		}
		// かなと漢字の文では7通りすべてが出る。
		assert.deepEqual(
			garbleText('こんにちは、世界').results.map((item) => item.id),
			GARBLE_IDS,
		);
	});

	test('Shift_JIS・EUC-JP で保存したバイト列が、固定値と一致する（文字コード表から書き起こした値）', () => {
		// 「テスト」: Shift_JIS は 83 65 83 58 83 67、EUC-JP は A5 C6 A5 B9 A5 C8。
		const sjis = [0x83, 0x65, 0x83, 0x58, 0x83, 0x67];
		const euc = [0xa5, 0xc6, 0xa5, 0xb9, 0xa5, 0xc8];
		assert.equal(readAs('shift_jis', sjis), 'テスト');
		assert.equal(readAs('euc-jp', euc), 'テスト');
		assert.equal(
			garbled('テスト', 'shift_jis@windows-1252').text,
			readAs('windows-1252', sjis),
		);
		assert.equal(garbled('テスト', 'shift_jis@windows-1252').text, 'ƒeƒXƒg');
		assert.equal(
			garbled('テスト', 'euc-jp@windows-1252').text,
			readAs('windows-1252', euc),
		);
		assert.equal(garbled('テスト', 'euc-jp@windows-1252').text, '¥Æ¥¹¥È');
		assert.equal(
			garbled('テスト', 'euc-jp@shift_jis').text,
			readAs('shift_jis', euc),
		);
		assert.equal(garbled('テスト', 'euc-jp@shift_jis').text, '･ﾆ･ｹ･ﾈ');
		assert.equal(
			garbled('テスト', 'shift_jis@utf-8').text,
			readAs('utf-8', sjis),
		);
		assert.equal(garbled('テスト', 'euc-jp@utf-8').text, readAs('utf-8', euc));
		// 半角カタカナ「ｱ」: Shift_JIS は B1（1バイト）、EUC-JP は 8E B1（2バイト）。
		assert.equal(readAs('shift_jis', [0xb1]), 'ｱ');
		assert.equal(readAs('euc-jp', [0x8e, 0xb1]), 'ｱ');
		assert.equal(garbled('ｱ', 'shift_jis@windows-1252').text, '±');
		assert.equal(garbled('ｱ', 'euc-jp@windows-1252').text, 'Ž±');
		// ASCII はどの文字コードでも同じバイトなので、そのまま残る。
		assert.equal(
			garbled('Hello 日本語 123', 'utf-8@windows-1252').text,
			'Hello æ—¥æœ¬èªž 123',
		);
	});

	test('IBM拡張漢字（髙・﨑）を Shift_JIS で保存するときは、Windows やブラウザのエンコーダーと同じ FA〜FC のバイト列にする', () => {
		// CP932 では 髙 が FB FC（IBM拡張）と EE E0（NEC選定IBM拡張）、﨑 が FA B1 と ED 95 の2通りで読める。
		// 保存するとき、Windows（WideCharToMultiByte）も WHATWG の Shift_JIS エンコーダー
		// （NEC選定IBM拡張の 8272〜8835 を除いた index を使う）も、IBM拡張の FA〜FC のほうを書く。
		const takahashi = [0xfb, 0xfc, 0x8b, 0xb4];
		const yamazaki = [0x8e, 0x52, 0xfa, 0xb1];
		assert.equal(readAs('shift_jis', takahashi), '髙橋');
		assert.equal(readAs('shift_jis', yamazaki), '山﨑');
		assert.equal(
			garbled('髙橋', 'shift_jis@windows-1252').text,
			readAs('windows-1252', takahashi),
		);
		assert.equal(
			garbled('山﨑', 'shift_jis@windows-1252').text,
			readAs('windows-1252', yamazaki),
		);
		assert.equal(
			garbled('髙橋', 'shift_jis@utf-8').text,
			readAs('utf-8', takahashi),
		);
	});

	test('IBM拡張漢字（髙・﨑）を EUC-JP で保存するときは、89〜92区（F9〜FC）のバイト列にする', () => {
		const takahashi = [0xfc, 0xe2, 0xb6, 0xb6];
		const yamazaki = [0xbb, 0xb3, 0xf9, 0xf5];
		assert.equal(readAs('euc-jp', takahashi), '髙橋');
		assert.equal(readAs('euc-jp', yamazaki), '山﨑');
		assert.equal(
			garbled('髙橋', 'euc-jp@windows-1252').text,
			readAs('windows-1252', takahashi),
		);
		assert.equal(
			garbled('山﨑', 'euc-jp@windows-1252').text,
			readAs('windows-1252', yamazaki),
		);
	});

	test('元に戻せるかの判定: 固定の例', () => {
		assert.deepEqual(
			garbleText('こんにちは、世界').results.map((item) => [
				item.id,
				item.restore,
			]),
			[
				['utf-8@shift_jis', 'full'],
				['utf-8@windows-1252', 'full'],
				['shift_jis@windows-1252', 'full'],
				['euc-jp@windows-1252', 'full'],
				['euc-jp@shift_jis', 'full'],
				['shift_jis@utf-8', 'none'],
				['euc-jp@utf-8', 'none'],
			],
		);
		const sentence = garbleText('文字化けのテストです。').results;
		assert.deepEqual(
			sentence.map((item) => item.id),
			GARBLE_IDS,
		);
		// UTF-8 を Shift_JIS として読むと、「文字」「のテス」「。」の3か所でバイトが失われる
		// （87 E5、81 AE、86 E3、末尾の 80 82 が文字にならない）。
		assert.equal(sentence[0].restore, 'partial');
		assert.equal(sentence[0].lostCount, 3);
		// Windows-1252 として読んだ表示は、1バイトが1文字に対応するので欠けない。
		assert.equal(sentence[1].restore, 'full');
		assert.equal(sentence[2].restore, 'full');
		assert.equal(sentence[3].restore, 'full');
		// UTF-8 として読んだ表示は「�」になり、戻せない。
		assert.equal(sentence[5].restore, 'none');
		assert.equal(sentence[6].restore, 'none');
		// 3文字だけの「テスト」は、UTF-8 を Shift_JIS として読むと2か所が「�」になり、戻せない。
		assert.equal(
			garbled('テスト', 'utf-8@shift_jis').text,
			'繝\ufffdせ繝\ufffd',
		);
		assert.equal(garbled('テスト', 'utf-8@shift_jis').restore, 'none');
	});

	test('EUC-JP を Shift_JIS として読んだ表示: IBM拡張漢字として表示される箇所を含む固定の例', () => {
		// 「文字化けのテストです。」の EUC-JP（文字コード表から書き起こした固定値）。
		const source = '文字化けのテストです。';
		const euc = [
			0xca, 0xb8, 0xbb, 0xfa, 0xb2, 0xbd, 0xa4, 0xb1, 0xa4, 0xce, 0xa5, 0xc6,
			0xa5, 0xb9, 0xa5, 0xc8, 0xa4, 0xc7, 0xa4, 0xb9, 0xa1, 0xa3,
		];
		assert.equal(readAs('euc-jp', euc), source);
		const item = garbled(source, 'euc-jp@shift_jis');
		assert.equal(item.text, readAs('shift_jis', euc));
		// 「字」の2バイト目（FA）と「化」の1バイト目（B2）が、IBM拡張漢字の「嵂」（FA B2）として表示される。
		// 表示に「�」はなく、どのバイトも失われていない。
		assert.equal(item.text, 'ﾊｸｻ嵂ｽ､ｱ､ﾎ･ﾆ･ｹ･ﾈ､ﾇ､ｹ｡｣');
		// 「嵂」には Shift_JIS のバイト列が2つある（NEC選定IBM拡張の ED 96 と、IBM拡張の FA B2）。
		// EUC-JP の文字の組として成り立つのは FA B2 だけなので、復元は元の文章に戻る（#973）。
		const candidates = analyzeMojibake(item.text).candidates;
		assert.equal(candidates[0].id, item.id);
		assert.equal(candidates[0].text, source);
		assert.equal(item.restore, 'full');
		assert.equal(item.lostCount, 0);
		assert.deepEqual(garbleNotes(item), []);
	});

	test('lostCount: full は 0、none は表示のなかの「�」の箇所の数', () => {
		// Shift_JIS の「こんにちは、世界」を UTF-8 として読むと「����ɂ��́A���E」。「�」は3か所。
		assert.equal(garbled('こんにちは、世界', 'shift_jis@utf-8').lostCount, 3);
		assert.equal(garbled('こんにちは、世界', 'euc-jp@utf-8').lostCount, 3);
		let none = 0;
		let full = 0;
		for (const source of GARBLE_CORPUS) {
			for (const item of garbleText(source).results) {
				if (item.restore === 'full') {
					full++;
					assert.equal(item.lostCount, 0, `${source} ${item.id}`);
				}
				if (item.restore === 'none') {
					none++;
					assert.equal(
						item.lostCount,
						countLostRuns(item.text),
						`${source} ${item.id}`,
					);
				}
			}
		}
		assert.ok(full >= 20, `full ${full}`);
		assert.ok(none >= 20, `none ${none}`);
	});

	test('判定は、作った表示を復元に渡した実際の結果と一致する（全文例・全項目）', () => {
		const seen = { full: 0, partial: 0, none: 0 };
		for (const source of GARBLE_CORPUS) {
			for (const item of garbleText(source).results) {
				const label = `${source} ${item.id}`;
				const analysis = analyzeMojibake(item.text);
				assert.ok(!analysis.reasons.includes('too-long'), label);
				const exact = analysis.candidates.filter(
					(candidate) => candidate.text === source,
				);
				const same = analysis.candidates.find(
					(candidate) => candidate.id === item.id,
				);
				seen[item.restore]++;
				switch (item.restore) {
					case 'full':
						assert.ok(exact.length > 0, `${label}: 一致する候補がない`);
						break;
					case 'partial':
						assert.equal(exact.length, 0, `${label}: 一致する候補がある`);
						assert.ok(same, `${label}: 同じ組み合わせの候補がない`);
						assert.equal(same.lostCount, item.lostCount, label);
						break;
					case 'none':
						assert.equal(exact.length, 0, `${label}: 一致する候補がある`);
						// 同じ組み合わせの候補が出ても、元の文章から欠けた箇所を除いたものでなければ「戻せません」。
						// 「?」に置き換えた文字がある項目は、比べる相手が元の文章と違うので、ここでは一致だけを見る。
						if (item.unsupportedCount === 0) {
							assert.ok(
								!same || !isSourceWithGaps(same.text, source),
								`${label}: 欠けた箇所を除いて一致する候補がある`,
							);
						}
						break;
					default:
						assert.fail(`${label}: 想定外の判定 ${item.restore}`);
				}
			}
		}
		// 3通りの判定すべてを確かめたこと。
		assert.ok(seen.full > 0, 'full の例がない');
		assert.ok(seen.partial > 0, 'partial の例がない');
		assert.ok(seen.none > 0, 'none の例がない');
	});

	test('「一部が欠けます」の候補は、元の文章から欠けた箇所を除いたものになっている', () => {
		// 画面には「一部が欠けます（nか所）」と出すので、欠けた箇所以外が別の文字に変わっていてはいけない。
		assert.ok(isSourceWithGaps('マッ\ufffd', 'マッチE'));
		assert.ok(
			isSourceWithGaps(
				'\ufffd化け\ufffdトです\ufffd',
				'文字化けのテストです。',
			),
		);
		assert.ok(!isSourceWithGaps('文治\ufffd', '文字化け'));
		// UTF-8 を Shift_JIS として読んだ「文字化けのテストです。」は、「文字」「のテス」「。」が欠ける。
		const sentence = garbled('文字化けのテストです。', 'utf-8@shift_jis');
		assert.equal(
			analyzeMojibake(sentence.text).candidates.find(
				(candidate) => candidate.id === sentence.id,
			)?.text,
			'\ufffd化け\ufffdトです\ufffd',
		);

		const wrong: string[] = [];
		let checked = 0;
		for (const source of GARBLE_CORPUS) {
			for (const item of garbleText(source).results) {
				if (item.restore !== 'partial' || item.unsupportedCount > 0) continue;
				checked++;
				const candidate = analyzeMojibake(item.text).candidates.find(
					(entry) => entry.id === item.id,
				);
				if (!candidate || !isSourceWithGaps(candidate.text, source)) {
					wrong.push(
						`${source} ${item.id}: ${JSON.stringify(item.text)} → ${JSON.stringify(candidate?.text)}`,
					);
				}
			}
		}
		assert.ok(checked >= 5, `確かめた件数 ${checked}`);
		assert.deepEqual(wrong, []);
	});

	test('保存する文字コードにない文字は「?」に置き換えて数える', () => {
		// 「😀」は Shift_JIS・EUC-JP にない。
		// 「〜」（U+301C）と「−」（U+2212）は、「～」（U+FF5E）「－」（U+FF0D）と同じバイト列で保存するので、数えない（#980）。
		const { results, reason } = garbleText('①㈱髙﨑 〜～−－😀');
		assert.equal(reason, null);
		assert.deepEqual(
			results.map((item) => [item.id, item.unsupportedCount]),
			[
				['utf-8@shift_jis', 0],
				['utf-8@windows-1252', 0],
				['shift_jis@windows-1252', 1],
				['euc-jp@windows-1252', 1],
				['euc-jp@shift_jis', 1],
				['shift_jis@utf-8', 1],
				['euc-jp@utf-8', 1],
			],
		);
		for (const item of results) {
			assert.equal(
				item.text.match(/\?/g)?.length ?? 0,
				item.unsupportedCount,
				item.id,
			);
		}
		// 置き換えた文字は戻らないので、「元に戻せます」にはならない。
		for (const item of results.filter((entry) => entry.unsupportedCount > 0)) {
			assert.notEqual(item.restore, 'full', item.id);
		}
		// UTF-8 はすべての文字を表せる。
		for (const source of GARBLE_CORPUS) {
			for (const item of garbleText(source).results) {
				if (item.actual === 'utf-8') {
					assert.equal(item.unsupportedCount, 0, `${source} ${item.id}`);
				}
			}
		}
	});

	test('表せる文字がひとつもなく、すべて「?」になる組み合わせは出さない', () => {
		const { results, reason } = garbleText('😀');
		assert.equal(reason, null);
		assert.deepEqual(
			results.map((item) => item.id),
			['utf-8@shift_jis', 'utf-8@windows-1252'],
		);
		// 絵文字（F0 9F 98 80）を Windows-1252 として読んだ表示。
		assert.equal(results[1].text, '\u00f0\u0178\u02dc\u20ac');
		// どの結果も、元の文章そのものや「?」だけにはならない。
		for (const source of GARBLE_CORPUS) {
			for (const item of garbleText(source).results) {
				assert.notEqual(item.text, source, `${source} ${item.id}`);
				assert.ok(
					[...item.text].some((char) => (char.codePointAt(0) ?? 0) >= 0x80),
					`${source} ${item.id}`,
				);
			}
		}
	});

	test('目に見えない文字や、画面に表示できない文字を数える', () => {
		// 「ん」「に」の EUC-JP（A4 F3 A4 CB）の F3 A4 は、Shift_JIS では外字の領域で、私用領域の文字になる。
		const privateUse = readAs('shift_jis', [0xf3, 0xa4]);
		assert.equal(privateUse.length, 1);
		const privateUseCode = privateUse.charCodeAt(0);
		assert.ok(privateUseCode >= 0xe000 && privateUseCode <= 0xf8ff);
		const eucHello = garbled('こんにちは', 'euc-jp@shift_jis');
		assert.ok(eucHello.text.includes(privateUse));
		assert.equal(eucHello.hiddenCount, 1);

		// 「こ」「に」「ち」「は」「、」の UTF-8 には 0x81 があり、Windows-1252 では制御文字 U+0081 になる。
		const hello = garbled('こんにちは、世界', 'utf-8@windows-1252');
		assert.equal(hello.text.split('\u0081').length - 1, 5);
		assert.equal(hello.hiddenCount, 5);
		// 「字」（E5 AD 97）の AD は、ソフトハイフン U+00AD になる。
		const ji = garbled('字', 'utf-8@windows-1252');
		assert.equal(ji.text, '\u00e5\u00ad\u2014');
		assert.equal(ji.hiddenCount, 1);
		// 「あ」の Shift_JIS（82 A0）の A0 は、改行しない空白 U+00A0 になる。
		const a = garbled('あ', 'shift_jis@windows-1252');
		assert.equal(a.text, '\u201a\u00a0');
		assert.equal(a.hiddenCount, 1);
		// 目に見える文字だけの表示は 0。
		assert.equal(garbled('こんにちは', 'utf-8@shift_jis').hiddenCount, 0);
		assert.equal(garbled('日本語', 'utf-8@windows-1252').hiddenCount, 0);

		let withHidden = 0;
		for (const source of GARBLE_CORPUS) {
			for (const item of garbleText(source).results) {
				assert.equal(
					item.hiddenCount,
					countHiddenChars(item.text),
					`${source} ${item.id}`,
				);
				if (item.hiddenCount > 0) withHidden++;
			}
		}
		assert.ok(withHidden >= 10, `見えない文字を含む結果 ${withHidden}`);
	});

	test('ゼロ幅の文字・文字の方向を変える文字・制御文字も、見えない文字として数える（#1002）', () => {
		// 「窶ｮ」の Shift_JIS（E2 80 AE）は、UTF-8 では U+202E（文字の方向を右から左に変える文字）になる。
		const rlo = garbled('窶ｮ', 'shift_jis@utf-8');
		assert.equal(rlo.text, '\u202e');
		assert.equal(rlo.hiddenCount, 1);
		// 「窶機」（E2 80 8B 40）は、U+200B（ゼロ幅スペース）と「@」になる。
		const zeroWidth = garbled('窶機', 'shift_jis@utf-8');
		assert.equal(zeroWidth.text, '\u200b@');
		assert.equal(zeroWidth.hiddenCount, 1);
		// 「竅｡」（E2 81 A1）は U+2061、「竅ｦ」（E2 81 A6）は U+2066。どちらも既定では表示されない文字。
		assert.equal(garbled('竅｡', 'shift_jis@utf-8').text, '\u2061');
		assert.equal(garbled('竅｡', 'shift_jis@utf-8').hiddenCount, 1);
		const isolate = garbled('竅ｦ文', 'shift_jis@utf-8');
		assert.equal(isolate.text, '\u2066\ufffd\ufffd');
		assert.equal(isolate.hiddenCount, 1);
		// 見えない文字だけの表示にも、注意書きが出る。
		for (const item of [rlo, zeroWidth, isolate]) {
			assert.ok(
				garbleNotes(item).some(
					(note) =>
						note.includes('目に見えない文字') && note.includes('1個含まれて'),
				),
				`${item.id}: ${garbleNotes(item).join(' / ')}`,
			);
		}

		// 入力にある制御文字（ESC・BEL など）は、どの組み合わせでもそのまま表示に残る。
		const escaped = garbleText('\u001b日本語').results;
		assert.equal(escaped.length, 7);
		for (const item of escaped) {
			assert.ok(item.text.startsWith('\u001b'), item.id);
			assert.ok(item.hiddenCount >= 1, `${item.id}: ${item.hiddenCount}`);
		}
		// 「日本語」の UTF-8 を Shift_JIS・Windows-1252 として読んだ表示は、ほかに見えない文字がない。
		assert.equal(garbled('\u001b日本語', 'utf-8@shift_jis').hiddenCount, 1);
		assert.equal(garbled('\u001b日本語', 'utf-8@windows-1252').hiddenCount, 1);
		assert.equal(garbled('\u0007あ\u000b', 'utf-8@shift_jis').hiddenCount, 2);

		// 改行・復帰・タブは、見える形で表示されるので数えない。
		const lines = '日本語\tです\r\n改行';
		assert.equal(garbled(lines, 'utf-8@shift_jis').hiddenCount, 0);
		assert.equal(garbled(lines, 'euc-jp@windows-1252').hiddenCount, 0);
		// 制御文字 U+0081 が2つ（「で」「す」の2バイト目）。タブと改行は足されない。
		assert.equal(garbled(lines, 'utf-8@windows-1252').hiddenCount, 2);

		// 私用領域は、BMP の外（第15面）の文字も1文字として数える。
		// 「鶲」（EUC-JP で F3 B0）と全角の空白（A1 A1）は、UTF-8 として読むと U+F0861 の1文字になる。
		const kanji = readAs('euc-jp', [0xf3, 0xb0]);
		assert.equal(kanji, '鶲');
		const plane15 = garbled(`${kanji}\u3000`, 'euc-jp@utf-8');
		assert.equal(plane15.text, '\u{f0861}');
		assert.equal(plane15.hiddenCount, 1);
	});

	test('空・英数字だけ・長すぎる入力は、理由を返して結果を出さない', () => {
		for (const input of ['', ' ', '\n\t 　', '\ufeff']) {
			assert.deepEqual(
				garbleText(input),
				{ results: [], reason: 'empty' },
				JSON.stringify(input),
			);
		}
		for (const input of [
			'Hello, World! 123',
			'abc\n%E3%81%93 \\u3053 ???',
			'\ufeffHello',
		]) {
			assert.deepEqual(
				garbleText(input),
				{ results: [], reason: 'ascii-only' },
				JSON.stringify(input),
			);
		}
		assert.deepEqual(garbleText('あ'.repeat(MAX_GARBLE_INPUT_LENGTH + 1)), {
			results: [],
			reason: 'too-long',
		});
		// 上限は UTF-16 のコード単位で数える（絵文字は1つで2）。
		assert.equal(
			garbleText('😀'.repeat(MAX_GARBLE_INPUT_LENGTH / 2 + 1)).reason,
			'too-long',
		);
		assert.equal(MAX_GARBLE_INPUT_LENGTH, 5000);
		assert.ok(GARBLE_REASON_MESSAGES['too-long'].includes('5,000文字'));
		assert.ok(GARBLE_REASON_MESSAGES['too-long'].length > 10);
		assert.ok(GARBLE_REASON_MESSAGES['ascii-only'].length > 10);
	});

	test('ちょうど上限の長さは変換でき、日本語を含む入力は理由なしで2件以上を返す', () => {
		const atLimit = garbleText('あ'.repeat(MAX_GARBLE_INPUT_LENGTH));
		assert.equal(atLimit.reason, null);
		assert.deepEqual(
			atLimit.results.map((item) => item.id),
			GARBLE_IDS,
		);
		for (const source of GARBLE_CORPUS) {
			const { results, reason } = garbleText(source);
			assert.equal(reason, null, source);
			assert.ok(results.length >= 2, `${source}: ${results.length}件`);
		}
	});

	test('ASCII 以外の文字を1つでも含めば、結果が0件で理由もない、という状態にならない', () => {
		// UTF-8 で保存した2通り（Shift_JIS・Windows-1252 として読んだ表示）は、どの文字でも必ず作れる。
		let checked = 0;
		for (let cp = 0x80; cp <= 0x2ffff; cp += 61) {
			if (cp >= 0xd800 && cp <= 0xdfff) continue;
			const char = String.fromCodePoint(cp);
			// 空白だけの入力は「空」として扱う（理由 empty）。
			if (char.trim() === '') {
				assert.deepEqual(garbleText(char), { results: [], reason: 'empty' });
				continue;
			}
			const label = `U+${cp.toString(16).toUpperCase()}`;
			const { results, reason } = garbleText(char);
			assert.equal(reason, null, label);
			assert.ok(results.length >= 2, `${label}: ${results.length}件`);
			assert.deepEqual(
				results.slice(0, 2).map((item) => item.id),
				['utf-8@shift_jis', 'utf-8@windows-1252'],
				label,
			);
			checked++;
		}
		assert.ok(checked >= 3000, `確認した文字 ${checked}`);
		// 英数字にまじっていても同じ。
		assert.equal(garbleText('abc　def').reason, null);
		assert.ok(garbleText('abc　def').results.length >= 2);
	});

	test('先頭の BOM は取り除き、BOM なしと同じ結果を返す', () => {
		assert.deepEqual(garbleText(`\ufeff${HELLO}`), garbleText(HELLO));
		assert.deepEqual(garbleText(`\ufeff\ufeff${HELLO}`), garbleText(HELLO));
		// 文の途中の U+FEFF は文字として扱う（UTF-8 で EF BB BF）。
		assert.equal(
			garbled(`あ\ufeffあ`, 'utf-8@windows-1252').text,
			readAs(
				'windows-1252',
				[0xe3, 0x81, 0x82, 0xef, 0xbb, 0xbf, 0xe3, 0x81, 0x82],
			),
		);
	});

	test('作った表示は復元の上限を超えず、そのまま復元に渡せる', () => {
		// 1コード単位あたり最大3バイト（UTF-8 の3バイト文字、EUC-JP の3バイト文字）なので、3倍が上限。
		assert.ok(MAX_GARBLE_INPUT_LENGTH * 3 <= MAX_MOJIBAKE_INPUT_LENGTH);
		const longest = [
			'あ'.repeat(MAX_GARBLE_INPUT_LENGTH),
			'😀'.repeat(MAX_GARBLE_INPUT_LENGTH / 2),
			'ｱ'.repeat(MAX_GARBLE_INPUT_LENGTH),
			'髙'.repeat(MAX_GARBLE_INPUT_LENGTH),
		];
		for (const source of longest) {
			assert.equal(source.length, MAX_GARBLE_INPUT_LENGTH);
			const { results, reason } = garbleText(source);
			assert.equal(reason, null);
			assert.ok(results.length >= 2);
			for (const item of results) {
				const label = `${source.slice(0, 2)} ${item.id}`;
				assert.ok(
					item.text.length <= MAX_MOJIBAKE_INPUT_LENGTH,
					`${label}: ${item.text.length}`,
				);
				assert.ok(item.text.length <= source.length * 3, label);
				assert.ok(
					!analyzeMojibake(item.text).reasons.includes('too-long'),
					label,
				);
			}
		}
		// 「あ」5,000文字を UTF-8 で保存して Windows-1252 として読むと、ちょうど3倍の長さになる。
		assert.equal(
			garbled('あ'.repeat(MAX_GARBLE_INPUT_LENGTH), 'utf-8@windows-1252').text
				.length,
			MAX_GARBLE_INPUT_LENGTH * 3,
		);
		for (const source of GARBLE_CORPUS) {
			for (const item of garbleText(source).results) {
				assert.ok(
					item.text.length <= source.length * 3,
					`${source} ${item.id}`,
				);
			}
		}
	});

	test('壊れた入力（孤立サロゲート）でも例外を出さず、入力は変更せず、同じ入力には同じ結果を返す', () => {
		const broken = '\ud83dあ';
		const first = garbleText(broken);
		assert.equal(broken, '\ud83dあ');
		assert.equal(first.reason, null);
		assert.ok(first.results.length >= 2);
		// 孤立サロゲートは UTF-8 にすると「�」（EF BF BD）になる。
		assert.equal(
			first.results.find((item) => item.id === 'utf-8@windows-1252')?.text,
			readAs('windows-1252', [0xef, 0xbf, 0xbd, 0xe3, 0x81, 0x82]),
		);
		assert.deepEqual(garbleText(broken), first);
		assert.doesNotThrow(() => garbleText('あ\udc00'));
		assert.doesNotThrow(() => garbleText('\ufffd\u0000あ\u001b$B'));

		const input = 'こんにちは、世界';
		assert.deepEqual(garbleText(input), garbleText(input));
		assert.equal(input, 'こんにちは、世界');
	});

	test('同じ組み合わせの候補が出ても、別の文字の並びになる結果は「元に戻せません」（#1002）', () => {
		// 「凛」（E5 87 9B）の後ろの2バイトは、Shift_JIS として読むと「∩」（87 9B）になる。
		// 「∩」には Shift_JIS のバイト列が2つあり（81 BF と 87 9B）、復元は 81 BF に戻すので、
		// 同じ組み合わせの候補は出るが、「凛」が別の文字（「偿」）になる（UTF-8 に戻すときの既存の制約）。
		const source = 'る凛';
		const item = garbled(source, 'utf-8@shift_jis');
		assert.equal(item.text, '繧句∩');
		const same = analyzeMojibake(item.text).candidates.find(
			(candidate) => candidate.id === 'utf-8@shift_jis',
		);
		assert.ok(same, '同じ組み合わせの候補が出る');
		// 欠けを除いても、元の文章とは一致しない。
		assert.ok(same.text.startsWith('る'), same.text);
		assert.ok(!isSourceWithGaps(same.text, source), same.text);
		assert.equal(item.restore, 'none');
		assert.equal(garbleRestoreLabel(item), '元に戻せません');
		assert.ok(
			garbleNotes(item).some((note) => note.includes('特定できません')),
			garbleNotes(item).join(' / '),
		);
	});

	test('「?」に置き換えた文字だけが違う結果は「一部が欠けます」（#1002）', () => {
		// 絵文字は EUC-JP にないので「?」になる。残りは元の文章のとおりに戻る。
		// 「文字化けのテストです。😀」は、#973 の前は IBM拡張漢字のところで別の文字の並びになり、「元に戻せません」だった。
		for (const text of [
			'こんにちは😀',
			'テスト😀です',
			'文字化けのテストです。😀',
		]) {
			const replaced = garbled(text, 'euc-jp@shift_jis');
			assert.equal(replaced.unsupportedCount, 1, text);
			assert.equal(replaced.restore, 'partial', text);
			assert.equal(replaced.lostCount, 0, text);
			assert.equal(garbleRestoreLabel(replaced), '一部が欠けます', text);
		}
	});

	test('garbleRestoreLabel: 判定を短い文言にする', () => {
		assert.equal(
			garbleRestoreLabel(garbled('こんにちは、世界', 'utf-8@shift_jis')),
			'元に戻せます',
		);
		assert.equal(
			garbleRestoreLabel(garbled('文字化けのテストです。', 'utf-8@shift_jis')),
			'一部が欠けます（3か所）',
		);
		assert.equal(
			garbleRestoreLabel(garbled('こんにちは、世界', 'shift_jis@utf-8')),
			'元に戻せません',
		);
		// 「?」に置き換えた文字だけが違う partial は、欠けの数が 0 なので数を出さない。
		// （「—」U+2014 は、Shift_JIS にも EUC-JP にもない。）
		const replaced = garbled('😀メモ—', 'euc-jp@windows-1252');
		assert.equal(replaced.restore, 'partial');
		assert.equal(replaced.lostCount, 0);
		assert.equal(replaced.unsupportedCount, 2);
		assert.equal(garbleRestoreLabel(replaced), '一部が欠けます');
		const base = garbled('文字化けのテストです。', 'utf-8@shift_jis');
		assert.equal(
			garbleRestoreLabel({ ...base, lostCount: 12 }),
			'一部が欠けます（12か所）',
		);
		for (const source of GARBLE_CORPUS) {
			for (const item of garbleText(source).results) {
				const label = garbleRestoreLabel(item);
				const expected = {
					full: /^元に戻せます$/,
					partial: /^一部が欠けます(（\d+か所）)?$/,
					none: /^元に戻せません$/,
				}[item.restore];
				assert.match(label, expected, `${source} ${item.id}`);
			}
		}
	});

	test('garbleNotes: 表示に「�」がなく、2通りに読めて決められない箇所だけが欠けるときは、その理由を出す（#973）', () => {
		// 「作ります」を EUC-JP で保存して Shift_JIS として読んだ表示には「�」がない。
		// 欠けるのは、「笹占ます」とも読めて決められない1か所だけ。
		const tie = garbled('作ります', 'euc-jp@shift_jis');
		assert.ok(!tie.text.includes('\ufffd'), tie.text);
		assert.equal(tie.restore, 'partial');
		assert.equal(tie.lostCount, 1);
		assert.equal(tie.ambiguous, true);
		assert.equal(garbleRestoreLabel(tie), '一部が欠けます（1か所）');
		assert.deepEqual(garbleNotes(tie), [
			'同じ表示になる文章が2通りあり、表示からは決められない箇所は、元に戻せません。',
		]);
		// 表示に「�」があるとき（「東」の2バイト目と「京」の1バイト目が読めない）は、これまでの注意書きのまま。
		const lost = garbled('東京都の天気', 'euc-jp@shift_jis');
		assert.ok(lost.text.includes('\ufffd'), lost.text);
		assert.equal(lost.restore, 'partial');
		assert.equal(lost.ambiguous, false);
		assert.deepEqual(garbleNotes(lost), [
			'読めなかったデータが「�」に置き換わった箇所は、元に戻せません。',
			'Windows のアプリでは、「�」の箇所が「・」と表示されます。',
		]);
		// 2通りに読める箇所がちょうど1文字に当たる「渡邊」は、欠けなく戻せるので、注意書きはない。
		const full = garbled('渡邊', 'euc-jp@shift_jis');
		assert.equal(full.restore, 'full');
		assert.equal(full.ambiguous, false);
		assert.deepEqual(garbleNotes(full), []);
	});

	test('garbleNotes: 欠け・置き換え・見えない文字があれば、必ず注意書きを返す', () => {
		// 欠けなく戻せて、置き換えも見えない文字もなければ、注意書きはない。
		assert.deepEqual(
			garbleNotes(garbled('こんにちは、世界', 'utf-8@shift_jis')),
			[],
		);
		// 欠けのある結果: 「�」の箇所は戻せないことと、Windows では「・」になること。
		const partial = garbleNotes(
			garbled('文字化けのテストです。', 'utf-8@shift_jis'),
		);
		assert.ok(
			partial.some(
				(note) => note.includes('「�」') && note.includes('戻せません'),
			),
			partial.join('\n'),
		);
		assert.ok(
			partial.some(
				(note) => note.includes('Windows') && note.includes('「・」'),
			),
			partial.join('\n'),
		);
		// UTF-8 として読んだ結果: 戻せない理由が出る。「・」の注記は Shift_JIS として読んだときだけ。
		const none = garbleNotes(garbled('こんにちは、世界', 'shift_jis@utf-8'));
		assert.ok(
			none.some(
				(note) => note.includes('「�」') && note.includes('戻せません'),
			),
			none.join('\n'),
		);
		assert.ok(!none.some((note) => note.includes('「・」')), none.join('\n'));
		// 見えない文字: 数が入る。
		const hidden = garbleNotes(
			garbled('こんにちは、世界', 'utf-8@windows-1252'),
		);
		assert.equal(hidden.length, 1);
		assert.ok(hidden[0].includes('5個'), hidden[0]);
		assert.ok(hidden[0].includes('コピー'), hidden[0]);
		// 「?」に置き換えた文字: 保存した文字コードの名前と文字数が入る。
		// （「?」になるのは「😀」だけ。「〜」「−」は別の文字と同じバイト列で保存する。#980）
		const sjis = garbleNotes(
			garbled('①㈱髙﨑 〜～−－😀', 'shift_jis@windows-1252'),
		);
		assert.ok(
			sjis.some(
				(note) =>
					note.includes('Shift_JIS') &&
					note.includes('1文字') &&
					note.includes('「?」'),
			),
			sjis.join('\n'),
		);
		const euc = garbleNotes(garbled('①㈱髙﨑 〜～−－😀', 'euc-jp@shift_jis'));
		assert.ok(
			euc.some(
				(note) =>
					note.includes('EUC-JP') &&
					note.includes('1文字') &&
					note.includes('「?」'),
			),
			euc.join('\n'),
		);
		// 「?」に置き換えた文字だけが違う partial: 理由は「?」の注意書きだけになる。
		assert.deepEqual(garbleNotes(garbled('😀メモ—', 'euc-jp@windows-1252')), [
			'EUC-JP にない文字が2文字あり、「?」に置き換えました。この文字は元に戻せません。',
		]);

		const counts = {
			withNotes: 0,
			withoutNotes: 0,
			middleDot: 0,
			partial: 0,
			ambiguous: 0,
		};
		for (const source of GARBLE_CORPUS) {
			for (const item of garbleText(source).results) {
				const label = `${source} ${item.id}`;
				const notes = garbleNotes(item);
				const needsNotes =
					item.restore !== 'full' ||
					item.unsupportedCount > 0 ||
					item.hiddenCount > 0;
				assert.equal(notes.length > 0, needsNotes, label);
				counts[needsNotes ? 'withNotes' : 'withoutNotes']++;
				// 元に戻せない・一部が欠ける結果には、その理由（欠け・「?」・特定できない）が必ず入る。
				if (item.restore === 'partial') {
					counts.partial++;
					assert.ok(item.lostCount > 0 || item.unsupportedCount > 0, label);
					// 欠けの理由は1つ。2通りに読めて決められない箇所による欠け（#973）か、「�」に置き換わった箇所か。
					assert.equal(
						notes.some((note) => note.includes('「�」に置き換わった箇所')),
						item.lostCount > 0 && !item.ambiguous,
						label,
					);
					assert.equal(
						notes.some((note) => note.includes('文章が2通りあり')),
						item.ambiguous,
						label,
					);
					if (item.ambiguous) {
						counts.ambiguous++;
						assert.ok(item.lostCount > 0, label);
						assert.ok(!item.text.includes('\ufffd'), label);
						assert.equal(item.id, 'euc-jp@shift_jis', label);
					}
				}
				if (item.restore === 'none') {
					assert.ok(
						notes.some(
							(note) =>
								note.includes('この表示からは元に戻せません') ||
								note.includes('元の文章を特定できません'),
						),
						label,
					);
				}
				for (const note of notes) {
					assert.ok(note.length > 10, `${label}: ${note}`);
				}
				assert.equal(new Set(notes).size, notes.length, label);
				assert.equal(
					notes.some((note) => note.includes('「?」')),
					item.unsupportedCount > 0,
					label,
				);
				assert.equal(
					notes.some((note) => note.includes(`${item.hiddenCount}個`)),
					item.hiddenCount > 0,
					label,
				);
				const middleDot =
					item.shownAs === 'shift_jis' && item.text.includes('\ufffd');
				assert.equal(
					notes.some((note) => note.includes('「・」')),
					middleDot,
					label,
				);
				if (middleDot) counts.middleDot++;
			}
		}
		assert.ok(counts.withNotes >= 20, `注意書きあり ${counts.withNotes}`);
		assert.ok(counts.withoutNotes >= 10, `注意書きなし ${counts.withoutNotes}`);
		assert.ok(counts.middleDot >= 5, `「・」の注記 ${counts.middleDot}`);
		assert.ok(counts.partial >= 5, `一部が欠ける結果 ${counts.partial}`);
		assert.ok(counts.ambiguous >= 1, `決められない箇所 ${counts.ambiguous}`);
	});

	test('5,000文字の変換が1秒以内に終わる', () => {
		const input = 'あいうえお漢字カタカナ。'
			.repeat(Math.ceil(MAX_GARBLE_INPUT_LENGTH / 12))
			.slice(0, MAX_GARBLE_INPUT_LENGTH);
		assert.equal(input.length, MAX_GARBLE_INPUT_LENGTH);
		const started = performance.now();
		const { results } = garbleText(input);
		const elapsed = performance.now() - started;
		assert.deepEqual(
			results.map((item) => item.id),
			GARBLE_IDS,
		);
		assert.ok(elapsed < 1000, `${elapsed}ms`);
	});
});

describe('garbleText: ふつうの空白と見分けがつかない空白も、見えない文字として数える（#1006）', () => {
	const hiddenNote = (count: number) =>
		`目に見えない文字や、画面に表示できない文字が${count}個含まれています。手で打ち直さず、コピーボタンでコピーしてください。`;
	/** Shift_JIS のバイト列を、Shift_JIS の文章として読んだもの（「文字化けを作る」に入れる元の文章）。 */
	const fromShiftJis = (bytes: readonly number[]) => {
		const source = readAs('shift_jis', [...bytes]);
		assert.ok(!source.includes('\ufffd'), JSON.stringify(source));
		return source;
	};

	test('幅のある空白（U+2001〜U+200A・U+202F・U+205F）と U+1680 を数えて、注意書きを出す', () => {
		// Shift_JIS の文章を UTF-8 として読んだ表示に現れる。[空白, Shift_JIS のバイト列, 表示]
		// U+2000・U+2005・U+2006 は、Shift_JIS・EUC-JP のどんな文章からも作れない（80・85・86 で始まる文字がないため）。
		const cases = [
			['\u2001', [0xe2, 0x80, 0x81, 0x41], '\u2001A'],
			['\u2002', [0xe2, 0x80, 0x82, 0x4f], '\u2002O'],
			['\u2003', [0xe2, 0x80, 0x83, 0x41], '\u2003A'],
			['\u2004', [0xe2, 0x80, 0x84, 0x41], '\u2004A'],
			['\u2007', [0xe2, 0x80, 0x87, 0x41], '\u2007A'],
			['\u2008', [0xe2, 0x80, 0x88, 0x9f], '\u2008\ufffd'],
			['\u2009', [0xe2, 0x80, 0x89, 0x41], '\u2009A'],
			['\u200a', [0xe2, 0x80, 0x8a, 0x41], '\u200aA'],
			['\u202f', [0xe2, 0x80, 0xaf], '\u202f'],
			['\u205f', [0xe2, 0x81, 0x9f, 0x41], '\u205fA'],
			// オガム文字の空白。対応するフォントがなければ空白に見え、どちらにしても手では打ち直せない。
			['\u1680', [0x81, 0xe1, 0x9a, 0x80], '\ufffd\u1680'],
		] as const;
		for (const [space, bytes, shown] of cases) {
			const label = `U+${space.codePointAt(0)?.toString(16).toUpperCase()}`;
			assert.equal(readAs('utf-8', [...bytes]), shown, label);
			const item = garbled(fromShiftJis(bytes), 'shift_jis@utf-8');
			assert.equal(item.text, shown, label);
			assert.equal(item.hiddenCount, 1, label);
			assert.ok(
				garbleNotes(item).includes(hiddenNote(1)),
				`${label}: ${garbleNotes(item).join(' / ')}`,
			);
		}
		// 1つの表示に2つあれば、2つと数える。
		const two = garbled(
			fromShiftJis([0xe2, 0x80, 0x81, 0x41, 0xe2, 0x80, 0x83, 0x41]),
			'shift_jis@utf-8',
		);
		assert.equal(two.text, '\u2001A\u2003A');
		assert.equal(two.hiddenCount, 2);
		assert.ok(garbleNotes(two).includes(hiddenNote(2)));
		// ふつうの空白と並んでいても、数えるのは幅のある空白だけ。
		const mixed = garbled(
			fromShiftJis([0x20, 0xe2, 0x80, 0x81, 0x41, 0x20, 0x41]),
			'shift_jis@utf-8',
		);
		assert.equal(mixed.text, ' \u2001A A');
		assert.equal(mixed.hiddenCount, 1);
	});

	test('ふつうの空白（U+0020）と全角の空白（U+3000）は数えない', () => {
		// 「Á@」の UTF-8（C3 81 40）は、Shift_JIS では「ﾃ」と全角の空白（81 40）になる。
		const wide = garbled('Á@', 'utf-8@shift_jis');
		assert.equal(wide.text, 'ﾃ\u3000');
		assert.equal(wide.hiddenCount, 0);
		// 入力にある空白は、どの組み合わせでもそのまま表示に残る。
		const spaced = garbleText('日本 語').results;
		assert.equal(spaced.length, 7);
		for (const item of spaced) {
			assert.ok(item.text.includes(' '), item.id);
			assert.ok(
				!garbleNotes(item).some((note) => note.includes('目に見えない文字')),
				`${item.id}: ${garbleNotes(item).join(' / ')}`,
			);
			assert.equal(item.hiddenCount, 0, item.id);
		}
	});

	test('行・段落の区切り（U+2028・U+2029）と、注釈の区切り（U+FFF9〜U+FFFB）を数える', () => {
		// 「窶ｨ」「窶ｩ」の Shift_JIS（E2 80 A8・E2 80 A9）は、UTF-8 では U+2028・U+2029 だけになる。
		for (const [bytes, shown] of [
			[[0xe2, 0x80, 0xa8], '\u2028'],
			[[0xe2, 0x80, 0xa9], '\u2029'],
		] as const) {
			const item = garbled(fromShiftJis(bytes), 'shift_jis@utf-8');
			assert.equal(item.text, shown);
			assert.equal(item.hiddenCount, 1, JSON.stringify(shown));
			assert.ok(garbleNotes(item).includes(hiddenNote(1)));
		}
		// EF BF B9〜BB は、UTF-8 では U+FFF9〜U+FFFB。Shift_JIS の「ゑｿｹ」（82 EF BF B9）や、
		// EUC-JP の「鐃后」（EF BF B9 A1）のような並びに現れる。前後のバイトは読めずに「�」になる。
		for (const [last, annotation] of [
			[0xb9, '\ufff9'],
			[0xba, '\ufffa'],
			[0xbb, '\ufffb'],
		] as const) {
			const fromSjis = garbled(
				fromShiftJis([0x82, 0xef, 0xbf, last]),
				'shift_jis@utf-8',
			);
			assert.equal(fromSjis.text, `\ufffd${annotation}`);
			assert.equal(fromSjis.hiddenCount, 1, JSON.stringify(annotation));
			const eucSource = readAs('euc-jp', [0xef, 0xbf, last, 0xa1]);
			assert.ok(!eucSource.includes('\ufffd'), JSON.stringify(eucSource));
			const fromEuc = garbled(eucSource, 'euc-jp@utf-8');
			assert.equal(fromEuc.text, `${annotation}\ufffd`);
			assert.equal(fromEuc.hiddenCount, 1, JSON.stringify(annotation));
			assert.ok(garbleNotes(fromEuc).includes(hiddenNote(1)));
		}
	});
});

describe('analyzeMojibake: 「�」がさらに別の文字コードで読まれた跡（#965）', () => {
	test('跡だけの入力は候補を出さず、理由 replacement-garbled を返す', () => {
		// 「�」（EF BF BD）を EUC-JP・Windows-1252 として読んだ表示（固定のバイト列から）。
		const replacement = [0xef, 0xbf, 0xbd];
		assert.equal(readAs('euc-jp', [...replacement, ...replacement]), '鐃緒申');
		assert.equal(readAs('windows-1252', replacement), 'ï¿½');
		for (const input of [
			'鐃緒申鐃緒申',
			'ï¿½ï¿½',
			'ｿｽｿｽ',
			'・ｿｽ・ｿｽ',
			'\ufffdｿｽ\ufffdｿｽ',
		]) {
			const result = analyzeMojibake(input);
			assert.deepEqual(result.candidates, [], JSON.stringify(input));
			assert.deepEqual(
				result.reasons,
				['replacement-garbled'],
				JSON.stringify(input),
			);
		}
		// 「ï¿½ï¿½」を EUC-JP として読み直した「鐃緒申」を、復元の候補にしない。
		assert.ok(
			!analyzeMojibake('ï¿½ï¿½').candidates.some((item) =>
				item.text.includes('鐃'),
			),
		);
		// 前後に英数字や空白があっても同じ。
		assert.deepEqual(analyzeMojibake('ID: 鐃緒申鐃緒申 (1)').candidates, []);
		assert.deepEqual(analyzeMojibake('ID: 鐃緒申鐃緒申 (1)').reasons, [
			'replacement-garbled',
		]);
		assert.ok(MOJIBAKE_REASON_MESSAGES['replacement-garbled'].length > 10);
		assert.ok(
			MOJIBAKE_REASON_MESSAGES['replacement-garbled'].includes('「�」'),
		);
	});

	test('跡と読める文字がまじる入力は、読める部分を戻して、跡の箇所を欠けとして示す', () => {
		const mojibake = `${garbled(HELLO, 'utf-8@windows-1252').text}ï¿½`;
		// 「こんにちは」と「�」の UTF-8 を、Windows-1252 として読んだ表示であること。
		assert.equal(
			mojibake,
			readAs('windows-1252', [...HELLO_UTF8, 0xef, 0xbf, 0xbd]),
		);
		const result = analyzeMojibake(mojibake);
		assert.equal(result.candidates[0].text, `${HELLO}\ufffd`);
		assert.equal(result.candidates[0].id, 'utf-8@windows-1252');
		assert.equal(result.candidates[0].lostCount, 1);
		assert.ok(
			result.reasons.includes('replacement-garbled'),
			result.reasons.join(','),
		);
	});

	test('跡と同じ並びが文字化けの一部で、欠けなく読み直せるときは、跡と判定しない', () => {
		// EUC-JP の「入居申込」（C6FE B5EF BFBD B9FE）を Windows-1252 として読むと、
		// 「居」の2バイト目と「申」が EF BF BD と並び、「�」の跡と同じ「ï¿½」になる。
		const mojibake = readAs(
			'windows-1252',
			[0xc6, 0xfe, 0xb5, 0xef, 0xbf, 0xbd, 0xb9, 0xfe],
		);
		assert.equal(mojibake, 'Æþµï¿½¹þ');
		assert.equal(
			readAs('euc-jp', [0xc6, 0xfe, 0xb5, 0xef, 0xbf, 0xbd, 0xb9, 0xfe]),
			'入居申込',
		);
		const result = analyzeMojibake(mojibake);
		assert.equal(result.candidates.length, 1);
		assert.equal(result.candidates[0].text, '入居申込');
		assert.equal(result.candidates[0].id, 'euc-jp@windows-1252');
		assert.equal(result.candidates[0].lostCount, 0);
		// 欠けなく戻せているので、「復元できません」の理由を出さない。
		assert.deepEqual(result.reasons, []);
		// 「作る」で作った表示でも同じ（2バイト目が EF の漢字のあとに「申」が続く語）。
		for (const source of [
			'入居申込書を提出する',
			'本件申請',
			'機器申請の手続き',
			'通常申込',
			'雑誌申込',
			'内緒申告',
		]) {
			const item = garbled(source, 'euc-jp@windows-1252');
			assert.ok(item.text.includes('ï¿½'), source);
			assert.equal(item.restore, 'full', source);
			const restored = analyzeMojibake(item.text);
			assert.equal(restored.candidates[0].text, source);
			assert.equal(restored.candidates[0].lostCount, 0, source);
			assert.deepEqual(restored.reasons, [], source);
		}
	});

	test('跡と同じ並びが文字化けの一部なら、ほかの箇所が欠けていても、跡と判定しない', () => {
		// EUC-JP の「各種申請書の提出について」。「種」の2バイト目と「申」が EF BF BD と並ぶ。
		const euc = [
			0xb3, 0xc6, 0xbc, 0xef, 0xbf, 0xbd, 0xc0, 0xc1, 0xbd, 0xf1, 0xa4, 0xce,
			0xc4, 0xf3, 0xbd, 0xd0, 0xa4, 0xcb, 0xa4, 0xc4, 0xa4, 0xa4, 0xa4, 0xc6,
		];
		assert.equal(readAs('euc-jp', euc), '各種申請書の提出について');
		// 末尾の1文字を選び損ねた貼り付け。「ï¿½」は「種申」として読み直せていて、欠けは末尾だけ。
		const cut = readAs('windows-1252', euc.slice(0, -1));
		assert.equal(cut, '³Æ¼ï¿½ÀÁ½ñ¤ÎÄó½Ð¤Ë¤Ä¤¤¤');
		const result = analyzeMojibake(cut);
		assert.deepEqual(
			result.candidates.map((item) => [item.id, item.text, item.lostCount]),
			[['euc-jp@windows-1252', '各種申請書の提出につい\ufffd', 1]],
		);
		// 欠けの原因は選択範囲の切れなので、選び直しを案内する理由だけを出す（#965 の前と同じ）。
		assert.deepEqual(result.reasons, ['partial-loss']);

		const partial = (input: string) => {
			const restored = analyzeMojibake(input);
			assert.equal(restored.candidates.length, 1, JSON.stringify(input));
			assert.equal(restored.candidates[0].id, 'euc-jp@windows-1252');
			assert.ok(restored.candidates[0].lostCount > 0, JSON.stringify(input));
			assert.deepEqual(
				restored.reasons,
				['partial-loss'],
				JSON.stringify(input),
			);
			return restored.candidates[0].text;
		};
		// 「作る」で作った表示の末尾が切れた場合（2バイト目が EF の漢字のあとに「申」が続く語）。
		for (const source of [
			'入居申込を受け付けました',
			'通常申込の締め切り',
			'機器申請の手続き',
		]) {
			const item = garbled(source, 'euc-jp@windows-1252');
			assert.ok(item.text.includes('ï¿½'), source);
			assert.equal(
				partial(item.text.slice(0, -1)),
				`${source.slice(0, -1)}\ufffd`,
			);
		}
		// 途中の見えない文字（「き」の2バイト目 AD は、Windows-1252 ではソフトハイフン）がコピーで抜けた場合。
		const hyphen = garbled('各種申請の手続きについて', 'euc-jp@windows-1252');
		assert.ok(hyphen.text.includes('\u00ad'));
		assert.ok(
			partial(hyphen.text.replace('\u00ad', '')).startsWith('各種申請の手続'),
		);
		// 先頭の1バイトが欠けて全体が1バイトずれた場合。跡と同じ並びは別の漢字として読まれ、欠けは末尾に出る。
		assert.ok(
			!partial(readAs('windows-1252', euc.slice(1))).startsWith('各種'),
		);
	});

	test('欠けのある候補で、跡の箇所が読み直せていないときは、跡として知らせる', () => {
		const hello = garbled(HELLO, 'euc-jp@windows-1252').text;
		const bye = garbled('さようなら', 'euc-jp@windows-1252').text;
		const cut = garbled(
			'各種申請書の提出について',
			'euc-jp@windows-1252',
		).text.slice(0, -1);
		for (const [input, id, restored] of [
			// UTF-8 の文章にまじった「�」。末尾の文字が切れていても、跡の箇所は「�」のまま。
			[
				`${garbled(HELLO, 'utf-8@windows-1252').text.slice(0, -1)}ï¿½`,
				'utf-8@windows-1252',
				'こんにち\ufffd',
			],
			// Shift_JIS の文章のあとの跡。Shift_JIS として読んでも「�」が出る。
			[
				`${garbled('テストです', 'shift_jis@windows-1252').text}ï¿½`,
				'shift_jis@windows-1252',
				'テストです\ufffdｽ',
			],
			// EUC-JP の文章のあとの跡。EUC-JP として読むと「鐃」と「�」になる。
			[
				`${hello}ï¿½ ${bye}`,
				'euc-jp@windows-1252',
				`${HELLO}鐃\ufffd さようなら`,
			],
			// 文字として読み直せる並びと、跡がそのまま残る並びの両方がある場合。
			[
				`${cut} ï¿½ï¿½`,
				'euc-jp@windows-1252',
				'各種申請書の提出につい\ufffd 鐃緒申',
			],
		] as const) {
			const result = analyzeMojibake(input);
			assert.deepEqual(
				result.candidates.map((item) => [item.id, item.text]),
				[[id, restored]],
				JSON.stringify(input),
			);
			assert.ok(result.candidates[0].lostCount > 0, JSON.stringify(input));
			assert.ok(
				result.reasons.includes('replacement-garbled'),
				`${JSON.stringify(input)}: ${result.reasons.join(',')}`,
			);
			assert.ok(
				!result.reasons.includes('partial-loss'),
				`${JSON.stringify(input)}: ${result.reasons.join(',')}`,
			);
		}
	});

	test('欠けのある候補が、跡の並びだけを区切りのそろった文字として読んでいるときは、跡として知らせる', () => {
		// 「ｿｽｿｽ」は、Shift_JIS の文章を EUC-JP として開いた表示とみなすと「質漆質漆」、
		// 逆向きにみなすと「申申」と読める。どちらも前後の文字とつながらず、どんな文章の横でも成り立つので、
		// 「文字として読み直せた」とは扱わない。文字化けしていない「PDF結合」の前に跡が付いた入力。
		const result = analyzeMojibake('ｿｽｿｽPDF結合');
		const candidate = result.candidates.find(
			(item) => item.id === 'shift_jis@euc-jp',
		);
		assert.equal(candidate?.text, '質漆質漆PDFｷ\ufffd');
		assert.ok(result.candidates.every((item) => item.lostCount > 0));
		assert.deepEqual(result.reasons, ['replacement-garbled']);
	});

	test('跡がそのまま残る候補があるうちは、欠けのない候補があっても跡として知らせる', () => {
		// ISO-2022-JP の部分だけを戻した候補には、跡がそのまま残る。
		const kept = analyzeMojibake('件名: $B$3$s$K$A$O(B 鐃緒申様');
		assert.deepEqual(
			kept.candidates.map((item) => [item.id, item.text, item.lostCount]),
			[['iso-2022-jp@utf-8', `件名: ${HELLO} 鐃緒申様`, 0]],
		);
		assert.deepEqual(kept.reasons, ['replacement-garbled']);
		// 跡を別の文字として読んだ候補がほかにあっても、跡が残る候補があれば知らせる。
		const mixed = analyzeMojibake('$B$3$s$K$A$O(B、ｿｽｿｽ');
		assert.equal(mixed.candidates[0].text, `${HELLO}、ｿｽｿｽ`);
		assert.equal(mixed.candidates[0].lostCount, 0);
		assert.ok(
			mixed.candidates.some(
				(item) => item.lostCount === 0 && !item.text.includes('ｿｽｿｽ'),
			),
		);
		assert.deepEqual(mixed.reasons, ['replacement-garbled']);
	});

	test('跡のほかが英数字と JIS の並びだけでも、JIS の部分を戻した候補を出す', () => {
		// #965 の前から、JIS の部分を戻した候補が出ていた入力。跡の理由を足しても、候補は消さない。
		const esc = '\u001b';
		for (const [input, restored] of [
			['$B$3$s$K$A$O(B ï¿½', `${HELLO} ï¿½`],
			['$B$3$s$K$A$O(B 鐃緒申', `${HELLO} 鐃緒申`],
			['ï¿½ $B$3$s$K$A$O(B', `ï¿½ ${HELLO}`],
			['Subject: $B$3$s$K$A$O(B 鐃緒申', `Subject: ${HELLO} 鐃緒申`],
			// ESC が残っている場合も同じ。
			[`${esc}$B$3$s$K$A$O${esc}(B ï¿½`, `${HELLO} ï¿½`],
			// 跡を別の文字として読み直しただけの候補（「ï¿½ï¿½」→「鐃緒申」、「ｿｽｿｽ」→「申申」）は出さない。
			['$B$3$s$K$A$O(B ï¿½ï¿½', `${HELLO} ï¿½ï¿½`],
			['$B$3$s$K$A$O(B ｿｽｿｽ', `${HELLO} ｿｽｿｽ`],
		] as const) {
			const result = analyzeMojibake(input);
			assert.deepEqual(
				result.candidates.map((item) => [item.id, item.text, item.lostCount]),
				[['iso-2022-jp@utf-8', restored, 0]],
				JSON.stringify(input),
			);
			assert.deepEqual(
				result.reasons,
				['replacement-garbled'],
				JSON.stringify(input),
			);
		}
		// 閉じの「(B」がない並びは JIS として読まないので、跡だけの入力と同じ扱いのまま。
		const notJis = analyzeMojibake('$Bill ï¿½');
		assert.deepEqual(notJis.candidates, []);
		assert.deepEqual(notJis.reasons, ['replacement-garbled']);
	});

	test('「作る」で「元に戻せます」とした表示を復元に渡すと、跡の理由が出ない', () => {
		// 元の文章に「�」も跡もなければ、作った表示に跡があるはずがない。
		let checked = 0;
		for (const source of GARBLE_CORPUS) {
			for (const item of garbleText(source).results) {
				if (item.restore !== 'full') continue;
				checked++;
				assert.ok(
					!analyzeMojibake(item.text).reasons.includes('replacement-garbled'),
					`${source} / ${item.id}`,
				);
			}
		}
		assert.ok(checked >= 40, `${checked}`);
	});

	test('跡ではない並びを、跡と判定しない', () => {
		// 「ｿｽ」1回だけは、EUC-JP の「申」（BF BD）を Shift_JIS として読んだ表示でもある。
		assert.equal(readAs('euc-jp', [0xbf, 0xbd]), '申');
		assert.equal(readAs('shift_jis', [0xbf, 0xbd]), 'ｿｽ');
		const single = analyzeMojibake('ｿｽ');
		assert.ok(!single.reasons.includes('replacement-garbled'));
		assert.ok(single.candidates.some((item) => item.text === '申'));
		// 「緒」「申」を含むふつうの文。
		for (const input of [
			'内緒の申請',
			'申込書の一緒の提出',
			'ｿｰｽｺｰﾄﾞ',
			'縺薙ｓ縺ｫ縺｡縺ｯ',
		]) {
			assert.ok(
				!analyzeMojibake(input).reasons.includes('replacement-garbled'),
				input,
			);
		}
		// 既存の復元は変わらない。
		assert.equal(top('縺薙ｓ縺ｫ縺｡縺ｯ').text, HELLO);
		assert.deepEqual(analyzeMojibake('縺薙ｓ縺ｫ縺｡縺ｯ').reasons, []);
	});

	test('文字化けしていない文に跡がまじり、候補が出ない入力は、跡として知らせる', () => {
		// 跡のほかに日本語の文があり、どの読み直しも候補にならない入力（PR #974 の独立レビュー F7）。
		// 「判定に使う候補が1件もない」ときに跡として知らせる分岐を通る。
		for (const input of [
			'こんにちは鐃緒申',
			'本日は晴天なり。鐃緒申鐃緒申',
			'お問い合わせは鐃緒申まで',
			'テストï¿½です',
			'日本語の文ｿｽｿｽ',
			'東京都鐃緒申区',
		]) {
			const result = analyzeMojibake(input);
			assert.deepEqual(result.candidates, [], input);
			// 「文字化けのパターンが見つからない」ではなく、跡の説明だけを返す。
			assert.deepEqual(result.reasons, ['replacement-garbled'], input);
		}
	});

	test('跡のほかに「�」もある入力は、跡の理由と has-replacement の両方を返す', () => {
		// 跡のほかが英数字・空白と「�」だけの入力（PR #974 の独立レビュー F6）。
		for (const input of [
			'ï¿½ \ufffd',
			'鐃緒申\ufffd',
			'ｿｽｿｽ \ufffd',
			'ID: 鐃緒申 \ufffd (1)',
		]) {
			const result = analyzeMojibake(input);
			assert.deepEqual(result.candidates, [], JSON.stringify(input));
			assert.deepEqual(
				result.reasons,
				['replacement-garbled', 'has-replacement'],
				JSON.stringify(input),
			);
		}
		// 跡のほかに日本語の文があり、候補が出ない入力でも同じ。
		for (const input of ['こんにちは鐃緒申\ufffd', 'テスト\ufffdです鐃緒申']) {
			const result = analyzeMojibake(input);
			assert.deepEqual(result.candidates, [], JSON.stringify(input));
			assert.deepEqual(
				result.reasons,
				['replacement-garbled', 'has-replacement'],
				JSON.stringify(input),
			);
		}
		// 欠けのある候補が出る入力でも、両方の理由が残る。
		const mojibake = `${garbled(HELLO, 'utf-8@windows-1252').text} \ufffd ï¿½`;
		const result = analyzeMojibake(mojibake);
		assert.equal(result.candidates[0].id, 'utf-8@windows-1252');
		assert.ok(result.candidates[0].lostCount >= 1);
		for (const reason of ['replacement-garbled', 'has-replacement'] as const) {
			assert.ok(result.reasons.includes(reason), result.reasons.join(','));
		}
	});

	test('「�ｽ」のあいだに、ほかの形の跡だけがはさまる入力も、続いているものとして跡と知らせる（#1006）', () => {
		// 「2回以上続く」は、「鐃緒申」「ï¿½」「ｿｽｿｽ」などの跡を取り除いたあとの並びで数える。
		// あいだにあるのは跡だけなので、どちらにしても元に戻せない。
		for (const input of [
			'\ufffdｽ鐃緒申\ufffdｽ',
			'・ｽ鐃緒申・ｽ',
			'\ufffdｽï¿½\ufffdｽ',
			'\ufffdｽｿｽｿｽ\ufffdｽ',
			'\ufffdｽ鐃緒申鐃緒申\ufffdｽ',
			'A\ufffdｽ鐃緒申\ufffdｽB',
		]) {
			const result = analyzeMojibake(input);
			assert.deepEqual(result.candidates, [], JSON.stringify(input));
			assert.deepEqual(
				result.reasons,
				['replacement-garbled'],
				JSON.stringify(input),
			);
		}
	});

	test('「�」を Shift_JIS として読んだ「�ｽ」「・ｽ」が続くだけの入力は、候補を出さず跡として知らせる（#1002）', () => {
		// 「�」（EF BF BD）を Shift_JIS として読むと、EF BF がまとめて「�」になり、BD が半角の「ｽ」になる。
		assert.equal(
			readAs('shift_jis', [0xef, 0xbf, 0xbd, 0xef, 0xbf, 0xbd]),
			'\ufffdｽ\ufffdｽ',
		);
		for (const input of [
			'\ufffdｽ\ufffdｽ',
			'\ufffdｽ\ufffdｽ\ufffdｽ\ufffdｽ\ufffdｽ',
			// Windows は、読めない2バイトを「・」に置き換えて表示する。
			'・ｽ・ｽ',
			'\ufffdｽ・ｽ',
			// 前後に英数字や空白があっても同じ。
			'ID: \ufffdｽ\ufffdｽ (1)',
			'abc・ｽ・ｽ・ｽdef',
			// ほかの形の跡とまじっていても同じ。
			'鐃緒申\ufffdｽ\ufffdｽ',
			'ï¿½ \ufffdｽ\ufffdｽ',
			'ｿｽｿｽ\ufffdｽ\ufffdｽ',
		]) {
			const result = analyzeMojibake(input);
			assert.deepEqual(result.candidates, [], JSON.stringify(input));
			assert.deepEqual(
				result.reasons,
				['replacement-garbled'],
				JSON.stringify(input),
			);
		}
		// 並びのほかにも「�」があれば、その説明も返す。
		for (const input of [
			'\ufffd \ufffdｽ\ufffdｽ',
			'\ufffdｽ\ufffdｽ \ufffd\ufffd',
			'・ｽ・ｽ\ufffd',
		]) {
			const result = analyzeMojibake(input);
			assert.deepEqual(result.candidates, [], JSON.stringify(input));
			assert.deepEqual(
				result.reasons,
				['replacement-garbled', 'has-replacement'],
				JSON.stringify(input),
			);
		}
		// 跡のほかが英数字と JIS の並びだけなら、JIS の部分を戻した候補だけを出して、跡として知らせる。
		for (const [input, restored] of [
			['$B$3$s$K$A$O(B \ufffdｽ\ufffdｽ', `${HELLO} \ufffdｽ\ufffdｽ`],
			['$B$3$s$K$A$O(B ・ｽ・ｽ', `${HELLO} ・ｽ・ｽ`],
		] as const) {
			const result = analyzeMojibake(input);
			assert.deepEqual(
				result.candidates.map((item) => [item.id, item.text]),
				[['iso-2022-jp@utf-8', restored]],
				JSON.stringify(input),
			);
			assert.deepEqual(
				result.reasons,
				['replacement-garbled'],
				JSON.stringify(input),
			);
		}
	});

	test('「�ｽ」が1回だけの入力や、ほかに読み直せる文字がある入力では、「�ｽ」の並びを跡とみなさない（#1002）', () => {
		// 1回だけの「�ｽ」は、Shift_JIS の「漆」（8E BD）の前の文字が読めなかった表示（EUC-JP として開いたもの）でもある。
		// 「黒漆」（8D 95 8E BD）の 8D・95 は EUC-JP として読めない。ブラウザは「�」に、Node（ICU）は制御文字にする。
		assert.equal(readAs('shift_jis', [0x8d, 0x95, 0x8e, 0xbd]), '黒漆');
		assert.equal(
			readAs('euc-jp', [0x8d, 0x95, 0x8e, 0xbd]).replace(
				/[\u0080-\u009f]/g,
				'\ufffd',
			),
			'\ufffd\ufffdｽ',
		);
		for (const input of ['\ufffdｽ', '\ufffd\ufffdｽ', 'ｿｽ\ufffdｽ\ufffdｽ']) {
			const result = analyzeMojibake(input);
			assert.ok(
				!result.reasons.includes('replacement-garbled'),
				`${JSON.stringify(input)}: ${result.reasons.join(',')}`,
			);
			// 跡とはみなさないが、半角カタカナから作った漢字だけの候補（「�漆」など）も出さない（#973）。
			// 「�」と半角カタカナだけの表示からは、どちらの文章だったのかを決められない。
			assert.ok(
				result.reasons.includes('has-replacement'),
				JSON.stringify(input),
			);
			assert.ok(
				!result.candidates.some((item) => item.id === 'shift_jis@euc-jp'),
				JSON.stringify(input),
			);
		}
		// 「・ｽ」が1回だけの入力も、跡とみなさない。
		assert.deepEqual(analyzeMojibake('A・ｽB').reasons, ['no-pattern']);

		// 全角の「］」や半角の「ｽ」（EF BC BD・EF BD BD）を Shift_JIS として読んだ表示も「�ｽ」になる。
		assert.equal(readAs('shift_jis', utf8('］ｽ')), '\ufffdｽ\ufffdｽ');
		// ふつうの文字化けにまじっていれば、読める部分を戻して、変更前と同じ理由を返す。
		const mojibake = readAs('shift_jis', utf8(`${HELLO}］］`));
		assert.equal(mojibake, '縺薙ｓ縺ｫ縺｡縺ｯ\ufffdｽ\ufffdｽ');
		const restored = analyzeMojibake(mojibake);
		assert.deepEqual(
			restored.candidates.map((item) => [item.id, item.text, item.lostCount]),
			[['utf-8@shift_jis', `${HELLO}\ufffd`, 1]],
		);
		assert.deepEqual(restored.reasons, ['has-replacement']);
		// 文字化けしていない文の横にあるときも、変更前と同じ（「�」の説明だけ）。
		const plain = analyzeMojibake(`${HELLO}\ufffdｽ\ufffdｽ`);
		assert.deepEqual(plain.candidates, []);
		assert.deepEqual(plain.reasons, ['has-replacement']);
	});

	test('跡と「???」がまじる入力は、跡の理由と has-question-marks の両方を返す（#1002）', () => {
		for (const [input, reasons] of [
			['??? ï¿½', ['replacement-garbled', 'has-question-marks']],
			['??? 鐃緒申', ['replacement-garbled', 'has-question-marks']],
			['ｿｽｿｽ???', ['replacement-garbled', 'has-question-marks']],
			['???? \ufffdｽ\ufffdｽ', ['replacement-garbled', 'has-question-marks']],
			[
				'??? \ufffd\ufffd\ufffd ï¿½',
				['replacement-garbled', 'has-replacement', 'has-question-marks'],
			],
			// 「?」が2つまでなら、置き換えられた文字の跡とはみなさない。
			['?? ï¿½', ['replacement-garbled']],
		] as const) {
			const result = analyzeMojibake(input);
			assert.deepEqual(result.candidates, [], JSON.stringify(input));
			assert.deepEqual(result.reasons, reasons, JSON.stringify(input));
		}
		// 跡のない入力の理由は変わらない。
		assert.deepEqual(analyzeMojibake('???').reasons, ['has-question-marks']);
		assert.deepEqual(analyzeMojibake('??? \ufffd').reasons, [
			'has-replacement',
			'has-question-marks',
		]);
		// 欠けのない候補が出る入力では、これまでどおり「???」の説明を出さない。
		const jis = analyzeMojibake('$B$3$s$K$A$O(B ï¿½ ???');
		assert.equal(jis.candidates.length, 1);
		assert.deepEqual(jis.reasons, ['replacement-garbled']);
	});
});

/**
 * 保存のしかたが特別な文字（#980）。
 * 文字、Shift_JIS・EUC-JP で保存したときのバイト列、そのバイト列をブラウザ（WHATWG Encoding）が読んだときの文字。
 * - 「¥」「‾」「−」: ブラウザのエンコーダーが書くバイト列（Issue #980 の表。Chromium 159 で確かめた値）
 * - 「〜」「‖」「¢」「£」「¬」: JIS の規格の対応（Python 3.13 の shift_jis・euc_jp・cp932 が書くバイト列）
 * 見た目が似た文字が多いので、コードポイントで書く。
 */
const SPECIAL_SAVE_CHARS = [
	// ¥ → \
	{ char: '\u00a5', sjis: [0x5c], euc: [0x5c], readBack: '\\' },
	// ‾ → ~
	{ char: '\u203e', sjis: [0x7e], euc: [0x7e], readBack: '~' },
	// −（マイナス記号）→ －（全角のハイフンマイナス）
	{ char: '\u2212', sjis: [0x81, 0x7c], euc: [0xa1, 0xdd], readBack: '\uff0d' },
	// 〜（波ダッシュ）→ ～（全角のチルダ）
	{ char: '\u301c', sjis: [0x81, 0x60], euc: [0xa1, 0xc1], readBack: '\uff5e' },
	// ‖ → ∥
	{ char: '\u2016', sjis: [0x81, 0x61], euc: [0xa1, 0xc2], readBack: '\u2225' },
	// ¢ → ￠
	{ char: '\u00a2', sjis: [0x81, 0x91], euc: [0xa1, 0xf1], readBack: '\uffe0' },
	// £ → ￡
	{ char: '\u00a3', sjis: [0x81, 0x92], euc: [0xa1, 0xf2], readBack: '\uffe1' },
	// ¬ → ￢
	{ char: '\u00ac', sjis: [0x81, 0xca], euc: [0xa2, 0xcc], readBack: '\uffe2' },
];

describe('garbleText: 保存のしかたが特別な文字と、作れない組み合わせ（#980）', () => {
	const codePoint = (char: string) =>
		`U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
	// 「〜」（U+301C）が「～」（U+FF5E）と同じデータになる、という注意書き。
	const WAVE_DASH_NOTE_SJIS =
		'Shift_JIS で保存すると、「\u301c」（U+301C）は「\uff5e」（U+FF5E）と同じデータになります。元に戻しても、元の文字にはなりません。';
	const SKIPPED_BOTH =
		'残りの5通り（Shift_JIS・EUC-JP で保存する場合）は作れません。保存すると、どの文字も英数字か記号（表せない文字は「?」）になり、読み違えても文字化けしないためです。';
	const SKIPPED_SJIS =
		'残りの2通り（Shift_JIS で保存する場合）は作れません。保存すると、どの文字も英数字か記号（表せない文字は「?」）になり、読み違えても文字化けしないためです。';

	test('「¥」「‾」「−」「〜」「‖」「¢」「£」「¬」を「?」にせず、決めたバイト列で保存する', () => {
		// 前提: 「あ」「い」の Shift_JIS・EUC-JP（文字コード表から書き起こした固定値）。
		assert.equal(readAs('shift_jis', [0x82, 0xa0, 0x82, 0xa2]), 'あい');
		assert.equal(readAs('euc-jp', [0xa4, 0xa2, 0xa4, 0xa4]), 'あい');
		for (const { char, sjis, euc, readBack } of SPECIAL_SAVE_CHARS) {
			const label = codePoint(char);
			// 前提: ブラウザは、このバイト列を別の文字として読む。
			assert.equal(readAs('shift_jis', sjis), readBack, label);
			assert.equal(readAs('euc-jp', euc), readBack, label);
			assert.notEqual(readBack, char, label);

			const source = `あ${char}い`;
			const sjisBytes = [0x82, 0xa0, ...sjis, 0x82, 0xa2];
			const eucBytes = [0xa4, 0xa2, ...euc, 0xa4, 0xa4];
			const expected: Record<string, string> = {
				'utf-8@shift_jis': readAs('shift_jis', utf8(source)),
				'utf-8@windows-1252': readAs('windows-1252', utf8(source)),
				'shift_jis@windows-1252': readAs('windows-1252', sjisBytes),
				'euc-jp@windows-1252': readAs('windows-1252', eucBytes),
				'euc-jp@shift_jis': readAs('shift_jis', eucBytes),
				'shift_jis@utf-8': readAs('utf-8', sjisBytes),
				'euc-jp@utf-8': readAs('utf-8', eucBytes),
			};
			const { results } = garbleText(source);
			assert.deepEqual(
				results.map((item) => item.id),
				GARBLE_IDS,
				label,
			);
			for (const item of results) {
				assert.equal(item.text, expected[item.id], `${label} ${item.id}`);
				// 「保存する文字コードにない文字」に数えず、「?」も入らない。
				assert.equal(item.unsupportedCount, 0, `${label} ${item.id}`);
				assert.ok(!item.text.includes('?'), `${label} ${item.id}`);
			}
		}
	});

	test('「—」（U+2014）は、いままでどおり「?」に置き換えて数える', () => {
		for (const id of ['shift_jis@windows-1252', 'euc-jp@windows-1252']) {
			const item = garbled('あ\u2014い', id);
			assert.equal(item.unsupportedCount, 1, id);
			assert.equal(item.text.split('?').length - 1, 1, id);
			assert.deepEqual(item.altered, [], id);
			assert.equal(garbleRestoreLabel(item), '一部が欠けます', id);
		}
	});

	test('別の文字になるだけの結果は、「元に戻せます」ではなく「一部が別の文字になります」', () => {
		for (const { char, readBack } of SPECIAL_SAVE_CHARS) {
			const source = `あ${char}い`;
			// Windows-1252 として読んだ表示は、欠けなく元のデータに戻せる。
			for (const id of ['shift_jis@windows-1252', 'euc-jp@windows-1252']) {
				const label = `${codePoint(char)} ${id}`;
				const item = garbled(source, id);
				assert.deepEqual(item.altered, [{ from: char, to: readBack }], label);
				// 元に戻した結果は、対象の文字だけが別の文字になった文章。
				const same = analyzeMojibake(item.text).candidates.find(
					(candidate) => candidate.id === id,
				);
				assert.equal(same?.text, `あ${readBack}い`, label);
				assert.equal(same?.lostCount, 0, label);
				assert.equal(item.restore, 'partial', label);
				assert.equal(item.lostCount, 0, label);
				assert.equal(
					garbleRestoreLabel(item),
					'一部が別の文字になります',
					label,
				);
			}
			// UTF-8 で保存する組み合わせは、どの文字もそのまま保存できる。
			for (const id of ['utf-8@shift_jis', 'utf-8@windows-1252']) {
				assert.deepEqual(
					garbled(source, id).altered,
					[],
					`${codePoint(char)} ${id}`,
				);
			}
		}
	});

	test('注意書きに、どの文字がどの文字と同じデータになるかを出す', () => {
		const tilde = garbled('10時\u301c12時', 'shift_jis@windows-1252');
		assert.ok(
			garbleNotes(tilde).includes(WAVE_DASH_NOTE_SJIS),
			garbleNotes(tilde).join('\n'),
		);
		// 同じ文字が何度出ても1回だけ、文章に出てきた順に並べる。
		const price = garbled(
			'料金は\u00a5100\u301c\u00a5200です',
			'euc-jp@windows-1252',
		);
		assert.deepEqual(price.altered, [
			{ from: '\u00a5', to: '\\' },
			{ from: '\u301c', to: '\uff5e' },
		]);
		const notes = garbleNotes(price);
		assert.ok(
			notes.includes(
				'EUC-JP で保存すると、「\u00a5」（U+00A5）は「\\」（U+005C）、「\u301c」（U+301C）は「\uff5e」（U+FF5E）と同じデータになります。元に戻しても、元の文字にはなりません。',
			),
			notes.join('\n'),
		);
		// 「?」に置き換えた文字はないので、その注意書きは出ない。
		assert.equal(price.unsupportedCount, 0);
		assert.ok(!notes.some((note) => note.includes('「?」')), notes.join('\n'));
		// 8文字すべて: 対応を、コードポイントを添えて出す。
		for (const { char, readBack } of SPECIAL_SAVE_CHARS) {
			const item = garbled(`あ${char}い`, 'shift_jis@windows-1252');
			const expected = `Shift_JIS で保存すると、「${char}」（${codePoint(char)}）は「${readBack}」（${codePoint(readBack)}）と同じデータになります。元に戻しても、元の文字にはなりません。`;
			assert.ok(garbleNotes(item).includes(expected), codePoint(char));
		}
	});

	test('「?」になる文字や欠けもあるときは、いままでの表示のまま、注意書きを足す', () => {
		// 「😀」は Shift_JIS にないので「?」になる。「〜」は「～」と同じデータになる。
		const replaced = garbled('😀\u301cメモ', 'shift_jis@windows-1252');
		assert.equal(replaced.unsupportedCount, 1);
		assert.deepEqual(replaced.altered, [{ from: '\u301c', to: '\uff5e' }]);
		assert.equal(replaced.restore, 'partial');
		assert.equal(replaced.lostCount, 0);
		assert.equal(garbleRestoreLabel(replaced), '一部が欠けます');
		const replacedNotes = garbleNotes(replaced);
		assert.ok(
			replacedNotes.includes(
				'Shift_JIS にない文字が1文字あり、「?」に置き換えました。この文字は元に戻せません。',
			),
			replacedNotes.join('\n'),
		);
		assert.ok(
			replacedNotes.includes(WAVE_DASH_NOTE_SJIS),
			replacedNotes.join('\n'),
		);

		// 欠けもあるとき（表示の関数だけを確かめる。欠けの数は、実際の結果を書き換えて作る）。
		const base = garbled('あ\u301cい', 'shift_jis@windows-1252');
		assert.equal(garbleRestoreLabel(base), '一部が別の文字になります');
		const withLost: GarbledText = { ...base, lostCount: 2 };
		assert.equal(garbleRestoreLabel(withLost), '一部が欠けます（2か所）');
		const lostNotes = garbleNotes(withLost);
		assert.ok(
			lostNotes.includes(
				'読めなかったデータが「�」に置き換わった箇所は、元に戻せません。',
			),
			lostNotes.join('\n'),
		);
		assert.ok(lostNotes.includes(WAVE_DASH_NOTE_SJIS), lostNotes.join('\n'));

		// 元に戻せない結果（UTF-8 として読んだ表示）でも、保存のしかたの注意書きは出す。
		const none = garbled('あ\u301cい', 'shift_jis@utf-8');
		assert.equal(none.restore, 'none');
		assert.deepEqual(none.altered, [{ from: '\u301c', to: '\uff5e' }]);
		assert.equal(garbleRestoreLabel(none), '元に戻せません');
		assert.ok(
			garbleNotes(none).includes(WAVE_DASH_NOTE_SJIS),
			garbleNotes(none).join('\n'),
		);
	});

	test('対象の文字がなければ altered は空で、表示も注意書きも変わらない（全文例）', () => {
		const special = new Set(SPECIAL_SAVE_CHARS.map(({ char }) => char));
		let withAltered = 0;
		for (const source of GARBLE_CORPUS) {
			const expected = [
				...new Set([...source].filter((char) => special.has(char))),
			];
			for (const item of garbleText(source).results) {
				const label = `${source} ${item.id}`;
				assert.deepEqual(
					item.altered.map(({ from }) => from),
					item.actual === 'utf-8' ? [] : expected,
					label,
				);
				if (item.altered.length > 0) withAltered++;
				const notes = garbleNotes(item);
				assert.equal(
					notes.some((note) => note.includes('と同じデータになります')),
					item.altered.length > 0,
					label,
				);
				// 「一部が別の文字になります」は、欠けも「?」もなく、別の文字になるだけのとき。
				assert.equal(
					garbleRestoreLabel(item) === '一部が別の文字になります',
					item.restore === 'partial' &&
						item.lostCount === 0 &&
						item.unsupportedCount === 0,
					label,
				);
			}
		}
		// 文例のうち対象の文字を含むのは「①㈱髙﨑 〜～−－😀」だけ（Shift_JIS・EUC-JP で保存する5通り）。
		assert.equal(withAltered, 5);
		assert.deepEqual(
			garbled('①㈱髙﨑 〜～−－😀', 'shift_jis@windows-1252').altered,
			[
				{ from: '\u301c', to: '\uff5e' },
				{ from: '\u2212', to: '\uff0d' },
			],
		);
	});

	test('garbleSkippedNote: 一部の組み合わせしか作れないときに、残りが作れない理由を返す', () => {
		// 7通りすべて作れたときは、何も足さない。
		assert.equal(garbleSkippedNote(garbleText('こんにちは、世界')), '');
		// ハングル・絵文字・「—」は、Shift_JIS にも EUC-JP にもない。保存すると「?」と英数字だけになる。
		for (const source of ['한국어', '😀', 'A\u2014B']) {
			const result = garbleText(source);
			assert.deepEqual(
				result.results.map((item) => item.id),
				['utf-8@shift_jis', 'utf-8@windows-1252'],
				source,
			);
			assert.equal(garbleSkippedNote(result), SKIPPED_BOTH, source);
		}
		// 「¥」は「\」と同じ 5C で保存するので、「¥100」は英数字と記号だけのデータになる。
		const yen = garbleText('\u00a5100');
		assert.equal(yen.reason, null);
		assert.deepEqual(
			yen.results.map((item) => item.id),
			['utf-8@shift_jis', 'utf-8@windows-1252'],
		);
		assert.equal(garbleSkippedNote(yen), SKIPPED_BOTH);
		// 「é」は EUC-JP では保存できるが、Shift_JIS にはない。
		const cafe = garbleText('café');
		assert.deepEqual(
			cafe.results.map((item) => item.id),
			[
				'utf-8@shift_jis',
				'utf-8@windows-1252',
				'euc-jp@windows-1252',
				'euc-jp@shift_jis',
				'euc-jp@utf-8',
			],
		);
		assert.equal(garbleSkippedNote(cafe), SKIPPED_SJIS);
		// 作らなかったとき（空・英数字だけ・長すぎる）は、理由を別の文で出すので、ここでは返さない。
		for (const input of [
			'',
			'Hello, World! 123',
			'あ'.repeat(MAX_GARBLE_INPUT_LENGTH + 1),
		]) {
			const result = garbleText(input);
			assert.notEqual(result.reason, null);
			assert.equal(garbleSkippedNote(result), '');
		}
		// 文例すべて: 件数と、作れなかった文字コードが、結果と合う。
		let skipped = 0;
		for (const source of GARBLE_CORPUS) {
			const result = garbleText(source);
			const note = garbleSkippedNote(result);
			const missing = GARBLE_IDS.length - result.results.length;
			if (missing === 0) {
				assert.equal(note, '', source);
				continue;
			}
			skipped++;
			assert.ok(
				note.startsWith(`残りの${missing}通り（`),
				`${source}: ${note}`,
			);
			for (const [actual, name] of [
				['shift_jis', 'Shift_JIS'],
				['euc-jp', 'EUC-JP'],
			]) {
				assert.equal(
					note.includes(name),
					!result.results.some((item) => item.actual === actual),
					`${source} ${name}`,
				);
			}
		}
		assert.ok(skipped >= 1, `一部しか作れない文例 ${skipped}`);
	});

	test('garbleSkippedNote: EUC-JP だけ作れないときは、EUC-JP の3通りを挙げる', () => {
		// 外字（U+E000）は、Shift_JIS では F0 40 で保存できるが、EUC-JP にはない（「?」になる）。
		const gaiji = garbleText('\ue000');
		assert.equal(gaiji.reason, null);
		assert.deepEqual(
			gaiji.results.map((item) => item.id),
			[
				'utf-8@shift_jis',
				'utf-8@windows-1252',
				'shift_jis@windows-1252',
				'shift_jis@utf-8',
			],
		);
		assert.equal(
			garbleSkippedNote(gaiji),
			'残りの3通り（EUC-JP で保存する場合）は作れません。保存すると、どの文字も英数字か記号（表せない文字は「?」）になり、読み違えても文字化けしないためです。',
		);
	});
});
