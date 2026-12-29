/**
 * JSON diff（構造比較）。2つのJSONをキー・値・配列要素の単位で比較し、
 * 追加・削除・変更をJSONパス付きで返す（純粋関数）。
 */

import { findJsonErrorPosition } from './json-error-position.ts';

/** 入力1つあたりの文字数の上限 */
export const MAX_INPUT_LENGTH = 1_000_000;
/** ネストの深さの上限（再帰でスタックを使い切らないため） */
export const MAX_DEPTH = 200;
/** 返す差分の件数の上限 */
export const MAX_ENTRIES = 5_000;

/**
 * Number の安全な範囲を超える整数など、JSON.parse で値が変わってしまう数値リテラルを、
 * 元の表記のまま保持するためのラッパー。
 */
export class RawNumber {
	readonly source: string;
	constructor(source: string) {
		this.source = source;
	}
	toJSON(): string {
		return this.source;
	}
}

export type JsonValue =
	| null
	| boolean
	| number
	| string
	| RawNumber
	| JsonValue[]
	| { [key: string]: JsonValue };

export type JsonDiffKind = 'added' | 'removed' | 'changed';

export type JsonDiffEntry = {
	path: string;
	kind: JsonDiffKind;
	/** 変更前の値（added のときは undefined） */
	before?: JsonValue;
	/** 変更後の値（removed のときは undefined） */
	after?: JsonValue;
};

export type JsonDiffOptions = {
	/** 配列を位置ではなく要素の集まりとして比較する（順序の違いを無視） */
	ignoreArrayOrder?: boolean;
};

export type ParseResult =
	{ ok: true; value: JsonValue } | { ok: false; error: string };

type ReviverContext = { source?: string } | undefined;

function isPlainObject(
	value: JsonValue,
): value is { [key: string]: JsonValue } {
	return (
		value !== null &&
		typeof value === 'object' &&
		!Array.isArray(value) &&
		!(value instanceof RawNumber)
	);
}

function exceedsDepth(root: JsonValue, limit: number): boolean {
	const stack: Array<{ value: JsonValue; depth: number }> = [
		{ value: root, depth: 1 },
	];
	while (stack.length > 0) {
		const { value, depth } = stack.pop() as { value: JsonValue; depth: number };
		if (Array.isArray(value) || isPlainObject(value)) {
			if (depth > limit) return true;
			const children = Array.isArray(value) ? value : Object.values(value);
			for (const child of children) {
				if (child !== null && typeof child === 'object') {
					stack.push({ value: child, depth: depth + 1 });
				}
			}
		}
	}
	return false;
}

function describeSyntaxError(text: string, error: unknown): string {
	// 位置は入力のテキストから求める。JSON.parse のエラー文はブラウザごとに形が違い、
	// 位置が入らないものもある（#1133）。
	const found = findJsonErrorPosition(text);
	if (found) {
		return `JSONの構文エラーです（${found.line}行目 ${found.column}文字目付近）。`;
	}
	// 念のための予備（自前の読み取りが間違いを見つけられなかったとき）
	const message = error instanceof Error ? error.message : String(error);
	const match = /position (\d+)/.exec(message);
	if (match) {
		const position = Number(match[1]);
		const before = text.slice(0, position);
		const line = before.split('\n').length;
		const column = position - (before.lastIndexOf('\n') + 1) + 1;
		return `JSONの構文エラーです（${line}行目 ${column}文字目付近）。`;
	}
	const lineColumn = /line (\d+) column (\d+)/.exec(message);
	if (lineColumn) {
		return `JSONの構文エラーです（${lineColumn[1]}行目 ${lineColumn[2]}文字目付近）。`;
	}
	return 'JSONの構文エラーです。';
}

