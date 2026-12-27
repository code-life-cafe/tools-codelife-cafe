// qr-reader.ts — QRコード読み取りツールの純粋ロジック
// デコード自体は Web Worker（zxing-wasm/reader）に隔離し、ここでは
// フォーマット判定・重複検出・永続化（localStorage）・CSV出力のみを担う。
// UI（React）からは Worker の詳細を隠蔽する。

import type {
	WorkerErrorMessage,
	WorkerRequest,
	WorkerResultMessage,
} from '@/workers/qr-reader.worker';
import { downloadBlob } from '../download.ts';
import { onWorkerFailure, WORKER_FAILURE_MESSAGE } from '../worker-failure.ts';

// --- 型定義 ---

export type DecodedSymbol = {
	text: string;
};

export type ScanFormat = 'url' | 'vcard' | 'wifi' | 'text' | 'other';

export type ScanSource = 'camera' | { image: string };

export type ScanResult = {
	id: string;
	rawValue: string;
	format: ScanFormat;
	source: ScanSource;
	scannedAt: string;
	duplicate: boolean;
};

// --- フォーマット判定 ---

/**
 * 制御文字（タブ・改行を除く）や印字不能バイトを高い割合で含む場合は
 * バイナリとみなし 'other' を返す。
 */
function looksBinary(value: string): boolean {
	if (value.length === 0) return false;
	let controlCount = 0;
	for (const ch of value) {
		const code = ch.codePointAt(0) ?? 0;
		const isPrintable =
			code === 0x09 ||
			code === 0x0a ||
			code === 0x0d ||
			(code >= 0x20 && code !== 0x7f);
		if (!isPrintable) controlCount++;
	}
	return controlCount / value.length > 0.1;
}

/**
 * QRコードの生データからコンテンツ種別を判定する。
 * プレフィックス比較は大文字小文字を区別しない。
 */
export function detectFormat(rawValue: string): ScanFormat {
	const trimmed = rawValue;
	const upper = trimmed.toUpperCase();

	if (upper.startsWith('WIFI:')) return 'wifi';
	if (upper.startsWith('BEGIN:VCARD')) return 'vcard';
	if (
		trimmed.toLowerCase().startsWith('http://') ||
		trimmed.toLowerCase().startsWith('https://')
	) {
		return 'url';
	}

	if (looksBinary(trimmed)) return 'other';

	return 'text';
}

/**
 * "開く" ボタンを表示してよいか判定する。
 * format が url かつ プロトコルが http/https の場合のみ true。
 * javascript: / data: / file: 等の危険なスキームは常に false。
 */
export function isOpenableUrl(rawValue: string): boolean {
	if (detectFormat(rawValue) !== 'url') return false;
	try {
		const url = new URL(rawValue);
		return url.protocol === 'http:' || url.protocol === 'https:';
	} catch {
		return false;
	}
}

// --- 結果リスト操作 ---

export function addResult(
	existing: ScanResult[],
	rawValue: string,
	source: ScanSource,
): ScanResult[] {
	const duplicate = existing.some((r) => r.rawValue === rawValue);
	const result: ScanResult = {
		id: crypto.randomUUID(),
		rawValue,
		format: detectFormat(rawValue),
		source,
		scannedAt: new Date().toISOString(),
		duplicate,
	};
	return [result, ...existing];
}

