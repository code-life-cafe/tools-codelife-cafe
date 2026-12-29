import * as yaml from 'js-yaml';
import {
	parse as parseToml,
	stringify as stringifyToml,
	TomlError,
} from 'smol-toml';
import { findJsonErrorPosition } from './json-error-position.ts';

export type Format = 'yaml' | 'json' | 'toml';
export type Indent = 2 | 4 | 0;

export interface ConvertOptions {
	indent: Indent;
	sortKeys: boolean;
	/** WebMCPで未信頼データを扱う場合の展開・出力制限。通常UIは既存挙動を維持。 */
	safeMode?: boolean;
}

export type ConvertResult =
	| { ok: true; output: string; note?: string }
	| { ok: false; error: string; row?: number; col?: number; raw?: string };

interface ParseError {
	error: string;
	row?: number;
	col?: number;
	raw?: string;
}

export const FORMAT_LABEL: Record<Format, string> = {
	yaml: 'YAML',
	json: 'JSON',
	toml: 'TOML',
};

// ---------------------------------------------------------------------------
// 共通ユーティリティ
// ---------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	// smol-toml 1.9 以降はパース結果が null プロトタイプのオブジェクトになる
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

/** オブジェクトキーを辞書順に再帰ソートする。配列要素の順序は維持する */
export function sortKeysDeep(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeysDeep);
	if (isPlainObject(value)) {
		const out: Record<string, unknown> = {};
		for (const key of Object.keys(value).sort()) {
			Object.defineProperty(out, key, {
				value: sortKeysDeep(value[key]),
				enumerable: true,
				writable: true,
				configurable: true,
			});
		}
		return out;
	}
	return value;
}

/**
 * TOML由来の日時値（TomlDate、Dateのサブクラス）をISO文字列へ変換する。
 * JSON.stringifyの暗黙のtoJSON呼び出しに頼らず、YAML出力でも一貫して文字列化するために事前に変換する。
 */
function normalizeTomlDates(value: unknown): unknown {
	if (value instanceof Date) return value.toJSON();
	if (Array.isArray(value)) return value.map(normalizeTomlDates);
	if (isPlainObject(value)) {
		const out: Record<string, unknown> = {};
		for (const [key, child] of Object.entries(value)) {
			Object.defineProperty(out, key, {
				value: normalizeTomlDates(child),
				enumerable: true,
				writable: true,
				configurable: true,
			});
		}
		return out;
	}
	return value;
}

/** null値のパスを列挙する（例: settings.apiKey, items[2].name）。ルート自体がnullなら "(ルート)" */
function findNullPaths(value: unknown, prefix = ''): string[] {
	if (value === null) return [prefix || '(ルート)'];
	if (Array.isArray(value)) {
		return value.flatMap((item, index) =>
			findNullPaths(item, `${prefix}[${index}]`),
		);
	}
	if (isPlainObject(value)) {
		return Object.entries(value).flatMap(([key, child]) =>
			findNullPaths(child, prefix ? `${prefix}.${key}` : key),
		);
	}
	return [];
}

function yamlIntTokenToBigInt(token: string): bigint | null {
	const negative = token.startsWith('-');
	const body = token.replace(/^[-+]/, '').replace(/_/g, '');
	try {
		const value = BigInt(body);
		return negative ? -value : value;
	} catch {
		return null;
	}
}

/**
 * 整数を JavaScript の数値にして書き出すと、元の桁と違う値になるかどうか。
 * 次のどちらかなら「変わる」。
 * - 数値にした時点で丸めが起きる（1234567890123456800 は 1234567890123456768 になる。
 *   JSON・YAML へは元の桁で書かれるが、TOML へは丸めたあとの桁で書かれる）
 * - 丸めは起きないが、書き出した桁が違う（2^60 の 1152921504606846976 は
 *   1152921504606847000 と書かれる）
 */
function changesWhenWrittenAsNumber(exact: bigint, value: number): boolean {
	if (Number.isSafeInteger(value)) return false;
	if (!Number.isFinite(value)) return true;
	return BigInt(value) !== exact || String(value) !== exact.toString();
}

