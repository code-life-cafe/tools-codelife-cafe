interface SegmentedToggleProps<T extends string> {
	/** グループの名前（スクリーンリーダー向け） */
	label: string;
	value: T;
	options: ReadonlyArray<{ value: T; label: string }>;
	onChange: (value: T) => void;
}

/** 2〜3個の選択肢から1つを選ぶ切り替え。選択中は aria-pressed で伝える */
export function SegmentedToggle<T extends string>({
	label,
	value,
	options,
	onChange,
}: SegmentedToggleProps<T>) {
	return (
		// biome-ignore lint/a11y/useSemanticElements: 押しボタンの集まりで、fieldset の枠と凡例の見た目を持たせない
		<div
			role="group"
			aria-label={label}
			className="flex w-full flex-wrap rounded-md bg-muted p-1 sm:w-fit"
		>
			{options.map((option) => {
				const selected = option.value === value;
				return (
					<button
						key={option.value}
						type="button"
						aria-pressed={selected}
						className={`flex-1 rounded-sm px-4 py-2 text-sm font-medium transition-colors sm:flex-none ${
							selected
								? 'bg-background shadow-sm'
								: 'text-muted-foreground hover:bg-muted-foreground/10'
						}`}
						onClick={() => onChange(option.value)}
					>
						{option.label}
					</button>
				);
			})}
		</div>
	);
}
