/**
 * JSON → TypeScript型・Zodスキーマ・JSON Schema 生成（純粋関数）。
 * サンプルJSONから値の形を推論し、3つの形式のコードを文字列として組み立てる。
 */
import { type JsonValue, parseJsonInput, RawNumber } from './json-diff.ts';

export type OutputFormat = 'typescript' | 'zod' | 'json-schema';

export const OUTPUT_FORMATS: readonly OutputFormat[] = [
	'typescript',
	'zod',
	'json-schema',
];

export const OUTPUT_FORMAT_LABELS: Record<OutputFormat, string> = {
	typescript: 'TypeScript',
	zod: 'Zod',
	'json-schema': 'JSON Schema',
};

export const DEFAULT_ROOT_NAME = 'Root';
/** ルートの型名の最大文字数 */
export const MAX_ROOT_NAME_LENGTH = 64;

/** 生成するコードの中で参照する名前。型名に使うと参照先が変わってしまう */
const RESERVED_TYPE_NAMES = new Set(['Record']);

type PrimitiveKind = 'string' | 'number' | 'boolean' | 'null';

/** 出力時の並び順 */
const PRIMITIVE_ORDER: readonly PrimitiveKind[] = [
	'string',
	'number',
	'boolean',
];

type FieldShape = { type: TypeSet; count: number };

type ObjectShape = {
	/** このオブジェクトの形にまとめたオブジェクトの数 */
	count: number;
	fields: Map<string, FieldShape>;
};

type ArrayShape = {
	/** 要素の型。どの配列も空だった場合は null */
	item: TypeSet | null;
};

/** 1つの値の位置に現れうる型の集まり */
export type TypeSet = {
	kinds: Set<PrimitiveKind>;
	object?: ObjectShape;
	array?: ArrayShape;
};

function emptyTypeSet(): TypeSet {
	return { kinds: new Set() };
}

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

/** JSONの値から型を推論する */
export function inferType(value: JsonValue): TypeSet {
	const set = emptyTypeSet();
	addValue(set, value);
	return set;
}

function addValue(set: TypeSet, value: JsonValue): void {
	if (value === null) {
		set.kinds.add('null');
	} else if (typeof value === 'string') {
		set.kinds.add('string');
	} else if (typeof value === 'number' || value instanceof RawNumber) {
		set.kinds.add('number');
	} else if (typeof value === 'boolean') {
		set.kinds.add('boolean');
	} else if (Array.isArray(value)) {
		if (!set.array) set.array = { item: null };
		for (const element of value) {
			if (!set.array.item) set.array.item = emptyTypeSet();
			addValue(set.array.item, element);
		}
	} else if (isPlainObject(value)) {
		if (!set.object) set.object = { count: 0, fields: new Map() };
		const shape = set.object;
		shape.count += 1;
		for (const key of Object.keys(value)) {
			let field = shape.fields.get(key);
			if (!field) {
				field = { type: emptyTypeSet(), count: 0 };
				shape.fields.set(key, field);
			}
			field.count += 1;
			addValue(field.type, value[key]);
		}
	}
}

function isOptional(shape: ObjectShape, field: FieldShape): boolean {
	return field.count < shape.count;
}

/* ---------- 名前 ---------- */

const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$‌‍]*$/u;

/** 型名として使える文字（英数字・_・$ と各国の文字）だけを残す */
function identifierChars(text: string): string {
	return Array.from(text)
		.filter((ch) => /[\p{ID_Continue}$]/u.test(ch))
		.join('');
}

/** キー名から PascalCase の型名を作る */
export function toTypeName(key: string): string {
	const words = key
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.split(/[^\p{L}\p{N}_$]+|_+/u)
		.filter((word) => word !== '');
	let name = words
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join('');
	name = identifierChars(name);
	if (name === '') return 'Type';
	if (!/^[\p{ID_Start}$_]/u.test(name)) name = `T${name}`;
	return name;
}

