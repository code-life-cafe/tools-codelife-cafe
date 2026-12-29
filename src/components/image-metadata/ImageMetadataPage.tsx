import { CheckCircle2, Download, Loader2, Trash2 } from 'lucide-react';
import { useCallback, useId, useRef, useState } from 'react';
import { BatchOutcomeNotice } from '@/components/common/BatchOutcomeNotice';
import { BatchProgressBar } from '@/components/common/BatchProgressBar';
import { BusyButton } from '@/components/common/BusyButton';
import { FileDropzone } from '@/components/common/FileDropzone';
import { FormatFallbackNotice } from '@/components/common/FormatFallbackNotice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { downloadBlob } from '@/lib/download';
import { formatBytes } from '@/lib/format-bytes';
import { useBatchProcessing } from '@/lib/hooks/useBatchProcessing';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { createId } from '@/lib/tools/image-common';
import {
	MAX_METADATA_FILE_COUNT,
	type StripMetadataOptions,
	type StripMetadataResult,
	stripImageMetadata,
	validateMetadataFileCount,
	validateMetadataImageFile,
} from '@/lib/tools/image-metadata';
import { buildZip, dedupeZipNames } from '@/lib/tools/zip';

const ACCEPT = 'image/jpeg,image/png,image/webp';

type MetadataItem = {
	id: string;
	status: 'pending' | 'done' | 'error';
	error?: string;
	file: File;
	previewUrl: string;
	result?: StripMetadataResult;
	resultUrl?: string;
};

const DEFAULT_OPTIONS: StripMetadataOptions = {
	format: 'original',
	quality: 0.9,
	background: '#ffffff',
};

function releaseMetadataItem(item: MetadataItem): void {
	URL.revokeObjectURL(item.previewUrl);
	if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
}

