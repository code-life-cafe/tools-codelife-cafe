/**
 * あとから読み込む部品（動的 import・Worker）の読み込み失敗の扱い（#1100）。
 *
 * ページを開いたまま公開（デプロイ）をまたぐと、古いファイル名の部品が配信元から消えて
 * 404 になることがある。通信のせいではなく、入力し直しても直らないので、
 * 再読み込みを案内する。入力中の内容が消えるため、自動では再読み込みしない。
 */

/** 部品を読み込めなかったとき（オンライン）に、ツールの画面へ出す文言 */
export const ASSET_STALE_MESSAGE =
	'機能を読み込めませんでした。サイトが更新された可能性があります。もう一度試しても直らないときは、入力中の内容を控えてから、ページを再読み込みしてください。';

/** オフラインで部品を読み込めなかったときに、ツールの画面へ出す文言 */
export const ASSET_OFFLINE_MESSAGE =
	'機能を読み込めませんでした。オフラインのようです。通信状態を確認して、もう一度お試しください。';

const NOTICE_ID = 'asset-load-notice';

// ブラウザごとの、動的 import の失敗の文言（Chromium / Firefox / Safari）と、Vite の CSS の先読み
const ASSET_LOAD_ERROR_PATTERN =
	/Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

/** 動的 import の読み込み失敗（部品のファイルを取得できなかった）かどうか */
export function isAssetLoadError(error: unknown): boolean {
	return error instanceof Error && ASSET_LOAD_ERROR_PATTERN.test(error.message);
}

/**
 * Worker の error イベントが、スクリプトの読み込み失敗によるものかどうか。
 * 読み込めなかったときは message のない Event、実行中の例外は message のある ErrorEvent になる。
 */
export function isWorkerLoadError(event: Event): boolean {
	const message = (event as Partial<ErrorEvent>).message;
	return typeof message !== 'string' || message === '';
}

function isOffline(): boolean {
	return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** 読み込み失敗の文言を返す（表示はしない） */
export function assetLoadErrorMessage(): string {
	return isOffline() ? ASSET_OFFLINE_MESSAGE : ASSET_STALE_MESSAGE;
}

function button(label: string, className: string): HTMLButtonElement {
	const element = document.createElement('button');
	element.type = 'button';
	element.textContent = label;
	element.className = `inline-flex h-9 items-center justify-center rounded-md px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 ${className}`;
	return element;
}

/**
 * 画面の下に案内を出す。オンラインなら再読み込みを、オフラインなら通信状態の確認を案内する。
 * 同じ案内がすでに出ていれば何もせず、状態が変わっていれば置き換える。
 * React の外（ヘッダーの検索の待ち受けなど）からも呼べるよう、DOM を直接組み立てる。
 */
export function showAssetLoadNotice(): void {
	if (typeof document === 'undefined') return;
	const offline = isOffline();
	const kind = offline ? 'offline' : 'stale';
	const existing = document.getElementById(NOTICE_ID);
	// 同じ案内が出ている間は作り直さない（入力のたびに読み上げが繰り返されないようにする）
	if (existing?.dataset.kind === kind) return;
	existing?.remove();

	const notice = document.createElement('div');
	notice.id = NOTICE_ID;
	notice.dataset.kind = kind;
	notice.setAttribute('role', 'alert');
	// Radix のダイアログを開いている間は body が pointer-events: none になるので、明示して押せるようにする
	notice.style.pointerEvents = 'auto';
	notice.className =
		'fixed inset-x-3 bottom-3 z-[100] mx-auto max-w-xl rounded-lg border border-border bg-card p-4 text-sm text-card-foreground shadow-lg';

	const title = document.createElement('p');
	title.className = 'font-medium';
	title.textContent = '必要なファイルを読み込めませんでした';

	const body = document.createElement('p');
	body.className = 'mt-1 text-muted-foreground';
	body.textContent = offline
		? 'オフラインのようです。通信状態を確認して、もう一度お試しください。'
		: 'サイトが更新された可能性があります。ページを再読み込みすると使えます。入力中の内容は消えるので、必要なものは先にコピーしてください。';

	const actions = document.createElement('div');
	actions.className = 'mt-3 flex flex-wrap justify-end gap-2';

	const close = button(
		'閉じる',
		'border border-border bg-background hover:bg-muted',
	);
	close.addEventListener('click', () => notice.remove());

	const reload = button(
		'再読み込み',
		'bg-primary text-primary-foreground hover:bg-primary/90',
	);
	reload.addEventListener('click', () => window.location.reload());

	// オフラインでは、再読み込みしても直らない（ページごと開けなくなることもある）ので、ボタンを出さない
	if (offline) actions.append(close);
	else actions.append(close, reload);
	notice.append(title, body, actions);
	document.body.append(notice);
}

/**
 * 画面の下の案内を消す。読み込みに成功したとき（一時的な通信の失敗から戻った、など）に呼ぶ。
 * 直っているのに、入力が消える再読み込みを勧め続けないようにする（#1125）。出ていなければ何もしない。
 */
export function dismissAssetLoadNotice(): void {
	if (typeof document === 'undefined') return;
	document.getElementById(NOTICE_ID)?.remove();
}

/**
 * 利用者の操作で部品の読み込みに失敗したときに呼ぶ。画面の下に案内を出し、ツールの画面に出す文言を返す。
 * 先読み（ポインターを乗せただけ、など）の失敗では呼ばない。
 */
export function reportAssetLoadFailure(): string {
	showAssetLoadNotice();
	return assetLoadErrorMessage();
}
