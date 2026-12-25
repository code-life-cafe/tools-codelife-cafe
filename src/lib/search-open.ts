/**
 * サイト内検索を開いてよいか。
 *
 * 確認ダイアログや選択肢（Radix のモーダル）を開いている間は、body が
 * `pointer-events: none` になり、フォーカスもその中に留められる。この間に検索を重ねると、
 * 見えているのに操作できず、押した位置の裏にある「消去する」などが押されるため、開かない（#1009）。
 */
export function canOpenSearch(): boolean {
	return document.body.style.pointerEvents !== 'none';
}