/** 配列のキー名から要素の型名を作る（users → User、items → Item、それ以外は ○○Item） */
export function toItemTypeName(baseName: string): string {
	if (
		/[^aeiou]ies$/i.test(baseName) &&
		baseName.length > 4 &&
		!/(ser|spec)ies$/i.test(baseName)
	) {
		return `${baseName.slice(0, -3)}y`;
	}
	if (/ies$/i.test(baseName)) return `${baseName}Item`;
	if (/[^su]s$/.test(baseName) && !/(ss|us|is)$/i.test(baseName)) {
		return baseName.slice(0, -1);
	}
	return `${baseName}Item`;
}

/** ルートの型名を整える（キー名と同じ規則で PascalCase にする）。使えない場合は Root */
export function sanitizeRootName(value: string): string {
	const trimmed = value.trim().slice(0, MAX_ROOT_NAME_LENGTH);
	if (identifierChars(trimmed) === '') return DEFAULT_ROOT_NAME;
	const name = toTypeName(trimmed);
	return RESERVED_TYPE_NAMES.has(name) ? `${name}Type` : name;
}

/** オブジェクトのキーをプロパティ名として書く（識別子でなければ引用符で囲む） */
function propertyKey(key: string): string {
	return IDENTIFIER.test(key) ? key : JSON.stringify(key);
}

/** Zod のオブジェクトリテラル用。`__proto__` は計算プロパティ名にしないと prototype の指定になる */
function objectLiteralKey(key: string): string {
	if (key === '__proto__') return `[${JSON.stringify(key)}]`;
	return propertyKey(key);
}

/* ---------- 名前付きの型（TypeScript / Zod） ---------- */

type NamedObject = { name: string; shape: ObjectShape };

/**
 * 入れ子のオブジェクトに名前を付ける。名前は前から順に決め、重複したら 2, 3… を付ける。
 * 戻り値は ObjectShape → 名前 の対応と、名前を付けた順の一覧。
 */
function nameObjects(
	root: TypeSet,
	rootName: string,
): { names: Map<ObjectShape, string>; order: NamedObject[] } {
	const names = new Map<ObjectShape, string>();
	const order: NamedObject[] = [];
	const used = new Set<string>();

	const reserve = (name: string): void => {
		used.add(name);
		used.add(schemaConstName(name));
	};
	const isUsed = (name: string): boolean =>
		used.has(name) ||
		used.has(schemaConstName(name)) ||
		RESERVED_TYPE_NAMES.has(name);
	// 基本名ごとに次に試す番号を覚えておき、同名の型が大量にあっても番号探しを線形に保つ
	const nextSuffix = new Map<string, number>();
	const unique = (base: string): string => {
		if (!isUsed(base)) {
			reserve(base);
			return base;
		}
		let n = nextSuffix.get(base) ?? 2;
		while (isUsed(`${base}${n}`)) n += 1;
		const name = `${base}${n}`;
		reserve(name);
		nextSuffix.set(base, n + 1);
		return name;
	};

	// ルートの型名は、ルートがオブジェクトでなくても型エイリアスで使うので最初に確保する
	reserve(rootName);

	const visit = (set: TypeSet, base: string, isRoot = false): void => {
		if (set.object && set.object.fields.size > 0) {
			const name = isRoot ? rootName : unique(base);
			names.set(set.object, name);
			order.push({ name, shape: set.object });
			for (const [key, field] of set.object.fields) {
				visit(field.type, toTypeName(key));
			}
		}
		if (set.array?.item) {
			visit(set.array.item, toItemTypeName(base));
		}
	};

	visit(root, rootName, true);
	return { names, order };
}

/* ---------- TypeScript ---------- */

