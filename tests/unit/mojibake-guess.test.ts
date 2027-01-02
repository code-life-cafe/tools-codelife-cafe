import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { analyzeMojibake } from '../../src/lib/tools/mojibake.ts';
import {
	type GuessPart,
	guessLostCharacters,
	joinGuess,
	MAX_GUESS_GAPS,
	MAX_GUESS_OPTIONS,
	parseGuessModel,
} from '../../src/lib/tools/mojibake-guess.ts';

const model = parseGuessModel(
	JSON.parse(
		readFileSync(
			new URL('../../src/lib/tools/mojibake-guess-model.json', import.meta.url),
			'utf8',
		),
	),
);

/**
 * UTF-8 の文章を Shift_JIS として読んだ表示。Node の TextDecoder は 0x80 を「�」にするが、
 * ブラウザは U+0080 のまま残すので、keep80 でブラウザと同じ表示にする。
 */
function garble(text: string, keep80 = true): string {
	const bytes = new TextEncoder().encode(text);
	const decoder = new TextDecoder('shift_jis');
	let out = '';
	for (let i = 0; i < bytes.length; ) {
		const lead = bytes[i];
		const isLead =
			(lead >= 0x81 && lead <= 0x9f) || (lead >= 0xe0 && lead <= 0xfc);
		const length =
			isLead && i + 1 < bytes.length && bytes[i + 1] >= 0x80 ? 2 : 1;
		out +=
			keep80 && lead === 0x80
				? '\u0080'
				: decoder.decode(bytes.slice(i, i + length));
		i += length;
	}
	return out;
}

function guess(input: string): GuessPart[] {
	const result = guessLostCharacters(input, model);
	assert.ok(result.status === 'guessed', result.status);
	return result.parts;
}

const SENTENCES = [
	'お世話になっております。添付の見積書をご確認ください。',
	'会議は来週の月曜日に変更になりました。',
	'文字化けしたメールの内容が読めません。',
	'請求書の送付先を教えてください。',
	'恐れ入りますが、今週末までにご返信いただけますと幸いです。',
	'サーバーの保守作業のため、深夜一時から五時まで利用できません。',
	'引っ越しの準備で部屋が段ボールだらけになっている。',
	'ファイルを開けない場合は、管理者に連絡してください。',
];

test('典型的な文章で、欠けた箇所を正しく埋める', () => {
	for (const keep80 of [true, false]) {
		for (const sentence of [SENTENCES[1], SENTENCES[2]]) {
			const input = garble(sentence, keep80);
			assert.match(input, /\ufffd/);
			assert.equal(joinGuess(guess(input)), sentence);
		}
	}
});

test('改行の前は文の終わりとして推定する', () => {
	const text = 'ご確認ください。\n会議は来週です。\r\nお待ちください。';
	assert.equal(joinGuess(guess(garble(text))), text);
});

test('欠けた箇所の9割以上で、正解が上位3候補に入る', () => {
	let gaps = 0;
	let hits = 0;
	for (const sentence of SENTENCES) {
		const parts = guess(garble(sentence));
		let position = 0;
		parts.forEach((part, index) => {
			if (part.kind === 'text') {
				assert.equal(
					sentence.slice(position, position + part.text.length),
					part.text,
				);
				position += part.text.length;
				return;
			}
			const next = parts[index + 1];
			const end =
				next?.kind === 'text'
					? sentence.indexOf(next.text, position + 1)
					: sentence.length;
			gaps++;
			if (part.options.slice(0, 3).includes(sentence.slice(position, end))) {
				hits++;
			}
			position = end;
		});
	}
	assert.ok(gaps >= 15, `欠けが少なすぎる: ${gaps}`);
	assert.ok(hits / gaps >= 0.9, `${hits}/${gaps}`);
});

test('推定した文の欠けていない部分は、復元の候補と同じ', () => {
	for (const sentence of SENTENCES) {
		for (const keep80 of [true, false]) {
			const input = garble(sentence, keep80);
			const candidate = analyzeMojibake(input).candidates.find(
				(item) => item.id === 'utf-8@shift_jis',
			);
			assert.ok(candidate);
			const kept = guess(input)
				.map((part) => (part.kind === 'text' ? part.text : '\ufffd'))
				.join('');
			assert.equal(kept, candidate.text);
		}
	}
});

test('どの候補も、同じ形で化ける文字だけになる', () => {
	for (const sentence of SENTENCES) {
		// 0x80 も欠ける化け方にそろえて比べる（欠けに 0x80 が隠れた候補もあるため）。
		const input = garble(sentence, false);
		const parts = guess(input);
		parts.forEach((part, gapPart) => {
			if (part.kind !== 'gap') return;
			for (const option of part.options) {
				const text = parts
					.map((other, index) => {
						if (other.kind === 'text') return other.text;
						return index === gapPart ? option : other.options[0];
					})
					.join('');
				assert.equal(garble(text, false), input, option);
			}
		});
	}
});

