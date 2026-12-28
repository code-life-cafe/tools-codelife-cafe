import type { ReactElement } from 'react';

// stale: 一括ダウンロードを頼んだあと、サイトの更新や取得の失敗で保存が不完全な状態
export type BadgeState =
	| 'checking'
	| 'offline'
	| 'ready'
	| 'available'
	| 'downloading'
	| 'stale'
	| 'error';

export type OfflineBadgePanelProps = {
	trigger: ReactElement;
	defaultOpen?: boolean;
	state: BadgeState;
	progress: { loaded: number; total: number; percentage: number };
	cacheInfo: { cachedCount: number; totalCount: number; totalBytes: number };
	/** ダウンロード中のうち、公開のあとの自動の取り直しか */
	updating: boolean;
	startPrecache: () => void;
};
