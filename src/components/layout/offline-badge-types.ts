import type { ReactElement } from 'react';

export type BadgeState =
	| 'checking'
	| 'offline'
	| 'ready'
	| 'available'
	| 'downloading'
	| 'error';

export type OfflineBadgePanelProps = {
	trigger: ReactElement;
	defaultOpen?: boolean;
	state: BadgeState;
	progress: { loaded: number; total: number; percentage: number };
	cacheInfo: { cachedCount: number; totalCount: number };
	startPrecache: () => void;
};