test('Windows の「・」の欠けも推定し、候補の数は上限までで重複しない', () => {
	const input = garble(SENTENCES[1]).replaceAll('\ufffd', '・');
	const parts = guess(input);
	assert.equal(joinGuess(parts), SENTENCES[1]);
	for (const part of parts) {
		if (part.kind !== 'gap') continue;
		assert.ok(part.options.length <= MAX_GUESS_OPTIONS);
		assert.equal(new Set(part.options).size, part.options.length);
	}
});

test('英数字・改行・バイトに戻せない文字はそのまま残す', () => {
	const sentence = '会議は10:30からです。\nURL: https://example.com/ です。';
	const parts = guess(`${garble(sentence)}😀`);
	const text = joinGuess(parts);
	assert.ok(text.includes('10:30'));
	assert.ok(text.includes('\nURL: https://example.com/ '));
	assert.ok(text.endsWith('😀'));
});

test('選んだ候補を反映し、候補にない番号は「�」にする', () => {
	const parts: GuessPart[] = [
		{ kind: 'text', text: '送付' },
		{ kind: 'gap', options: ['列', '先'], confident: false },
		{ kind: 'text', text: 'を' },
		{ kind: 'gap', options: [], confident: false },
	];
	assert.equal(joinGuess(parts), '送付列を\ufffd');
	assert.equal(joinGuess(parts, { 0: 1 }), '送付先を\ufffd');
	assert.equal(joinGuess(parts, { 0: -1 }), '送付\ufffdを\ufffd');
});

test('推定できる箇所がないときと、多すぎるときを区別する', () => {
	const status = (input: string) => guessLostCharacters(input, model).status;
	assert.equal(status(''), 'none');
	assert.equal(status('縺薙ｓ縺ｫ縺｡縺ｯ'), 'none');
	// 「�」がなくても候補に欠けが出る入力: 文字の途中で切れた貼り付け、見えない U+0080 の抜け、絵文字。
	assert.equal(status('縺薙ｓ縺ｫ縺｡縺'), 'none');
	assert.equal(status(garble('送る', true).replaceAll('\u0080', '')), 'none');
	assert.equal(status('縺薙ｓ縺ｫ縺｡縺ｯ😀'), 'none');
	const one = garble('です。\n');
	assert.match(one, /\ufffd/);
	assert.equal(status(one.repeat(MAX_GUESS_GAPS)), 'guessed');
	assert.equal(status(one.repeat(MAX_GUESS_GAPS + 1)), 'too-many');
});

test('途中で切れた文字は、候補のない欠けになり、続く欠けは候補と同じく1か所にまとまる', () => {
	for (const input of [
		`${garble(SENTENCES[0])}\n縺薙ｓ縺ｫ縺｡縺`,
		`${garble(SENTENCES[0])}縺`,
		`縺薙ｓ縺${garble(SENTENCES[0])}`,
	]) {
		const candidate = analyzeMojibake(input).candidates.find(
			(item) => item.id === 'utf-8@shift_jis',
		);
		assert.ok(candidate);
		const parts = guess(input);
		assert.equal(
			parts
				.map((part) => (part.kind === 'text' ? part.text : '\ufffd'))
				.join(''),
			candidate.text,
		);
	}
	const last = guess(`${garble(SENTENCES[0])}\n縺薙ｓ縺ｫ縺｡縺`).at(-1);
	assert.deepEqual(last, { kind: 'gap', options: [], confident: false });
});

test('欠けが続く箇所で探索の量を使い切っても、欠けが1つの箇所は推定する', () => {
	const parts = guess(
		`${'\ufffd\ufffd\ufffd縺ゅ＞'.repeat(120)}\n${garble(SENTENCES[1])}`,
	);
	const gaps = parts.filter((part) => part.kind === 'gap');
	// 同じ形でも、使い切る前は候補があり、使い切ったあとはないことを確かめたうえで、後半の文を見る。
	assert.ok(gaps[1].options.length > 0);
	assert.equal(gaps[119].options.length, 0);
	assert.ok(joinGuess(parts).endsWith(SENTENCES[1]));
});

test('欠けが続く箇所の多い入力でも、止まらずに終わる', () => {
	// 探索がいちばん重くなる形（上限なしでは45秒かかった）と、1か所に長く続く形。
	const inputs = [
		...[1, 2, 3, 6].flatMap((count) => [
			`${'\ufffd'.repeat(count)}縺ゅ＞`.repeat(MAX_GUESS_GAPS),
			`縺ゅ＞縺${'\ufffd'.repeat(count)}`.repeat(MAX_GUESS_GAPS),
		]),
		'\ufffd'.repeat(20000),
		'縺\ufffd'.repeat(10000),
	];
	for (const input of inputs) {
		const started = performance.now();
		guessLostCharacters(input, model);
		const elapsed = performance.now() - started;
		// 手元では最長でも1秒ほど。CI の遅さを見込んで余裕を取る。
		assert.ok(elapsed < 8000, `${Math.round(elapsed)}ms`);
	}
});
