import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	addBusinessDays,
	autumnalEquinoxDay,
	closedReason,
	countBusinessDays,
	type DayRule,
	DEFAULT_BUSINESS_DAY_SETTINGS,
	formatIsoDate,
	formatJapaneseDate,
	fromDayNumber,
	getHolidays,
	holidayName,
	MAX_OFFSET,
	parseCustomHolidays,
	parseDate,
	sanitizeBusinessDaySettings,
	toDayNumber,
	vernalEquinoxDay,
	weekdayOf,
} from '../../src/lib/tools/business-days.ts';

const d = (iso: string) => {
	const day = parseDate(iso);
	assert.notEqual(day, null, iso);
	return day as number;
};

const RULE: DayRule = {
	closedWeekdays: [0, 6],
	excludeHolidays: true,
	excludeYearEnd: false,
	customDays: new Set(),
};

function holidayList(year: number): string[] {
	return [...getHolidays(year)].map(
		([day, name]) => `${formatIsoDate(day).slice(5)} ${name}`,
	);
}

test('日付の変換: 通日・曜日・書式', () => {
	assert.equal(toDayNumber(1970, 1, 1), 0);
	assert.equal(weekdayOf(toDayNumber(1970, 1, 1)), 4);
	assert.equal(weekdayOf(d('2026-12-10')), 4);
	assert.equal(weekdayOf(d('2024-02-29')), 4);
	assert.deepEqual(fromDayNumber(d('2024-02-29')), {
		year: 2024,
		month: 2,
		day: 29,
	});
	assert.equal(formatIsoDate(d('2026-01-05')), '2026-01-05');
	assert.equal(formatJapaneseDate(d('2026-12-10')), '2026年12月10日（木）');
});

test('parseDate: 受け付ける形式と不正な日付', () => {
	assert.equal(parseDate('2026-12-10'), d('2026-12-10'));
	assert.equal(parseDate('2026/1/5'), d('2026-01-05'));
	assert.equal(parseDate(' 2026年1月5日 '), d('2026-01-05'));
	assert.equal(parseDate('2026.01.05'), d('2026-01-05'));
	for (const bad of [
		'',
		'2026-02-30',
		'2026-13-01',
		'2026-00-10',
		'2026-1-0',
		'2025-02-29',
		'26-01-01',
		'2026-01',
		'abc',
		'2026-01-05x',
	]) {
		assert.equal(parseDate(bad), null, bad);
	}
	assert.notEqual(parseDate('2024-02-29'), null);
});

test('祝日: 2024〜2026年は内閣府の公表どおり', () => {
	assert.deepEqual(holidayList(2024), [
		'01-01 元日',
		'01-08 成人の日',
		'02-11 建国記念の日',
		'02-12 振替休日',
		'02-23 天皇誕生日',
		'03-20 春分の日',
		'04-29 昭和の日',
		'05-03 憲法記念日',
		'05-04 みどりの日',
		'05-05 こどもの日',
		'05-06 振替休日',
		'07-15 海の日',
		'08-11 山の日',
		'08-12 振替休日',
		'09-16 敬老の日',
		'09-22 秋分の日',
		'09-23 振替休日',
		'10-14 スポーツの日',
		'11-03 文化の日',
		'11-04 振替休日',
		'11-23 勤労感謝の日',
	]);
	assert.deepEqual(holidayList(2025), [
		'01-01 元日',
		'01-13 成人の日',
		'02-11 建国記念の日',
		'02-23 天皇誕生日',
		'02-24 振替休日',
		'03-20 春分の日',
		'04-29 昭和の日',
		'05-03 憲法記念日',
		'05-04 みどりの日',
		'05-05 こどもの日',
		'05-06 振替休日',
		'07-21 海の日',
		'08-11 山の日',
		'09-15 敬老の日',
		'09-23 秋分の日',
		'10-13 スポーツの日',
		'11-03 文化の日',
		'11-23 勤労感謝の日',
		'11-24 振替休日',
	]);
	assert.deepEqual(holidayList(2026), [
		'01-01 元日',
		'01-12 成人の日',
		'02-11 建国記念の日',
		'02-23 天皇誕生日',
		'03-20 春分の日',
		'04-29 昭和の日',
		'05-03 憲法記念日',
		'05-04 みどりの日',
		'05-05 こどもの日',
		'05-06 振替休日',
		'07-20 海の日',
		'08-11 山の日',
		'09-21 敬老の日',
		'09-22 国民の休日',
		'09-23 秋分の日',
		'10-12 スポーツの日',
		'11-03 文化の日',
		'11-23 勤労感謝の日',
	]);
});

