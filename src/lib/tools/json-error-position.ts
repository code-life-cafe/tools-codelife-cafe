/**
 * JSON の最初の書き間違いの位置を、入力のテキストから求める。
 *
 * JSON.parse のエラー文はブラウザごとに形が違い、位置が入らないものもある
 * （Safari 系はどの間違いでも入らない。Chromium 系も間違いの種類によって入らない）。
 * そのため、エラー文には頼らず、ここで JSON の文法（RFC 8259）どおりに読み進めて、
 * 最初に文法から外れた文字の位置を返す。値は作らないので、入力の長さに比例した時間で終わる。
 */

export interface JsonErrorPosition {
	/** 先頭からの位置（0始まり、UTF-16 の単位）。入力の終わりで足りないときは text.length */
	offset: number;
	/** 行（1始まり） */
	line: number;
	/** 行の中の位置（1始まり、UTF-16 の単位） */
	column: number;
}

const WHITESPACE = new Set([0x20, 0x09, 0x0a, 0x0d]);
const HEX = /^[0-9a-fA-F]{4}$/;

function isDigit(code: number): boolean {
	return code >= 0x30 && code <= 0x39;
}

/** 文法から外れた最初の位置を返す。正しい JSON なら -1 */
function findErrorOffset(text: string): number {
	const length = text.length;
	let i = 0;

	const skipWhitespace = () => {
		while (i < length && WHITESPACE.has(text.charCodeAt(i))) i++;
	};

	/** 文字列を読む。i は開きの引用符。間違いがあればその位置、なければ -1 */
	const readString = (): number => {
		i++;
		while (i < length) {
			const code = text.charCodeAt(i);
			if (code === 0x22) {
				i++;
				return -1;
			}
			if (code < 0x20) return i;
			if (code === 0x5c) {
				const escaped = text[i + 1];
				if (escaped === undefined) return length;
				if (escaped === 'u') {
					if (!HEX.test(text.slice(i + 2, i + 6))) {
						// 16進数でない最初の文字（足りないときは入力の終わり）
						let j = i + 2;
						while (j < i + 6 && j < length && /[0-9a-fA-F]/.test(text[j])) j++;
						return j;
					}
					i += 6;
					continue;
				}
				if (!'"\\/bfnrt'.includes(escaped)) return i + 1;
				i += 2;
				continue;
			}
			i++;
		}
		return length;
	};

	/** 数値を読む。i は最初の文字（- か数字） */
	const readNumber = (): number => {
		if (text[i] === '-') i++;
		if (i >= length) return length;
		if (!isDigit(text.charCodeAt(i))) return i;
		if (text[i] === '0') {
			i++;
			// 0 で始まる2桁以上の数は書けない
			if (i < length && isDigit(text.charCodeAt(i))) return i;
		} else {
			while (i < length && isDigit(text.charCodeAt(i))) i++;
		}
		if (text[i] === '.') {
			i++;
			if (i >= length) return length;
			if (!isDigit(text.charCodeAt(i))) return i;
			while (i < length && isDigit(text.charCodeAt(i))) i++;
		}
		if (text[i] === 'e' || text[i] === 'E') {
			i++;
			if (text[i] === '+' || text[i] === '-') i++;
			if (i >= length) return length;
			if (!isDigit(text.charCodeAt(i))) return i;
			while (i < length && isDigit(text.charCodeAt(i))) i++;
		}
		return -1;
	};

	/** true・false・null を読む。打ち間違いは、語と食い違う最初の文字を返す */
	const readLiteral = (word: string): number => {
		for (let j = 0; j < word.length; j++) {
			if (i + j >= length) return length;
			if (text[i + j] !== word[j]) return i + j;
		}
		i += word.length;
		return -1;
	};

	// 開いている入れ物（true: オブジェクト、false: 配列）
	const stack: boolean[] = [];
	// 次に読むもの
	type State = 'value' | 'firstKey' | 'key' | 'colon' | 'afterValue';
	let state: State = 'value';
	// 配列の開きの直後は、値の代わりに ] も書ける
	let allowClose = false;

	for (;;) {
		skipWhitespace();
		if (state === 'afterValue' && stack.length === 0) {
			return i < length ? i : -1;
		}
		if (i >= length) return length;
		const char = text[i];

		if (state === 'value') {
			if (allowClose && char === ']') {
				allowClose = false;
				i++;
				stack.pop();
				state = 'afterValue';
				continue;
			}
			allowClose = false;
			if (char === '{') {
				i++;
				stack.push(true);
				state = 'firstKey';
				continue;
			}
			if (char === '[') {
				i++;
				stack.push(false);
				allowClose = true;
				continue;
			}
			let error: number;
			if (char === '"') error = readString();
			else if (char === '-' || isDigit(text.charCodeAt(i)))
				error = readNumber();
			else if (char === 't') error = readLiteral('true');
			else if (char === 'f') error = readLiteral('false');
			else if (char === 'n') error = readLiteral('null');
			else return i;
			if (error !== -1) return error;
			state = 'afterValue';
			continue;
		}

		if (state === 'firstKey' || state === 'key') {
			if (state === 'firstKey' && char === '}') {
				i++;
				stack.pop();
				state = 'afterValue';
				continue;
			}
			if (char !== '"') return i;
			const error = readString();
			if (error !== -1) return error;
			state = 'colon';
			continue;
		}

		if (state === 'colon') {
			if (char !== ':') return i;
			i++;
			state = 'value';
			continue;
		}

		// afterValue（入れ物の中）
		const inObject = stack[stack.length - 1];
		if (char === ',') {
			i++;
			state = inObject ? 'key' : 'value';
			continue;
		}
		if (char === (inObject ? '}' : ']')) {
			i++;
			stack.pop();
			continue;
		}
		return i;
	}
}

/**
 * 先頭からの位置を、行と列（どちらも1始まり）にする。
 * 行は LF・CRLF・CR のどれでも数える（V8 のエラー文の行・列と同じ数え方）。
 */
export function lineColumnAt(
	text: string,
	offset: number,
): { line: number; column: number } {
	let line = 1;
	let lineStart = 0;
	for (let i = 0; i < offset; i++) {
		const code = text.charCodeAt(i);
		if (code !== 0x0a && code !== 0x0d) continue;
		// CRLF は1つの改行。位置が CR と LF の間のときは、まだ同じ行にいる。
		if (code === 0x0d && text.charCodeAt(i + 1) === 0x0a) {
			if (i + 1 >= offset) break;
			i++;
		}
		line++;
		lineStart = i + 1;
	}
	return { line, column: offset - lineStart + 1 };
}

/** JSON の最初の書き間違いの位置を返す。正しい JSON なら null。 */
export function findJsonErrorPosition(text: string): JsonErrorPosition | null {
	const offset = findErrorOffset(text);
	if (offset === -1) return null;
	return { offset, ...lineColumnAt(text, offset) };
}