// --- 永続化（localStorage） ---
//
// 注意（AGENTS.mdの例外・意図的な設計判断）:
// AGENTS.mdの原則は「localStorage/URLに保存してよいのは設定値だけ。入力本文・
// ファイル内容・画像データ・個人情報を保存してはいけない」だが、本ツールの
// 自動保存機能（qr-reader:results）はスキャン結果（Wi-Fiパスワード・vCard等の
// 個人情報を含みうるrawValue）を保存する、この原則に対する唯一かつ明示的な
// 例外である。これはNotion設計書のUC-1（受付・イベント業務での「うっかり
// リロード」によるデータ消失防止）を満たすための必須要件であり、以下の緩和策を
// 実装した上でユーザーが明示的にオプトインする場合のみ有効化される:
//   - 既定でOFF（ONにしない限り一切書き込まない）
//   - 初回ON時に「Wi-Fiパスワード等が端末内に平文保存される」同意ダイアログを表示
//   - ON→OFF切替時は確認の上で保存データを即座に削除
//   - 復元時も自動上書き/自動破棄はせず必ずユーザー確認を挟む
// 詳細はAutosaveToggleコンポーネントとNotion設計書を参照。
const STORAGE_KEY = 'qr-reader:results';
const AUTOSAVE_KEY = 'qr-reader:autosave';
const STORAGE_VERSION = 1;

type StoredEnvelope = {
	version: number;
	savedAt: string;
	results: ScanResult[];
};

function isScanResult(value: unknown): value is ScanResult {
	if (!value || typeof value !== 'object') return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v.id === 'string' &&
		typeof v.rawValue === 'string' &&
		typeof v.format === 'string' &&
		typeof v.scannedAt === 'string' &&
		typeof v.duplicate === 'boolean' &&
		(v.source === 'camera' ||
			(typeof v.source === 'object' &&
				v.source !== null &&
				typeof (v.source as { image?: unknown }).image === 'string'))
	);
}

function isValidEnvelope(value: unknown): value is StoredEnvelope {
	if (!value || typeof value !== 'object') return false;
	const v = value as Record<string, unknown>;
	if (v.version !== STORAGE_VERSION) return false;
	if (typeof v.savedAt !== 'string') return false;
	if (!Array.isArray(v.results)) return false;
	return v.results.every(isScanResult);
}

/**
 * 結果一覧を versioned envelope 形式で localStorage に保存する。
 * 呼び出し側（UI）が autosave 設定を確認してから呼ぶこと。
 */
export function saveResults(results: ScanResult[]): void {
	const envelope: StoredEnvelope = {
		version: STORAGE_VERSION,
		savedAt: new Date().toISOString(),
		results,
	};
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope));
	} catch {
		// 容量超過・プライベートモード等は無視（自動保存は best-effort）
	}
}

/**
 * localStorage から結果一覧を読み込む。
 * バージョン不一致や壊れたデータの場合は null を返し、自動復元しない。
 */
export function loadResults(): ScanResult[] | null {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		if (!isValidEnvelope(parsed)) return null;
		return parsed.results;
	} catch {
		return null;
	}
}

export function clearResults(): void {
	try {
		localStorage.removeItem(STORAGE_KEY);
	} catch {
		// ignore
	}
}

export function saveAutosaveSetting(enabled: boolean): void {
	try {
		localStorage.setItem(AUTOSAVE_KEY, enabled ? '1' : '0');
	} catch {
		// ignore
	}
}

export function loadAutosaveSetting(): boolean {
	try {
		return localStorage.getItem(AUTOSAVE_KEY) === '1';
	} catch {
		return false;
	}
}

// --- スキャン成功フィードバック（ビープ音・振動） ---
//
// 完全クライアントサイドの通知API（Web Audio API / Vibration API）のみを使い、
// 新規npm依存は追加しない。失敗してもスキャン機能自体は止めず、静かに無視する。
const BEEP_KEY = 'qr-reader:beep';

export function saveBeepSetting(enabled: boolean): void {
	try {
		localStorage.setItem(BEEP_KEY, enabled ? '1' : '0');
	} catch {
		// ignore
	}
}

export function loadBeepSetting(): boolean {
	try {
		return localStorage.getItem(BEEP_KEY) === '1';
	} catch {
		return false;
	}
}

let audioContext: AudioContext | null = null;

/**
 * ビープ音再生用の AudioContext を明示的なユーザー操作（トグルON等）の
 * タイミングで初期化・resumeする。自動再生ポリシー対策。
 */