/** JSON文字列を解析する。エラーは日本語のメッセージで返す */
export function parseJsonInput(text: string): ParseResult {
	if (text.length > MAX_INPUT_LENGTH) {
		return {
			ok: false,
			error: `入力が大きすぎます（${MAX_INPUT_LENGTH.toLocaleString('ja-JP')}文字まで）。`,
		};
	}
	if (text.trim() === '') {
		return { ok: false, error: 'JSONを入力してください。' };
	}
	let value: JsonValue;
	try {
		value = JSON.parse(
			text,
			function reviver(this: unknown, _key: string, parsed: unknown) {
				// 第3引数（元の表記）に対応した環境では、値が変わる数値を元の表記のまま保持する
				// biome-ignore lint/complexity/noArguments: reviver の第3引数は型定義にないため arguments から取り出す
				const context = arguments[2] as ReviverContext;
				if (
					typeof parsed === 'number' &&
					typeof context?.source === 'string' &&
					isLossyNumber(parsed, context.source)
				) {
					return new RawNumber(context.source);
				}
				return parsed;
			},
		) as JsonValue;
	} catch (error) {
		if (error instanceof SyntaxError) {
			return { ok: false, error: describeSyntaxError(text, error) };
		}
		return { ok: false, error: 'JSONを解析できませんでした。' };
	}
	if (exceedsDepth(value, MAX_DEPTH)) {
		return {
			ok: false,
			error: `ネストが深すぎます（${MAX_DEPTH}段まで）。`,
		};
	}
	return { ok: true, value };
}

/** 数値リテラルが Number にすると別の値になるかどうか（大きい整数と、Infinity になる値） */
function isLossyNumber(parsed: number, source: string): boolean {
	// 309桁以上の整数や 1e999 は Infinity になり、互いに区別できなくなるので元の表記を保持する
	if (!Number.isFinite(parsed)) return true;
	if (!/^-?\d+$/.test(source)) return false;
	if (Number.isSafeInteger(parsed)) return false;
	try {
		return BigInt(source) !== BigInt(parsed);
	} catch {
		return false;
	}
}

function typeName(value: JsonValue): string {
	if (value === null) return 'null';
	if (value instanceof RawNumber) return 'number';
	if (Array.isArray(value)) return 'array';
	return typeof value;
}

/** 値の種類を日本語で返す */
export function describeType(value: JsonValue): string {
	const names: Record<string, string> = {
		null: 'null',
		boolean: '真偽値',
		number: '数値',
		string: '文字列',
		array: '配列',
		object: 'オブジェクト',
	};
	return names[typeName(value)] ?? typeName(value);
}

/**
 * キーの順序に依存しない正規化した文字列（順序無視の照合に使う）。
 * sortArrays が true のときは、内側の配列も要素の並び順に依存しない形にする。
 */
function canonicalize(value: JsonValue, sortArrays: boolean): string {
	if (value instanceof RawNumber) return `#${value.source}`;
	if (Array.isArray(value)) {
		const items = value.map((item) => canonicalize(item, sortArrays));
		if (sortArrays) items.sort();
		return `[${items.join(',')}]`;
	}
	if (isPlainObject(value)) {
		return `{${Object.keys(value)
			.sort()
			.map(
				(key) =>
					`${JSON.stringify(key)}:${canonicalize(value[key], sortArrays)}`,
			)
			.join(',')}}`;
	}
	return JSON.stringify(value);
}

/** 構造として等しいか（オブジェクトのキーの順序は無視する） */
export function jsonEquals(a: JsonValue, b: JsonValue): boolean {
	if (a === b) return true;
	if (a instanceof RawNumber || b instanceof RawNumber) {
		return (
			a instanceof RawNumber && b instanceof RawNumber && a.source === b.source
		);
	}
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
			return false;
		}
		return a.every((item, index) => jsonEquals(item, b[index]));
	}
	if (isPlainObject(a) && isPlainObject(b)) {
		const keysA = Object.keys(a);
		if (keysA.length !== Object.keys(b).length) return false;
		return keysA.every(
			(key) => Object.hasOwn(b, key) && jsonEquals(a[key], b[key]),
		);
	}
	return false;
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** JSONパスにキーを足す（$.key または $["key with space"]） */
export function appendKey(path: string, key: string): string {
	return IDENTIFIER.test(key)
		? `${path}.${key}`
		: `${path}[${JSON.stringify(key)}]`;
}