/** TypeScript の型。union はユニオン型（配列の要素にするとき括弧が要る）かどうか */
function tsTypeParts(
	set: TypeSet,
	names: Map<ObjectShape, string>,
): { text: string; union: boolean } {
	const members: string[] = [];
	for (const kind of PRIMITIVE_ORDER) {
		if (set.kinds.has(kind)) members.push(kind);
	}
	if (set.object) {
		members.push(names.get(set.object) ?? 'Record<string, unknown>');
	}
	if (set.array) {
		const item = set.array.item
			? tsTypeParts(set.array.item, names)
			: { text: 'unknown', union: false };
		members.push(item.union ? `(${item.text})[]` : `${item.text}[]`);
	}
	if (set.kinds.has('null')) members.push('null');
	if (members.length === 0) return { text: 'unknown', union: false };
	return { text: members.join(' | '), union: members.length > 1 };
}

function tsType(set: TypeSet, names: Map<ObjectShape, string>): string {
	return tsTypeParts(set, names).text;
}

function generateTypeScript(root: TypeSet, rootName: string): string {
	const { names, order } = nameObjects(root, rootName);
	const blocks: string[] = [];
	if (!(root.object && names.get(root.object) === rootName)) {
		blocks.push(`export type ${rootName} = ${tsType(root, names)};`);
	}
	for (const { name, shape } of order) {
		const lines = [`export interface ${name} {`];
		for (const [key, field] of shape.fields) {
			const optional = isOptional(shape, field) ? '?' : '';
			lines.push(
				`  ${propertyKey(key)}${optional}: ${tsType(field.type, names)};`,
			);
		}
		lines.push('}');
		blocks.push(lines.join('\n'));
	}
	return `${blocks.join('\n\n')}\n`;
}

/* ---------- Zod ---------- */

function schemaConstName(typeName: string): string {
	return `${typeName.charAt(0).toLowerCase()}${typeName.slice(1)}Schema`;
}

function zodType(set: TypeSet, names: Map<ObjectShape, string>): string {
	const members: string[] = [];
	for (const kind of PRIMITIVE_ORDER) {
		if (set.kinds.has(kind)) members.push(`z.${kind}()`);
	}
	if (set.object) {
		const name = names.get(set.object);
		members.push(
			name ? schemaConstName(name) : 'z.record(z.string(), z.unknown())',
		);
	}
	if (set.array) {
		const item = set.array.item
			? zodType(set.array.item, names)
			: 'z.unknown()';
		members.push(`z.array(${item})`);
	}
	const nullable = set.kinds.has('null');
	if (members.length === 0) return nullable ? 'z.null()' : 'z.unknown()';
	const base =
		members.length === 1 ? members[0] : `z.union([${members.join(', ')}])`;
	return nullable ? `${base}.nullable()` : base;
}

function generateZod(root: TypeSet, rootName: string): string {
	const { names, order } = nameObjects(root, rootName);
	const blocks: string[] = ["import { z } from 'zod';"];
	// 子のスキーマを先に定義する（const は宣言より前で参照できないため）
	for (const { name, shape } of [...order].reverse()) {
		const lines = [`export const ${schemaConstName(name)} = z.object({`];
		for (const [key, field] of shape.fields) {
			const optional = isOptional(shape, field) ? '.optional()' : '';
			lines.push(
				`  ${objectLiteralKey(key)}: ${zodType(field.type, names)}${optional},`,
			);
		}
		lines.push('});');
		blocks.push(lines.join('\n'));
	}
	const rootConst = schemaConstName(rootName);
	if (!(root.object && names.get(root.object) === rootName)) {
		blocks.push(`export const ${rootConst} = ${zodType(root, names)};`);
	}
	blocks.push(
		order
			.map(
				({ name }) =>
					`export type ${name} = z.infer<typeof ${schemaConstName(name)}>;`,
			)
			.concat(
				root.object && names.get(root.object) === rootName
					? []
					: [`export type ${rootName} = z.infer<typeof ${rootConst}>;`],
			)
			.join('\n'),
	);
	return `${blocks.join('\n\n')}\n`;
}

/* ---------- JSON Schema ---------- */

type JsonSchema = { [key: string]: unknown };

/** `__proto__` などのキーも通常のプロパティとして持てるオブジェクトを作る */
function createRecord(): JsonSchema {
	return Object.create(null) as JsonSchema;
}

