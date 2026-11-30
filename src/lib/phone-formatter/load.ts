/**
 * 電話番号の解析ライブラリ（awesome-phonenumber）を含むモジュールの遅延読み込み（#749）。
 * 同時に何度呼ばれても import は1回。失敗時は次の操作で再試行できるようにする。
 */
type ProcessBulkModule = typeof import('./process-bulk.ts');

let modulePromise: Promise<ProcessBulkModule> | null = null;

export function loadPhoneParser(): Promise<ProcessBulkModule> {
	modulePromise ??= import('./process-bulk.ts').catch((error: unknown) => {
		modulePromise = null;
		throw error;
	});
	return modulePromise;
}

/** 入力欄へのフォーカスなど、使いそうな時点での先読み（失敗は無視） */
export function prefetchPhoneParser(): void {
	loadPhoneParser().catch(() => {});
}
