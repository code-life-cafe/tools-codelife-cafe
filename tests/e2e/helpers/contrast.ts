import type { Locator } from '@playwright/test';

/**
 * 要素の文字色と、その後ろに実際に見える背景色のコントラスト比（WCAG 2.x）を返す。
 * 半透明の背景は、祖先の背景の上に重ねた色で計算する。色の変化が終わるのを待ってから測る。
 * SVG の図形の上の文字は、図形が祖先ではないので、塗りの色を shapeFill で渡す。
 */
export function textContrast(
	target: Locator,
	shapeFill?: string,
): Promise<number> {
	return target.evaluate(async (el, fill) => {
		await Promise.allSettled(el.getAnimations().map((a) => a.finished));

		const canvas = document.createElement('canvas');
		canvas.width = 1;
		canvas.height = 1;
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (!ctx) throw new Error('canvasを使えません');
		const paint = (color: string) => {
			ctx.fillStyle = color;
			ctx.fillRect(0, 0, 1, 1);
		};
		const luminance = () => {
			const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (v) => {
				const c = v / 255;
				return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		};

		const backgrounds: string[] = [];
		for (let node: Element | null = el; node; node = node.parentElement) {
			backgrounds.unshift(getComputedStyle(node).backgroundColor);
		}
		paint('#ffffff');
		for (const color of backgrounds) paint(color);
		if (fill) paint(fill);
		const background = luminance();
		paint(getComputedStyle(el).color);
		const text = luminance();
		return (
			(Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05)
		);
	}, shapeFill);
}
