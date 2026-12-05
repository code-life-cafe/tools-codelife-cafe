import type { Page } from '@playwright/test';

/**
 * `main` 内の選択欄・スイッチ・フォーム部品のうち、アクセシブルな名前のないものを列挙する（Issue #746）。
 *
 * 除外するのは、支援技術にも見えずフォーカスもできない部品だけ（Issue #808）。
 * Radix Checkbox はハイドレーション直後まで、フォーム送信用の隠し `input[type=checkbox]`
 * （aria-hidden="true"・tabindex="-1"・opacity:0）を描画する。アクセシビリティツリーに出ず
 * 利用者が操作できないため、名前がなくても問題にしない。aria-hidden でもフォーカスできる部品は
 * 従来どおり検出する（見えない部品にフォーカスが移ること自体が問題のため）。
 *
 * 問題がなければ空配列を返す。各要素は outerHTML の先頭120文字。
 */
export async function findUnnamedControls(page: Page): Promise<string[]> {
	return page.evaluate(() => {
		const hasName = (el: Element): boolean => {
			if (el.getAttribute('aria-label')?.trim()) return true;
			const labelledby = el.getAttribute('aria-labelledby');
			if (
				labelledby
					?.split(/\s+/)
					.some((id) => document.getElementById(id)?.textContent?.trim())
			)
				return true;
			const labels = (el as HTMLInputElement).labels;
			if (labels && [...labels].some((l) => l.textContent?.trim())) return true;
			if (el.getAttribute('title')?.trim()) return true;
			if (el.getAttribute('placeholder')?.trim()) return true;
			return false;
		};
		const visible = (el: Element): boolean => {
			const rect = el.getBoundingClientRect();
			return rect.width > 0 && rect.height > 0;
		};
		const hiddenAndUnfocusable = (el: Element): boolean =>
			el.closest('[aria-hidden="true"]') !== null &&
			(el as HTMLElement).tabIndex < 0;
		return [
			...document.querySelectorAll(
				'main [role="combobox"], main [role="switch"], main input:not([type="hidden"]):not([type="file"]), main textarea',
			),
		]
			.filter((el) => visible(el) && !hiddenAndUnfocusable(el) && !hasName(el))
			.map((el) => el.outerHTML.slice(0, 120));
	});
}
