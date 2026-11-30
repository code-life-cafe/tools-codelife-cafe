/**
 * Service Worker が制御しているページ（2回目以降の訪問）でだけ、アイドル時に遅延チャンクを先読みする。
 * SW の Cache First に載せ、一括保存をしていなくても、後でオフラインになったときに開けるようにする（#749）。
 * 初回訪問（SW未制御）では何もしないため、読み込み直後の取得量は増えない。
 */
export function prefetchWhenControlled(load: () => Promise<unknown>): void {
	if (typeof window === 'undefined') return;
	if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller)
		return;
	const run = () => {
		load().catch(() => {});
	};
	const start = () => {
		if ('requestIdleCallback' in window) {
			window.requestIdleCallback(run, { timeout: 10_000 });
		} else {
			setTimeout(run, 3000);
		}
	};
	if (document.readyState === 'complete') start();
	else window.addEventListener('load', start, { once: true });
}
