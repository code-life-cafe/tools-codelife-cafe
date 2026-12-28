import { AlertTriangle, Download, RefreshCw, WifiOff } from 'lucide-react';
import {
	cloneElement,
	type ReactElement,
	useCallback,
	useEffect,
	useRef,
	useState,
} from 'react';
import {
	AUTO_RETRY_KEY,
	autoRetryAllowed,
	decideOnStatus,
	fillOutcome,
	nextRetryRecord,
	parseRetryRecord,
} from '@/lib/offline-badge';
import { prefetchWhenControlled } from '@/lib/prefetch-when-controlled';
import type { BadgeState, OfflineBadgePanelProps } from './offline-badge-types';

type PanelComponent = (props: OfflineBadgePanelProps) => ReactElement;

let panelPromise: Promise<PanelComponent> | null = null;

function loadPanel(): Promise<PanelComponent> {
	panelPromise ??= import('./OfflineBadgePanel')
		.then((m) => m.default)
		.catch((error: unknown) => {
			panelPromise = null;
			throw error;
		});
	return panelPromise;
}

if (typeof window !== 'undefined') prefetchWhenControlled(() => loadPanel());

// データセーバーが有効なときは、自動では取り直さない（利用者がボタンで取り直せる）
function prefersReducedData(): boolean {
	const connection = (
		navigator as Navigator & {
			connection?: { saveData?: boolean };
		}
	).connection;
	return connection?.saveData === true;
}

// ダウンロード中に、進み具合の知らせがこの時間届かなければ、状態を聞き直す。
// Service Worker は長い処理の途中でブラウザに止められることがあり、そのとき完了の知らせは来ない。
const WATCHDOG_MS = 20_000;

function readRetryRecord() {
	try {
		return parseRetryRecord(localStorage.getItem(AUTO_RETRY_KEY));
	} catch {
		return null;
	}
}

// 取り直しの結果を覚える。失敗が続く端末で、ページを開くたびに取り直さないため。
function rememberFillResult(outcome: 'success' | 'failure' | 'ignore') {
	try {
		if (outcome === 'ignore') return;
		if (outcome === 'failure') {
			localStorage.setItem(
				AUTO_RETRY_KEY,
				JSON.stringify(nextRetryRecord(readRetryRecord(), Date.now())),
			);
		} else {
			localStorage.removeItem(AUTO_RETRY_KEY);
		}
	} catch {
		// 保存できなくても動作は続ける（このページの読み込みでは autoUpdateTriedRef が止める）
	}
}

type PrecacheMode = 'manual' | 'auto' | 'resume';

