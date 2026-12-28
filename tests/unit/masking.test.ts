import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maskText, passesLuhn } from '../../src/lib/tools/masking.ts';

test('maskText: 全角数字の電話番号およびマイナンバー(12桁)の検出とマスキング', () => {
	const text =
		'電話：０９０-１２３４-５６７８、マイナンバー：１２３４５６７８９０１２';
	const options = {
		targets: new Set(['phone', 'mynumber'] as const),
		maskChar: '*' as const,
		strength: 'partial' as const,
	};

	const result = maskText(text, options);

	assert.strictEqual(result.counts.phone, 1, '全角電話番号が1件検出されること');
	assert.strictEqual(
		result.counts.mynumber,
		1,
		'全角マイナンバーが1件検出されること',
	);
	assert.ok(
		result.maskedText.includes('０９０-****-５６７８'),
		'電話番号が部分マスクされること',
	);
	assert.ok(
		result.maskedText.includes('************'),
		'マイナンバーがマスクされること',
	);
});

test('maskText: 半角/全角混在および境界値テスト', () => {
	const text = 'マイナンバーは123456789012です。';
	const options = {
		targets: new Set(['mynumber'] as const),
		maskChar: '●' as const,
		strength: 'full' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.mynumber, 1);
	assert.ok(result.maskedText.includes('●●●●●●●●●●●●'));
});

test('maskText: 行頭の氏名ラベル「氏名: 田中太郎」がマスクされる（partial）', () => {
	const text = '氏名: 田中太郎';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'partial' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1, '氏名ラベルが1件検出されること');
	assert.strictEqual(result.maskedText, '氏名: 田***');
	assert.strictEqual(result.ranges[0].type, 'name');
	assert.strictEqual(result.ranges[0].start, 0);
	assert.strictEqual(result.ranges[0].end, text.length);
});

test('maskText: 行頭の氏名ラベル「氏名: 田中太郎」がマスクされる（full）', () => {
	const text = '氏名: 田中太郎';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'full' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1);
	assert.strictEqual(result.maskedText, '氏名: ****');
	assert.strictEqual(result.ranges[0].start, 0);
	assert.strictEqual(result.ranges[0].end, text.length);
});

test('maskText: 全角コロンの氏名ラベル「名前：田中太郎です。」で後続の文章がマスクされない', () => {
	const text = '名前：田中太郎です。よろしくお願いします。';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'partial' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1);
	assert.strictEqual(
		result.maskedText,
		'名前：田***です。よろしくお願いします。',
	);
});

test('maskText: 日本語文中の姓名「担当は佐藤一郎です」がマスクされる（partial）', () => {
	const text = '担当は佐藤一郎です';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'partial' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1, '文中の姓名が1件検出されること');
	assert.strictEqual(result.maskedText, '担当は佐***です');
	assert.strictEqual(result.ranges[0].start, 3);
	assert.strictEqual(result.ranges[0].end, 7);
});

test('maskText: 文末の姓名「田中太郎」がマスクされる（full）', () => {
	const text = '田中太郎';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'full' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1, '文末の姓名が1件検出されること');
	assert.strictEqual(result.maskedText, '****');
	assert.strictEqual(result.ranges[0].start, 0);
	assert.strictEqual(result.ranges[0].end, 4);
});

test('maskText: 文末の姓名「田中太郎」がマスクされる（partial）', () => {
	const text = '田中太郎';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'partial' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1);
	assert.strictEqual(result.maskedText, '田***');
});

test('maskText: ひらがなの姓名「佐藤さくら」がマスクされる（partial）', () => {
	const text = '佐藤さくら';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'partial' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1, 'ひらがなの名が検出されること');
	assert.strictEqual(result.maskedText, '佐****');
	assert.strictEqual(result.ranges[0].start, 0);
	assert.strictEqual(result.ranges[0].end, text.length);
});

test('maskText: ひらがなの姓名「佐藤さくら」がマスクされる（full）', () => {
	const text = '佐藤さくら';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'full' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1);
	assert.strictEqual(result.maskedText, '*****');
});

test('maskText: カタカナの姓名「田中サクラ」がマスクされる（partial）', () => {
	const text = '田中サクラ';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'partial' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1, 'カタカナの名が検出されること');
	assert.strictEqual(result.maskedText, '田****');
});

