/**
 * 電話番号の解析ライブラリ（awesome-phonenumber）を含むモジュールの遅延読み込み（#749）。
 * 同時に何度呼ばれても import は1回。失敗時は次の操作で再試行できるようにする。
 */
type ProcessBulkModule = typeof import('./process-bulk.ts');

let modulePromise: Promise<ProcessBulkModule> | null = null;
let loadedModule: ProcessBulkModule | null = null;

/** 読み込み失敗時に画面へ出す文言（ブラウザ由来の英語メッセージは出さない） */
export const PHONE_PARSER_LOAD_ERROR =
	'変換機能を読み込めませんでした。通信状態を確認して、もう一度お試しください。';

/** 読み込み済みか（読み込み中の表示を出すかの判定に使う） */
export function isPhoneParserLoaded(): boolean {
	return loadedModule != null;
}

export function loadPhoneParser(): Promise<ProcessBulkModule> {
	modulePromise ??= import('./process-bulk.ts').then(
		(module) => {
			loadedModule = module;
			return module;
		},
		(error: unknown) => {
			modulePromise = null;
			throw error;
		},
	);
	return modulePromise;
}

/** 入力欄へのフォーカスなど、使いそうな時点での先読み（失敗は無視） */
export function prefetchPhoneParser(): void {
	loadPhoneParser().catch(() => {});
}