test('祝日: 2019〜2021年の特例（皇位継承・五輪）', () => {
	const y2019 = holidayList(2019);
	for (const item of [
		'04-30 国民の休日',
		'05-01 天皇の即位の日',
		'05-02 国民の休日',
		'05-06 振替休日',
		'08-12 振替休日',
		'10-14 体育の日',
		'10-22 即位礼正殿の儀の行われる日',
		'11-04 振替休日',
	]) {
		assert.ok(y2019.includes(item), `2019: ${item}`);
	}
	assert.ok(
		!y2019.some((item) => item.endsWith('天皇誕生日')),
		'2019年に天皇誕生日はない',
	);
	assert.equal(y2019.length, 22);

	assert.deepEqual(
		holidayList(2020).filter((item) => /^0[78]|^10/.test(item)),
		['07-23 海の日', '07-24 スポーツの日', '08-10 山の日'],
	);
	assert.ok(holidayList(2020).includes('02-24 振替休日'));
	assert.deepEqual(
		holidayList(2021).filter((item) => /^0[78]|^10/.test(item)),
		['07-22 海の日', '07-23 スポーツの日', '08-08 山の日', '08-09 振替休日'],
	);
	assert.ok(holidayList(2018).includes('12-23 天皇誕生日'));
	assert.ok(holidayList(2018).includes('12-24 振替休日'));
	// 山の日は2016年から
	assert.ok(!holidayList(2015).some((item) => item.endsWith('山の日')));
	assert.ok(holidayList(2016).includes('08-11 山の日'));
});

test('祝日: 春分・秋分（公表済みの年）と国民の休日', () => {
	const vernal: Record<number, number> = {
		2007: 21,
		2010: 21,
		2012: 20,
		2015: 21,
		2019: 21,
		2020: 20,
		2023: 21,
		2024: 20,
		2025: 20,
		2026: 20,
		2027: 21,
	};
	for (const [year, day] of Object.entries(vernal)) {
		assert.equal(vernalEquinoxDay(Number(year)), day, `春分 ${year}`);
	}
	const autumnal: Record<number, number> = {
		2007: 23,
		2012: 22,
		2015: 23,
		2016: 22,
		2019: 23,
		2020: 22,
		2023: 23,
		2024: 22,
		2025: 23,
		2026: 23,
		2027: 23,
	};
	for (const [year, day] of Object.entries(autumnal)) {
		assert.equal(autumnalEquinoxDay(Number(year)), day, `秋分 ${year}`);
	}
	// 敬老の日と秋分の日に挟まれた日（シルバーウィーク）
	assert.equal(holidayName(d('2009-09-22')), '国民の休日');
	assert.equal(holidayName(d('2015-09-22')), '国民の休日');
	assert.equal(holidayName(d('2026-09-22')), '国民の休日');
	assert.equal(holidayName(d('2025-09-22')), null);
});

test('祝日: 対応範囲外の年は空', () => {
	assert.equal(getHolidays(2006).size, 0);
	assert.equal(getHolidays(2100).size, 0);
	assert.equal(getHolidays(2026.5).size, 0);
	assert.ok(getHolidays(2007).size > 0);
	assert.ok(getHolidays(2099).size > 0);
	assert.equal(holidayName(d('2006-01-01')), null);
});

test('closedReason: 優先順位と各設定', () => {
	assert.equal(closedReason(d('2026-12-10'), RULE), null);
	assert.equal(closedReason(d('2026-12-12'), RULE), 'weekday');
	assert.equal(closedReason(d('2026-11-03'), RULE), 'holiday');
	// 日曜の祝日は定休日が先
	assert.equal(closedReason(d('2026-05-03'), RULE), 'weekday');
	assert.equal(
		closedReason(d('2026-11-03'), { ...RULE, excludeHolidays: false }),
		null,
	);
	assert.equal(closedReason(d('2026-12-29'), RULE), null);
	assert.equal(
		closedReason(d('2026-12-29'), { ...RULE, excludeYearEnd: true }),
		'yearEnd',
	);
	assert.equal(
		closedReason(d('2027-01-04'), { ...RULE, excludeYearEnd: true }),
		null,
	);
	assert.equal(
		closedReason(d('2026-12-28'), { ...RULE, excludeYearEnd: true }),
		null,
	);
	assert.equal(
		closedReason(d('2026-08-13'), {
			...RULE,
			customDays: new Set([d('2026-08-13')]),
		}),
		'custom',
	);
	// 土日営業・水曜定休
	const shop: DayRule = { ...RULE, closedWeekdays: [3] };
	assert.equal(closedReason(d('2026-12-12'), shop), null);
	assert.equal(closedReason(d('2026-12-09'), shop), 'weekday');
});

