import {
	BYTES_PER_MB,
	FILE_SIZE_LIMITS_MB,
	HASH_HUGE_FILE_THRESHOLD_BYTES,
	HASH_LARGE_FILE_THRESHOLD_BYTES,
} from '../constants.ts';
import { toHex } from '../hex.ts';

export type HashAlgorithm = 'md5' | 'sha1' | 'sha256' | 'sha512' | 'crc32';

export type HashResults = Partial<Record<HashAlgorithm, string>>;

export type HashInputValidation =
	| { ok: true; warnLevel: 'none' | 'large' | 'huge' }
	| { ok: false; reason: 'too-large-file' };

export const MAX_FILE_SIZE = FILE_SIZE_LIMITS_MB.HASH * BYTES_PER_MB;
export const LARGE_FILE_THRESHOLD = HASH_LARGE_FILE_THRESHOLD_BYTES;
export const HUGE_FILE_THRESHOLD = HASH_HUGE_FILE_THRESHOLD_BYTES;
const CHUNK_SIZE = 8 * 1024 * 1024;
// MD5/CRC32 は主スレッドで同期計算するため、読み取りチャンクをさらに小さく分けて計算し、
// 一定時間ごとにイベントループへ戻す（大きいファイルで操作が固まらないように。#888）
const COMPUTE_SLICE_SIZE = 256 * 1024;
const YIELD_INTERVAL_MS = 50;

export const HASH_ALGORITHMS: readonly HashAlgorithm[] = [
	'md5',
	'sha1',
	'sha256',
	'sha512',
	'crc32',
];

export const HASH_ALGORITHM_LABELS: Record<HashAlgorithm, string> = {
	md5: 'MD5',
	sha1: 'SHA-1',
	sha256: 'SHA-256',
	sha512: 'SHA-512',
	crc32: 'CRC32',
};

const SUBTLE_NAMES = {
	sha1: 'SHA-1',
	sha256: 'SHA-256',
	sha512: 'SHA-512',
} as const;

type ShaAlgorithm = keyof typeof SUBTLE_NAMES;

export function isShaAlgorithm(
	algorithm: HashAlgorithm,
): algorithm is ShaAlgorithm {
	return (
		algorithm === 'sha1' || algorithm === 'sha256' || algorithm === 'sha512'
	);
}

interface IncrementalHasher {
	update(chunk: Uint8Array): void;
	digest(): string;
}

// ---------------------------------------------------------------------------
// MD5（RFC 1321 準拠・ゼロ依存純TS実装。update/digest のインクリメンタル方式）
// ---------------------------------------------------------------------------

const MD5_K = new Int32Array(64);
for (let i = 0; i < 64; i++) {
	MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0;
}

