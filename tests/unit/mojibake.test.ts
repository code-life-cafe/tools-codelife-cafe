import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	analyzeMojibake,
	japaneseScore,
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
