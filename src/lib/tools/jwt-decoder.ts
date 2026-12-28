export interface JwtDecodedPart {
	json: unknown | null;
	text: string;
	formatted: string;
}

export interface JwtDecodeResult {
	valid: boolean;
	header: JwtDecodedPart | null;
	payload: JwtDecodedPart | null;
	signature: string;
	error: string | null;
	warnings: string[];
	/** 貼り付けた値から外したもの（Bearer、引用符、改行、前後の文字など）の知らせ */
	notices: string[];
}

function decodeBase64Url(segment: string): string {
	const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
	const padded = normalized.padEnd(
		normalized.length + ((4 - (normalized.length % 4)) % 4),
		'=',
	);

	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(padded)) {
		throw new Error('無効なBase64URL文字が含まれています。');
	}

	const binary = atob(padded);
	const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
	return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function decodeJwtPart(segment: string): JwtDecodedPart {
	const text = decodeBase64Url(segment);
	const json = JSON.parse(text) as unknown;

	if (typeof json !== 'object' || json === null || Array.isArray(json)) {
		throw new Error('JSONオブジェクトではありません。');
	}

	return {
		json,
		text,
		formatted: JSON.stringify(json, null, 2),
	};
}

function readNumericDate(payload: unknown, key: string): number | null {
	if (!payload || typeof payload !== 'object') return null;
	const value = (payload as Record<string, unknown>)[key];
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

// 秒として解釈すると約5138年以降になる値。ミリ秒・マイクロ秒の取り違えを疑う閾値
const SUSPICIOUS_SECONDS = 1e11;

export function formatUnixSeconds(seconds: number): string | null {
	const date = new Date(seconds * 1000);
	if (!Number.isFinite(date.getTime())) return null;
	return new Intl.DateTimeFormat('ja-JP', {
		dateStyle: 'medium',
		timeStyle: 'medium',
	}).format(date);
}

function buildClaimWarnings(
	key: 'exp' | 'nbf',
	label: string,
	value: number,
	nowSeconds: number,
): string[] {
	const formatted = formatUnixSeconds(value);
	const unitHint =
		'秒ではなくミリ秒・マイクロ秒で指定されていないか確認してください。';
	const warnings: string[] = [];
	// 失効・未来の判定は数値比較のみで行い、日時への変換可否に依存させない
	const shown = formatted ?? `${value}（日時に変換できません）`;
	if (key === 'exp' && value <= nowSeconds) {
		warnings.push(`有効期限（exp）を過ぎています: ${shown}`);
	}
	if (key === 'nbf' && value > nowSeconds) {
		warnings.push(`有効開始時刻（nbf）が未来です: ${shown}`);
	}
	if (formatted === null) {
		warnings.push(
			`${label}（${key}）の値 ${value} は日時に変換できません。${unitHint}`,
		);
		return warnings;
	}
	if (Math.abs(value) >= SUSPICIOUS_SECONDS) {
		warnings.push(
			`${label}（${key}）の値 ${value} は秒として非常に大きい値です。${unitHint}`,
		);
	}
	return warnings;
}

/**
 * リクエストヘッダーやログからコピーした値から、JWT の前後に付いたものを外す。
 * 外したものは notices で知らせる。JWT そのものの文字は変えない。
 */
function extractPastedJwt(input: string): { token: string; notices: string[] } {
	const notices: string[] = [];
	let token = input.trim();

	const unquote = () => {
		const match = token.match(/^(["'`])([\s\S]*)\1$/);
		if (!match) return;
		token = match[2].trim();
		if (!notices.some((notice) => notice.includes('引用符'))) {
			notices.push('前後の引用符を外して読みました。');
		}
	};

	unquote();
	const authorization = token.match(/^authorization\s*:\s*/i);
	if (authorization) {
		token = token.slice(authorization[0].length);
		notices.push('先頭の「Authorization:」を外して読みました。');
	}
	const bearer = token.match(/^bearer\s+/i);
	if (bearer) {
		token = token.slice(bearer[0].length);
		notices.push('先頭の「Bearer」を外して読みました。');
	}
	unquote();

	if (/\s/.test(token)) {
		token = token.replace(/\s+/g, '');
		notices.push('途中の改行・空白を外して読みました。');
	}

	return { token, notices };
}

/** 署名の欄に入りうる文字（Base64URL。標準の Base64 で書かれた署名も通す） */
const SIGNATURE_CHARS = /^[A-Za-z0-9_\-+/=]*$/;
/** 「ヘッダー.ペイロード.署名」の形（署名は空でもよい） */
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;

/** from の位置から、JWT に使う文字（Base64URL と区切りの点）が続く終わりの位置を返す */
function endOfJwtChars(text: string, from: number): number {
	const run = /[A-Za-z0-9_.-]*/y;
	run.lastIndex = from;
	return from + (run.exec(text)?.[0].length ?? 0);
}

/**
 * 貼り付けた文字の中から JWT を探す（リクエストヘッダーのまとまり、curl のコマンド、JSON の値、URL など）。
 * ヘッダーは JSON のオブジェクトなので、Base64URL にすると「eyJ」で始まる。そこから JWT の文字が続く所までを取る。
 * 行の終わりまで JWT の文字だけが続き、次の行も JWT の文字だけなら、折り返された続きとして足す。
 */
function findEmbeddedJwt(
	input: string,
): { token: string; notices: string[] } | null {
	// 候補は前から順に1回ずつ見る。調べた範囲は探し直さないので、長い入力でも入力の長さに比例する時間で終わる
	const starts = /(?<![A-Za-z0-9_.-])eyJ/g;
	for (;;) {
		const start = starts.exec(input);
		if (!start) return null;

		let end = endOfJwtChars(input, start.index);
		let token = input.slice(start.index, end);
		let wrapped = false;
		for (;;) {
			const lineBreak = /[ \t]*(?:\r\n|\r|\n)[ \t]*/y;
			lineBreak.lastIndex = end;
			const found = lineBreak.exec(input);
			if (!found) break;
			const nextStart = end + found[0].length;
			const nextEnd = endOfJwtChars(input, nextStart);
			const lineEnd = /[ \t]*(?:\r\n|\r|\n|$)/y;
			lineEnd.lastIndex = nextEnd;
			if (nextEnd === nextStart || !lineEnd.test(input)) break;
			token += input.slice(nextStart, nextEnd);
			end = nextEnd;
			wrapped = true;
		}

		// 文の終わりに点を打った形（…署名.）は、点を1つ外した形でも見る
		const candidates = token.endsWith('.')
			? [token, token.slice(0, -1)]
			: [token];
		const jwt = candidates.find((candidate) => JWT_SHAPE.test(candidate));
		if (jwt) {
			const notices = [
				'前後の文字を外し、JWT の部分だけを取り出して読みました。',
			];
			if (wrapped) notices.push('途中の改行・空白を外して読みました。');
			return { token: jwt, notices };
		}
		starts.lastIndex = Math.max(starts.lastIndex, end);
	}
}

export function decodeJwt(input: string, now = Date.now()): JwtDecodeResult {
	const pasted = extractPastedJwt(input);
	const direct = decodeToken(pasted.token, pasted.notices, now);
	if (direct.valid && SIGNATURE_CHARS.test(direct.signature)) return direct;

	// そのままでは読めないとき、または署名に JWT 以外の文字が混ざるとき（次の行のヘッダーなど）は、
	// 貼り付けた文字の中から JWT の部分を探して読む（#1089）
	const embedded = findEmbeddedJwt(input);
	if (embedded && embedded.token !== pasted.token) {
		const result = decodeToken(embedded.token, embedded.notices, now);
		if (result.valid) return result;
	}
	return direct;
}

function decodeToken(
	token: string,
	notices: string[],
	now: number,
): JwtDecodeResult {
	if (!token) {
		return {
			valid: false,
			header: null,
			payload: null,
			signature: '',
			error: 'JWTを入力してください。',
			warnings: [],
			notices: [],
		};
	}

	const parts = token.split('.');
	if (parts.length !== 3 || parts[0].length === 0 || parts[1].length === 0) {
		return {
			valid: false,
			header: null,
			payload: null,
			signature: '',
			error:
				'JWTは「ヘッダー.ペイロード.署名」の3つの部分で構成されている必要があります。',
			warnings: [],
			notices: [],
		};
	}

	try {
		const header = decodeJwtPart(parts[0]);
		const payload = decodeJwtPart(parts[1]);
		const warnings: string[] = [];
		const exp = readNumericDate(payload.json, 'exp');
		const nbf = readNumericDate(payload.json, 'nbf');
		const nowSeconds = Math.floor(now / 1000);

		if (exp !== null) {
			warnings.push(...buildClaimWarnings('exp', '有効期限', exp, nowSeconds));
		}
		if (nbf !== null) {
			warnings.push(
				...buildClaimWarnings('nbf', '有効開始時刻', nbf, nowSeconds),
			);
		}

		return {
			valid: true,
			header,
			payload,
			signature: parts[2],
			error: null,
			warnings,
			notices,
		};
	} catch (err) {
		const message =
			err instanceof Error ? err.message : 'JWTのデコードに失敗しました。';
		return {
			valid: false,
			header: null,
			payload: null,
			signature: '',
			error: `デコードエラー: ${message}`,
			warnings: [],
			notices: [],
		};
	}
}
