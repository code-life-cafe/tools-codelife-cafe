import { type ComponentType, useEffect, useState } from 'react';
import {
	dismissAssetLoadNotice,
	reportAssetLoadFailure,
} from '@/lib/asset-load-error';
import { prefetchWhenControlled } from '@/lib/prefetch-when-controlled';
import { canOpenSearch } from '@/lib/search-open';

type SearchModalComponent = ComponentType<{ initialOpen?: boolean }>;

let modalPromise: Promise<SearchModalComponent> | null = null;
let loadedModal: SearchModalComponent | null = null;
let showModal: ((Component: SearchModalComponent) => void) | null = null;

/**
 * 検索モーダル本体（全ツールのカタログ・アイコンを含む）を遅延読み込みする。
 * 同時に何度呼ばれても import は1回だけ。失敗時（オフラインで未キャッシュ等）は次回の操作で再試行できるようにする。
 */
function loadSearchModal(): Promise<SearchModalComponent> {
	modalPromise ??= import('./SearchModal')
		.then((m) => m.default)
		.catch((error: unknown) => {
			modalPromise = null;
			throw error;
		});
	return modalPromise;
}

function requestOpen() {
	if (!canOpenSearch()) return;
	loadSearchModal().then(
		(Component) => {
			// 前の操作で出した案内が残っていれば消す（#1125）
			dismissAssetLoadNotice();
			// 読み込みを待つ間にダイアログが開いた場合
			if (!canOpenSearch()) return;
			// ハイドレーション前に押された場合は、マウント時に開く
			loadedModal = Component;
			showModal?.(Component);
		},
		() => {
			// 開く操作で読み込めなかったときは、無反応にせず案内を出す（#1100）。次の操作で再試行する
			reportAssetLoadFailure();
		},
	);
}

function isSearchTrigger(target: EventTarget | null): boolean {
	return (
		target instanceof Element && target.closest('#search-trigger') !== null
	);
}

// 待ち受けはモジュール評価時（ハイドレーション完了を待たず）に登録し、読み込み直後の操作を取りこぼさない。
// モーダル本体を表示した後の開閉・ショートカットは SearchModal 自身が担当するため、ここでは扱わない。
if (typeof window !== 'undefined') {
	window.addEventListener('keydown', (e) => {
		if (loadedModal) return;
		if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
			e.preventDefault();
			requestOpen();
		}
	});
	window.addEventListener('open-search', () => {
		if (!loadedModal) requestOpen();
	});
	const prefetch = (event: Event) => {
		if (!loadedModal && isSearchTrigger(event.target)) {
			loadSearchModal().catch(() => {});
		}
	};
	document.addEventListener('pointerover', prefetch);
	document.addEventListener('focusin', prefetch);
	prefetchWhenControlled(() => loadSearchModal());
}

/**
 * ヘッダーに常駐する軽量な検索の待ち受け。
 * 最初に開く操作（検索ボタン・Ctrl/⌘+K・open-search イベント）でモーダル本体を読み込み、開いた状態で表示する。
 * 検索ボタンにポインターが乗った時点・フォーカスした時点で先読みし、初回の待ちを隠す。
 */
export default function SearchLauncher() {
	const [Modal, setModal] = useState<SearchModalComponent | null>(null);

	useEffect(() => {
		showModal = (Component) => setModal(() => Component);
		if (loadedModal) setModal(() => loadedModal);
		return () => {
			showModal = null;
		};
	}, []);

	return Modal ? <Modal initialOpen /> : null;
}