export function initBeepAudioContext(): void {
	try {
		if (!audioContext) {
			audioContext = new AudioContext();
		}
		if (audioContext.state === 'suspended') {
			void audioContext.resume();
		}
	} catch {
		// AudioContext 非対応環境等は無視
	}
}

/**
 * 短いビープ音を OscillatorNode で生成して再生する。音声ファイルは使用しない。
 * 再生失敗時（AudioContext未初期化・自動再生制限等）はスキャン機能を止めず無視する。
 */
export function playBeep(): void {
	try {
		if (!audioContext) {
			audioContext = new AudioContext();
		}
		if (audioContext.state === 'suspended') {
			void audioContext.resume();
		}
		const oscillator = audioContext.createOscillator();
		const gain = audioContext.createGain();
		oscillator.type = 'sine';
		oscillator.frequency.value = 880;
		gain.gain.setValueAtTime(0.15, audioContext.currentTime);
		gain.gain.exponentialRampToValueAtTime(
			0.001,
			audioContext.currentTime + 0.12,
		);
		oscillator.connect(gain);
		gain.connect(audioContext.destination);
		oscillator.start();
		oscillator.stop(audioContext.currentTime + 0.12);
	} catch {
		// ignore
	}
}

/**
 * 対応端末のみ短時間振動する。iOS Safari等 navigator.vibrate 非対応環境では
 * 機能検出により何もしない（エラーにしない）。
 */
export function vibrateDevice(): void {
	try {
		if (typeof navigator.vibrate === 'function') {
			navigator.vibrate(50);
		}
	} catch {
		// ignore
	}
}

// --- CSV出力 ---

const FORMAT_LABEL: Record<ScanFormat, string> = {
	url: 'URL',
	vcard: '連絡先(vCard)',
	wifi: 'Wi-Fi',
	text: 'テキスト',
	other: 'その他',
};

/**
 * CSVインジェクション対策: セルの先頭が = + - @ タブ CR LF、または
 * 全角の ＝ ＋ － ＠ の場合は先頭に ' を付与して数式評価を無効化する。
 */
function neutralizeFormulaInjection(value: string): string {
	if (/^[=+\-@\t\r\n＝＋－＠]/.test(value)) {
		return `'${value}`;
	}
	return value;
}

