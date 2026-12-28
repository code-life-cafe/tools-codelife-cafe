export type MaskTarget =
	'email' | 'phone' | 'zipcode' | 'card' | 'mynumber' | 'name';
export type MaskChar = '*' | '●';
export type MaskStrength = 'partial' | 'full';

export interface MaskOptions {
	targets: Set<MaskTarget>;
	maskChar: MaskChar;
	strength: MaskStrength;
}

export interface MaskResult {
	maskedText: string;
	counts: Record<MaskTarget, number>;
	ranges: { start: number; end: number; type: MaskTarget }[];
}

// 姓の一覧による簡易な氏名検出。辞書は持たず、よくある姓と、その異体字だけを見る。
const SURNAMES =
	'佐藤|鈴木|高橋|髙橋|田中|伊藤|渡辺|渡邊|渡邉|山本|中村|小林|加藤|吉田|山田|佐々木|山口|松本|井上|木村|林|斎藤|斉藤|齋藤|齊藤|清水|山崎|山﨑|森|池田|橋本|阿部|石川|山下|中島|中嶋|石井|小川';

const D = '[0-9０-９]';
const Z = '[0０]';
// ハイフンとして打たれる文字。日本語入力で全角の番号を打つと、区切りは長音記号（ー）になることが多い。
// - － ー ｰ ‐ ‑ ‒ – — ― −
const H = '[-－ーｰ\\u2010-\\u2015\\u2212]';
const SP = '[ 　]';
// 番号の区切りとして使われる文字（ハイフン類・空白・ピリオド）
const SEP = '[-－ーｰ\\u2010-\\u2015\\u2212 　.．]';
// カード番号・マイナンバーの区切り（ハイフン類・空白）
const CS = '[-－ーｰ\\u2010-\\u2015\\u2212 　]';
const NOT_AFTER_DIGIT = `(?<!${D})`;
const NOT_BEFORE_DIGIT = `(?!${D})`;

const KANJI = '[一-龯々]';
const HIRAGANA_RE = /^[ぁ-ん]+/;
const KATAKANA_RE = /^[ァ-ヴ][ァ-ヴー]*/;
const KANA_TOKEN = '[ぁ-んァ-ヴ][ぁ-んァ-ヴー]';

const PATTERNS = {
	// これまでの検出範囲（区切りはハイフン類、または区切りなし）。
	phone: new RegExp(
		`(?:${Z}${D}{1,4}${H}${D}{1,4}${H}${D}{4}|${Z}${D}{9,10}${NOT_BEFORE_DIGIT})`,
		'g',
	),
	// 空白・ピリオド区切り、フリーダイヤル（末尾3桁）、かっこつきの市外局番。
	// 数字の並びがほかの番号と紛れやすいので、桁数（10〜11桁）で確かめる。
	phoneLoose: new RegExp(
		`${NOT_AFTER_DIGIT}(?:${Z}${D}{1,4}(${SEP})${D}{1,4}\\1${D}{3,4}|${Z}${D}{1,4}[(（]${D}{1,4}[)）]${D}{4}|[(（]${Z}${D}{1,4}[)）]${SP}?${D}{1,4}${SEP}?${D}{4})${NOT_BEFORE_DIGIT}`,
		'g',
	),
	// 国番号つき（+81）。国番号のあとの数字は9〜11桁（先頭の 0 を「(0)」と書く形を含む）。
	phoneIntl: new RegExp(
		`[+＋][8８][1１](?:[-－ーｰ\\u2010-\\u2015\\u2212 　.．(（)）]{0,2}${D}){9,11}${NOT_BEFORE_DIGIT}`,
		'g',
	),
	zipcode: new RegExp(
		`${NOT_AFTER_DIGIT}${D}{3}${H}${D}{4}${NOT_BEFORE_DIGIT}|(?<=〒${SP}?)${D}{7}${NOT_BEFORE_DIGIT}`,
		'g',
	),
	card: new RegExp(
		`${NOT_AFTER_DIGIT}(?:${D}{4}${CS}?){3}${D}{4}${NOT_BEFORE_DIGIT}`,
		'g',
	),
	// 15桁（4-6-5）と14桁（4-6-4）の並び。検査数字（Luhn）で確かめる。
	cardShort: new RegExp(
		`${NOT_AFTER_DIGIT}${D}{4}(${CS}?)${D}{6}\\1${D}{4,5}${NOT_BEFORE_DIGIT}`,
		'g',
	),
	mynumber: new RegExp(
		`(?<![0-9０-９+＋])(?:${D}{12}|(?<!${D}${CS})${D}{4}(${CS})${D}{4}\\1${D}{4}(?!\\1?${D}))${NOT_BEFORE_DIGIT}`,
		'g',
	),
	// 「氏名」「名前」のあとの名。漢字の並び、またはかなの並びを1語として捉える
	// （スクリプトを跨いだ連続マッチを禁止。漢字の名の直後の「です」などを取り込まないため）。
	// 空白で区切った2語目（名）があれば、それも捉える。
	labeledName: new RegExp(
		`(?<![A-Za-z0-9_])(?:氏名|名前)[:：\\s]*(${KANJI}{2,10}|${KANA_TOKEN}{1,9})(?:${SP}(${KANJI}{1,10}|${KANA_TOKEN}{0,9}))?`,
		'g',
	),
	surname: new RegExp(`(?<![A-Za-z0-9_])(?:${SURNAMES})`, 'g'),
};