/**
 * 2つのJSON値を比較し、差分をパスの出現順で返す。
 * - オブジェクト: キーの順序は無視。片方にだけあるキーは追加・削除。
 * - 配列: 既定では同じ位置どうしを比較し、長さの差は追加・削除にする。
 *   ignoreArrayOrder のときは要素の集まりとして比較し、相手に同じ値がない要素を追加・削除にする。
 * - 型が違う値、プリミティブの違いは変更。
 * 件数が MAX_ENTRIES を超えたら打ち切る（truncated が true）。
 */
export function diffJson(
	before: JsonValue,
	after: JsonValue,
	options: JsonDiffOptions = {},
): { entries: JsonDiffEntry[]; truncated: boolean } {
	const entries: JsonDiffEntry[] = [];
	let truncated = false;
	const push = (entry: JsonDiffEntry) => {
		if (entries.length >= MAX_ENTRIES) {
			truncated = true;
			return;
		}
		entries.push(entry);
	};

	const walk = (a: JsonValue, b: JsonValue, path: string) => {
		if (truncated) return;
		if (isPlainObject(a) && isPlainObject(b)) {
			const keysB = new Set(Object.keys(b));
			for (const key of Object.keys(a)) {
				const childPath = appendKey(path, key);
				if (keysB.has(key)) {
					walk(a[key], b[key], childPath);
				} else {
					push({ path: childPath, kind: 'removed', before: a[key] });
				}
			}
			for (const key of Object.keys(b)) {
				if (!Object.hasOwn(a, key)) {
					push({ path: appendKey(path, key), kind: 'added', after: b[key] });
				}
			}
			return;
		}
		if (Array.isArray(a) && Array.isArray(b)) {
			if (options.ignoreArrayOrder) {
				diffUnordered(a, b, path);
				return;
			}
			const shared = Math.min(a.length, b.length);
			for (let i = 0; i < shared; i++) walk(a[i], b[i], `${path}[${i}]`);
			for (let i = shared; i < a.length; i++) {
				push({ path: `${path}[${i}]`, kind: 'removed', before: a[i] });
			}
			for (let i = shared; i < b.length; i++) {
				push({ path: `${path}[${i}]`, kind: 'added', after: b[i] });
			}
			return;
		}
		if (!jsonEquals(a, b)) {
			push({ path, kind: 'changed', before: a, after: b });
		}
	};

	const diffUnordered = (a: JsonValue[], b: JsonValue[], path: string) => {
		// 同じ値（正規化した文字列が一致）を1対1で対応づけ、残りを追加・削除にする。
		// 要素の中にある配列も、並び順の違いを無視して照合する
		const remaining = new Map<string, number>();
		const keysB = b.map((item) => canonicalize(item, true));
		for (const key of keysB) remaining.set(key, (remaining.get(key) ?? 0) + 1);
		const removed: number[] = [];
		a.forEach((item, index) => {
			const key = canonicalize(item, true);
			const count = remaining.get(key) ?? 0;
			if (count > 0) {
				remaining.set(key, count - 1);
			} else {
				removed.push(index);
			}
		});
		for (const index of removed) {
			push({ path: `${path}[${index}]`, kind: 'removed', before: a[index] });
		}
		// b を後ろから見て、対応づけられずに残った分だけを追加として拾う
		const added: number[] = [];
		for (let index = b.length - 1; index >= 0; index--) {
			const count = remaining.get(keysB[index]) ?? 0;
			if (count > 0) {
				remaining.set(keysB[index], count - 1);
				added.push(index);
			}
		}
		for (const index of added.reverse()) {
			push({ path: `${path}[${index}]`, kind: 'added', after: b[index] });
		}
	};

	walk(before, after, '$');
	return { entries, truncated };
}