export function ImageMetadataPage() {
	const qualityLabelId = useId();
	const { trackRun } = useToolAnalytics('image-metadata');
	const [options, setOptions] = useState<StripMetadataOptions>(DEFAULT_OPTIONS);

	const stripRef = useRef<HTMLButtonElement>(null);

	const {
		items,
		processing,
		progress,
		outcome,
		error,
		setError,
		clearOutcome,
		append,
		removeItem,
		reprocess,
		cancel,
	} = useBatchProcessing<MetadataItem>({
		fallbackErrorMessage: '処理に失敗しました。',
		releaseItem: releaseMetadataItem,
		releasePatch: (patch) => {
			if (patch.resultUrl) URL.revokeObjectURL(patch.resultUrl);
		},
		onRunComplete: () => trackRun(), // メタデータ削除実行の分析計測
	});

	const onFiles = useCallback(
		(files: File[]) => {
			setError(null);
			const countError = validateMetadataFileCount(items.length, files.length);
			if (countError) {
				setError(countError);
				return;
			}
			const next: MetadataItem[] = [];
			for (const file of files) {
				const validationError = validateMetadataImageFile(file);
				if (validationError) {
					setError(`${file.name}: ${validationError}`);
					continue;
				}
				next.push({
					id: createId(),
					status: 'pending',
					file,
					previewUrl: URL.createObjectURL(file),
				});
			}
			// 選択時は保持のみ行い、「メタデータを削除」ボタン押下まで処理を開始しない
			if (next.length > 0) append(next);
		},
		[items.length, append, setError],
	);

	const processAll = useCallback(() => {
		reprocess(
			(it) => {
				if (it.resultUrl) URL.revokeObjectURL(it.resultUrl);
				return {
					...it,
					status: 'pending' as const,
					result: undefined,
					resultUrl: undefined,
					error: undefined,
				};
			},
			async (item) => {
				const result = await stripImageMetadata(item.file, options);
				return { result, resultUrl: URL.createObjectURL(result.blob) };
			},
		);
	}, [reprocess, options]);

	const downloadAll = useCallback(async () => {
		const done = items.filter((item) => item.result);
		if (done.length === 0) return;
		if (done.length === 1 && done[0].result) {
			downloadBlob(done[0].result.blob, done[0].result.fileName);
			return;
		}
		const names = dedupeZipNames(
			done.map((item) => item.result?.fileName ?? item.file.name),
		);
		const files = done.flatMap((item, index) =>
			item.result ? [{ name: names[index], data: item.result.blob }] : [],
		);
		const zip = await buildZip(files);
		downloadBlob(zip, 'metadata-removed-images.zip');
	}, [items]);

	const doneCount = items.filter((item) => item.status === 'done').length;
	// 逐次処理は items の並び順どおりに進むため、進捗インデックスの位置にあるアイテムが処理中とみなせる
	const processingId = processing ? items[progress.done]?.id : undefined;

	return (
		<div className="space-y-6">
			<FileDropzone
				accept={ACCEPT}
				multiple
				onFileSelect={(file) => onFiles([file])}
				onFilesSelect={onFiles}
				onValidationError={setError}
				disabled={processing}
			/>

			<div className="rounded-xl border border-border bg-card p-4">
				<h2 className="font-semibold">出力設定</h2>
				<div className="mt-4 grid gap-4 md:grid-cols-3">
					<div className="space-y-2">
						<Label htmlFor="image-metadata-format">出力形式</Label>
						<Select
							value={options.format}
							onValueChange={(value) =>
								setOptions((prev) => ({
									...prev,
									format: value as StripMetadataOptions['format'],
								}))
							}
						>
							<SelectTrigger id="image-metadata-format">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="original">元の形式を維持</SelectItem>
								<SelectItem value="jpeg">JPEG</SelectItem>
								<SelectItem value="png">PNG</SelectItem>
								<SelectItem value="webp">WebP</SelectItem>
							</SelectContent>
						</Select>
					</div>
					<div className="space-y-2">
						<Label id={qualityLabelId}>
							品質: {Math.round(options.quality * 100)}%
						</Label>
						<Slider
							aria-labelledby={qualityLabelId}
							value={[Math.round(options.quality * 100)]}
							min={40}
							max={100}
							step={5}
							onValueChange={([value]) =>
								setOptions((prev) => ({ ...prev, quality: value / 100 }))
							}
						/>
					</div>
					<div className="space-y-2">
						<Label htmlFor="image-metadata-background">JPEG背景色</Label>
						<Input
							id="image-metadata-background"
							type="color"
							value={options.background}
							onChange={(event) =>
								setOptions((prev) => ({
									...prev,
									background: event.target.value,
								}))
							}
						/>
					</div>
				</div>
				<p className="mt-3 text-sm text-muted-foreground">
					Canvasで再エンコードし、Exif・GPS位置情報・カメラ情報など画像メタデータを削除します。処理はすべてブラウザ内で完結します。
				</p>
			</div>

			{error && (
				<div
					role="alert"
					className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
				>
					{error}
				</div>
			)}

			<div className="flex flex-wrap gap-3">
				<BusyButton
					ref={stripRef}
					onClick={processAll}
					busy={processing}
					disabled={items.length === 0}
				>
					{processing ? (
						<Loader2 className="mr-2 h-4 w-4 animate-spin" />
					) : (
						<CheckCircle2 className="mr-2 h-4 w-4" />
					)}
					メタデータを削除
				</BusyButton>
				<Button
					variant="secondary"
					onClick={downloadAll}
					disabled={processing || doneCount === 0}
				>
					<Download className="mr-2 h-4 w-4" />
					結果をダウンロード{doneCount > 1 ? '（ZIP）' : ''}
				</Button>
			</div>

			{processing && (
				<BatchProgressBar
					label="処理中…"
					progress={progress}
					onCancel={cancel}
					returnFocusRef={stripRef}
				/>
			)}

			<BatchOutcomeNotice
				outcome={outcome}
				successText={({ done }) =>
					`処理完了: ${done}件の画像からメタデータを削除しました。結果をダウンロードできます。`
				}
				savableCount={doneCount}
				data-testid="metadata-completion"
			/>
			<FormatFallbackNotice
				show={
					!processing &&
					items.some((item) => (item.result?.warnings.length ?? 0) > 0)
				}
				data-testid="metadata-format-fallback"
			/>

			<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
				{items.map((item) => (
					<div
						key={item.id}
						className="rounded-xl border border-border bg-card p-4"
					>
						<div className="flex gap-4">
							<img
								src={item.previewUrl}
								alt="選択した画像のプレビュー"
								className="h-24 w-24 rounded-lg object-cover"
							/>
							<div className="min-w-0 flex-1 space-y-1 text-sm">
								<p className="truncate font-medium">{item.file.name}</p>
								<p className="text-muted-foreground">
									元サイズ: {formatBytes(item.file.size)}
								</p>
								{item.id === processingId && (
									<p className="text-primary">処理中...</p>
								)}
								{item.status === 'error' && (
									<p className="text-destructive">{item.error}</p>
								)}
								{item.result && (
									<div className="space-y-1">
										<p>
											出力: {formatBytes(item.result.resultSize)}（削減{' '}
											{formatBytes(item.result.removedBytes)}）
										</p>
										<p className="text-muted-foreground">
											{item.result.width}×{item.result.height}px /{' '}
											{item.result.mimeType}
										</p>
										<a
											className="text-primary underline"
											href={item.resultUrl}
											download={item.result.fileName}
										>
											個別ダウンロード
										</a>
									</div>
								)}
							</div>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								onClick={() => {
									removeItem(item.id);
									clearOutcome();
								}}
								disabled={processing}
								aria-label="削除"
							>
								<Trash2 className="h-4 w-4" />
							</Button>
						</div>
					</div>
				))}
			</div>

			<p className="text-xs text-muted-foreground">
				最大{MAX_METADATA_FILE_COUNT}
				枚まで一括処理できます。ファイルはサーバーへ送信されません。
			</p>
		</div>
	);
}
