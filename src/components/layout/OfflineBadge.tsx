import { AlertTriangle, Download, RefreshCw, WifiOff } from 'lucide-react';
import {
	cloneElement,
	type ReactElement,
	useCallback,
	useEffect,
	useRef,
	useState,
} from 'react';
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

	const checkCacheStatus = useCallback(async (force = false) => {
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
				sw.postMessage({ type: 'CHECK_PRECACHE_STATUS' });
			} else {
				setState('available');
			}
		} catch (err) {
			console.error('Failed to check cache status:', err);
			setState('available');
		}
	}, []);

	const requestPrecache = useCallback(async (auto: boolean) => {
		if (typeof window === 'undefined' || !('serviceWorker' in navigator))
			return;
		try {
			const reg = await navigator.serviceWorker.ready;
			const sw = reg.active || navigator.serviceWorker.controller;
			if (sw) {
				downloadingRef.current = true;
				setState('downloading');
				setUpdating(auto);
				if (!auto) setProgress({ loaded: 0, total: 100, percentage: 0 });
				sw.postMessage({ type: 'PRECACHE_ALL' });
			} else {
				setState(auto ? 'stale' : 'error');
			}
		} catch (err) {
			console.error('Failed to start precaching:', err);
			setState(auto ? 'stale' : 'error');
		}
	}, []);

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
				if (data.isComplete) {
					downloadingRef.current = false;
					setState('ready');
				} else if (downloadingRef.current) {
					// 進行中のダウンロードの完了を待つ
				} else if (data.filling) {
					// 別のタブが始めたダウンロードに加わり、進み具合と完了の知らせを受け取る
					requestPrecache(true);
				} else if (!data.wanted) {
					setState('available');
				} else if (
					!autoUpdateTriedRef.current &&
					navigator.onLine &&
					!prefersReducedData()
				) {
					// 一括ダウンロード済みの人の保存が、サイトの更新で不完全になった。
					// 足りない分だけを自動で取り直す（Issue #1099）。
					autoUpdateTriedRef.current = true;
					requestPrecache(true);
				} else {
					setState('stale');
				}
			} else if (data.type === 'PRECACHE_PROGRESS') {
				downloadingRef.current = true;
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
				checkCacheStatus(true);
			}
		};

		// 公開のあと、新しい Service Worker がこのページを引き継いだら、状態を聞き直す。
		// 前の Service Worker の答え（対応済み）を表示したままにしない。
		const handleControllerChange = () => {
			downloadingRef.current = false;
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
		};
	}, [checkCacheStatus, requestPrecache]);

	const startPrecache = () => {
		requestPrecache(false);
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
