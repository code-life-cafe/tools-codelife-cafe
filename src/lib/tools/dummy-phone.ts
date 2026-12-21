// ダミー電話番号の生成（/dummy-data/phone/、#943）。
// 番号の構成は総務省「電気通信番号制度」の種別表に合わせる。
// - 音声伝送携帯電話番号: 070/080/090 + CDEFGHJK（Cは0を除く）の11桁
// - 特定IP電話番号: 050 + CDEFGHJK（Cは0を除く）の11桁
// - 固定電話番号: 0 + 市外局番と市内局番で合計5桁 + 加入者番号4桁の10桁
// 形式を合わせただけのランダムな値で、実在の番号に当たることがある。

export type PhoneType = 'mobile' | 'fixed' | 'ip';

export const PHONE_TYPES: readonly PhoneType[] = ['mobile', 'fixed', 'ip'];

export const PHONE_TYPE_LABELS: Record<PhoneType, string> = {
	mobile: '携帯電話',
	fixed: '固定電話',
	ip: 'IP電話（050）',
};

export const PHONE_COUNT_MIN = 1;
export const PHONE_COUNT_MAX = 1000;

export const MOBILE_PREFIXES = ['070', '080', '090'] as const;

// 市外局番（先頭の0を含む）。番号区画の例として大都市のものだけを使う。
export const FIXED_AREA_CODES = [
	{ code: '03', area: '東京' },
	{ code: '06', area: '大阪' },
	{ code: '011', area: '札幌' },
	{ code: '045', area: '横浜' },
	{ code: '052', area: '名古屋' },
	{ code: '092', area: '福岡' },
] as const;

export interface PhoneOptions {
	count: number;
	types: readonly PhoneType[];
}

export interface DummyPhone {
	type: PhoneType;
	/** ハイフンありの表記 */
	formatted: string;
	/** 数字だけの表記 */
	digits: string;
}

type Random = () => number;

const randomInt = (rng: Random, min: number, max: number) =>
	Math.floor(rng() * (max - min + 1)) + min;

const pick = <T>(rng: Random, items: readonly T[]): T =>
	items[Math.min(items.length - 1, Math.floor(rng() * items.length))];

const digits = (rng: Random, length: number) => {
	let out = '';
	for (let i = 0; i < length; i++) out += String(randomInt(rng, 0, 9));
	return out;
};

export function validatePhoneOptions(
	count: number,
	types: readonly PhoneType[],
): string | null {
	if (types.length === 0) {
		return '電話番号の種類を1つ以上選択してください。';
	}
	if (
		!Number.isInteger(count) ||
		count < PHONE_COUNT_MIN ||
		count > PHONE_COUNT_MAX
	) {
		return `生成件数は ${PHONE_COUNT_MIN}〜${PHONE_COUNT_MAX} 件の範囲で指定してください。`;
	}
	return null;
}

function generateOne(type: PhoneType, rng: Random): DummyPhone {
	if (type === 'fixed') {
		const { code } = pick(rng, FIXED_AREA_CODES);
		// 市外局番（先頭の0を除く）と市内局番で合計5桁。市内局番の先頭は2〜9にする
		const localLength = 5 - (code.length - 1);
		const local = String(randomInt(rng, 2, 9)) + digits(rng, localLength - 1);
		const subscriber = digits(rng, 4);
		return {
			type,
			formatted: `${code}-${local}-${subscriber}`,
			digits: `${code}${local}${subscriber}`,
		};
	}
	const prefix = type === 'ip' ? '050' : pick(rng, MOBILE_PREFIXES);
	// C（4桁目）は0を除く
	const middle = String(randomInt(rng, 1, 9)) + digits(rng, 3);
	const last = digits(rng, 4);
	return {
		type,
		formatted: `${prefix}-${middle}-${last}`,
		digits: `${prefix}${middle}${last}`,
	};
}

/** 選んだ種類からランダムに選んで count 件作る。 */
export function generateDummyPhones(
	options: PhoneOptions,
	rng: Random = Math.random,
): DummyPhone[] {
	const types = PHONE_TYPES.filter((t) => options.types.includes(t));
	const error = validatePhoneOptions(options.count, types);
	if (error) throw new Error(error);
	const result: DummyPhone[] = [];
	for (let i = 0; i < options.count; i++) {
		result.push(generateOne(pick(rng, types), rng));
	}
	return result;
}

export function phoneText(phone: DummyPhone, hyphen: boolean): string {
	return hyphen ? phone.formatted : phone.digits;
}

/** 1行1件のテキスト。 */
export function formatPhonesAsText(
	phones: readonly DummyPhone[],
	hyphen: boolean,
): string {
	return phones.map((p) => phoneText(p, hyphen)).join('\n');
}

/**
 * CSV（見出し「電話番号,種類」）。ハイフンなしの番号はExcelで先頭の0が消えないよう
 * 文字列として扱わせる書き方（="0901234…"）にはせず、そのまま出力する。
 */
export function formatPhonesAsCsv(
	phones: readonly DummyPhone[],
	hyphen: boolean,
): string {
	const rows = phones.map(
		(p) => `${phoneText(p, hyphen)},${PHONE_TYPE_LABELS[p.type]}`,
	);
	return ['電話番号,種類', ...rows].join('\n');
}
