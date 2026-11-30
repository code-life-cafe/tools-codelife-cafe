// bcrypt.ts — bcrypt ハッシュの生成・照合。計算はブラウザ内だけで行う。
// 計算本体（bcryptjs）は呼び出し側から渡す。UIは最初に使う時だけ import() する。

/** 画面で選べるコストの範囲。bcrypt自体は31まで受け付けるが、JSでは14でも数秒かかる */
export const BCRYPT_MIN_COST = 4;
export const BCRYPT_MAX_COST = 14;
export const BCRYPT_DEFAULT_COST = 10;
/** これ以上のコストは、計算に時間がかかる旨を表示する */
export const BCRYPT_SLOW_COST = 13;
/** bcrypt はパスワードの先頭72バイトまでしか使わない */
export const BCRYPT_MAX_PASSWORD_BYTES = 72;

export const BCRYPT_COSTS: readonly number[] = Array.from(
	{ length: BCRYPT_MAX_COST - BCRYPT_MIN_COST + 1 },
	(_, i) => BCRYPT_MIN_COST + i,
);

export type BcryptVersion = '2a' | '2b' | '2y';

export interface ParsedBcryptHash {
	version: BcryptVersion;
	cost: number;
	/** 22文字のソルト（bcrypt独自のBase64） */
	salt: string;
}

export type ParseBcryptHashResult =
	| { ok: true; value: ParsedBcryptHash }
	| { ok: false; error: string };

/** 計算本体として使う関数（bcryptjs の hash / compare と同じ形） */
export interface BcryptImpl {
	hash(
		password: string,
		salt: number | string,
		callback: (err: Error | null, hash?: string) => void,
		progressCallback?: (percent: number) => void,
	): void;
	compare(
		password: string,
		hash: string,
		callback: (err: Error | null, same?: boolean) => void,
		progressCallback?: (percent: number) => void,
	): void;
}

export function isValidBcryptCost(cost: number): boolean {
	return (
		Number.isInteger(cost) && cost >= BCRYPT_MIN_COST && cost <= BCRYPT_MAX_COST
	);
}

export function utf8ByteLength(text: string): number {
	return new TextEncoder().encode(text).length;
}

/** パスワードが72バイトを超え、超えた分が計算に使われないか */
export function exceedsBcryptPasswordLimit(password: string): boolean {
	return utf8ByteLength(password) > BCRYPT_MAX_PASSWORD_BYTES;
}

const HASH_PATTERN =
	/^\$(2[aby])\$(\d{2})\$([./A-Za-z0-9]{22})[./A-Za-z0-9]{31}$/;

/** `$2b$10$...`（60文字）形式のハッシュを解析する。前後の空白は無視する */
export function parseBcryptHash(input: string): ParseBcryptHashResult {
	const value = input.trim();
	if (value === '') {
		return { ok: false, error: 'bcryptハッシュを入力してください。' };
	}
	const match = HASH_PATTERN.exec(value);
	if (!match) {
		return {
			ok: false,
			error:
				'bcryptハッシュの形式ではありません。「$2b$10$」のように始まる60文字を入力してください。',
		};
	}
	const cost = Number(match[2]);
	if (cost < 4 || cost > 31) {
		return {
			ok: false,
			error: `コスト「${match[2]}」は範囲外です（bcryptのコストは04〜31）。`,
		};
	}
	return {
		ok: true,
		value: { version: match[1] as BcryptVersion, cost, salt: match[3] },
	};
}

/** 指定コストで新しいソルトを作り、bcryptハッシュ（$2b$）を生成する */
export function generateBcryptHash(
	impl: BcryptImpl,
	password: string,
	cost: number,
	onProgress?: (percent: number) => void,
): Promise<string> {
	if (!isValidBcryptCost(cost)) {
		return Promise.reject(
			new RangeError(
				`コストは${BCRYPT_MIN_COST}〜${BCRYPT_MAX_COST}で指定してください。`,
			),
		);
	}
	return new Promise((resolve, reject) => {
		impl.hash(
			password,
			cost,
			(err, hash) => {
				if (err || hash == null) reject(err ?? new Error('hash failed'));
				else resolve(hash);
			},
			onProgress,
		);
	});
}

/** パスワードがハッシュと一致するかを調べる。ハッシュの形式は事前に検証する */
export function verifyBcryptHash(
	impl: BcryptImpl,
	password: string,
	hash: string,
	onProgress?: (percent: number) => void,
): Promise<boolean> {
	const parsed = parseBcryptHash(hash);
	if (!parsed.ok) return Promise.reject(new TypeError(parsed.error));
	return new Promise((resolve, reject) => {
		impl.compare(
			password,
			hash.trim(),
			(err, same) => {
				if (err || same == null) reject(err ?? new Error('compare failed'));
				else resolve(same);
			},
			onProgress,
		);
	});
}