test('countBusinessDays: 開始日を含めない／含める', () => {
	// 2026-12-07(月)〜12-11(金)
	const exclusive = countBusinessDays(
		d('2026-12-07'),
		d('2026-12-11'),
		RULE,
		false,
	);
	assert.ok(exclusive.ok);
	assert.equal(exclusive.businessDays, 4);
	assert.equal(exclusive.calendarDays, 4);
	assert.equal(formatIsoDate(exclusive.from), '2026-12-08');
	const inclusive = countBusinessDays(
		d('2026-12-07'),
		d('2026-12-11'),
		RULE,
		true,
	);
	assert.ok(inclusive.ok);
	assert.equal(inclusive.businessDays, 5);
	assert.equal(inclusive.calendarDays, 5);
	// 同じ日
	const same = countBusinessDays(d('2026-12-10'), d('2026-12-10'), RULE, false);
	assert.ok(same.ok && same.businessDays === 0 && same.calendarDays === 0);
	const sameInclusive = countBusinessDays(
		d('2026-12-10'),
		d('2026-12-10'),
		RULE,
		true,
	);
	assert.ok(sameInclusive.ok && sameInclusive.businessDays === 1);
	// 逆順でも同じ
	const reversed = countBusinessDays(
		d('2026-12-11'),
		d('2026-12-07'),
		RULE,
		true,
	);
	assert.ok(reversed.ok && reversed.businessDays === 5);
});

test('countBusinessDays: 土日・祝日・年末年始・独自の休業日を除く', () => {
	// 2026年5月（31日）: 土日10日、祝日 5/4・5/5・5/6（5/3は日曜）→ 営業日18日
	const may = countBusinessDays(d('2026-05-01'), d('2026-05-31'), RULE, true);
	assert.ok(may.ok);
	assert.equal(may.calendarDays, 31);
	assert.equal(may.closedWeekdayDays, 10);
	assert.deepEqual(
		may.otherClosedDays.map(
			({ day, label }) => `${formatIsoDate(day)} ${label}`,
		),
		['2026-05-04 みどりの日', '2026-05-05 こどもの日', '2026-05-06 振替休日'],
	);
	assert.equal(may.businessDays, 18);

	const noHolidays = countBusinessDays(
		d('2026-05-01'),
		d('2026-05-31'),
		{ ...RULE, excludeHolidays: false },
		true,
	);
	assert.ok(noHolidays.ok && noHolidays.businessDays === 21);

	// 年末年始: 2026-12-28(月)〜2027-01-08(金)。12/29〜1/3 を休みにする
	const yearEnd = countBusinessDays(
		d('2026-12-28'),
		d('2027-01-08'),
		{ ...RULE, excludeYearEnd: true, customDays: new Set([d('2027-01-04')]) },
		true,
	);
	assert.ok(yearEnd.ok);
	assert.deepEqual(
		yearEnd.otherClosedDays.map(
			({ day, label }) => `${formatIsoDate(day).slice(5)} ${label}`,
		),
		[
			'12-29 年末年始',
			'12-30 年末年始',
			'12-31 年末年始',
			'01-01 元日',
			'01-04 独自の休業日',
		],
	);
	// 12/28, 1/5, 1/6, 1/7, 1/8
	assert.equal(yearEnd.businessDays, 5);
	assert.equal(
		yearEnd.businessDays +
			yearEnd.closedWeekdayDays +
			yearEnd.otherClosedDays.length,
		yearEnd.calendarDays,
	);
});

test('countBusinessDays: 範囲・設定のエラー', () => {
	assert.deepEqual(
		countBusinessDays(d('2006-12-31'), d('2007-01-10'), RULE, true),
		{
			ok: false,
			error: '2007年1月1日から2099年12月31日までの日付を指定してください。',
		},
	);
	assert.equal(
		countBusinessDays(d('2099-12-01'), d('2100-01-01'), RULE, true).ok,
		false,
	);
	assert.equal(
		countBusinessDays(d('2007-01-01'), d('2099-12-31'), RULE, true).ok,
		true,
	);
	const allClosed = countBusinessDays(
		d('2026-01-01'),
		d('2026-01-31'),
		{ ...RULE, closedWeekdays: [0, 1, 2, 3, 4, 5, 6] },
		true,
	);
	assert.deepEqual(allClosed, {
		ok: false,
		error:
			'定休日がすべての曜日になっています。営業する曜日を1つ以上残してください。',
	});
});

