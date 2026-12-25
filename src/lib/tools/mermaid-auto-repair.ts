import {
	type MermaidRepairResult,
	type RepairScope,
	repairMermaidCode,
} from './mermaid-repair.ts';

/** 図に出ている文字。空白は比べない */
function readDrawnText(svg: string): string {
	return (
		svg
			.replace(/<style[\s\S]*?<\/style>|<[^>]*>|&nbsp;|\s/g, '')
			// Mermaid v13 は、文字の中の " も &quot; と書く
			.replaceAll('&quot;', '"')
	);
}

/** 全角と半角・矢印・引用符の、書き方の違いをなくす */
function unifySymbols(text: string): string {
	return (
		text
			.normalize('NFKC')
			// 矢印の前の「ー」は、語の終わり（サーバー→DB）か線（ーー＞）かを決められないので、一緒に扱う
			.replace(/(?<![ー=-])[ー=-]*(?:→|(?:&gt;|>)+)/g, '>')
			// 長い文は、折り返す所に「-」が入る
			.replace(/-/g, '')
			.replace(/[“”]/g, '"')
			.replace(/[‘’]/g, "'")
			.replace(/\s/g, '')
	);
}

/** 図の絵。id は描くたびに変わるので除く */
function readPicture(svg: string): string {
	const id = /\sid="([^"]+)"/.exec(svg)?.[1] ?? '';
	return (id ? svg.replaceAll(id, '') : svg).replace(/\sid="[^"]*"/g, '');
}

/** 絵が同じか、図の文字の中の、記号の書き方だけが変わったか */
function isOnlySymbolStyleChanged(before: string, after: string): boolean {
	const [a, b] = [before, after].map(readDrawnText);
	// 文字が同じでも、字下げが変わると、枝のつながり方が変わる図がある
	const [x, y] = a === b ? [before, after].map(readPicture) : [a, b];
	return unifySymbols(x) === unifySymbols(y);
}

/** 直すと半角になる記号。図に文字として出ていれば、線や箱になりそこねたものかもしれない */
const FULL_WIDTH_SYMBOL = /[→＞（［｛]|ー(?:&gt;|>)/;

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

	const drawInOrder = async (
		asIs: RepairedDrawing<T>,
		dropsClosingText: boolean,
	): Promise<RepairedDrawing<T>> => {
		/** 直す範囲を広げても同じコードなら、描き直さない */
		const widen = (previous: RepairedDrawing<T>, scope: RepairScope) => {
			const repair = repairMermaidCode(input, scope, dropsClosingText);
			return repair.repairedCode === previous.repair.repairedCode
				? previous
				: attempt(repair);
		};
		/** 直すと、文字の中の記号のほかも変わるときだけ、直したほうを選ぶ */
		const choose = (before: RepairedDrawing<T>, after: RepairedDrawing<T>) =>
			before.drawing &&
			after.drawing &&
			!isOnlySymbolStyleChanged(before.drawing.svg, after.drawing.svg)
				? after
				: before;

		if (!asIs.drawing) {
			const closed = await widen(asIs, 'blocks');
			return closed.drawing ? closed : widen(closed, 'all');
		}
		// そのまま描けても、全角の空白の字下げは枝のつながり方を変え、
		// 全角の矢印は、線にならずに文字として描かれることがある
		const indented = await widen(asIs, 'indent');
		let symbols = await widen(indented, 'symbols');
		if (
			!symbols.drawing &&
			FULL_WIDTH_SYMBOL.test(readDrawnText(asIs.drawing.svg))
		) {
			// 矢印の先の文字だった所が箱に戻ると、ラベルに引用符が要ることがある
			symbols = await widen(symbols, 'labels');
		}
		return choose(choose(asIs, indented), symbols);
	};

	const extracted = repairMermaidCode(input, 'extract');
	const kept = await drawInOrder(await attempt(extracted), false);
	if (kept.drawing) return kept;
	// 後ろの説明の文は、箱の文字かもしれないので、残すと描けないときだけ外す
	const trimmed = repairMermaidCode(input, 'extract', true);
	if (trimmed.repairedCode === extracted.repairedCode) return kept;
	const dropped = await drawInOrder(await attempt(trimmed), true);
	return dropped.drawing ? dropped : kept;
}
