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
	const parts = guessLostCharacters(input, model);
	assert.ok(parts, '推定の結果がない');
	return parts;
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

test('欠けがない・空・多すぎる入力では推定しない', () => {
	assert.equal(guessLostCharacters('縺薙ｓ縺ｫ縺｡縺ｯ', model), null);
	assert.equal(guessLostCharacters('', model), null);
	const one = garble('です。\n');
	assert.match(one, /\ufffd/);
	assert.ok(guessLostCharacters(one.repeat(MAX_GUESS_GAPS), model));
	assert.equal(
		guessLostCharacters(one.repeat(MAX_GUESS_GAPS + 1), model),
		null,
	);
});

test('「�」だけが長く続く入力でも、止まらずに終わる', () => {
	const started = performance.now();
	for (const input of ['\ufffd'.repeat(20000), '縺\ufffd'.repeat(10000)]) {
		guessLostCharacters(input, model);
	}
	assert.ok(performance.now() - started < 5000);
});