// 既存のCOREスキーマで整数と判定されたトークンだけを検査する。
// 丸めが生じる整数は一時的にbigintで保持する。mapTagはキーを正確な文字列に変換し、
// 値として残ったbigintはシリアライズ前にパス付きエラーにする。
// マージ型だけを追加し、yes/noなどを真偽値にするYAML 1.1全体は有効にしない。
const EXACT_INTEGER_SCHEMA = yaml.CORE_SCHEMA.withTags(
	yaml.mergeTag,
	yaml.defineScalarTag(yaml.intCoreTag.tagName, {
		...yaml.intCoreTag,
		resolve(source, isExplicit, tagName) {
			const value = yaml.intCoreTag.resolve(source, isExplicit, tagName);
			if (typeof value !== 'number' || Number.isSafeInteger(value))
				return value;
			const exact = yamlIntTokenToBigInt(source);
			return exact !== null && changesWhenWrittenAsNumber(exact, value)
				? exact
				: value;
		},
	}),
);

/**
 * TOML の整数のうち、桁を変えずに数値にできるものを数値へ戻す。
 * 変わるものは bigint のまま残し、あとでパス付きのエラーにする。
 */
function settleTomlIntegers(value: unknown): unknown {
	if (typeof value === 'bigint') {
		const asNumber = Number(value);
		return changesWhenWrittenAsNumber(value, asNumber) ? value : asNumber;
	}
	if (Array.isArray(value)) return value.map(settleTomlIntegers);
	if (isPlainObject(value)) {
		const out: Record<string, unknown> = {};
		for (const [key, child] of Object.entries(value)) {
			Object.defineProperty(out, key, {
				value: settleTomlIntegers(child),
				enumerable: true,
				writable: true,
				configurable: true,
			});
		}
		return out;
	}
	return value;
}

const JSON_NUMBER = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/**
 * JSON のテキストから、数値にすると桁が変わる整数のパスを返す。
 * JSON.parse は数値を読んだ時点で丸めるため、元の桁はテキストからしか分からない。
 * JSON.parse が通ったテキストだけを渡すこと（構文の検査はしない）。
 * 小数・指数表記（1e30 など）は、もともと近似値として扱う書き方なので対象外。
 */
export function findLossyJsonIntegerPaths(text: string, limit = 5): string[] {
	// 16桁未満の整数は、数値にしても桁が変わらない。
	if (!/\d{16}/.test(text)) return [];
	const paths: string[] = [];
	type Frame = { array: true; index: number } | { array: false; key: string };
	const stack: Frame[] = [];
	// オブジェクトの中で、次に来る文字列がキーかどうか
	let expectKey = false;
	const currentPath = () => {
		let path = '';
		for (const frame of stack) {
			if (frame.array) path += `[${frame.index}]`;
			else path += path ? `.${frame.key}` : frame.key;
		}
		return path || '(ルート)';
	};
	let i = 0;
	while (i < text.length && paths.length < limit) {
		const char = text[i];
		if (char === '{') {
			stack.push({ array: false, key: '' });
			expectKey = true;
			i++;
		} else if (char === '[') {
			stack.push({ array: true, index: 0 });
			expectKey = false;
			i++;
		} else if (char === '}' || char === ']') {
			stack.pop();
			expectKey = false;
			i++;
		} else if (char === ',') {
			const top = stack[stack.length - 1];
			if (top?.array) top.index++;
			else expectKey = true;
			i++;
		} else if (char === '"') {
			// 正規表現は長い文字列でスタックがあふれることがあるため、手で閉じ引用符を探す。
			let end = i + 1;
			while (end < text.length && text[end] !== '"')
				end += text[end] === '\\' ? 2 : 1;
			if (end >= text.length) break;
			const top = stack[stack.length - 1];
			if (expectKey && top && !top.array) {
				top.key = JSON.parse(text.slice(i, end + 1)) as string;
				expectKey = false;
			}
			i = end + 1;
		} else if (char === '-' || (char >= '0' && char <= '9')) {
			JSON_NUMBER.lastIndex = i;
			const match = JSON_NUMBER.exec(text);
			if (!match) break;
			const token = match[0];
			if (
				token.length >= 16 &&
				/^-?\d+$/.test(token) &&
				changesWhenWrittenAsNumber(BigInt(token), Number(token))
			)
				paths.push(currentPath());
			i += token.length;
		} else {
			i++;
		}
	}
	return paths;
}

/**
 * 型フックで保持した、丸めが生じる整数値のパスを返す。
 * 浮動小数点の表記（1.0e+20 など）や、丸めの起きない値は対象外。
 */