// biome-ignore format: 4ラウンド×16のシフト量テーブル
const MD5_S = [
	7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
	5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
	4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
	6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

export function createMd5(): IncrementalHasher {
	let a = 0x67452301;
	let b = 0xefcdab89 | 0;
	let c = 0x98badcfe | 0;
	let d = 0x10325476;
	const buffer = new Uint8Array(64);
	let bufferLen = 0;
	let totalBytes = 0;
	const m = new Int32Array(16);

	function processBlock(bytes: Uint8Array, offset: number): void {
		for (let i = 0; i < 16; i++) {
			const o = offset + i * 4;
			m[i] =
				bytes[o] |
				(bytes[o + 1] << 8) |
				(bytes[o + 2] << 16) |
				(bytes[o + 3] << 24);
		}
		let x = a;
		let y = b;
		let z = c;
		let w = d;
		for (let i = 0; i < 64; i++) {
			let f: number;
			let g: number;
			if (i < 16) {
				f = (y & z) | (~y & w);
				g = i;
			} else if (i < 32) {
				f = (w & y) | (~w & z);
				g = (5 * i + 1) % 16;
			} else if (i < 48) {
				f = y ^ z ^ w;
				g = (3 * i + 5) % 16;
			} else {
				f = z ^ (y | ~w);
				g = (7 * i) % 16;
			}
			const tmp = w;
			w = z;
			z = y;
			const sum = (x + f + MD5_K[i] + m[g]) | 0;
			const s = MD5_S[i];
			y = (y + ((sum << s) | (sum >>> (32 - s)))) | 0;
			x = tmp;
		}
		a = (a + x) | 0;
		b = (b + y) | 0;
		c = (c + z) | 0;
		d = (d + w) | 0;
	}

	function update(chunk: Uint8Array): void {
		totalBytes += chunk.length;
		let offset = 0;
		if (bufferLen > 0) {
			const need = 64 - bufferLen;
			const take = Math.min(need, chunk.length);
			buffer.set(chunk.subarray(0, take), bufferLen);
			bufferLen += take;
			offset = take;
			if (bufferLen < 64) return;
			processBlock(buffer, 0);
			bufferLen = 0;
		}
		while (offset + 64 <= chunk.length) {
			processBlock(chunk, offset);
			offset += 64;
		}
		if (offset < chunk.length) {
			buffer.set(chunk.subarray(offset), 0);
			bufferLen = chunk.length - offset;
		}
	}

	function digest(): string {
		const bitLen = totalBytes * 8;
		update(new Uint8Array([0x80]));
		// update() が totalBytes を進めるためビット長は事前に確定しておく
		while (bufferLen !== 56) {
			update(new Uint8Array(1));
		}
		const lenBytes = new Uint8Array(8);
		const lo = bitLen >>> 0;
		const hi = Math.floor(bitLen / 0x100000000);
		lenBytes[0] = lo & 0xff;
		lenBytes[1] = (lo >>> 8) & 0xff;
		lenBytes[2] = (lo >>> 16) & 0xff;
		lenBytes[3] = (lo >>> 24) & 0xff;
		lenBytes[4] = hi & 0xff;
		lenBytes[5] = (hi >>> 8) & 0xff;
		lenBytes[6] = (hi >>> 16) & 0xff;
		lenBytes[7] = (hi >>> 24) & 0xff;
		update(lenBytes);
		const out = new Uint8Array(16);
		const words = [a, b, c, d];
		for (let i = 0; i < 4; i++) {
			out[i * 4] = words[i] & 0xff;
			out[i * 4 + 1] = (words[i] >>> 8) & 0xff;
			out[i * 4 + 2] = (words[i] >>> 16) & 0xff;
			out[i * 4 + 3] = (words[i] >>> 24) & 0xff;
		}
		return toHex(out);
	}

	return { update, digest };
}

// ---------------------------------------------------------------------------
// CRC32（テーブル方式・多項式 0xEDB88320）
// ---------------------------------------------------------------------------

let crc32Table: Uint32Array | null = null;

function getCrc32Table(): Uint32Array {
	if (crc32Table) return crc32Table;
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) {
			c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[n] = c >>> 0;
	}
	crc32Table = table;
	return table;
}

export function createCrc32(): IncrementalHasher {
	const table = getCrc32Table();
	let crc = 0xffffffff;

	return {
		update(chunk: Uint8Array): void {
			for (let i = 0; i < chunk.length; i++) {
				crc = table[(crc ^ chunk[i]) & 0xff] ^ (crc >>> 8);
			}
		},
		digest(): string {
			// unsigned 32bit に正規化し、常にゼロ埋め8桁の小文字hexで返す
			return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
		},
	};
}

// ---------------------------------------------------------------------------
// 公開API
// ---------------------------------------------------------------------------

function createIncrementalHasher(
	algorithm: 'md5' | 'crc32',
): IncrementalHasher {
	return algorithm === 'md5' ? createMd5() : createCrc32();
}

async function digestSha(
	algorithm: ShaAlgorithm,
	bytes: Uint8Array,
): Promise<string> {
	const buf = await crypto.subtle.digest(
		SUBTLE_NAMES[algorithm],
		bytes as BufferSource,
	);
	return toHex(new Uint8Array(buf));
}

export async function hashText(
	text: string,
	algorithms: readonly HashAlgorithm[],
): Promise<HashResults> {
	const bytes = new TextEncoder().encode(text);
	const results: HashResults = {};
	for (const algorithm of algorithms) {
		if (isShaAlgorithm(algorithm)) {
			results[algorithm] = await digestSha(algorithm, bytes);
		} else {
			const hasher = createIncrementalHasher(algorithm);
			hasher.update(bytes);
			results[algorithm] = hasher.digest();
		}
	}
	return results;
}

