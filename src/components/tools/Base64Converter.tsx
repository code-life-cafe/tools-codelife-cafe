import {
	AlertTriangle,
	ArrowLeftRight,
	Download,
	Trash2,
	UploadCloud,
} from 'lucide-react';
import {
	type DragEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import CopyButton from '@/components/common/CopyButton';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { TypingErrorStatus } from '@/components/common/TypingErrorStatus';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { downloadBlob } from '@/lib/download';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import {
	decodeBase64,
	encodeBase64,
	fileToBase64,
	getBase64ByteSize,
	getByteSize,
	stripDataUriPrefix,
	validateBase64FileSize,
} from '@/lib/tools/base64';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { base64McpWebTool } from '@/lib/webmcp/tools/base64.webmcp';

export default function Base64Converter() {
	const { trackRun, trackRunDebounced } = useToolAnalytics('base64');
	const [tab, setTab] = useState('text');

	// --- WebMCP Tool Registration ---
	useEffect(() => {
		return provideToolsFromFactory([base64McpWebTool]);
	}, []);

	// Text Tab State
	const [textInput, setTextInput] = useState('');
	const textInputRef = useRef<HTMLTextAreaElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const [direction, setDirection] = useState<'encode' | 'decode'>('encode');

	// File Tab State
	// 常に完全な Data URI (data:*;base64,...) を保持し、表示用文字列は withDataUri から派生する
	const [fileRawDataUrl, setFileRawDataUrl] = useState('');
	const [withDataUri, setWithDataUri] = useState(true);
	const [dragOver, setDragOver] = useState(false);
	const [fileName, setFileName] = useState('');
	const [loading, setLoading] = useState(false);
	const [fileError, setFileError] = useState<string | null>(null);

	const fileOutput = useMemo(() => {
		if (!fileRawDataUrl) return '';
		return withDataUri ? fileRawDataUrl : stripDataUriPrefix(fileRawDataUrl);
	}, [fileRawDataUrl, withDataUri]);

	// Computed Text Result
	const textResult = useMemo(() => {
		if (!textInput.trim()) return { output: '', error: null, size: 0 };
		try {
			if (direction === 'encode') {
				const out = encodeBase64(textInput);
				return { output: out, error: null, size: getByteSize(textInput) };
			} else {
				const out = decodeBase64(textInput);
				return { output: out, error: null, size: getBase64ByteSize(textInput) };
			}
		} catch (err: unknown) {
			return {
				output: '',
				error: err instanceof Error ? err.message : String(err),
				size: 0,
			};
		}
	}, [textInput, direction]);

	// エンコード/デコードが成功して変換結果が得られた時点で実行を計測（空入力・エラー時は発火しない）
	useEffect(() => {
		if (textResult.output && !textResult.error) {
			trackRunDebounced();
		}
	}, [textResult, trackRunDebounced]);

	// ドロップ領域が input[type=file] と重なっているため、同一ファイルの1回の操作で
	// onDrop と input の onChange が両方発火しうる。直前に処理したファイルの署名を
	// 短時間だけ記憶し、同一署名の連続処理をスキップして二重計測を防ぐ。
	const lastProcessedFileRef = useRef<{
		signature: string;
		timer: ReturnType<typeof setTimeout>;
	} | null>(null);

	useEffect(() => {
		return () => {
			if (lastProcessedFileRef.current) {
				clearTimeout(lastProcessedFileRef.current.timer);
			}
		};
	}, []);

	// 最後に選択したファイルの結果だけを反映するためのリクエストID
	const loadIdRef = useRef(0);

	const processFile = useCallback(
		async (file: File, source: 'drop' | 'file-input') => {
			const sizeError = validateBase64FileSize(file.size);
			if (sizeError) {
				setFileError(sizeError);
				return;
			}
			const signature = `${file.name}:${file.size}:${file.lastModified}`;
			if (lastProcessedFileRef.current?.signature === signature) {
				return;
			}
			if (lastProcessedFileRef.current) {
				clearTimeout(lastProcessedFileRef.current.timer);
			}
			const timer = setTimeout(() => {
				lastProcessedFileRef.current = null;
			}, 300);
			lastProcessedFileRef.current = { signature, timer };

			const loadId = ++loadIdRef.current;
			setLoading(true);
			setFileError(null);
			try {
				const rawDataUrl = await fileToBase64(file, true);
				// 後から選ばれたファイルがある場合、古い読込結果は破棄する
				if (loadId !== loadIdRef.current) return;
				// ファイル名と出力は同時に更新し、常に同一ファイルのものにする
				setFileName(file.name);
				setFileRawDataUrl(rawDataUrl);
				// ファイルのBase64変換が完了した時点で実行を計測
				trackRun(source);
			} catch (_err) {
				if (loadId !== loadIdRef.current) return;
				setFileError('ファイルの読み込みに失敗しました。');
			} finally {
				if (loadId === loadIdRef.current) setLoading(false);
			}
		},
		[trackRun],
	);

	// Handlers for File Drop
	const handleDrop = useCallback(
		async (e: DragEvent<HTMLDivElement>) => {
			e.preventDefault();
			setDragOver(false);
			const file = e.dataTransfer.files[0];
			if (file) {
				await processFile(file, 'drop');
			}
		},
		[processFile],
	);

	// Download decoded text
	const downloadDecodedText = useCallback(() => {
		if (direction === 'decode' && !textResult.error && textResult.output) {
			const blob = new Blob([textResult.output], {
				type: 'text/plain;charset=utf-8',
			});
			downloadBlob(blob, 'decoded.txt');
		}
	}, [direction, textResult]);

	return (
		<div className="space-y-6">
			<Tabs value={tab} onValueChange={setTab}>
				<div className="flex justify-center sm:justify-start">
					<TabsList
						aria-label="変換する対象"
						className="mb-4 bg-muted/50 p-1 rounded-xl"
					>
						<TabsTrigger
							value="text"
							className="rounded-lg px-6 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all font-medium"
						>
							テキスト変換
						</TabsTrigger>
						<TabsTrigger
							value="file"
							className="rounded-lg px-6 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all font-medium"
						>
							ファイル変換
						</TabsTrigger>
					</TabsList>
				</div>

				{/* Text Tab */}
				<TabsContent value="text" className="space-y-6 mt-0">
					<TypingErrorStatus message={textResult.error} resetKey={textResult} />
					<div className="flex items-center gap-3 mb-4">
						<Label
							htmlFor="base64-direction"
							className="text-sm font-medium whitespace-nowrap"
						>
							{direction === 'encode'
								? 'テキスト → Base64'
								: 'Base64 → テキスト'}
						</Label>
						<Switch
							id="base64-direction"
							checked={direction === 'decode'}
							onCheckedChange={(checked) =>
								setDirection(checked ? 'decode' : 'encode')
							}
						/>
						<ArrowLeftRight className="h-4 w-4 text-muted-foreground" />
					</div>

					<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
						<div>
							<div className="flex justify-between items-center mb-2 min-h-9">
								<Label
									htmlFor="base64-text-input"
									className="text-sm font-medium block"
								>
									入力 ({direction === 'encode' ? 'プレーンテキスト' : 'Base64'}
									)
								</Label>
								{textResult.size > 0 && (
									<span className="text-xs text-muted-foreground">
										元のサイズ: 約 {textResult.size} bytes
									</span>
								)}
							</div>
							<Textarea
								ref={textInputRef}
								id="base64-text-input"
								value={textInput}
								onChange={(e) => setTextInput(e.target.value)}
								placeholder={
									direction === 'encode'
										? 'こんにちは世界'
										: '44GT44KT44Gr44Gh44Gv5LiW55WM'
								}
								className="min-h-[240px] font-mono-tool rounded-xl focus:ring-2 focus:ring-primary"
							/>
						</div>

						<div>
							<div className="flex items-center justify-between mb-2 min-h-9">
								<Label
									htmlFor="base64-text-output"
									className="text-sm font-medium"
								>
									変換結果
								</Label>
								<div className="flex gap-2">
									{direction === 'decode' &&
										textResult.output &&
										!textResult.error && (
											<Button
												variant="outline"
												size="sm"
												onClick={downloadDecodedText}
											>
												<Download className="h-4 w-4 mr-1" />
												DL
											</Button>
										)}
									<CopyButton text={textResult.output} />
									<Button
										variant="outline"
										size="sm"
										onClick={() => {
											setTextInput('');
											// 押すとボタンが無効になりフォーカスが失われるため、入力欄へ移す（#1074）
											textInputRef.current?.focus();
										}}
										disabled={!textInput}
									>
										<Trash2 className="h-4 w-4 mr-1" />
										クリア
									</Button>
								</div>
							</div>
							<Textarea
								id="base64-text-output"
								value={textResult.error ? textResult.error : textResult.output}
								readOnly
								className={`min-h-[240px] font-mono-tool rounded-xl bg-muted/50 ${
									textResult.error
										? 'text-red-500 font-bold border-red-200 bg-red-50 dark:bg-red-950/20'
										: ''
								} ${textResult.output ? 'shimmer' : ''}`}
							/>
						</div>
					</div>
				</TabsContent>

				{/* File Tab */}
				<TabsContent value="file" className="space-y-6 mt-0">
					<div className="flex items-center gap-2 mb-4">
						<Checkbox
							id="data-uri"
							checked={withDataUri}
							onCheckedChange={(checked) => setWithDataUri(checked === true)}
						/>
						<Label htmlFor="data-uri" className="text-sm cursor-pointer">
							Data URI 形式を出力する (data:image/png;base64,... など)
						</Label>
					</div>

					<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
						<div>
							<div className="flex items-center mb-2 min-h-9">
								<Label
									htmlFor="base64-file-input"
									className="text-sm font-medium block"
								>
									ファイル入力
								</Label>
							</div>
							{/* biome-ignore lint/a11y/noStaticElementInteractions: file drop zone */}
							<div
								onDrop={handleDrop}
								onDragOver={(e) => {
									e.preventDefault();
									setDragOver(true);
								}}
								onDragLeave={() => setDragOver(false)}
								className={`relative flex flex-col items-center justify-center min-h-[240px] rounded-xl border-2 border-dashed transition-colors has-[:focus-visible]:border-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary ${
									dragOver
										? 'border-primary bg-primary/5'
										: 'border-border bg-card hover:bg-muted/50'
								}`}
							>
								{loading ? (
									<div className="text-muted-foreground animate-pulse p-6">
										読み込み中...
									</div>
								) : fileName ? (
									<div className="flex flex-col items-center p-4">
										{fileRawDataUrl?.startsWith('data:image/') && (
											<img
												src={fileRawDataUrl}
												alt={fileName}
												className="max-h-32 max-w-full rounded-md object-contain mb-3 shadow-sm border border-border"
											/>
										)}
										<div className="font-medium text-primary mb-1 text-center break-all line-clamp-2 px-2">
											{fileName}
										</div>
										<div className="text-xs text-muted-foreground mt-2 text-center">
											別のファイルをドロップして上書き
										</div>
									</div>
								) : (
									<div className="text-center p-6 text-muted-foreground">
										<UploadCloud className="h-10 w-10 mx-auto mb-3 opacity-50" />
										<p className="text-sm mb-1">ファイルをここにドロップ</p>
										<p className="text-xs opacity-70">
											またはクリックして選択（※ブラウザで完結）
										</p>
									</div>
								)}
								<input
									ref={fileInputRef}
									id="base64-file-input"
									type="file"
									className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
									onChange={async (e) => {
										const file = e.target.files?.[0];
										// 同じファイルの再選択を可能にする
										e.target.value = '';
										if (file) {
											await processFile(file, 'file-input');
										}
									}}
									title="クリックしてファイルを選択"
								/>
							</div>
							{fileError && (
								<ErrorMessage
									className="mt-3"
									icon={<AlertTriangle className="h-4 w-4 shrink-0" />}
								>
									{fileError}
								</ErrorMessage>
							)}
						</div>

						<div>
							<div className="flex items-center justify-between mb-2 min-h-9">
								<Label
									htmlFor="base64-file-output"
									className="text-sm font-medium"
								>
									Base64 出力
								</Label>
								<div className="flex gap-2">
									<CopyButton text={fileOutput} />
									<Button
										variant="outline"
										size="sm"
										onClick={() => {
											setFileRawDataUrl('');
											setFileName('');
											setFileError(null);
											// 押すとボタンが無効になりフォーカスが失われるため、ファイル選択へ移す（#1074）
											fileInputRef.current?.focus();
										}}
										disabled={!fileOutput}
									>
										<Trash2 className="h-4 w-4 mr-1" />
										クリア
									</Button>
								</div>
							</div>
							<Textarea
								id="base64-file-output"
								value={fileOutput}
								readOnly
								placeholder="ファイルを選択するとBase64文字列が表示されます..."
								className={`min-h-[240px] font-mono-tool rounded-xl bg-muted/50 ${fileOutput ? 'shimmer' : ''}`}
							/>
						</div>
					</div>
				</TabsContent>
			</Tabs>
		</div>
	);
}