export function findLossyYamlIntegerPaths(value: unknown, limit = 5): string[] {
	const paths: string[] = [];
	const seen = new Set<unknown>();
	const stack: { node: unknown; path: string }[] = [{ node: value, path: '' }];
	while (stack.length > 0 && paths.length < limit) {
		const { node, path } = stack.pop() as { node: unknown; path: string };
		if (typeof node === 'bigint') {
			paths.push(path || '(ルート)');
			continue;
		}
		if (node === null || typeof node !== 'object' || seen.has(node)) continue;
		seen.add(node);
		if (Array.isArray(node)) {
			for (let i = node.length - 1; i >= 0; i--)
				stack.push({ node: node[i], path: `${path}[${i}]` });
		} else if (isPlainObject(node)) {
			const entries = Object.entries(node);
			for (let i = entries.length - 1; i >= 0; i--) {
				const [key, child] = entries[i];
				stack.push({ node: child, path: path ? `${path}.${key}` : key });
			}
		}
	}
	return paths;
}

// ---------------------------------------------------------------------------
// エラーマッピング
// ---------------------------------------------------------------------------

function mapYamlError(err: unknown): ParseError {
	const raw = err instanceof Error ? err.message : String(err);
	if (raw.includes('expected a single document in the stream')) {
		return {
			error:
				'複数のYAMLドキュメント（--- 区切り）には対応していません。単一ドキュメントのみ入力してください。',
			raw,
		};
	}
	const mark = err instanceof yaml.YAMLException ? err.mark : undefined;
	if (raw.includes('duplicated mapping key')) {
		return {
			error:
				'同じキーが複数回定義されています。重複するキーを解消してください。',
			row: mark ? mark.line + 1 : undefined,
			col: mark ? mark.column + 1 : undefined,
			raw,
		};
	}
	return {
		error: 'YAMLの構文エラーです。',
		row: mark ? mark.line + 1 : undefined,
		col: mark ? mark.column + 1 : undefined,
		raw,
	};
}

function mapTomlError(err: unknown): ParseError {
	const raw = err instanceof Error ? err.message : String(err);
	if (err instanceof TomlError) {
		return {
			error: 'TOMLの構文エラーです。',
			row: err.line,
			col: err.column,
			raw,
		};
	}
	return { error: 'TOMLの構文エラーです。', raw };
}

function mapJsonError(text: string, err: unknown): ParseError {
	const raw = err instanceof Error ? err.message : String(err);
	// 位置は入力のテキストから求める。JSON.parse のエラー文はブラウザごとに形が違い、
	// 位置が入らないものもある（#1133）。下の2つは念のための予備。
	const found = findJsonErrorPosition(text);
	if (found) {
		return {
			error: 'JSONの構文エラーです。',
			row: found.line,
			col: found.column,
			raw,
		};
	}
	const lineColMatch = raw.match(/\(line (\d+) column (\d+)\)/);
	if (lineColMatch) {
		return {
			error: 'JSONの構文エラーです。',
			row: Number(lineColMatch[1]),
			col: Number(lineColMatch[2]),
			raw,
		};
	}
	const posMatch = raw.match(/position (\d+)/);
	if (posMatch) {
		const pos = Number(posMatch[1]);
		const before = text.slice(0, pos);
		const lastNewline = before.lastIndexOf('\n');
		return {
			error: 'JSONの構文エラーです。',
			row: before.split('\n').length,
			col: pos - lastNewline,
			raw,
		};
	}
	return { error: 'JSONの構文エラーです。', raw };
}

/** パース例外を日本語メッセージ＋行・列（取得できる場合）へ正規化する */
export function mapParseError(
	format: Format,
	err: unknown,
	text: string,
): ParseError {
	if (format === 'yaml') return mapYamlError(err);
	if (format === 'toml') return mapTomlError(err);
	return mapJsonError(text, err);
}

// ---------------------------------------------------------------------------
// パース
// ---------------------------------------------------------------------------

type ParseValueResult =
	{ ok: true; value: unknown } | ({ ok: false } & ParseError);