export default function OfflineBadge() {
	const [state, setState] = useState<BadgeState>('checking');
	const [progress, setProgress] = useState({
		loaded: 0,
		total: 0,
		percentage: 0,
	});
	const [cacheInfo, setCacheInfo] = useState({
		cachedCount: 0,
		totalCount: 0,
		totalBytes: 0,
	});
	// 公開のあとの自動の取り直しは、ページの読み込みごとに1回まで（失敗の繰り返しを避ける）
	const autoUpdateTriedRef = useRef(false);
	// ダウンロードを頼んでから完了の知らせまで true。途中の状態確認の結果で表示を戻さない
	const downloadingRef = useRef(false);
	const [updating, setUpdating] = useState(false);
	// 進み具合が止まったときの聞き直し（タイマー、最後に送った問い合わせの番号、続きを頼んだか）
	const watchdogTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
		undefined,
	);
	const watchdogIdRef = useRef(0);
	const resumeTriedRef = useRef(false);

	const [Panel, setPanel] = useState<PanelComponent | null>(null);
	const openPanel = useCallback(() => {
		loadPanel().then(
			(Component) => setPanel(() => Component),
			() => {
				// 読み込み失敗時は何もしない（次のクリックで再試行）
			},
		);
	}, []);
	const prefetchPanel = useCallback(() => {
		loadPanel().catch(() => {});
	}, []);
	// 読み込み直後の1回だけ開いた状態で表示する（オフライン表示を挟んで再表示したときに勝手に開かないように）
	const panelShownRef = useRef(false);
	useEffect(() => {
		if (Panel) panelShownRef.current = true;
	}, [Panel]);

	const stateRef = useRef<BadgeState>(state);
	stateRef.current = state;

	const checkCacheStatus = useCallback(async (force = false, id?: number) => {
		if (typeof window === 'undefined') return;
		if (stateRef.current === 'downloading' && !force) return;
		if (!('serviceWorker' in navigator)) {
			setState('available');
			return;
		}
		if (!navigator.onLine) {
			setState('offline');
			return;
		}

		try {
			const reg = await navigator.serviceWorker.ready;
			const sw = reg.active || navigator.serviceWorker.controller;
			if (sw) {
				sw.postMessage(
					id === undefined
						? { type: 'CHECK_PRECACHE_STATUS' }
						: { type: 'CHECK_PRECACHE_STATUS', id },
				);
			} else {
				setState('available');
			}
		} catch (err) {
			console.error('Failed to check cache status:', err);
			setState('available');
		}
	}, []);

	const disarmWatchdog = useCallback(() => {
		clearTimeout(watchdogTimerRef.current);
		watchdogTimerRef.current = undefined;
	}, []);
	const armWatchdog = useCallback(() => {
		clearTimeout(watchdogTimerRef.current);
		watchdogTimerRef.current = setTimeout(() => {
			if (!downloadingRef.current) return;
			watchdogIdRef.current += 1;
			checkCacheStatus(true, watchdogIdRef.current);
			armWatchdog();
		}, WATCHDOG_MS);
	}, [checkCacheStatus]);

	const requestPrecache = useCallback(
		async (mode: PrecacheMode) => {
			if (typeof window === 'undefined' || !('serviceWorker' in navigator))
				return;
			try {
				const reg = await navigator.serviceWorker.ready;
				const sw = reg.active || navigator.serviceWorker.controller;
				if (sw) {
					downloadingRef.current = true;
					setState('downloading');
					// 続きを頼むときは、表示（ダウンロード中 / 更新中）を変えない
					if (mode !== 'resume') setUpdating(mode === 'auto');
					if (mode === 'manual')
						setProgress({ loaded: 0, total: 100, percentage: 0 });
					sw.postMessage({ type: 'PRECACHE_ALL' });
					// 前のダウンロードについての聞き直しの答えを、このダウンロードのものと取り違えない
					watchdogIdRef.current += 1;
					armWatchdog();
				} else {
					downloadingRef.current = false;
					setState(mode === 'manual' ? 'error' : 'stale');
				}
			} catch (err) {
				console.error('Failed to start precaching:', err);
				downloadingRef.current = false;
				setState(mode === 'manual' ? 'error' : 'stale');
			}
		},
		[armWatchdog],
	);

	useEffect(() => {
		if (typeof window === 'undefined') return;

		if (!navigator.onLine) {
			setState('offline');
		} else {
			checkCacheStatus();
		}

		const handleOnline = () => {
			checkCacheStatus();
		};
		const handleOffline = () => setState('offline');

		window.addEventListener('online', handleOnline);
		window.addEventListener('offline', handleOffline);

		const handleMessage = (event: MessageEvent) => {
			const data = event.data;
			if (!data) return;

			if (data.type === 'PRECACHE_STATUS_RESULT') {
				setCacheInfo({
					cachedCount: data.cachedCount,
					totalCount: data.totalCount,
					totalBytes: data.totalBytes ?? 0,
				});
				const action = decideOnStatus(
					{
						isComplete: data.isComplete === true,
						wanted: data.wanted === true,
						filling: data.filling === true,
					},
					{
						downloading: downloadingRef.current,
						autoTried: autoUpdateTriedRef.current,
						online: navigator.onLine,
						reducedData: prefersReducedData(),
						retryAllowed: autoRetryAllowed(readRetryRecord(), Date.now()),
						// 聞き直しは PRECACHE_ALL を送ってから WATCHDOG_MS 以上あとなので、
						// この番号の答えが「進行中でない」なら、頼んだダウンロードは止まっている。
						watchdogReply:
							typeof data.id === 'number' && data.id === watchdogIdRef.current,
						resumeTried: resumeTriedRef.current,
					},
				);
				if (action === 'ready') {
					downloadingRef.current = false;
					disarmWatchdog();
					setState('ready');
				} else if (action === 'wait') {
					// 進行中のダウンロードの完了を待つ
				} else if (action === 'join') {
					// 別のタブが始めたダウンロードに加わり、進み具合と完了の知らせを受け取る
					requestPrecache('auto');
				} else if (action === 'available') {
					setState('available');
				} else if (action === 'auto-update') {
					// 一括ダウンロード済みの人の保存が、サイトの更新で不完全になった。
					// 足りない分だけを自動で取り直す（Issue #1099）。
					autoUpdateTriedRef.current = true;
					requestPrecache('auto');
				} else if (action === 'resume') {
					// 止められた Service Worker は、完了を知らせない。続きを1回だけ頼む（Issue #1118）。
					resumeTriedRef.current = true;
					requestPrecache('resume');
				} else {
					// 続きを頼んだダウンロードも止まった。完了の知らせは来ないので、ここで失敗に数える。
					if (downloadingRef.current)
						rememberFillResult(fillOutcome(-1, navigator.onLine));
					downloadingRef.current = false;
					disarmWatchdog();
					setState('stale');
				}
			} else if (data.type === 'PRECACHE_PROGRESS') {
				downloadingRef.current = true;
				armWatchdog();
				setState('downloading');
				setProgress({
					loaded: data.loaded,
					total: data.total,
					percentage: data.percentage,
				});
			} else if (data.type === 'PRECACHE_COMPLETE') {
				// 完了の知らせだけでは「対応済み」にしない。キャッシュの実際の状態で決める。
				autoUpdateTriedRef.current = true;
				downloadingRef.current = false;
				disarmWatchdog();
				rememberFillResult(
					fillOutcome(Number(data.failed ?? 0), navigator.onLine),
				);
				checkCacheStatus(true);
			}
		};

		// 公開のあと、新しい Service Worker がこのページを引き継いだら、状態を聞き直す。
		// 前の Service Worker の答え（対応済み）を表示したままにしない。
		const handleControllerChange = () => {
			downloadingRef.current = false;
			disarmWatchdog();
			checkCacheStatus(true);
		};

		navigator.serviceWorker?.addEventListener('message', handleMessage);
		navigator.serviceWorker?.addEventListener(
			'controllerchange',
			handleControllerChange,
		);

		// SWのアクティベート完了を待ってから再チェック
		const retryTimer = setTimeout(() => {
			if (navigator.onLine) {
				checkCacheStatus();
			}
		}, 1000);

		// SW登録失敗などで応答がない場合に確認中（非表示）のまま固まらないようフォールバック
		const fallbackTimer = setTimeout(() => {
			setState((s) => (s === 'checking' ? 'available' : s));
		}, 5000);

		return () => {
			window.removeEventListener('online', handleOnline);
			window.removeEventListener('offline', handleOffline);
			navigator.serviceWorker?.removeEventListener('message', handleMessage);
			navigator.serviceWorker?.removeEventListener(
				'controllerchange',
				handleControllerChange,
			);
			clearTimeout(retryTimer);
			clearTimeout(fallbackTimer);
			disarmWatchdog();
		};
	}, [checkCacheStatus, requestPrecache, armWatchdog, disarmWatchdog]);

	const startPrecache = () => {
		requestPrecache('manual');
	};

	if (state === 'offline') {
		return (
			<span
				className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400 font-medium"
				title="オフラインモードで動作中"
			>
				<WifiOff className="h-3.5 w-3.5" />
				<span className="hidden lg:inline">オフラインモードで動作中</span>
			</span>
		);
	}

	if (state === 'checking') {
		// 状態確定前（SSR直後を含む）は文言を出さない。接続に問題があるように見えるため
		return (
			<span
				aria-hidden="true"
				className="inline-block h-3.5 w-3.5"
				data-offline-badge="checking"
			/>
		);
	}

	const triggerButton =
		state === 'ready' ? (
			<button
				type="button"
				className="flex items-center gap-1.5 text-xs text-safety font-medium hover:opacity-80 transition-opacity cursor-pointer"
				title="オフライン対応済み"
			>
				<span className="inline-block h-2 w-2 rounded-full bg-safety pulse-dot" />
				<span className="sr-only lg:not-sr-only">オフライン対応済み</span>
			</button>
		) : state === 'downloading' ? (
			<button
				type="button"
				className="flex items-center gap-1.5 text-xs text-primary font-medium hover:opacity-80 transition-opacity cursor-pointer"
				title={`${updating ? 'オフライン保存を更新中' : 'ダウンロード中'} (${progress.percentage}%)`}
			>
				<RefreshCw className="h-3 w-3 animate-spin text-primary" />
				<span className="sr-only lg:not-sr-only">
					{updating ? 'オフライン保存を更新中 ' : 'ダウンロード中 '}
				</span>
				<span>({progress.percentage}%)</span>
			</button>
		) : state === 'stale' ? (
			<button
				type="button"
				className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400 font-medium hover:opacity-80 transition-opacity cursor-pointer"
				title="オフライン保存の更新が必要"
			>
				<AlertTriangle className="h-3.5 w-3.5" />
				<span className="sr-only lg:not-sr-only">
					オフライン保存の更新が必要
				</span>
			</button>
		) : state === 'error' ? (
			<button
				type="button"
				className="flex items-center gap-1.5 text-xs text-destructive font-medium hover:opacity-80 transition-opacity cursor-pointer"
				title="エラーが発生しました"
			>
				<AlertTriangle className="h-3.5 w-3.5" />
				<span className="sr-only lg:not-sr-only">エラーが発生しました</span>
			</button>
		) : (
			<button
				type="button"
				className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium hover:text-foreground transition-colors cursor-pointer"
				title="オフラインモードを有効化"
			>
				<Download className="h-3.5 w-3.5" />
				<span className="sr-only lg:not-sr-only">オフラインモードを有効化</span>
			</button>
		);

	if (Panel) {
		return (
			<Panel
				trigger={triggerButton}
				defaultOpen={!panelShownRef.current}
				state={state}
				progress={progress}
				cacheInfo={cacheInfo}
				updating={updating}
				startPrecache={startPrecache}
			/>
		);
	}

	// 説明パネル（Radix Popover）は初回に開く操作で読み込む。乗った・フォーカスした時点で先読みする
	return cloneElement(triggerButton, {
		'aria-haspopup': 'dialog',
		'aria-expanded': false,
		onClick: openPanel,
		onPointerEnter: prefetchPanel,
		onFocus: prefetchPanel,
	});
}
