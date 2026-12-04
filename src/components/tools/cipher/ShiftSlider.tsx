import { useId } from 'react';
import { ClampedNumberInput } from '@/components/common/ClampedNumberInput';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';

interface ShiftSliderProps {
	shift: number;
	maxShift: number;
	onChange: (shift: number) => void;
}

export function ShiftSlider({ shift, maxShift, onChange }: ShiftSliderProps) {
	const shiftLabelId = useId();

	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center justify-between">
				<Label
					id={shiftLabelId}
					htmlFor="shift-input"
					className="font-medium whitespace-nowrap mr-4"
				>
					シフト数:
				</Label>
				<ClampedNumberInput
					id="shift-input"
					min={1}
					max={maxShift}
					value={shift}
					onValueChange={onChange}
					className="w-16 h-8 text-center font-mono"
				/>
			</div>
			<Slider
				aria-labelledby={shiftLabelId}
				min={1}
				max={maxShift}
				step={1}
				value={[shift]}
				onValueChange={(val) => onChange(val[0])}
				className="py-1"
			/>
			<div className="flex justify-between text-xs text-muted-foreground">
				<span>1</span>
				<span>{maxShift}</span>
			</div>
		</div>
	);
}
