import {
	type Ref,
	type RefObject,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';

type TextField = HTMLInputElement | HTMLTextAreaElement;

/** ブラウザは改行を \n にそろえて返すので、比べる前にそろえる。 */
const normalize = (value: unknown) => String(value).replace(/\r\n?/g, '\n');

/**
 * React の準備が終わる前に入力欄へ入った文字を、入力として React へ伝える（#1075）。
 *
 * 「戻る」やタブの復元では、ブラウザが前の入力を入力欄へ書き戻す。準備の前に利用者が打った文字も同じ。
 * どちらも React には伝わらないので、文字は見えているのに結果は空、という食い違いになる。
 * 初めから文字が入っている欄では、準備のときに React が値を戻すので、食い違わない（文字は残らない）。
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

	const [pending, setPending] = useState<{
		shown: string;
		initial: string;
	} | null>(null);

	// 親が設定の復元などで描き直すと、書き戻された文字が消える。その前に読む。
	// biome-ignore lint/correctness/useExhaustiveDependencies: 食い違うのは部品の準備が終わった時点だけなので、1回だけ確かめる
	useLayoutEffect(() => {
		const element = elementRef.current;
		if (!element || !enabled || value === undefined || value === null) return;
		const initial = String(value);
		if (normalize(element.value) !== normalize(initial)) {
			setPending({ shown: element.value, initial });
		}
	}, []);

	// 親の設定の復元（useToolSettings）は、上の effect より後に走る。ここで伝えると既定の設定で
	// 変換されてしまうので、復元と一緒に描き直された後、画面に出る前に伝える。
	// biome-ignore lint/correctness/useExhaustiveDependencies: 伝えるのは1回だけ
	useLayoutEffect(() => {
		const element = elementRef.current;
		if (!element || !pending) return;
		// 親が保存した値をこの欄へ復元したときは、そちらを優先する
		if (String(value) !== pending.initial) return;

		// React は最後に知っている値と同じなら変化と見なさない。
		// いったん React の値へ戻し、React を通さない方法で画面の値を入れ直してから伝える。
		const prototype =
			element instanceof HTMLTextAreaElement
				? HTMLTextAreaElement.prototype
				: HTMLInputElement.prototype;
		element.value = pending.initial;
		Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(
			element,
			pending.shown,
		);
		element.dispatchEvent(new Event('input', { bubbles: true }));
	}, [pending]);

	return elementRef;
}