test('addBusinessDays: N営業日後・前', () => {
	const add = (iso: string, n: number, rule: DayRule = RULE) => {
		const result = addBusinessDays(d(iso), n, rule);
		assert.ok(result.ok, `${iso} ${n}`);
		return result;
	};
	// 木曜の1営業日後は金曜、2営業日後は月曜
	assert.equal(formatIsoDate(add('2026-12-10', 1).date), '2026-12-11');
	assert.equal(formatIsoDate(add('2026-12-10', 2).date), '2026-12-14');
	assert.equal(formatIsoDate(add('2026-12-10', 5).date), '2026-12-17');
	assert.equal(formatIsoDate(add('2026-12-10', -1).date), '2026-12-09');
	assert.equal(formatIsoDate(add('2026-12-14', -1).date), '2026-12-11');
	// 連休をまたぐ: 2026-05-01(金) の1営業日後は 5/7(木)
	const gw = add('2026-05-01', 1);
	assert.equal(formatIsoDate(gw.date), '2026-05-07');
	assert.deepEqual(
		gw.skipped.map(
			({ day, label }) => `${formatIsoDate(day).slice(5)} ${label}`,
		),
		['05-04 みどりの日', '05-05 こどもの日', '05-06 振替休日'],
	);
	// 前に戻るときも、飛ばした日は日付順
	const back = add('2026-05-07', -1);
	assert.equal(formatIsoDate(back.date), '2026-05-01');
	assert.deepEqual(
		back.skipped.map(({ day }) => formatIsoDate(day).slice(5)),
		['05-04', '05-05', '05-06'],
	);
});

test('addBusinessDays: 0営業日・起算日が休みの場合', () => {
	const weekday = addBusinessDays(d('2026-12-10'), 0, RULE);
	assert.ok(
		weekday.ok &&
			formatIsoDate(weekday.date) === '2026-12-10' &&
			!weekday.startIsClosed,
	);
	const saturday = addBusinessDays(d('2026-12-12'), 0, RULE);
	assert.ok(
		saturday.ok &&
			formatIsoDate(saturday.date) === '2026-12-14' &&
			saturday.startIsClosed,
	);
	// 土曜起算の1営業日後は月曜、1営業日前は金曜
	const next = addBusinessDays(d('2026-12-12'), 1, RULE);
	assert.ok(next.ok && formatIsoDate(next.date) === '2026-12-14');
	const prev = addBusinessDays(d('2026-12-12'), -1, RULE);
	assert.ok(prev.ok && formatIsoDate(prev.date) === '2026-12-11');
});

test('addBusinessDays: エラー（整数でない・上限・範囲外）', () => {
	const message = `営業日数は -${MAX_OFFSET}〜${MAX_OFFSET} の整数で指定してください。`;
	assert.deepEqual(addBusinessDays(d('2026-12-10'), 1.5, RULE), {
		ok: false,
		error: message,
	});
	assert.deepEqual(addBusinessDays(d('2026-12-10'), Number.NaN, RULE), {
		ok: false,
		error: message,
	});
	assert.deepEqual(addBusinessDays(d('2026-12-10'), MAX_OFFSET + 1, RULE), {
		ok: false,
		error: message,
	});
	assert.equal(addBusinessDays(d('2026-12-10'), MAX_OFFSET, RULE).ok, true);
	assert.equal(addBusinessDays(d('2060-12-10'), -MAX_OFFSET, RULE).ok, true);
	assert.deepEqual(addBusinessDays(d('2099-12-30'), 5, RULE), {
		ok: false,
		error: '結果が対応範囲（2007〜2099年）を超えました。',
	});
	assert.equal(addBusinessDays(d('2007-01-02'), -5, RULE).ok, false);
	assert.equal(addBusinessDays(d('2100-01-04'), 1, RULE).ok, false);
	assert.equal(
		addBusinessDays(d('2026-12-10'), 1, {
			...RULE,
			closedWeekdays: [0, 1, 2, 3, 4, 5, 6],
		}).ok,
		false,
	);
});

test('countBusinessDays と addBusinessDays の整合', () => {
	// 起算日のN営業日後までの営業日数（起算日を含めない）は N
	for (const start of [
		'2026-04-27',
		'2026-12-25',
		'2024-02-09',
		'2019-04-26',
	]) {
		for (const n of [1, 3, 10, 40]) {
			const added = addBusinessDays(d(start), n, RULE);
			assert.ok(added.ok);
			const counted = countBusinessDays(d(start), added.date, RULE, false);
			assert.ok(counted.ok);
			assert.equal(counted.businessDays, n, `${start} +${n}`);
		}
	}
});

