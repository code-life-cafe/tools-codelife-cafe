import {
	type Ref,
	type RefObject,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
} from 'react';

type TextField = HTMLInputElement | HTMLTextAreaElement;

/** ブラウザは改行を \n にそろえて返すので、比べる前にそろえる。 */
const normalize = (value: unknown) => String(value).replace(/\r\n?/g, '\n');

/**
 * React の準備が終わる前に入力欄へ入った文字を、入力として React へ伝える（#1075）。
 *
 * 「戻る」やタブの復元では、ブラウザが前の入力を入力欄へ書き戻す。準備の前に利用者が打った文字も同じ。
 * どちらも React には伝わらないので、文字は見えているのに結果は空、という食い違いになる。
 * 書き戻すのはブラウザの既存の機能で、ここでは保存も送信もしない。
 *
 * 部品が使う ref を返す。渡された `ref` にも同じ要素を入れる。
 */
export function useRestoredValue<T extends TextField>(
	ref: Ref<T> | undefined,
	value: unknown,
	enabled: boolean,
): RefObject<T | null> {
	const elementRef = useRef<T>(null);
	useImperativeHandle(ref, () => elementRef.current as T, []);

	// 親が設定の復元などで描き直すと、書き戻された文字が消える。その前に読む。
	// biome-ignore lint/correctness/useExhaustiveDependencies: 食い違うのは部品の準備が終わった時点だけなので、1回だけ確かめる
	useLayoutEffect(() => {
		const element = elementRef.current;
		if (!element || !enabled || value === undefined || value === null) return;
		const shown = element.value;
		if (normalize(shown) === normalize(value)) return;

		// React は最後に知っている値と同じなら変化と見なさない。
		// いったん React の値へ戻し、React を通さない方法で画面の値を入れ直してから伝える。
		const prototype =
			element instanceof HTMLTextAreaElement
				? HTMLTextAreaElement.prototype
				: HTMLInputElement.prototype;
		element.value = String(value);
		Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(
			element,
			shown,
		);
		element.dispatchEvent(new Event('input', { bubbles: true }));
	}, []);

	return elementRef;
}