function parseValue(
	format: Format,
	text: string,
	safeMode = false,
): ParseValueResult {
	if (!text.trim()) {
		return { ok: false, error: `${FORMAT_LABEL[format]}を入力してください。` };
	}
	try {
		if (format === 'json') {
			return { ok: true, value: JSON.parse(text) };
		}
		if (format === 'yaml') {
			return {
				ok: true,
				value:
					yaml.load(text, {
						schema: EXACT_INTEGER_SCHEMA,
						// safeModeではエイリアス禁止、通常UIでもAlias Bombを防ぐため100個・深さ100段で制限する
						...(safeMode
							? { maxAliases: 0, maxDepth: 52 }
							: { maxAliases: 100, maxDepth: 100 }),
					}) ?? null,
			};
		}
		// 範囲を超える整数は bigint で受け取り、構文エラーにしない（あとで理由を付けて止める）。
		return {
			ok: true,
			value: settleTomlIntegers(
				normalizeTomlDates(parseToml(text, { integersAsBigInt: 'asNeeded' })),
			),
		};
	} catch (err) {
		return { ok: false, ...mapParseError(format, err, text) };
	}
}

// ---------------------------------------------------------------------------
// シリアライズ
// ---------------------------------------------------------------------------

type SerializeValueResult =
	{ ok: true; output: string; note?: string } | { ok: false; error: string };

function serializeValue(
	format: Format,
	value: unknown,
	options: ConvertOptions,
): SerializeValueResult {
	if (format === 'json') {
		let hasNonFiniteNumber = false;
		const output = JSON.stringify(
			value,
			(_key, item: unknown) => {
				if (typeof item === 'number' && !Number.isFinite(item)) {
					hasNonFiniteNumber = true;
				}
				return item;
			},
			options.indent === 0 ? undefined : options.indent,
		);
		return {
			ok: true,
			output,
			note: hasNonFiniteNumber
				? '警告: JSONでは非有限数（.inf / -.inf / .nan など）を表現できないため、nullに変換しました。'
				: undefined,
		};
	}
	if (format === 'yaml') {
		const output =
			options.indent === 0
				? yaml.dump(value, { flowLevel: 0, lineWidth: -1, noRefs: true })
				: yaml.dump(value, {
						indent: options.indent,
						lineWidth: -1,
						noRefs: true,
					});
		return { ok: true, output };
	}

	// toml
	if (Array.isArray(value)) {
		return {
			ok: false,
			error:
				'TOMLの出力にはルート要素にオブジェクト（テーブル）が必要です。配列を直接ルートに変換することはできません。',
		};
	}
	if (!isPlainObject(value)) {
		return {
			ok: false,
			error:
				'TOMLの出力にはオブジェクト（テーブル）が必要です。文字列・数値などの単一値は変換できません。',
		};
	}
	const nullPaths = findNullPaths(value);
	if (nullPaths.length > 0) {
		return {
			ok: false,
			error: `TOMLはnull値に対応していません。次のキーにnullが含まれています: ${nullPaths.join(', ')}`,
		};
	}
	const output = stringifyToml(value);
	const note =
		options.indent === 0
			? 'TOMLはコンパクト表示（1行化）に対応していないため、通常のインデント幅で出力しました。'
			: undefined;
	return { ok: true, output, note };
}

// ---------------------------------------------------------------------------
// 変換エントリポイント
// ---------------------------------------------------------------------------