/** hashFile の計算分割の調整値（テスト用。通常は既定値を使う） */
export interface HashFileScheduling {
	/** MD5/CRC32 を一度に計算するバイト数 */
	sliceSize?: number;
	/** 前回イベントループへ戻してからこの時間（ms）を超えたら戻す */
	yieldIntervalMs?: number;
	now?: () => number;
	yieldToMain?: () => Promise<void>;
}

/** 入力処理・描画が割り込めるように、主スレッドの制御をいったん手放す */
function defaultYieldToMain(): Promise<void> {
	const scheduler = (
		globalThis as { scheduler?: { yield?: () => Promise<void> } }
	).scheduler;
	if (typeof scheduler?.yield === 'function') return scheduler.yield();
	return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function hashFile(
	file: File,
	algorithms: readonly HashAlgorithm[],
	onProgress?: (percent: number) => void,
	chunkSize: number = CHUNK_SIZE,
	scheduling: HashFileScheduling = {},
): Promise<HashResults> {
	const sliceSize = Math.max(
		1,
		Math.floor(scheduling.sliceSize ?? COMPUTE_SLICE_SIZE),
	);
	const yieldIntervalMs = scheduling.yieldIntervalMs ?? YIELD_INTERVAL_MS;
	const now = scheduling.now ?? (() => performance.now());
	const yieldToMain = scheduling.yieldToMain ?? defaultYieldToMain;
	let lastYieldAt = now();

	const shaAlgorithms = algorithms.filter(isShaAlgorithm);
	const incrementalAlgorithms = algorithms.filter(
		(a): a is 'md5' | 'crc32' => a === 'md5' || a === 'crc32',
	);

	// SHA系は Web Crypto の制約上フルバッファが必要。未選択ならチャンク分のみ確保する
	let fullBuffer: Uint8Array | null = null;
	if (shaAlgorithms.length > 0 && file.size > 0) {
		try {
			fullBuffer = new Uint8Array(file.size);
		} catch (_error) {
			throw new Error(
				'メモリ不足のためハッシュを計算できませんでした。ファイルサイズを小さくするか、SHA系以外のアルゴリズムをお試しください。',
			);
		}
	}

	const hashers = incrementalAlgorithms.map((a) => ({
		algorithm: a,
		hasher: createIncrementalHasher(a),
	}));

	// 進捗の作業量モデル: 読み取り = file.size、SHA 1アルゴリズムごとに + file.size
	const totalUnits = file.size * (1 + shaAlgorithms.length);
	let doneUnits = 0;
	const reportProgress = () => {
		if (!onProgress) return;
		onProgress(
			totalUnits === 0 ? 100 : Math.min(100, (doneUnits / totalUnits) * 100),
		);
	};

	for (let offset = 0; offset < file.size; offset += chunkSize) {
		const slice = file.slice(offset, Math.min(offset + chunkSize, file.size));
		const chunk = new Uint8Array(await slice.arrayBuffer());
		// arrayBuffer() の待機でイベントループへ戻っているため、計時をやり直す
		lastYieldAt = now();
		for (
			let start = 0;
			hashers.length > 0 && start < chunk.length;
			start += sliceSize
		) {
			const part = chunk.subarray(start, start + sliceSize);
			for (const { hasher } of hashers) {
				hasher.update(part);
			}
			if (now() - lastYieldAt >= yieldIntervalMs) {
				await yieldToMain();
				lastYieldAt = now();
			}
		}
		fullBuffer?.set(chunk, offset);
		doneUnits += chunk.length;
		reportProgress();
	}

	const results: HashResults = {};
	for (const { algorithm, hasher } of hashers) {
		results[algorithm] = hasher.digest();
	}
	for (const algorithm of shaAlgorithms) {
		// Web Crypto の digest は大きい入力で主スレッドを長く占有するため、
		// アルゴリズムごとに別のタスクへ分けて入力処理を挟めるようにする
		await yieldToMain();
		results[algorithm] = await digestSha(
			algorithm,
			fullBuffer ?? new Uint8Array(0),
		);
		doneUnits += file.size;
		reportProgress();
	}

	fullBuffer = null;
	onProgress?.(100);
	return results;
}

export function validateHashFile(
	file: Pick<File, 'size'>,
): HashInputValidation {
	if (file.size > MAX_FILE_SIZE) {
		return { ok: false, reason: 'too-large-file' };
	}
	if (file.size > HUGE_FILE_THRESHOLD) {
		return { ok: true, warnLevel: 'huge' };
	}
	if (file.size > LARGE_FILE_THRESHOLD) {
		return { ok: true, warnLevel: 'large' };
	}
	return { ok: true, warnLevel: 'none' };
}

export function normalizeHash(value: string): string {
	return value.trim().replace(/[\s-]/g, '').toLowerCase();
}

export function compareHash(computed: string, expected: string): boolean {
	return normalizeHash(computed) === normalizeHash(expected);
}

export function detectAlgorithmByLength(hex: string): HashAlgorithm | null {
	const normalized = normalizeHash(hex);
	if (!/^[0-9a-f]+$/.test(normalized)) return null;
	switch (normalized.length) {
		case 8:
			return 'crc32';
		case 32:
			return 'md5';
		case 40:
			return 'sha1';
		case 64:
			return 'sha256';
		case 128:
			return 'sha512';
		default:
			return null;
	}
}

/** アルゴリズムごとのハッシュ値の桁数（16進数） */
export const HASH_HEX_LENGTHS: Record<HashAlgorithm, number> = {
	crc32: 8,
	md5: 32,
	sha1: 40,
	sha256: 64,
	sha512: 128,
};

/** 値に付いているアルゴリズム名（「sha256:」や「SHA256 (file) = 」）の読み方 */
export const HASH_ALGORITHM_NAMES: Record<string, HashAlgorithm> = {
	MD5: 'md5',
	SHA1: 'sha1',
	'SHA-1': 'sha1',
	SHA256: 'sha256',
	'SHA-256': 'sha256',
	'SHA2-256': 'sha256',
	SHA512: 'sha512',
	'SHA-512': 'sha512',
	'SHA2-512': 'sha512',
	CRC32: 'crc32',
};

// BSD形式（sha256sum --tag、shasum --tag、md5 コマンド、openssl dgst）:
// 「SHA256 (ファイル名) = ハッシュ値」。openssl は「SHA2-256(ファイル名)= ...」のように空白を省く
export const BSD_CHECKSUM_LINE =
	/^([A-Za-z0-9-]+) ?\((.+)\) ?= ?([0-9a-fA-F]+)\s*$/;

// 「sha256:ハッシュ値」（GitHub のリリース、Docker の digest）と「sha256=ハッシュ値」
const PREFIXED_HASH = /^([A-Za-z0-9-]+)\s*[:=]\s*([0-9a-fA-F][0-9a-fA-F\s-]*)$/;

export type ParsedExpectedHash =
	| {
			ok: true;
			hash: string;
			algorithm: HashAlgorithm;
			/** GNU形式・BSD形式の1行から抽出したファイル名。ハッシュ値だけならnull */
			fileName: string | null;
			/** 値に付いていたアルゴリズム名（「sha256」「SHA256」など）。長さから決めたときは付かない */
			declaredName?: string;
	  }
	| {
			ok: false;
			reason: 'empty' | 'multi-line' | 'unknown-length' | 'invalid-line';
	  }
	| {
			ok: false;
			/** 値に付いているアルゴリズム名と、ハッシュ値の桁数が食い違っている */
			reason: 'algorithm-mismatch';
			/** 値に付いていたアルゴリズム名（書かれていたまま） */
			declaredName: string;
			/** その名前のアルゴリズム。対応していない名前（SHA384 など）は null */
			declared: HashAlgorithm | null;
			/** 実際のハッシュ値の桁数 */
			digestLength: number;
	  };

// [\\] + digest + 空白2個 + filename（テキストモード）／ digest + 空白 + * + filename（バイナリモード）
// 行頭の \\ は、ファイル名に \\ や改行を含む場合にGNUが付けるエスケープ印
const GNU_CHECKSUM_LINE = /^(\\)?([0-9a-fA-F]+)(?: {2}| \*)([\s\S]+)$/;

/** GNUのファイル名エスケープ（\\\\・\\n・\\r）を戻す。未定義のエスケープはnull */
function unescapeGnuFileName(raw: string): string | null {
	let out = '';
	for (let i = 0; i < raw.length; i++) {
		if (raw[i] !== '\\') {
			out += raw[i];
			continue;
		}
		const next = raw[++i];
		if (next === '\\') out += '\\';
		else if (next === 'n') out += '\n';
		else if (next === 'r') out += '\r';
		else return null;
	}
	return out;
}

/**
 * 期待値欄の入力を解析する。裸のハッシュ値（空白・ハイフン区切り許容）、
 * 「sha256:」などの名前が付いた値、GNU形式・BSD形式チェックサムの単一行を受け付け、
 * 複数行や不完全な行は暗黙に切り捨てず拒否する。名前と桁数が食い違う値も拒否する。
 */
export function parseExpectedHash(input: string): ParsedExpectedHash {
	const lines = input.split(/\r\n|\r|\n/).filter((l) => l.trim() !== '');
	if (lines.length === 0) return { ok: false, reason: 'empty' };
	if (lines.length > 1) return { ok: false, reason: 'multi-line' };
	// ファイル名末尾の空白を保持するため、行頭側のみtrimする
	const line = lines[0].trimStart();

	const gnu = GNU_CHECKSUM_LINE.exec(line);
	// 先頭のハッシュ値が有効な長さならGNU形式を優先する
	// （MD5行＋「  deadbeef」や「  -」が別アルゴリズムの裸ハッシュに化けないように）
	if (gnu) {
		const [, escaped, digest, rawName] = gnu;
		const algorithm = detectAlgorithmByLength(digest);
		if (algorithm) {
			const fileName = escaped ? unescapeGnuFileName(rawName) : rawName;
			if (fileName == null) return { ok: false, reason: 'invalid-line' };
			return { ok: true, hash: normalizeHash(digest), algorithm, fileName };
		}
	}

	// アルゴリズム名が付いた値は、名前と桁数の両方が合うときだけ受け付ける
	const bsd = BSD_CHECKSUM_LINE.exec(line.trim());
	const prefixed = bsd ? null : PREFIXED_HASH.exec(line.trim());
	const declaredName = bsd?.[1] ?? prefixed?.[1];
	const declared =
		declaredName !== undefined &&
		Object.hasOwn(HASH_ALGORITHM_NAMES, declaredName.toUpperCase())
			? HASH_ALGORITHM_NAMES[declaredName.toUpperCase()]
			: null;
	// 「名前:値」の形は、知っている名前のときだけ名前つきとして扱う（BSD形式は名前を問わない）
	if (declaredName !== undefined && (bsd || declared)) {
		const digest = normalizeHash(bsd ? bsd[3] : (prefixed?.[2] ?? ''));
		if (declared === null || digest.length !== HASH_HEX_LENGTHS[declared]) {
			return {
				ok: false,
				reason: 'algorithm-mismatch',
				declaredName,
				declared,
				digestLength: digest.length,
			};
		}
		return {
			ok: true,
			hash: digest,
			algorithm: declared,
			fileName: bsd ? bsd[2] : null,
			declaredName,
		};
	}

	const bare = detectAlgorithmByLength(line);
	if (bare) {
		return {
			ok: true,
			hash: normalizeHash(line),
			algorithm: bare,
			fileName: null,
		};
	}
	if (gnu) return { ok: false, reason: 'invalid-line' };

	// ハッシュ値以外の文字と空白が混在する場合は、不完全なチェックサム行として扱う
	if (/\s/.test(line) && /[^0-9a-fA-F\s-]/.test(line)) {
		return { ok: false, reason: 'invalid-line' };
	}
	return { ok: false, reason: 'unknown-length' };
}
