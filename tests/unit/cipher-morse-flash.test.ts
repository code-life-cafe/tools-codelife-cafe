import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	buildMorseTimeline,
	isMorseLit,
	MORSE_FLASH_SPEEDS,
	MORSE_SPEEDS,
	morseEncode,
} from '../../src/lib/cipher/index.ts';

/** どの1秒間をとっても、始まりから終わりまで収まる点滅（点く→消える）が最大で何回あるか。 */
function maxFlashesInOneSecond(code: string, wpm: number): number {
	const { tones } = buildMorseTimeline(code, wpm);
	let max = 0;
	for (let first = 0; first < tones.length; first++) {
		let last = first;
		while (
			last < tones.length &&
			tones[last].start + tones[last].duration - tones[first].start <= 1
		) {
			last++;
		}
		max = Math.max(max, last - first);
	}
	return max;
}

test('点滅: どの速さでも、短点が続く符号で1秒に3回を超えず、平均でも3回未満', () => {
	for (const { value, wpm } of MORSE_FLASH_SPEEDS) {
		for (const code of ['.'.repeat(100), '. . . .', '... --- ...', '. / .']) {
			assert.ok(maxFlashesInOneSecond(code, wpm) <= 3, `${value} ${code}`);
		}
		// 短点の連続は、点く・消えるが短点1つ分ずつで最も速い
		const [first, second] = buildMorseTimeline('..', wpm).tones;
		assert.ok(1 / (second.start - first.start) < 3, value);
	}
});

test('点滅: 音の速さは上限を超えるため、点滅には使えない（別の速さを持つ理由）', () => {
	for (const { wpm } of MORSE_SPEEDS) {
		const [first, second] = buildMorseTimeline('..', wpm).tones;
		assert.ok(1 / (second.start - first.start) > 3);
	}
});

test('isMorseLit: 符号の長さの間だけ光り、境界は始まりを含み終わりを含まない', () => {
	// 1.2 WPM なら短点1つが1秒。「.-」は 0〜1秒と 2〜5秒に光る
	const timeline = buildMorseTimeline('.-', 1.2);
	const lit = (seconds: number) => isMorseLit(timeline, seconds);
	assert.deepEqual(
		[-1, -0.001, 0, 0.999, 1, 1.5, 1.999, 2, 4.999, 5, 100].map(lit),
		[false, false, true, true, false, false, false, true, true, false, false],
	);
	assert.equal(isMorseLit({ tones: [] }, 0), false);
});

test('isMorseLit: 短点1つごとに見ると、SOS の長さの決まりどおりに光る', () => {
	const timeline = buildMorseTimeline(morseEncode('SOS').output, 1.2);
	const pattern = Array.from({ length: 27 }, (_, unit) =>
		isMorseLit(timeline, unit + 0.5) ? '1' : '0',
	).join('');
	assert.equal(pattern, '101010001110111011100010101');
	assert.equal(Math.round(timeline.duration), 27);
});