export type JsonDiffCounts = Record<JsonDiffKind, number>;

export function countEntries(
	entries: readonly JsonDiffEntry[],
): JsonDiffCounts {
	const counts: JsonDiffCounts = { added: 0, removed: 0, changed: 0 };
	for (const entry of entries) counts[entry.kind] += 1;
	return counts;
}

/** 値を1行のJSONとして表示用の文字列にする。maxLength を超える分は省略する */
export function formatValue(
	value: JsonValue | undefined,
	maxLength = 0,
): string {
	if (value === undefined) return '';
	const text = stringify(value);
	if (maxLength > 0 && text.length > maxLength) {
		return `${text.slice(0, maxLength)}…`;
	}
	return text;
}

function stringify(value: JsonValue): string {
	if (value instanceof RawNumber) return value.source;
	if (Array.isArray(value)) return `[${value.map(stringify).join(',')}]`;
	if (isPlainObject(value)) {
		return `{${Object.keys(value)
			.map((key) => `${JSON.stringify(key)}:${stringify(value[key])}`)
			.join(',')}}`;
	}
	return JSON.stringify(value);
}

export const DIFF_KIND_LABELS: Record<JsonDiffKind, string> = {
	added: '追加',
	removed: '削除',
	changed: '変更',
};

const KIND_SIGNS: Record<JsonDiffKind, string> = {
	added: '+',
	removed: '-',
	changed: '~',
};

/** 差分をコピー用のテキストにする（1件1行） */
export function formatDiffAsText(entries: readonly JsonDiffEntry[]): string {
	return entries
		.map((entry) => {
			const sign = KIND_SIGNS[entry.kind];
			if (entry.kind === 'added') {
				return `${sign} ${entry.path}: ${formatValue(entry.after)}`;
			}
			if (entry.kind === 'removed') {
				return `${sign} ${entry.path}: ${formatValue(entry.before)}`;
			}
			return `${sign} ${entry.path}: ${formatValue(entry.before)} → ${formatValue(entry.after)}`;
		})
		.join('\n');
}

export type JsonCompareResult =
	| { status: 'empty' }
	| { status: 'error'; beforeError?: string; afterError?: string }
	| {
			status: 'ok';
			entries: JsonDiffEntry[];
			counts: JsonDiffCounts;
			truncated: boolean;
	  };

/** 2つのJSON文字列を比較する。両方が空のときは empty */
export function compareJsonTexts(
	beforeText: string,
	afterText: string,
	options: JsonDiffOptions = {},
): JsonCompareResult {
	if (beforeText.trim() === '' && afterText.trim() === '') {
		return { status: 'empty' };
	}
	const before = parseJsonInput(beforeText);
	const after = parseJsonInput(afterText);
	if (!before.ok || !after.ok) {
		return {
			status: 'error',
			beforeError: before.ok ? undefined : before.error,
			afterError: after.ok ? undefined : after.error,
		};
	}
	const { entries, truncated } = diffJson(before.value, after.value, options);
	return { status: 'ok', entries, counts: countEntries(entries), truncated };
}

export type JsonDiffSettings = { ignoreArrayOrder: boolean };

export const DEFAULT_JSON_DIFF_SETTINGS: JsonDiffSettings = {
	ignoreArrayOrder: false,
};

/** useToolSettings 用の検証 */
export function sanitizeJsonDiffSettings(
	value: unknown,
	defaults: JsonDiffSettings,
): JsonDiffSettings {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		return { ...defaults };
	}
	const v = value as Record<string, unknown>;
	return {
		ignoreArrayOrder:
			typeof v.ignoreArrayOrder === 'boolean'
				? v.ignoreArrayOrder
				: defaults.ignoreArrayOrder,
	};
}