// 「氏名 山田 電話 …」のように、名の位置に来る見出し語・敬称。名として伏せない。
const NOT_A_GIVEN_NAME =
	/^(?:電話|住所|年齢|性別|生年|連絡|番号|郵便|会社|所属|部署|役職|職業|備考|携帯|自宅|勤務|男|女|様|殿|氏|メール|アドレス|でんわ|じゅうしょ|ふりがな|フリガナ|カナ|よみ|ねんれい|せいべつ|です|さん|さま)/;
// 姓、または姓とかなの名のあとに続く、かなの敬称・「です」。ここまでを氏名とし、敬称は伏せない。
const KANA_NAME_END = /^([ぁ-ん]{0,5}?)(?:さん|さま|くん|ちゃん|です|でし)/;
// 名のあとに付く敬称・役職。名に含めない。
const TITLE_SUFFIX =
	/(?:先生|部長|課長|係長|社長|会長|店長|主任|教授|選手|議員|議長|県知事|知事|市長|町長|村長|区長|市議|県議|都議|府議|道議|区議|町議|村議|様|氏|君|殿|宛)$/;
// 姓と同じ字の地名・施設名。直後がこれらなら氏名として扱わない（石川県、山口市、山下公園など）。
const PLACE =
	/^(?:県|郡|区|駅|線|港|湾|空港|公園|温泉|神社|高校|大学|中学|小学|病院|支店|本店|営業所|(?:市|町|村|川|山|島|橋|寺|城|通)(?:$|役所|役場|立|内|議|民|営|駅|線))/;
// 姓を含む屋号・社名（佐藤商店、田中建設）。姓だけを伏せる。
const ORGANIZATION =
	/^(?:工業|産業|電機|電気|建設|商店|商事|工務|製作所|株式|有限|合同)/;
// ふつうの語でもある姓。前後がはっきり名の形のときだけ氏名として扱う。
// notBefore: 熟語の途中とみなす直前の字（森林、竹林、青森）。notAfter: 熟語とみなす直後の字（林業、清水寺）。
// strict: 1字の姓。助詞が続くだけ（林の中、森に行く）では氏名として扱わない。
const AMBIGUOUS_SURNAMES: Record<
	string,
	{ notBefore?: RegExp; notAfter?: RegExp; strict: boolean }
> = {
	林: {
		notBefore: /[森竹山松杉密農営樹植造保園原雑梅桜疎平]/,
		notAfter: /^(?:業|道|間|野|檎|立|産|地|内|床|学)/,
		strict: true,
	},
	森: { notBefore: /[大小青深黒]/, notAfter: /^林/, strict: true },
	小川: { strict: false },
	清水: { notAfter: /^(?:寺|港)/, strict: false },
};
// 姓の直後に来やすい助詞・助動詞の先頭の字。ふつうの語でもある姓では、名として扱わない。
const PARTICLE_START = /^[のはがをにでともへやかだなよねわ]/;

