import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * ハイドレーションが済んだら true を返す。サーバー側の描画と、それに合わせる最初の描画では false。
 *
 * HTMLは公開のときに作るので、現在時刻など開いたときに決まる値を最初の描画で使うと、
 * HTMLと食い違って React のエラー（#418）になる（#1174）。true になってから使う。
 */
export function useHydrated(): boolean {
	return useSyncExternalStore(
		subscribe,
		() => true,
		() => false,
	);
}
