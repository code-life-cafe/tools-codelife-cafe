import { useEffect } from 'react';
import {
	TOOL_WIDTH_EXPANDED,
	TOOL_WIDTH_STANDARD,
} from '../tool-layout-width.ts';

export function applyToolLayoutWidth(expanded: boolean) {
	const container = document.getElementById('tool-layout-container');
	if (!container) return;
	const [add, remove] = expanded
		? [TOOL_WIDTH_EXPANDED, TOOL_WIDTH_STANDARD]
		: [TOOL_WIDTH_STANDARD, TOOL_WIDTH_EXPANDED];
	container.classList.remove(...remove.split(' '));
	container.classList.add(...add.split(' '));
}

/** expanded に合わせて表示幅を切り替え、ページを離れるときは標準幅へ戻す */
export function useToolLayoutWidth(expanded: boolean) {
	useEffect(() => {
		applyToolLayoutWidth(expanded);
	}, [expanded]);

	useEffect(() => () => applyToolLayoutWidth(false), []);
}