test('parseCustomHolidays', () => {
	const result = parseCustomHolidays(
		'2026-08-13\n 2026/8/14 \n\nabc\n2026-02-30, 2026年12月28日、2026-08-13',
	);
	assert.deepEqual([...result.days].map(formatIsoDate), [
		'2026-08-13',
		'2026-08-14',
		'2026-12-28',
	]);
	assert.deepEqual(result.invalidLines, ['abc', '2026-02-30']);
	assert.deepEqual(parseCustomHolidays(''), {
		days: new Set(),
		invalidLines: [],
	});
});

test('sanitizeBusinessDaySettings: 不正な値は既定値に戻す', () => {
	const def = DEFAULT_BUSINESS_DAY_SETTINGS;
	assert.deepEqual(sanitizeBusinessDaySettings(null, def), def);
	assert.deepEqual(sanitizeBusinessDaySettings([], def), def);
	assert.notEqual(
		sanitizeBusinessDaySettings(null, def).closedWeekdays,
		def.closedWeekdays,
	);
	assert.deepEqual(
		sanitizeBusinessDaySettings(
			{
				mode: 'evil',
				closedWeekdays: 'x',
				excludeHolidays: 'no',
				excludeYearEnd: 1,
				includeStart: null,
				customHolidays: 5,
			},
			def,
		),
		def,
	);
	assert.deepEqual(
		sanitizeBusinessDaySettings(
			{
				mode: 'add',
				closedWeekdays: [3, 3, 7, -1, 1.5, '2', 0],
				excludeHolidays: false,
				excludeYearEnd: true,
				includeStart: true,
				customHolidays: '2026-08-13',
				extra: 1,
			},
			def,
		),
		{
			mode: 'add',
			closedWeekdays: [0, 3],
			excludeHolidays: false,
			excludeYearEnd: true,
			includeStart: true,
			customHolidays: '2026-08-13',
		},
	);
	// すべての曜日が定休日の保存値は既定値に戻す
	assert.deepEqual(
		sanitizeBusinessDaySettings({ closedWeekdays: [0, 1, 2, 3, 4, 5, 6] }, def)
			.closedWeekdays,
		[0, 6],
	);
	assert.deepEqual(
		sanitizeBusinessDaySettings({ closedWeekdays: [] }, def).closedWeekdays,
		[],
	);
	assert.equal(
		sanitizeBusinessDaySettings({ customHolidays: 'x'.repeat(5001) }, def)
			.customHolidays,
		'',
	);
});

test('祝日: 対応範囲の端（2007年・2099年）と、元日が日曜の年の振替休日', () => {
	// 2007年: 昭和の日・みどりの日が始まった年。振替休日は 2/12・4/30・9/24・12/24
	assert.deepEqual(
		holidayList(2007).filter((item) => item.endsWith('振替休日')),
		['02-12 振替休日', '04-30 振替休日', '09-24 振替休日', '12-24 振替休日'],
	);
	assert.ok(holidayList(2007).includes('04-29 昭和の日'));
	assert.ok(holidayList(2007).includes('05-04 みどりの日'));
	assert.ok(holidayList(2007).includes('12-23 天皇誕生日'));
	assert.ok(holidayList(2099).includes('03-20 春分の日'));
	assert.ok(holidayList(2099).includes('01-01 元日'));
	// 元日が日曜の年は 1/2 が振替休日（年をまたがない）
	for (const year of [2012, 2017, 2023]) {
		assert.ok(holidayList(year).includes('01-02 振替休日'), String(year));
	}
	// 5/3〜5/5 のいずれかが日曜の年は 5/6 が振替休日
	for (const year of [2008, 2009]) {
		assert.ok(holidayList(year).includes('05-06 振替休日'), String(year));
	}
});

test('parseDate・parseCustomHolidays: 全角の数字と区切りも読む（#1087）', () => {
	const expected = parseDate('2026-12-30');
	assert.notEqual(expected, null);
	for (const text of [
		'２０２６年１２月３０日',
		'２０２６／１２／３０',
		'２０２６－１２－３０',
		'２０２６．１２．３０',
		'2026年１２月３０日',
	]) {
		assert.equal(parseDate(text), expected, text);
	}
	// 存在しない日付・桁の足りない年は、全角でも断る
	assert.equal(parseDate('２０２６年２月３０日'), null);
	assert.equal(parseDate('２６年１２月３０日'), null);
	const custom = parseCustomHolidays(
		'２０２６年１２月３０日\n２０２６／１２／３１，2027-01-04\nあいう',
	);
	assert.deepEqual([...custom.days].map(formatIsoDate), [
		'2026-12-30',
		'2026-12-31',
		'2027-01-04',
	]);
	assert.deepEqual(custom.invalidLines, ['あいう']);
});
