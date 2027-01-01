import { X } from 'lucide-react';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { CipherAlgorithm } from '@/lib/cipher';

/** 画面のタブ。solve は方式が分からない暗号の「まとめて解読」（#1184） */
export type CipherTab = CipherAlgorithm | 'solve';

interface InputPanelProps {
	algorithm: CipherTab;
	/** 方式ごとの既定の案内文を差し替える（モールス信号の符号の種類など） */
	placeholder?: string;
	value: string;
	onChange: (value: string) => void;
	onClear: () => void;
}

const placeholders: Record<CipherTab, string> = {
	solve:
		'種類が分からない暗号を入力...（例: 「すうのとへ」「25 03 52 42 61」「... --- ...」）',
	caesar: '「こんにちは」や「Hello World」を入力...',
	rot13: '「Hello World」を入力...',
	reverse: '「テキストを反転します」を入力...',
	morse: '「SOS」や「Hello」を入力...（復号する場合は「... --- ...」）',
	'kana-grid':
		'「こんにちは」を入力...（数字から戻す場合は「25 03 52 42 61」）',
	number:
		'「HELLO」や「あいう」を入力...（数字から戻す場合は「8-5-12-12-15」）',
};

export function InputPanel({
	algorithm,
	placeholder,
	value,
	onChange,
	onClear,
}: InputPanelProps) {
	const inputRef = useRef<HTMLTextAreaElement>(null);
	return (
		<div className="relative flex flex-col h-full min-h-[200px]">
			<Textarea
				ref={inputRef}
				resize="vertical"
				className="flex-1 font-mono p-4 text-base"
				placeholder={placeholder ?? placeholders[algorithm]}
				value={value}
				onChange={(e) => onChange(e.target.value)}
			/>

			{value && (
				<Button
					variant="ghost"
					size="icon"
					className="absolute top-2 right-2 h-8 w-8 text-muted-foreground"
					onClick={() => {
						onClear();
						// 押すとボタンが消えてフォーカスが失われるため、入力欄へ移す（#1074）
						inputRef.current?.focus();
					}}
					title="クリア"
				>
					<X className="h-4 w-4" />
				</Button>
			)}

			<div className="absolute bottom-2 right-4 text-xs text-muted-foreground">
				{value.length} 文字
			</div>
		</div>
	);
}
