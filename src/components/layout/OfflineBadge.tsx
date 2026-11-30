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

export default function OfflineBadge() {
	const [state, setState] = useState<BadgeState>('checking');
	const [progress, setProgress] = useState({
		loaded: 0,
		total: 0,
		percentage: 0,
	});
	const [cacheInfo, setCacheInfo] = useState({ cachedCount: 0, totalCount: 0 });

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
				});
				if (data.isComplete) {
					setState('ready');
				} else {
					setState((prev) =>
						prev === 'downloading' ? 'downloading' : 'available',
					);
				}
			} else if (data.type === 'PRECACHE_PROGRESS') {
				setState('downloading');
				setProgress({
					loaded: data.loaded,
					total: data.total,
					percentage: data.percentage,
				});
			} else if (data.type === 'PRECACHE_COMPLETE') {
				setState('ready');
				checkCacheStatus(true); // 最新のキャッシュ情報を再確認
			}
		};

		navigator.serviceWorker?.addEventListener('message', handleMessage);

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
			clearTimeout(retryTimer);
			clearTimeout(fallbackTimer);
		};
	}, [checkCacheStatus]);

	const startPrecache = async () => {
		if (typeof window === 'undefined' || !('serviceWorker' in navigator))
			return;
		try {
			const reg = await navigator.serviceWorker.ready;
			const sw = reg.active || navigator.serviceWorker.controller;
			if (sw) {
				setState('downloading');
				setProgress({ loaded: 0, total: 100, percentage: 0 });
				sw.postMessage({ type: 'PRECACHE_ALL' });
			} else {
				setState('error');
			}
		} catch (err) {
			console.error('Failed to start precaching:', err);
			setState('error');
		}
	};

	if (state === 'offline') {
		return (
			<span
				className="flex items-center gap-1.5 text-xs text-amber-400 font-medium"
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
				aria-label="オフライン状態を確認"
				title="オフライン対応済み"
			>
				<span className="inline-block h-2 w-2 rounded-full bg-safety pulse-dot" />
				<span className="hidden lg:inline">オフライン対応済み</span>
			</button>
		) : state === 'downloading' ? (
			<button
				type="button"
				className="flex items-center gap-1.5 text-xs text-primary font-medium hover:opacity-80 transition-opacity cursor-pointer"
				aria-label="ダウンロード進捗を確認"
				title={`ダウンロード中 (${progress.percentage}%)`}
			>
				<RefreshCw className="h-3 w-3 animate-spin text-primary" />
				<span className="hidden lg:inline">ダウンロード中 </span>
				<span>({progress.percentage}%)</span>
			</button>
		) : state === 'error' ? (
			<button
				type="button"
				className="flex items-center gap-1.5 text-xs text-destructive font-medium hover:opacity-80 transition-opacity cursor-pointer"
				aria-label="エラー状態を確認"
				title="エラーが発生しました"
			>
				<AlertTriangle className="h-3.5 w-3.5" />
				<span className="hidden lg:inline">エラーが発生しました</span>
			</button>
		) : (
			<button
				type="button"
				className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium hover:text-foreground transition-colors cursor-pointer"
				aria-label="オフラインモードの設定を開く"
				title="オフラインモードを有効化"
			>
				<Download className="h-3.5 w-3.5" />
				<span className="hidden lg:inline">オフラインモードを有効化</span>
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
