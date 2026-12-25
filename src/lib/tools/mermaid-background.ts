/**
 * 図の中でテーマを指定した図を、明るい背景と暗い背景のどちらに置くかを決める
 */

type Rgb = number[];
interface Paint {
	rgb: Rgb;
	alpha: number;
}

// プレビューの背景（bg-white / bg-neutral-900）
const LIGHT: Rgb = [255, 255, 255];
const DARK: Rgb = [23, 23, 23];
// コントラスト比。WCAG は、文字に 4.5、図形に 3 を求める。2 に届かない文字は、ほとんど見えない
const VISIBLE_TEXT = 2;
const READABLE_TEXT = 4.5;
const VISIBLE_LINE = 3;
// マインドマップの枝のような太い線は、淡い色でも見分けられるので数えない
const THICK_LINE_WIDTH = 5;

/** ブラウザが計算した色を読む。rgb(…) と rgba(…) 以外（none、グラデーションの url(…) など）は、透明とみなす */
function readPaint(color: string, ...opacities: string[]): Paint {
	const [red, green, blue, alpha = 1] = color.startsWith('rgb')
		? (color.match(/[\d.]+/g) ?? []).map(Number)
		: [0, 0, 0, 0];
	return {
		rgb: [red, green, blue],
		alpha: opacities.reduce((product, value) => product * Number(value), alpha),
	};
}

function paintOver(below: Rgb, { rgb, alpha }: Paint): Rgb {
	return below.map((channel, i) => rgb[i] * alpha + channel * (1 - alpha));
}

/** WCAG のコントラスト比。色は赤・緑・青（0〜255） */
export function contrast(a: Rgb, b: Rgb): number {
	const [dark, light] = [a, b]
		.map((color) => {
			const [red, green, blue] = color.map((value) => {
				const channel = value / 255;
				return channel <= 0.04045
					? channel / 12.92
					: ((channel + 0.055) / 1.055) ** 2.4;
			});
			return red * 0.2126 + green * 0.7152 + blue * 0.0722;
		})
		.sort((x, y) => x - y);
	return (light + 0.05) / (dark + 0.05);
}

/** 上に載る文字や線の後ろになる、塗りつぶした面 */
function readSurface(element: Element, style: CSSStyleDeclaration): Paint {
	if (element instanceof SVGGeometryElement && element.localName !== 'line') {
		return readPaint(style.fill, style.fillOpacity, style.opacity);
	}
	// 段落を中に持つ span（inline）の背景は、画面には描かれない
	if (element instanceof HTMLElement && style.display !== 'inline') {
		return readPaint(style.backgroundColor, style.opacity);
	}
	return readPaint('none');
}

/**
 * 図の配色に合うのが、暗い背景か。
 * どの色が背景に直接載るかは、図の種類と設定の組み合わせで変わり、設定値からは決まらない。
 * 描いた図の色を測り、見える文字、読みやすい文字、見える線の順に、数の多いほうを選ぶ。
 * どれも同じなら、テーマの背景色で決める。
 */
export function suitsDarkBackground(
	svg: string,
	themeBackground: string,
): boolean {
	const stage = document.createElement('div');
	// スマホ幅ではプレビューが隠れていて、位置を測れない。見えない写しを別に置いて測る
	stage.style.cssText = 'position: fixed; width: 1000px; visibility: hidden';
	stage.style.backgroundColor = themeBackground;
	stage.innerHTML = svg;
	document.body.append(stage);
	try {
		const marks: { kind: 'text' | 'line'; onDark: number; onLight: number }[] =
			[];
		const surfaces: (Paint & { box: DOMRect })[] = [];
		for (const element of stage.querySelectorAll('svg *')) {
			const box = element.getBoundingClientRect();
			// 画面に出ない要素。大きさは 0 だが、Safari の WebKit は defs などの中の図形にも大きさを返す
			if (box.width === 0 && box.height === 0) continue;
			if (element.closest('clipPath, defs, marker')) continue;
			// 矢印の番号は、矢印の端の丸（marker）に載る。丸の位置は測れず、背景に載る文字と間違える
			if (element.matches('.sequenceNumber')) continue;
			const style = getComputedStyle(element);
			const surface = readSurface(element, style);
			if (surface.alpha > 0) surfaces.push({ ...surface, box });

			let kind: 'text' | 'line';
			let ink: Paint;
			if (element instanceof SVGGeometryElement) {
				if (surface.alpha > 0) continue;
				if (Number.parseFloat(style.strokeWidth) >= THICK_LINE_WIDTH) continue;
				kind = 'line';
				ink = readPaint(style.stroke, style.strokeOpacity, style.opacity);
			} else {
				const hasText = [...element.childNodes].some(
					(node) => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim(),
				);
				if (!hasText) continue;
				kind = 'text';
				ink = readPaint(
					element instanceof SVGElement ? style.fill : style.color,
					style.opacity,
				);
			}

			const x = (box.left + box.right) / 2;
			const y = (box.top + box.bottom) / 2;
			const behind = surfaces.filter(
				({ box: { left, right, top, bottom } }) =>
					left <= x && x <= right && top <= y && y <= bottom,
			);
			const contrastOn = (page: Rgb) => {
				const below = behind.reduce(paintOver, page);
				return contrast(paintOver(below, ink), below);
			};
			marks.push({
				kind,
				onDark: contrastOn(DARK),
				onLight: contrastOn(LIGHT),
			});
		}

		/** 暗い背景で基準を満たす数 − 明るい背景で基準を満たす数 */
		const balance = (kind: 'text' | 'line', min: number) =>
			marks.reduce(
				(sum, mark) =>
					mark.kind === kind
						? sum + Number(mark.onDark >= min) - Number(mark.onLight >= min)
						: sum,
				0,
			);
		const own = paintOver(
			LIGHT,
			readPaint(getComputedStyle(stage).backgroundColor),
		);
		const ownDarkness = contrast(own, LIGHT) - contrast(own, DARK);
		return (
			(balance('text', VISIBLE_TEXT) ||
				balance('text', READABLE_TEXT) ||
				balance('line', VISIBLE_LINE) ||
				ownDarkness) > 0
		);
	} finally {
		stage.remove();
	}
}