function toHalfWidthDigits(value: string): string {
	return value.replace(/[０-９]/g, (c) =>
		String.fromCharCode(c.charCodeAt(0) - 0xfee0),
	);
}

function countDigits(value: string): number {
	return value.replace(/[^0-9０-９]/g, '').length;
}

/** クレジットカード番号の検査数字（Luhn）が合うか */
export function passesLuhn(value: string): boolean {
	const digits = toHalfWidthDigits(value).replace(/\D/g, '');
	if (digits.length === 0) return false;
	let sum = 0;
	for (let i = 0; i < digits.length; i++) {
		let n = digits.charCodeAt(digits.length - 1 - i) - 48;
		if (i % 2 === 1) {
			n *= 2;
			if (n > 9) n -= 9;
		}
		sum += n;
	}
	return sum % 10 === 0;
}

const EMAIL_LOCAL_CHAR = /[a-zA-Z0-9_.+\-ａ-ｚＡ-Ｚ０-９＿．＋－]/;
const EMAIL_DOMAIN_CHAR = /[a-zA-Z0-9\-ａ-ｚＡ-Ｚ０-９－]/;
const EMAIL_DOT = /[.．]/;
const EMAIL_KANJI = /[一-龯々]/;
const EMAIL_KANA = /[ぁ-んァ-ヴー]/;
/** 日本語のローカル部として遡る上限（文字数）。前の文章まで取り込みすぎないため */
const MAX_JAPANESE_LOCAL = 20;

/**
 * メールアドレスを、@（全角の＠を含む）を起点に線形走査する。
 * 全角の英数字・記号は半角と同じ扱いにする。ローカル部が日本語のときは、
 * @ の直前の同じ文字種（漢字、またはかな）の並びをローカル部とする。
 */
function replaceEmails(
	text: string,
	replace: (
		match: string,
		local: string,
		domain: string,
		offset: number,
	) => string,
): string {
	const parts: string[] = [];
	let last = 0;
	let cursor = 0;
	let half = text.indexOf('@');
	let full = text.indexOf('＠');
	while (cursor < text.length) {
		// 見つけた位置は控えておき、通り過ぎたときだけ探し直す（毎回2本とも探すと、
		// 片方の記号が本文にないときに、記号の数 × 文字数の時間がかかる）。
		if (half !== -1 && half < cursor) half = text.indexOf('@', cursor);
		if (full !== -1 && full < cursor) full = text.indexOf('＠', cursor);
		const at = half === -1 ? full : full === -1 ? half : Math.min(half, full);
		if (at === -1) break;
		cursor = at + 1;
		let start = at;
		while (start > last && EMAIL_LOCAL_CHAR.test(text[start - 1])) start--;
		if (start === at) {
			const script = [EMAIL_KANJI, EMAIL_KANA].find(
				(re) => at > last && re.test(text[at - 1]),
			);
			if (script) {
				const floor = Math.max(last, at - MAX_JAPANESE_LOCAL);
				while (start > floor && script.test(text[start - 1])) start--;
			}
		}
		if (start === at) continue;
		let dot = at + 1;
		while (dot < text.length && EMAIL_DOMAIN_CHAR.test(text[dot])) dot++;
		if (dot === at + 1 || dot >= text.length || !EMAIL_DOT.test(text[dot]))
			continue;
		let end = dot + 1;
		while (
			end < text.length &&
			(EMAIL_DOMAIN_CHAR.test(text[end]) || EMAIL_DOT.test(text[end]))
		)
			end++;
		if (end === dot + 1) continue;
		parts.push(
			text.slice(last, start),
			replace(
				text.slice(start, end),
				text.slice(start, at),
				text.slice(at + 1, end),
				start,
			),
		);
		last = end;
		cursor = end;
	}
	return parts.join('') + text.slice(last);
}

/** 名のあとの敬称・役職を外す（「部長殿」のように重なっていれば、すべて外す） */
function stripTitle(value: string): string {
	let rest = value;
	while (TITLE_SUFFIX.test(rest)) rest = rest.replace(TITLE_SUFFIX, '');
	return rest;
}