/** 展開後のグラフをシリアライズ前に制限し、巨大出力や再帰・エイリアス爆弾を防ぐ。 */
function checkSafeStructure(value: unknown, safeMode = false): string | null {
	if (safeMode) {
		const stack: { value: unknown; depth: number; pathUnits: number }[] = [
			{ value, depth: 0, pathUnits: 0 },
		];
		const seen = new WeakSet<object>();
		// ルート容器は要素に含めず、配列の10000要素をそのまま受理する。
		let nodes = -1;
		let stringUnits = 0;
		let estimatedBytes = 0;
		while (stack.length) {
			const current = stack.pop();
			if (!current) break;
			if (++nodes > 10_000) return '安全上限（10000要素）を超えています。';
			if (current.depth > 50) return '安全上限（ネスト50段）を超えています。';
			estimatedBytes += 64 + current.pathUnits * 6 + (current.depth + 2) * 8;
			if (typeof current.value === 'string') {
				stringUnits += current.value.length;
				estimatedBytes += current.value.length * 6;
				// YAMLのブロック文字列は各改行にネスト分のインデントを追加する。
				for (const character of current.value) {
					if (character === '\n') estimatedBytes += (current.depth + 2) * 4;
				}
			}
			if (current.value !== null && typeof current.value === 'object') {
				if (seen.has(current.value))
					return '循環または共有参照には対応していません。';
				seen.add(current.value);
				const entries = Object.entries(current.value);
				if (nodes + stack.length + entries.length > 10_000)
					return '安全上限（10000要素）を超えています。';
				for (const [key, child] of entries) {
					stringUnits += key.length;
					stack.push({
						value: child,
						depth: current.depth + 1,
						pathUnits: current.pathUnits + key.length + 2,
					});
				}
			}
			if (estimatedBytes > 4 * 1024 * 1024)
				return '出力見積もりが安全上限（4MiB）を超えています。';
			if (stringUnits > 1_000_000)
				return '展開後の文字列が安全上限を超えています。';
		}
		return null;
	}

	// 通常UIモード: 共有参照（合法なエイリアス）は許容しつつ、循環参照およびAlias Bomb（延べノード数爆発）を防御する
	const maxNodes = 100_000;
	const maxDepth = 100;
	const maxBytes = 16 * 1024 * 1024;
	const maxStringUnits = 5_000_000;

	type StackItem = {
		value: unknown;
		depth: number;
		pathUnits: number;
		ancestors: Set<object>;
	};
	const stack: StackItem[] = [
		{ value, depth: 0, pathUnits: 0, ancestors: new Set() },
	];
	let nodes = -1;
	let stringUnits = 0;
	let estimatedBytes = 0;

	while (stack.length) {
		const current = stack.pop();
		if (!current) break;
		if (++nodes > maxNodes) return '安全上限（100,000要素）を超えています。';
		if (current.depth > maxDepth)
			return '安全上限（ネスト100段）を超えています。';
		estimatedBytes += 64 + current.pathUnits * 6 + (current.depth + 2) * 8;
		if (typeof current.value === 'string') {
			stringUnits += current.value.length;
			estimatedBytes += current.value.length * 6;
			for (const character of current.value) {
				if (character === '\n') estimatedBytes += (current.depth + 2) * 4;
			}
		}
		if (current.value !== null && typeof current.value === 'object') {
			if (current.ancestors.has(current.value)) {
				return '循環参照には対応していません。';
			}
			const nextAncestors = new Set(current.ancestors);
			nextAncestors.add(current.value);

			const entries = Object.entries(current.value);
			if (nodes + stack.length + entries.length > maxNodes)
				return '安全上限（100,000要素）を超えています。';
			for (const [key, child] of entries) {
				stringUnits += key.length;
				stack.push({
					value: child,
					depth: current.depth + 1,
					pathUnits: current.pathUnits + key.length + 2,
					ancestors: nextAncestors,
				});
			}
		}
		if (estimatedBytes > maxBytes)
			return '出力見積もりが安全上限を超えています。';
		if (stringUnits > maxStringUnits)
			return '展開後の文字列が安全上限を超えています。';
	}
	return null;
}

/**
 * from形式のテキストをto形式へ変換する。from===toの場合は整形のみ（indent/キーソート適用）。
 * parse → （keySort） → serialize の3段。例外はすべて日本語メッセージへ正規化して返す。
 */
export function convertFormats(
	from: Format,
	to: Format,
	text: string,
	options: ConvertOptions,
): ConvertResult {
	const parsed = parseValue(from, text, options.safeMode);
	if (!parsed.ok) {
		return {
			ok: false,
			error: parsed.error,
			row: parsed.row,
			col: parsed.col,
			raw: parsed.raw,
		};
	}

	const error = checkSafeStructure(parsed.value, Boolean(options.safeMode));
	if (error) return { ok: false, error };

	// YAML・TOML は bigint で残した値、JSON は元のテキストから、桁が変わる整数を探す。
	const lossy =
		from === 'json'
			? findLossyJsonIntegerPaths(text)
			: findLossyYamlIntegerPaths(parsed.value);
	if (lossy.length > 0) {
		return {
			ok: false,
			error: `JavaScriptで正確に扱える範囲（±9007199254740991）を超える整数があり、変換すると値が変わるため変換を中止しました: ${lossy.join(', ')}。値を引用符で囲んで文字列にしてください。`,
		};
	}

	try {
		const value = options.sortKeys ? sortKeysDeep(parsed.value) : parsed.value;

		const serialized = serializeValue(to, value, options);
		if (!serialized.ok) {
			return { ok: false, error: serialized.error };
		}

		if (
			options.safeMode &&
			new TextEncoder().encode(serialized.output).byteLength > 4 * 1024 * 1024
		)
			return { ok: false, error: '出力の安全上限（4MiB）を超えています。' };
		return { ok: true, output: serialized.output, note: serialized.note };
	} catch (err) {
		return {
			ok: false,
			error: `${FORMAT_LABEL[to]}への変換に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
		};
	}
}