function setProperty(target: JsonSchema, key: string, value: unknown): void {
	Object.defineProperty(target, key, {
		value,
		enumerable: true,
		writable: true,
		configurable: true,
	});
}

function objectSchema(shape: ObjectShape): JsonSchema {
	const schema: JsonSchema = { type: 'object' };
	if (shape.fields.size === 0) return schema;
	const properties = createRecord();
	const required: string[] = [];
	for (const [key, field] of shape.fields) {
		setProperty(properties, key, typeSetSchema(field.type));
		if (!isOptional(shape, field)) required.push(key);
	}
	schema.properties = properties;
	if (required.length > 0) schema.required = required;
	return schema;
}

function typeSetSchema(set: TypeSet): JsonSchema {
	const primitives: string[] = [];
	for (const kind of PRIMITIVE_ORDER) {
		if (set.kinds.has(kind)) primitives.push(kind);
	}
	const complex: JsonSchema[] = [];
	if (set.object) complex.push(objectSchema(set.object));
	if (set.array) {
		const schema: JsonSchema = { type: 'array' };
		if (set.array.item) schema.items = typeSetSchema(set.array.item);
		complex.push(schema);
	}
	if (set.kinds.has('null')) primitives.push('null');

	if (complex.length === 0) {
		if (primitives.length === 0) return {};
		return { type: primitives.length === 1 ? primitives[0] : primitives };
	}
	if (complex.length === 1 && primitives.length === 0) return complex[0];
	return {
		anyOf: [...primitives.map((type) => ({ type })), ...complex],
	};
}

function generateJsonSchema(root: TypeSet, rootName: string): string {
	const schema: JsonSchema = {
		$schema: 'https://json-schema.org/draft/2020-12/schema',
		title: rootName,
		...typeSetSchema(root),
	};
	return `${JSON.stringify(schema, null, 2)}\n`;
}

/* ---------- まとめ ---------- */

/** 推論した型から、指定した形式のコードを作る */
export function generateCode(
	root: TypeSet,
	format: OutputFormat,
	rootName: string = DEFAULT_ROOT_NAME,
): string {
	const name = sanitizeRootName(rootName);
	switch (format) {
		case 'typescript':
			return generateTypeScript(root, name);
		case 'zod':
			return generateZod(root, name);
		case 'json-schema':
			return generateJsonSchema(root, name);
	}
}

export type JsonToTypesResult =
	| { status: 'empty' }
	| { status: 'error'; error: string }
	| { status: 'ok'; code: string };

/** JSON文字列から、指定した形式のコードを作る */
export function convertJsonToTypes(
	text: string,
	format: OutputFormat,
	rootName: string = DEFAULT_ROOT_NAME,
): JsonToTypesResult {
	if (text.trim() === '') return { status: 'empty' };
	const parsed = parseJsonInput(text);
	if (!parsed.ok) return { status: 'error', error: parsed.error };
	return {
		status: 'ok',
		code: generateCode(inferType(parsed.value), format, rootName),
	};
}

export type JsonToTypesSettings = {
	format: OutputFormat;
	rootName: string;
};

export const DEFAULT_JSON_TO_TYPES_SETTINGS: JsonToTypesSettings = {
	format: 'typescript',
	rootName: DEFAULT_ROOT_NAME,
};

/** useToolSettings 用の検証 */
export function sanitizeJsonToTypesSettings(
	value: unknown,
	defaults: JsonToTypesSettings,
): JsonToTypesSettings {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		return { ...defaults };
	}
	const v = value as Record<string, unknown>;
	return {
		format:
			typeof v.format === 'string' &&
			(OUTPUT_FORMATS as readonly string[]).includes(v.format)
				? (v.format as OutputFormat)
				: defaults.format,
		rootName:
			typeof v.rootName === 'string' &&
			v.rootName.length <= MAX_ROOT_NAME_LENGTH
				? v.rootName
				: defaults.rootName,
	};
}