/**
 * 姓の一覧に合った位置から、氏名として伏せる範囲の終わりを決める。
 * 氏名として扱わないときは null。
 *
 * 辞書を持たない簡易な判定で、漏れと誤検出の両方が残る。ここで決めていること:
 * - 敬称・役職（さん、様、部長 …）は伏せず、その前までを氏名とする
 * - 直後が地名・施設名を表す語（県、市、駅、公園 …）なら氏名として扱わない
 * - 直後が屋号・社名を表す語（商店、建設 …）なら、姓だけを伏せる
 * - 1字のかな（は、の、を …）は助詞とみなし、姓だけを伏せる
 * - ふつうの語でもある姓（林、森、小川、清水）は、敬称か「です」が続くとき、または
 *   名が1〜3字の漢字か、助詞で始まらない2〜4字のかなのときだけ氏名として扱う。
 *   熟語の途中（森林、林業）や、単独では扱わない
 */
function findSurnameNameEnd(
	text: string,
	start: number,
	surname: string,
): number | null {
	const after = start + surname.length;
	const ambiguous = AMBIGUOUS_SURNAMES[surname];
	if (start > 0 && ambiguous?.notBefore?.test(text[start - 1])) return null;
	const rest = text.slice(after, after + 12);
	const kanaEnd = KANA_NAME_END.exec(rest);
	if (kanaEnd) return after + kanaEnd[1].length;

	const kanjiRun = /^[一-龯々]+/.exec(rest)?.[0] ?? '';
	if (kanjiRun) {
		const given = stripTitle(kanjiRun);
		// 役職だけが続く（田中市長、佐藤部長）。姓だけを伏せる
		if (given === '') return after;
		if (PLACE.test(kanjiRun)) return null;
		if (ORGANIZATION.test(kanjiRun)) return ambiguous ? null : after;
		if (ambiguous?.notAfter?.test(kanjiRun)) return null;
		if (ambiguous && given.length > 3) return null;
		return after + Math.min(given.length, 3);
	}

	const katakana = KATAKANA_RE.exec(rest)?.[0] ?? '';
	if (katakana) return after + Math.min(katakana.length, 6);

	const hiragana = HIRAGANA_RE.exec(rest)?.[0] ?? '';
	if (hiragana) {
		// 1字のかなは助詞（佐藤は、田中の）とみなし、姓だけを伏せる
		if (hiragana.length === 1) return ambiguous?.strict ? null : after;
		if (!ambiguous) return after + Math.min(hiragana.length, 3);
		if (hiragana.length > 4 || PARTICLE_START.test(hiragana)) return null;
		return after + hiragana.length;
	}

	// 空白で区切った名（山田 太郎）。名は1〜3字の漢字か、2〜5字のかなで終わる語に限る
	const spaced =
		/^[ 　](?:([一-龯々]+)|([ぁ-んァ-ヴ][ぁ-んァ-ヴー]{1,4})(?![ぁ-んァ-ヴー]))/.exec(
			rest,
		);
	if (spaced) {
		const token = spaced[1] ?? spaced[2];
		if (
			!NOT_A_GIVEN_NAME.test(token) &&
			!PLACE.test(token) &&
			!ORGANIZATION.test(token) &&
			!ambiguous?.notAfter?.test(token)
		) {
			const given = spaced[1] ? stripTitle(token) : token;
			if (given.length >= 1 && given.length <= (spaced[1] ? 3 : 5)) {
				return after + 1 + given.length;
			}
		}
	}

	// 姓だけ（担当：佐藤）。ふつうの語でもある姓は、単独では扱わない
	return ambiguous ? null : after;
}

interface Candidate {
	start: number;
	end: number;
	type: MaskTarget;
	replacement: string;
}

/**
 * 重なった検出範囲の解決順。長い範囲を優先し、同じ長さなら機微度の高い種別を優先する。
 * 検出は常に原文に対して行い、置換は範囲を確定してから1回だけ行う（検出順序に依存させない）。
 */
const TYPE_PRIORITY: MaskTarget[] = [
	'mynumber',
	'card',
	'email',
	'phone',
	'zipcode',
	'name',
];

