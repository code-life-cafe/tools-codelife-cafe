import {
	type MermaidRepairResult,
	type RepairScope,
	repairMermaidCode,
} from './mermaid-repair.ts';

/** 図に出ている文字。空白は比べない */
function readDrawnText(svg: string): string {
	return svg.replace(
		/<style[\s\S]*?<\/style>|<[^>]*>|&nbsp;|[ \t\r\n\u00a0]/g,
		'',
	);
}

/** 全角と半角・矢印・引用符の、書き方の違いをなくす */
function unifySymbols(text: string): string {
	return text
		.normalize('NFKC')
		.replace(/→|[ー=-]+(?:&gt;|>)+/g, '>')
		.replace(/[“”]/g, '"')
		.replace(/[‘’]/g, "'");
}

/** 図の文字の中の、記号の書き方だけが変わったか */
function isOnlySymbolStyleChanged(before: string, after: string): boolean {
	const [a, b] = [before, after].map(readDrawnText);
	return a !== b && unifySymbols(a) === unifySymbols(b);
}

export interface RepairedDrawing<T> {
	repair: MermaidRepairResult;
	/** 描けなかったときは undefined */
	drawing?: T;
	error?: unknown;
}

/**
 * Mermaidのコードを、必要なときだけ直して描く。
 * 直す量が少ない順に描いてみて、そのまま描けた図は書き換えない。
 * どれも描けないときは、すべて直したコードと、そのエラーを返す。
 */
export async function drawWithRepair<T extends { svg: string }>(
	input: string,
	autoRepair: boolean,
	draw: (code: string) => Promise<T>,
): Promise<RepairedDrawing<T>> {
	const attempt = async (
		repair: MermaidRepairResult,
	): Promise<RepairedDrawing<T>> => {
		try {
			return { repair, drawing: await draw(repair.repairedCode) };
		} catch (error) {
			return { repair, error };
		}
	};
	if (!autoRepair) {
		return attempt({
			originalCode: input,
			repairedCode: input,
			isModified: false,
			changes: [],
		});
	}

	/** 直す範囲を広げても同じコードなら、描き直さない */
	const widen = (previous: RepairedDrawing<T>, scope: RepairScope) => {
		const repair = repairMermaidCode(input, scope);
		return repair.repairedCode === previous.repair.repairedCode
			? previous
			: attempt(repair);
	};

	const asIs = await attempt(repairMermaidCode(input, 'extract'));
	const symbols = await widen(asIs, 'symbols');
	// 全角の矢印は、線にならずに文字として描かれることがある。
	// 直すと、文字の中の記号のほかも変わるときは、直したほうを使う
	if (
		asIs.drawing &&
		(!symbols.drawing ||
			isOnlySymbolStyleChanged(asIs.drawing.svg, symbols.drawing.svg))
	) {
		return asIs;
	}
	return symbols.drawing ? symbols : widen(symbols, 'all');
}
