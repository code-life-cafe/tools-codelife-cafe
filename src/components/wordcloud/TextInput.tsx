import { Trash2 } from 'lucide-react';
import { type ChangeEvent, useRef, useState } from 'react';
import { FileDropzone } from '@/components/common/FileDropzone';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { MAX_INPUT_CHARS } from '@/lib/tools/wordcloud/index.ts';

interface TextInputProps {
	text: string;
	onTextChange: (text: string) => void;
	onClear: () => void;
	disabled?: boolean;
}

export function TextInput({
	text,
	onTextChange,
	onClear,
	disabled,
}: TextInputProps) {
	const [fileError, setFileError] = useState<string | null>(null);
	const inputRef = useRef<HTMLTextAreaElement>(null);

	// 形式・サイズ（500,000文字のUTF-8最大バイト数に相当する2MB）は FileDropzone が読込前に検証する
	const handleFileSelect = (file: File) => {
		setFileError(null);
		const reader = new FileReader();
		reader.onload = (e) => {
			const content = e.target?.result;
			if (typeof content === 'string') {
				onTextChange(content);
			}
		};
		reader.readAsText(file, 'UTF-8');
	};

	return (
		<div className="space-y-4">
			<div className="flex items-center justify-between">
				<label
					htmlFor="wordcloud-text-input"
					className="text-sm font-medium text-foreground"
				>
					解析対象テキスト
				</label>
				<div className="flex items-center gap-3">
					<span
						className={`text-xs ${text.length > MAX_INPUT_CHARS ? 'text-destructive font-bold' : 'text-muted-foreground'}`}
					>
						{text.length.toLocaleString()} / {MAX_INPUT_CHARS.toLocaleString()}{' '}
						文字
					</span>
					{text.length > 0 && (
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								setFileError(null);
								onClear();
								// 押すとボタンが消えてフォーカスが失われるため、入力欄へ移す（#1074）
								inputRef.current?.focus();
							}}
							disabled={disabled}
							className="h-8 px-2 text-xs text-muted-foreground"
						>
							<Trash2 className="mr-1 h-3.5 w-3.5" />
							クリア
						</Button>
					)}
				</div>
			</div>

			<Textarea
				ref={inputRef}
				id="wordcloud-text-input"
				value={text}
				onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
					onTextChange(e.target.value)
				}
				placeholder="ここに解析したい日本語テキストを貼り付けてください（例: 問い合わせの自由記述、アンケート結果、議事録、ブログ記事など）"
				rows={8}
				disabled={disabled}
				className="font-mono text-sm leading-relaxed"
			/>

			<div className="pt-2">
				<FileDropzone
					onFileSelect={handleFileSelect}
					onValidationError={setFileError}
					accept=".txt,.csv,.md,text/plain,text/csv,text/markdown"
					maxSizeBytes={2 * 1024 * 1024}
					validationMessage="ファイルサイズが上限（2MB）を超えています。"
					label="テキストファイルをドロップして読み込み"
					description=".txt, .csv, .md ファイルに対応（UTF-8, 上限2MB）"
					privacyNote="入力した文章やファイルは外部に送信されません"
					disabled={disabled}
				/>
				{fileError && (
					<p
						role="alert"
						className="mt-2 text-sm text-destructive"
						data-testid="wordcloud-file-error"
					>
						{fileError}
					</p>
				)}
			</div>
		</div>
	);
}