function collectRegex(
	text: string,
	pattern: RegExp,
	type: MaskTarget,
	build: (match: string, groups: (string | undefined)[]) => string,
	out: Candidate[],
	accept: (match: string) => boolean = () => true,
): void {
	for (const m of text.matchAll(pattern)) {
		if (!accept(m[0])) continue;
		const start = m.index ?? 0;
		out.push({
			start,
			end: start + m[0].length,
			type,
			replacement: build(m[0], m.slice(1)),
		});
	}
}

export function maskText(text: string, options: MaskOptions): MaskResult {
	const counts: Record<MaskTarget, number> = {
		email: 0,
		phone: 0,
		zipcode: 0,
		card: 0,
		mynumber: 0,
		name: 0,
	};
	const { maskChar, strength } = options;
	const candidates: Candidate[] = [];

	const maskAll = (match: string) => maskChar.repeat(match.length);
	/** 数字だけを伏せ、区切りの文字は残す */
	const maskDigits = (match: string) => match.replace(/[0-9０-９]/g, maskChar);
	/** 空白を残して伏せる。部分伏せ字では先頭の1字を残す */
	const maskName = (name: string) =>
		[...name]
			.map((c, i) =>
				c === ' ' ||
				c === '　' ||
				// 1文字だけの氏名（森 様）は、先頭を残すと何も伏せられないため、その1文字も伏せる。
				(i === 0 && strength === 'partial' && name.length > 1)
					? c
					: maskChar,
			)
			.join('');

	if (options.targets.has('email')) {
		replaceEmails(text, (match, local, domain, offset) => {
			// @ は元の文字（半角・全角）のまま残す
			const at = match.charAt(local.length);
			let replacement: string;
			if (strength === 'full') {
				replacement = maskAll(match);
			} else if (local.length <= 1) {
				// 1文字のローカル部は先頭を残すと何も伏せられないため、その1文字も伏せる。
				replacement = `${maskChar.repeat(local.length)}${at}${domain}`;
			} else {
				replacement = `${local.charAt(0)}${maskChar.repeat(local.length - 1)}${at}${domain}`;
			}
			candidates.push({
				start: offset,
				end: offset + match.length,
				type: 'email',
				replacement,
			});
			return match;
		});
	}

	if (options.targets.has('card')) {
		const maskCard = (match: string) => {
			if (strength === 'full') return maskAll(match);
			// 末尾4桁だけを残し、それ以外の数字を伏せる（区切り文字は保持）。
			return maskDigits(match.slice(0, -4)) + match.slice(-4);
		};
		collectRegex(text, PATTERNS.card, 'card', maskCard, candidates);
		// 14桁・15桁は、ほかの数字の並びと紛れやすい。検査数字が合うものだけを扱い、
		// 区切りのない並びは、この桁数のカードの先頭の数字（3）で始まるものに限る。
		collectRegex(
			text,
			PATTERNS.cardShort,
			'card',
			maskCard,
			candidates,
			(match) =>
				passesLuhn(match) &&
				(/[^0-9０-９]/.test(match) || /^[3３]/.test(match)),
		);
	}

	if (options.targets.has('phone')) {
		const maskPhone = (match: string) => {
			if (strength === 'full') return maskAll(match);
			// 数字のまとまりが3つ以上あれば、最初と最後のまとまりを残して間を伏せる。
			const groups = [...match.matchAll(/[0-9０-９]+/g)];
			if (groups.length >= 3) {
				const from = groups[1].index ?? 0;
				// 最後のまとまりが長いとき（+81-90-12345678）は、末尾の4桁だけを残す
				const last = Math.max(
					groups[groups.length - 1].index ?? match.length,
					match.length - 4,
				);
				return (
					match.slice(0, from) +
					maskDigits(match.slice(from, last)) +
					match.slice(last)
				);
			}
			return (
				match.slice(0, 3) +
				maskChar.repeat(Math.max(0, match.length - 7)) +
				match.slice(-4)
			);
		};
		const digitCountBetween = (min: number, max: number) => (match: string) => {
			const n = countDigits(match);
			return n >= min && n <= max;
		};
		collectRegex(text, PATTERNS.phone, 'phone', maskPhone, candidates);
		collectRegex(
			text,
			PATTERNS.phoneLoose,
			'phone',
			maskPhone,
			candidates,
			digitCountBetween(10, 11),
		);
		collectRegex(text, PATTERNS.phoneIntl, 'phone', maskPhone, candidates);
	}

	if (options.targets.has('zipcode')) {
		collectRegex(
			text,
			PATTERNS.zipcode,
			'zipcode',
			(match) => (strength === 'full' ? maskAll(match) : maskDigits(match)),
			candidates,
		);
	}

	if (options.targets.has('mynumber')) {
		collectRegex(
			text,
			PATTERNS.mynumber,
			'mynumber',
			// 区切りのない12桁はすべて伏せる。4桁ずつ区切った形は、区切りを残す。
			(match) => (strength === 'full' ? maskAll(match) : maskDigits(match)),
			candidates,
		);
	}

	if (options.targets.has('name')) {
		for (const m of text.matchAll(PATTERNS.labeledName)) {
			const start = m.index ?? 0;
			const first = m[1];
			const second = m[2];
			const nameStart = start + m[0].indexOf(first);
			const useSecond = Boolean(second) && !NOT_A_GIVEN_NAME.test(second);
			const end = useSecond ? start + m[0].length : nameStart + first.length;
			candidates.push({
				start,
				end,
				type: 'name',
				replacement:
					text.slice(start, nameStart) + maskName(text.slice(nameStart, end)),
			});
		}
		let nameEnd = 0;
		for (const m of text.matchAll(PATTERNS.surname)) {
			const start = m.index ?? 0;
			// 直前の氏名の範囲に入っている姓（名の位置の「山田」など）は、改めて調べない
			if (start < nameEnd) continue;
			const end = findSurnameNameEnd(text, start, m[0]);
			if (end === null) continue;
			nameEnd = end;
			candidates.push({
				start,
				end,
				type: 'name',
				replacement: maskName(text.slice(start, end)),
			});
		}
	}

	// 重なりを解決する: 長い範囲 → 機微度の高い種別 → 先に現れた範囲 の順で採用する。
	const ordered = [...candidates].sort(
		(a, b) =>
			b.end - b.start - (a.end - a.start) ||
			TYPE_PRIORITY.indexOf(a.type) - TYPE_PRIORITY.indexOf(b.type) ||
			a.start - b.start,
	);
	// 採用した範囲は互いに重ならないので、位置ごとに「どの採用範囲のものか」を控えておく
	// （候補どうしを総当たりで比べると、候補の数の2乗の時間がかかる）。
	const owner = new Array<Candidate | undefined>(text.length);
	const accepted: Candidate[] = [];
	for (const c of ordered) {
		let free = true;
		for (let k = c.start; k < c.end && free; k++) free = !owner[k];
		if (!free) continue;
		accepted.push(c);
		for (let k = c.start; k < c.end; k++) owner[k] = c;
	}
	accepted.sort((a, b) => a.start - b.start);

	for (const c of accepted) counts[c.type]++;

	// 置換はすべて文字数を保つため、位置ごとに「どれか1つの候補でも伏せた位置は伏せる」で合成する。
	// 採用しなかった（重なった）候補が伏せる位置も残すことで、検出対象を増やしても
	// 単独選択時より保護が弱くならない。件数・ハイライトは採用した範囲で数える。
	// ただし、より機微度の高い採用範囲に完全に含まれる候補（例: 電話番号の一部に見える郵便番号）は
	// その範囲の一部と解釈し、合成しない。
	const rank = (t: MaskTarget) => TYPE_PRIORITY.indexOf(t);
	const acceptedSet = new Set(accepted);
	const chars = text.split('');
	for (const c of candidates) {
		const around = owner[c.start];
		if (
			!acceptedSet.has(c) &&
			around &&
			c.end <= around.end &&
			rank(around.type) < rank(c.type)
		) {
			continue;
		}
		for (let k = 0; k < c.replacement.length; k++) {
			const at = c.start + k;
			const r = c.replacement[k];
			if (r === text[at]) continue;
			// 伏字を最優先し、それ以外の変化（区切り文字の統一など）は未変更の位置にだけ適用する。
			if (r === maskChar || chars[at] === text[at]) chars[at] = r;
		}
	}
	const masked = chars.join('');

	return {
		maskedText: masked,
		counts,
		ranges: accepted.map(({ start, end, type }) => ({ start, end, type })),
	};
}
