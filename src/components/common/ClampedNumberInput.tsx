import { type ComponentProps, useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { parseDraftInteger, settleDraftInteger } from '@/lib/number-draft';

type ClampedNumberInputProps = Omit<
	ComponentProps<typeof Input>,
	'type' | 'value' | 'onChange' | 'min' | 'max' | 'defaultValue'
> & {
	value: number;
	min: number;
	max: number;
	onValueChange: (value: number) => void;
};

/**
 * 整数の入力欄。入力途中（空・範囲外）は下書きとして表示したまま確定せず、
 * 範囲内の整数になった時点で確定する。フォーカスを外したら範囲内の値に戻す（#801）。
 */
export function ClampedNumberInput({
	value,
	min,
	max,
	onValueChange,
	onBlur,
	...props
}: ClampedNumberInputProps) {
	const [draft, setDraft] = useState(String(value));

	// スライダーなど外部から値が変わったら表示を合わせる（入力途中で同じ値なら下書きを保つ）
	useEffect(() => {
		setDraft((prev) =>
			parseDraftInteger(prev, min, max) === value ? prev : String(value),
		);
	}, [value, min, max]);

	return (
		<Input
			{...props}
			type="number"
			inputMode="numeric"
			min={min}
			max={max}
			value={draft}
			onChange={(e) => {
				const next = e.target.value;
				setDraft(next);
				const parsed = parseDraftInteger(next, min, max);
				if (parsed !== null && parsed !== value) onValueChange(parsed);
			}}
			onBlur={(e) => {
				const settled = settleDraftInteger(draft, value, min, max);
				setDraft(String(settled));
				if (settled !== value) onValueChange(settled);
				onBlur?.(e);
			}}
		/>
	);
}