function escapeCsvCell(value: string): string {
	const neutralized = neutralizeFormulaInjection(value);
	if (/[",\n\r]/.test(neutralized)) {
		return `"${neutralized.replace(/"/g, '""')}"`;
	}
	return neutralized;
}

function formatSourceLabel(source: ScanSource): string {
	if (source === 'camera') return 'カメラ';
	return `画像: ${source.image}`;
}

/**
 * 結果一覧から CSV Blob（UTF-8 BOM付き）を生成する。
 * 列: No, 日時, 値, 形式, 取得元, 重複
 */
export function buildCsv(results: ScanResult[]): Blob {
	const header = ['No', '日時', '値', '形式', '取得元', '重複'];
	const rows = results.map((r, index) => [
		String(index + 1),
		r.scannedAt,
		r.rawValue,
		FORMAT_LABEL[r.format],
		formatSourceLabel(r.source),
		r.duplicate ? '重複' : '',
	]);

	const lines = [header, ...rows].map((row) =>
		row.map(escapeCsvCell).join(','),
	);
	const csvBody = lines.join('\r\n');
	const bom = '﻿';

	return new Blob([bom + csvBody], { type: 'text/csv;charset=utf-8' });
}

function formatTimestampForFileName(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

/**
 * CSV Blob をダウンロードする。既定ファイル名: qr-scan-results_{yyyyMMdd_HHmm}.csv
 */
export function downloadCsv(blob: Blob, fileName?: string): void {
	const name =
		fileName ?? `qr-scan-results_${formatTimestampForFileName(new Date())}.csv`;
	downloadBlob(blob, name);
}

// --- カメラ連続フレームの重複検出（tool_run 計測の単位を「1回の有効読み取り」に固定する） ---
//
// 背景（本番回帰）: カメラのデコードループは 200ms 間隔で毎フレームWorkerへ
// 問い合わせるため、同一QRを数秒〜数十秒カメラに映し続けるだけで大量の
// tool_run が発火していた（3 visitsで587件）。従来の重複排除は「最初に検出した
// 時刻から一定時間以内は無視する」という時間窓方式で、時間窓を過ぎると同一QRを
// 映したままでも再度発火していた。
//
// 同じ値は低速な処理や一時的なデコード失敗でも保持する。正常な空フレームが
// SCAN_REDETECTION_GAP_MS 継続したときだけ視野外と判定して、同じ値の再提示を許可する。

/** 正常な空フレームで視野外を確認する時間(ms) */
export const SCAN_REDETECTION_GAP_MS = 2000;

export type ScanContinuityState = {
	value: string;
	lastSeenAt: number;
	absenceStartedAt?: number;
} | null;

export type ScanDetectionEvaluation = {
	/** true の場合のみ tool_run を計測し、UIフィードバック（トースト等）を発火させる */
	isNewScan: boolean;
	nextState: ScanContinuityState;
};

/**
 * カメラのデコードループが返した値を「新規スキャン」として計測すべきか判定する。
 * DOM/タイマーに依存しない純粋関数のため、呼び出し側（連続フレームのシミュレーション）
 * を node:test で直接検証できる。
 */
export function evaluateCameraDetection(
	state: ScanContinuityState,
	value: string | null | undefined,
	now: number,
): ScanDetectionEvaluation {
	// undefined はWorkerエラー。視野外の証拠として数えず、空フレームの連続も切る。
	if (value === undefined) {
		return {
			isNewScan: false,
			nextState: state && { value: state.value, lastSeenAt: state.lastSeenAt },
		};
	}
	if (value === null) {
		if (!state) return { isNewScan: false, nextState: null };
		const absenceStartedAt = state.absenceStartedAt ?? now;
		return {
			isNewScan: false,
			nextState:
				now - absenceStartedAt >= SCAN_REDETECTION_GAP_MS
					? null
					: { ...state, absenceStartedAt },
		};
	}
	const isContinuation = state !== null && state.value === value;

	return {
		isNewScan: !isContinuation,
		nextState: { value, lastSeenAt: now },
	};
}

// --- Worker ラッパー ---

export type { DecodedSymbol as DecodeSymbolResult };

/** Worker の読み込みや、中の読み取り部品の準備に失敗したなど、Worker 自体が使えないときのエラー */
export class QrWorkerFailureError extends Error {
	constructor() {
		super(WORKER_FAILURE_MESSAGE);
		this.name = 'QrWorkerFailureError';
	}
}

/**
 * カメラの読み取りを止めるまでの、Worker の失敗が続いた回数。
 * 一時的な失敗なら、次のフレームで作り直した Worker が動くので、1回では止めない。
 */
const MAX_CONSECUTIVE_WORKER_FAILURES = 3;

/**
 * フレームの読み取り結果から、Worker の失敗が続いた回数を数え直す。
 * 画像側のエラー（Worker からの応答）は、Worker が動いている証拠なので 0 に戻す。
 * @param error 読み取りに成功したときは undefined
 */
export function countWorkerFailures(count: number, error?: unknown): number {
	return error instanceof QrWorkerFailureError ? count + 1 : 0;
}

/** Worker の失敗が続き、作り直しても使える見込みがないか */
export function shouldGiveUpWorker(count: number): boolean {
	return count >= MAX_CONSECUTIVE_WORKER_FAILURES;
}

type PendingCall = {
	kind: 'frame' | 'image';
	fail: (error: Error) => void;
};

let worker: Worker | null = null;

/** いまの Worker の応答を待っている呼び出し */
const pendingCalls = new Map<string, PendingCall>();

function failPendingCalls(error: Error): void {
	for (const call of [...pendingCalls.values()]) call.fail(error);
}

function getWorker(): Worker {
	if (!worker) {
		const created = new Worker(
			new URL('../../workers/qr-reader.worker.ts', import.meta.url),
			{ type: 'module' },
		);
		onWorkerFailure(created, () => discardFailedWorker(created));
		worker = created;
	}
	return worker;
}

/** 失敗した Worker は再利用せず、次回の呼び出しで作り直す。待っている呼び出しはエラーで終える */
function discardFailedWorker(failed: Worker): void {
	failed.terminate();
	// 終了済みの Worker の失敗で、作り直した Worker の呼び出しを巻き込まない
	if (worker !== failed) return;
	worker = null;
	failPendingCalls(new QrWorkerFailureError());
}

/** Worker を終了する。応答を待っている呼び出しは、待ち続けないようエラーで終える */
export function terminateWorker(): void {
	if (worker) {
		worker.terminate();
		worker = null;
	}
	failPendingCalls(new Error('読み取りを中止しました'));
}

/**
 * 画像の読み取り中でなければ Worker を終了する（カメラを止めるときに使う）。
 * 読み取り中に終了すると、残りの画像が読み取れなくなる。
 */
export function terminateWorkerUnlessReadingImage(): void {
	const readingImage = [...pendingCalls.values()].some(
		(call) => call.kind === 'image',
	);
	if (!readingImage) terminateWorker();
}

/** Worker へ1件送り、同じ id の応答・Worker の失敗・Worker の終了のどれかで終わる */
function callWorker(
	kind: PendingCall['kind'],
	createRequest: (id: string) => WorkerRequest,
): Promise<DecodedSymbol[]> {
	return new Promise((resolve, reject) => {
		const w = getWorker();
		const id = crypto.randomUUID();

		const cleanup = () => {
			w.removeEventListener('message', handler);
			pendingCalls.delete(id);
		};
		const fail = (error: Error) => {
			cleanup();
			reject(error);
		};
		const handler = (
			e: MessageEvent<WorkerResultMessage | WorkerErrorMessage>,
		) => {
			const msg = e.data;
			if (msg.id !== id) return;
			if (msg.type === 'result') {
				cleanup();
				resolve(msg.symbols);
			} else if (msg.moduleFailed) {
				// 読み取り部品の準備に失敗した Worker は、何度読んでも失敗する。
				// Worker を読み込めないときと同じに扱い、次の呼び出しで作り直す（#1048）
				discardFailedWorker(w);
				// 作り直しが済んだあとに届いた古い Worker の応答でも、この呼び出しは終える
				if (pendingCalls.has(id)) fail(new QrWorkerFailureError());
			} else {
				fail(new Error(msg.message));
			}
		};

		pendingCalls.set(id, { kind, fail });
		w.addEventListener('message', handler);
		try {
			w.postMessage(createRequest(id));
		} catch (error) {
			fail(error instanceof Error ? error : new Error(String(error)));
		}
	});
}

/**
 * カメラフレーム（ImageData）を Worker に送信してQRコードをデコードする。
 * 呼び出し側で「同時に1件まで」のバックプレッシャー制御を行うこと。
 */
export function decodeFrame(
	imageData: ImageData,
	maxSymbols = 64,
): Promise<DecodedSymbol[]> {
	return callWorker('frame', (id) => ({
		type: 'decodeFrame',
		id,
		imageData,
		maxSymbols,
	}));
}

/**
 * 画像ファイル（Blob）を Worker に送信してQRコードをデコードする。
 */
export function decodeImageFile(
	fileName: string,
	blob: Blob,
	maxSymbols = 64,
): Promise<DecodedSymbol[]> {
	return callWorker('image', (id) => ({
		type: 'decodeImageFile',
		id,
		fileName,
		blob,
		maxSymbols,
	}));
}