test('maskText: カタカナの姓名「田中サクラ」がマスクされる（full）', () => {
	const text = '田中サクラ';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'full' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1);
	assert.strictEqual(result.maskedText, '*****');
});

test('maskText: 日本語文中のひらがな姓名「担当は佐藤さくらです」で「です」が維持される（partial）', () => {
	const text = '担当は佐藤さくらです';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'partial' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1);
	assert.strictEqual(result.maskedText, '担当は佐****です');
	assert.strictEqual(result.ranges[0].start, 3);
	assert.strictEqual(result.ranges[0].end, 8);
});

test('maskText: 日本語文中のひらがな姓名「担当は佐藤さくらです」で「です」が維持される（full）', () => {
	const text = '担当は佐藤さくらです';
	const options = {
		targets: new Set(['name'] as const),
		maskChar: '*' as const,
		strength: 'full' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.name, 1);
	assert.strictEqual(result.maskedText, '担当は*****です');
});

test('maskText: マイナンバー(12桁)の先頭11桁が電話番号として誤検出されない', () => {
	const text = '012345678901';
	const options = {
		targets: new Set(['phone'] as const),
		maskChar: '*' as const,
		strength: 'partial' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(
		result.counts.phone,
		0,
		'12桁連続数字は電話番号として検出されないこと',
	);
	assert.strictEqual(result.maskedText, text);
});

test('maskText: マイナンバー(12桁)対象ONなら全桁マスクされる', () => {
	const text = '012345678901';
	const options = {
		targets: new Set(['mynumber'] as const),
		maskChar: '*' as const,
		strength: 'full' as const,
	};

	const result = maskText(text, options);
	assert.strictEqual(result.counts.mynumber, 1);
	assert.strictEqual(result.maskedText, '************');
});

test('メールの線形走査: 従来の検出範囲・件数・位置を維持する', () => {
	const samples = [
		'alice@example.com',
		'a+b.c_d-e@sub.example.co.jp',
		'no-at-here',
		'a@b.',
		'@example.com',
		'a@@b.com',
		'a@b.c@d.e',
		'a@b..',
		'日本語alice@example.com、bob@test.jp',
		`${'x'.repeat(300)}@example.com`,
	];
	let seed = 12345;
	const alphabet = 'abcAB12_.+-@ !';
	for (let i = 0; i < 400; i++) {
		let sample = '';
		for (let j = 0; j < 150; j++) {
			seed = (seed * 1664525 + 1013904223) >>> 0;
			sample += alphabet[seed % alphabet.length];
		}
		samples.push(sample);
	}
	for (const text of samples) {
		const matches = [
			...text.matchAll(/([a-zA-Z0-9_.+-]+)@([a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+)/g),
		];
		const result = maskText(text, {
			targets: new Set(['email']),
			maskChar: '*',
			strength: 'full',
		});
		assert.equal(
			result.maskedText,
			text.replace(
				/([a-zA-Z0-9_.+-]+)@([a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+)/g,
				(match) => '*'.repeat(match.length),
			),
		);
		assert.equal(result.counts.email, matches.length);
		assert.deepEqual(
			result.ranges,
			matches.map((match) => ({
				start: match.index,
				end: match.index + match[0].length,
				type: 'email',
			})),
		);
	}
});

const ALL_TARGETS = [
	'email',
	'phone',
	'zipcode',
	'card',
	'mynumber',
	'name',
] as const;

/** 対象集合の全組み合わせ（空集合を除く）。 */
function targetCombinations() {
	const out: Set<(typeof ALL_TARGETS)[number]>[] = [];
	for (let mask = 1; mask < 1 << ALL_TARGETS.length; mask++) {
		out.push(new Set(ALL_TARGETS.filter((_, i) => mask & (1 << i))));
	}
	return out;
}

test('maskText: カード番号を区切りなし・半角/全角ハイフン・空白・全角数字で検出する（partialは末尾4桁のみ残す）', () => {
	const cases: [string, string][] = [
		['4111111111111111', '************1111'],
		['4111-1111-1111-1111', '****-****-****-1111'],
		['4111 1111 1111 1111', '**** **** **** 1111'],
		['４１１１－１１１１－１１１１－１１１１', '****－****－****－１１１１'],
		['４１１１１１１１１１１１１１１１', '************１１１１'],
		['4111　1111　1111　1111', '****　****　****　1111'],
	];
	for (const [input, expected] of cases) {
		const result = maskText(`番号: ${input} です`, {
			targets: new Set(['card'] as const),
			maskChar: '*',
			strength: 'partial',
		});
		assert.strictEqual(result.counts.card, 1, input);
		assert.strictEqual(result.maskedText, `番号: ${expected} です`, input);
	}
});

test('maskText: カード番号のfull伏字では数字が1桁も残らない', () => {
	for (const input of ['4111111111111111', '4111-1111-1111-1111']) {
		const result = maskText(input, {
			targets: new Set(['card'] as const),
			maskChar: '●',
			strength: 'full',
		});
		assert.strictEqual(result.counts.card, 1);
		assert.doesNotMatch(result.maskedText, /[0-9０-９]/);
		assert.strictEqual(result.maskedText.length, input.length);
	}
});

test('maskText: 17桁以上の数字列はカード番号として扱わない', () => {
	const result = maskText('41111111111111111', {
		targets: new Set(['card'] as const),
		maskChar: '*',
		strength: 'partial',
	});
	assert.strictEqual(result.counts.card, 0);
});

test('maskText: どの検出対象の組み合わせでも、マイナンバーとカード番号の保護が単独選択時より弱くならない', () => {
	const text =
		'マイナンバー 101234567890、カード 4111111111111111、電話 090-1234-5678';
	for (const strength of ['partial', 'full'] as const) {
		const alone = {
			mynumber: maskText(text, {
				targets: new Set(['mynumber'] as const),
				maskChar: '*',
				strength,
			}),
			card: maskText(text, {
				targets: new Set(['card'] as const),
				maskChar: '*',
				strength,
			}),
		};
		for (const targets of targetCombinations()) {
			const result = maskText(text, { targets, maskChar: '*', strength });
			const label = `${strength}: ${[...targets].join(',')}`;
			if (targets.has('mynumber')) {
				assert.ok(!result.maskedText.includes('101234567890'), label);
				assert.ok(
					result.maskedText.includes(alone.mynumber.maskedText.slice(7, 19)),
					label,
				);
				assert.strictEqual(result.counts.mynumber, 1, label);
			}
			if (targets.has('card')) {
				assert.ok(!result.maskedText.includes('41111111'), label);
				assert.strictEqual(result.counts.card, 1, label);
			}
			// 件数とハイライト範囲が一致し、範囲は重ならない。
			const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
			assert.strictEqual(result.ranges.length, total, label);
			for (let i = 1; i < result.ranges.length; i++) {
				assert.ok(result.ranges[i - 1].end <= result.ranges[i].start, label);
			}
			// 置換は文字数を保つため、出力長は入力長と一致する。
			assert.strictEqual(result.maskedText.length, text.length, label);
		}
	}
});

test('maskText: 1文字のメールローカル部もpartialで伏せる', () => {
	const options = {
		targets: new Set(['email'] as const),
		maskChar: '*' as const,
		strength: 'partial' as const,
	};
	assert.strictEqual(
		maskText('a@example.com', options).maskedText,
		'*@example.com',
	);
	assert.strictEqual(
		maskText('ab@example.com', options).maskedText,
		'a*@example.com',
	);
	assert.strictEqual(
		maskText('abc@example.com', options).maskedText,
		'a**@example.com',
	);
	assert.strictEqual(
		maskText('a@example.com', { ...options, strength: 'full' }).maskedText,
		'*************',
	);
});

test('maskText: 範囲が重なる入力でも、どの組み合わせでもマイナンバー・カード番号・メールを単独選択時より弱く伏せない', () => {
	const texts = [
		// メールのローカル部に12桁の数字列が入る
		'連絡先 101234567890@example.com まで',
		// 電話番号の直後に数字が続く・数字列が隣接する
		'090-1234-56789 と 0312345678901234',
		// 郵便番号・電話・カード・マイナンバーが接する
		'100-0001 4111-1111-1111-1111 101234567890 田中太郎',
		'氏名: 佐藤花子 a@example.com 0９0-1234-5678',
	];
	for (const text of texts) {
		for (const strength of ['partial', 'full'] as const) {
			const alone = new Map(
				ALL_TARGETS.map((t) => [
					t,
					maskText(text, {
						targets: new Set([t]),
						maskChar: '*',
						strength,
					}).maskedText,
				]),
			);
			for (const targets of targetCombinations()) {
				const result = maskText(text, { targets, maskChar: '*', strength });
				assert.strictEqual(result.maskedText.length, text.length);
				for (const t of targets) {
					// 郵便番号・電話番号・氏名は、より機微度の高い種別の一部と解釈される場合があるため対象外
					if (!['mynumber', 'card', 'email'].includes(t)) continue;
					const single = alone.get(t) ?? '';
					for (let k = 0; k < text.length; k++) {
						if (single[k] === '*' && text[k] !== '*') {
							assert.strictEqual(
								result.maskedText[k],
								'*',
								`${strength}: ${[...targets].join(',')} / ${t} / ${k} / ${text}`,
							);
						}
					}
				}
			}
		}
	}
});

test('maskText: 電話番号の一部に見える郵便番号は電話番号として扱い、partialの先頭・末尾を残す', () => {
	const result = maskText('090-1234-5678', {
		targets: new Set(['phone', 'zipcode'] as const),
		maskChar: '●',
		strength: 'partial',
	});
	assert.strictEqual(result.maskedText, '090-●●●●-5678');
	assert.strictEqual(result.counts.phone, 1);
	assert.strictEqual(result.counts.zipcode, 0);
});

// ---------------------------------------------------------------------------
// よくある書き方の見逃しと、目立つ誤検出（#1108）
// ---------------------------------------------------------------------------

const EVERY_TARGET = new Set([
	'email',
	'phone',
	'zipcode',
	'card',
	'mynumber',
	'name',
] as const);

function maskAllPartial(text: string) {
	return maskText(text, {
		targets: EVERY_TARGET,
		maskChar: '*',
		strength: 'partial',
	});
}

function nonZeroCounts(text: string): Record<string, number> {
	return Object.fromEntries(
		Object.entries(maskAllPartial(text).counts).filter(([, n]) => n > 0),
	);
}

// [入力, 期待する出力, 期待する件数]
const DETECTED: [string, string, Record<string, number>][] = [
	// 電話: 区切りが長音記号やほかのハイフン
	['０９０ー１２３４ー５６７８', '０９０ー****ー５６７８', { phone: 1 }],
	['090ー1234ー5678', '090ー****ー5678', { phone: 1 }],
	['090\u20101234\u20105678', '090\u2010****\u20105678', { phone: 1 }],
	['090\u22121234\u22125678', '090\u2212****\u22125678', { phone: 1 }],
	['090\u20131234\u20135678', '090\u2013****\u20135678', { phone: 1 }],
	['090\u20151234\u20155678', '090\u2015****\u20155678', { phone: 1 }],
	// 電話: 空白・ピリオド区切り
	['090 1234 5678', '090 **** 5678', { phone: 1 }],
	['090　1234　5678', '090　****　5678', { phone: 1 }],
	['090.1234.5678', '090.****.5678', { phone: 1 }],
	// 電話: かっこつきの市外局番
	['03(1234)5678', '03(****)5678', { phone: 1 }],
	['(03)1234-5678', '(03)****-5678', { phone: 1 }],
	['０３（１２３４）５６７８', '０３（****）５６７８', { phone: 1 }],
	// 電話: 国番号つき
	['+81-90-1234-5678', '+81-**-****-5678', { phone: 1 }],
	['+81 90 1234 5678', '+81 ** **** 5678', { phone: 1 }],
	['+819012345678', '+81******5678', { phone: 1 }],
	['＋８１ ３ １２３４ ５６７８', '＋８１ * **** ５６７８', { phone: 1 }],
	// 電話: フリーダイヤル
	['0120-123-456', '0120-***-456', { phone: 1 }],
	['0120 123 456', '0120 *** 456', { phone: 1 }],
	// 郵便番号
	['〒1234567', '〒*******', { zipcode: 1 }],
	['〒 1234567', '〒 *******', { zipcode: 1 }],
	['〒１２３ー４５６７', '〒***ー****', { zipcode: 1 }],
	// カード番号: 15桁・14桁（検査数字の合う、試験用の番号）
	['3782 822463 10005', '**** ****** *0005', { card: 1 }],
	['378282246310005', '***********0005', { card: 1 }],
	['3056 930902 5904', '**** ****** 5904', { card: 1 }],
	['30569309025904', '**********5904', { card: 1 }],
	['4111ー1111ー1111ー1111', '****ー****ー****ー1111', { card: 1 }],
	// マイナンバー: 4桁ずつの区切り
	['1234 5678 9012', '**** **** ****', { mynumber: 1 }],
	['1234-5678-9012', '****-****-****', { mynumber: 1 }],
	['1234　5678　9012', '****　****　****', { mynumber: 1 }],
	['１２３４ー５６７８ー９０１２', '****ー****ー****', { mynumber: 1 }],
	// メール: 全角、日本語のローカル部
	['taro＠example.com', 't***＠example.com', { email: 1 }],
	[
		'ｔａｒｏ＠ｅｘａｍｐｌｅ．ｃｏｍ',
		'ｔ***＠ｅｘａｍｐｌｅ．ｃｏｍ',
		{ email: 1 },
	],
	['山田@example.com', '山*@example.com', { email: 1 }],
	['連絡先は山田@example.comです', '連絡先は山*@example.comです', { email: 1 }],
	['やまだ@example.co.jp', 'や**@example.co.jp', { email: 1 }],
	// 氏名: 空白で区切った名、姓の異体字、姓だけ、敬称・役職
	['氏名 山田 太郎', '氏名 山* **', { name: 1 }],
	['名前:やまだ たろう', '名前:や** ***', { name: 1 }],
	['氏名：山田　太郎', '氏名：山*　**', { name: 1 }],
	['渡邉 一郎', '渡* **', { name: 1 }],
	['担当：斉藤', '担当：斉*', { name: 1 }],
	['担当は髙橋です', '担当は髙*です', { name: 1 }],
	['佐藤さんと鈴木さん', '佐*さんと鈴*さん', { name: 2 }],
	['佐藤一郎部長と田中様', '佐***部長と田*様', { name: 2 }],
	['林太郎と森さくら', '林**と森***', { name: 2 }],
	['弊社林一郎部長殿', '弊社林**部長殿', { name: 1 }],
	['森はるかさんと小川さくらです', '森***さんと小****です', { name: 2 }],
	['担当は小川です', '担当は小*です', { name: 1 }],
	['清水と申します', '清*と申します', { name: 1 }],
	['佐藤は休み、田中の件', '佐*は休み、田*の件', { name: 2 }],
	['担当：森様', '担当：*様', { name: 1 }],
	[
		'田中市長と佐藤区長、山田県知事、伊藤県議',
		'田*市長と佐*区長、山*県知事、伊*県議',
		{ name: 4 },
	],
	[
		'佐藤商店と田中建設、鈴木株式会社',
		'佐*商店と田*建設、鈴*株式会社',
		{ name: 3 },
	],
	// 姓と同じ字の地名に役職が続く形は、人か地名かを決められない。姓とみなして伏せる
	[
		'石川県知事と山口市長、松本市議',
		'石*県知事と山*市長、松*市議',
		{ name: 3 },
	],
	['+81-90-12345678', '+81-**-****5678', { phone: 1 }],
	// これまでも検出できていた書き方
	['090-1234-5678', '090-****-5678', { phone: 1 }],
	['０９０－１２３４－５６７８', '０９０－****－５６７８', { phone: 1 }],
	['09012345678', '090****5678', { phone: 1 }],
	['03-1234-5678', '03-****-5678', { phone: 1 }],
	['〒123-4567', '〒***-****', { zipcode: 1 }],
	['1234 5678 9012 3456', '**** **** **** 3456', { card: 1 }],
	['1234-5678-9012-3456', '****-****-****-3456', { card: 1 }],
	[
		'１２３４　５６７８　９０１２　３４５６',
		'****　****　****　３４５６',
		{ card: 1 },
	],
	['1234567890123456', '************3456', { card: 1 }],
	['123456789012', '************', { mynumber: 1 }],
	['１２３４５６７８９０１２', '************', { mynumber: 1 }],
	['taro@example.com', 't***@example.com', { email: 1 }],
];

for (const [input, expected, counts] of DETECTED) {
	test(`maskText: 「${input}」を検出する（#1108）`, () => {
		const result = maskAllPartial(input);
		assert.equal(result.maskedText, expected);
		assert.deepEqual(nonZeroCounts(input), counts);
		assert.equal(result.maskedText.length, input.length, '文字数を保つ');
	});

	test(`maskText: 「${input}」は文の途中にあっても検出し、完全伏せ字では数字や名を残さない（#1108）`, () => {
		const text = `本文、${input}。以上`;
		const partial = maskAllPartial(text);
		assert.equal(partial.maskedText, `本文、${expected}。以上`);
		const full = maskText(text, {
			targets: EVERY_TARGET,
			maskChar: '●',
			strength: 'full',
		});
		const range = full.ranges[0];
		assert.match(
			full.maskedText.slice(range.start, range.end),
			/^[●@＠ 　.．:：\n\-－ー\u2010-\u2015\u2212()（）+＋a-zA-Zａ-ｚＡ-Ｚ氏名前さんと部長様]*$/,
		);
	});
}

// 氏名ではない語、番号ではない数字。伏せ字にしない
const NOT_DETECTED = [
	'石川県金沢市',
	'山口県山口市',
	'森林公園',
	'林業関係者',
	'小川のせせらぎ',
	'山下公園と清水寺',
	'松本駅から高橋線',
	'松本市役所と山田町、小川商店',
	'林の中、森に行く',
	'小川のほとり、清水のような',
	'竹林と大森林',
	// 検査数字の合わない14桁・15桁、3で始まらない区切りなしの15桁
	'3782 822463 10006',
	'478282246310005',
	'12345678901234',
	// 桁数の合わない区切りつきの数字、日付、小数
	'2026.12.28 10.30',
	'01 23 456',
	'1.5 2.5 3.5',
];

for (const input of NOT_DETECTED) {
	test(`maskText: 「${input}」は伏せ字にしない（#1108）`, () => {
		const result = maskAllPartial(input);
		assert.equal(result.maskedText, input);
		assert.deepEqual(nonZeroCounts(input), {});
	});
}

test('maskText: 「氏名 山田 電話 …」の見出し語は、名として伏せない（#1108）', () => {
	const result = maskAllPartial('氏名 山田 電話 090-1111-2222');
	assert.equal(result.maskedText, '氏名 山* 電話 090-****-2222');
	assert.deepEqual(nonZeroCounts('氏名 山田 電話 090-1111-2222'), {
		name: 1,
		phone: 1,
	});
});

test('maskText: 国番号つきの電話番号を、マイナンバーとして数えない（#1108）', () => {
	const result = maskText('+819012345678', {
		targets: new Set(['phone', 'mynumber'] as const),
		maskChar: '*',
		strength: 'partial',
	});
	assert.equal(result.counts.phone, 1);
	assert.equal(result.counts.mynumber, 0);
	const only = maskText('+819012345678', {
		targets: new Set(['mynumber'] as const),
		maskChar: '*',
		strength: 'partial',
	});
	assert.equal(only.counts.mynumber, 0);
});

test('passesLuhn: 検査数字の合う番号だけを通す', () => {
	assert.equal(passesLuhn('378282246310005'), true);
	assert.equal(passesLuhn('３７８２ ８２２４６３ １０００５'), true);
	assert.equal(passesLuhn('378282246310006'), false);
	assert.equal(passesLuhn(''), false);
});

test('maskText: 区切りの文字が長く続く入力でも、時間が入力の長さに比例する（#1108）', () => {
	for (const unit of [
		'090 ',
		'＠',
		'山田',
		'+81 ',
		'氏名 ',
		'1234 ',
		'佐藤 ',
		// 全角の＠がない本文での、メールの走査
		'あ@',
		'a@b.cc、',
	]) {
		const measure = (n: number) => {
			const text = unit.repeat(n);
			const started = performance.now();
			maskAllPartial(text);
			return performance.now() - started;
		};
		measure(2_000);
		const small = Math.max(measure(5_000), 1);
		const large = measure(40_000);
		assert.ok(
			large < small * 8 * 6,
			`${JSON.stringify(unit)}: 8倍の長さで ${(large / small).toFixed(1)} 倍`,
		);
	}
});
