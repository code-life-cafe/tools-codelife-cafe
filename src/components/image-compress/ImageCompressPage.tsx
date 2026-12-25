import { Package, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useRef } from 'react';
import { BatchOutcomeNotice } from '@/components/common/BatchOutcomeNotice';
import { BatchProgressBar } from '@/components/common/BatchProgressBar';
import { BusyButton } from '@/components/common/BusyButton';
import { FileDropzone } from '@/components/common/FileDropzone';
import ShareSettingsButton from '@/components/common/ShareSettingsButton';
import { Button } from '@/components/ui/button';
import { downloadBlob } from '@/lib/download';
import { useBatchProcessing } from '@/lib/hooks/useBatchProcessing';
import { useSharedUrlOpenTracking } from '@/lib/hooks/useSharedUrlOpenTracking';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import { createId } from '@/lib/tools/image-common';
import {
	type CompressOptions,
	compressImage,
	compressToTargetSize,
	MAX_FILE_COUNT,
	type ResizeMode,
	validateFileCount,
	validateImageFile,
} from '@/lib/tools/image-compress';
import { buildZip, dedupeZipNames } from '@/lib/tools/zip';
import {
	CompressOptionsPanel,
	type CompressUiOptions,
	DEFAULT_UI_OPTIONS,
	type ResizeKind,
} from './CompressOptionsPanel';
import { type CompressItem, CompressResultList } from './CompressResultList';
import { sanitizeCompressSettings } from './settingsValidation';

const ACCEPT = 'image/jpeg,image/png,image/webp';

function toResizeMode(kind: ResizeKind, value: number): ResizeMode {
	switch (kind) {
		case 'none':
			return { type: 'none' };
		case 'max-width':
			return { type: 'max-width', value };
		case 'max-height':
			return { type: 'max-height', value };
		case 'long-edge':
			return { type: 'long-edge', value };
		case 'percent':
			return { type: 'percent', value };
	}
}

function toCoreOptions(o: CompressUiOptions): CompressOptions {
	return {
		format: o.format,
		quality: o.quality,
		resize: toResizeMode(o.resizeKind, o.resizeValue),
		background: o.background,
	};
}

export function ImageCompressPage() {
	const { trackRun, trackSharedUrlOpen } = useToolAnalytics('image-compress');

	const [options, updateOptions, generateShareUrl] = useToolSettings(
		'image-compress',
		DEFAULT_UI_OPTIONS,
		sanitizeCompressSettings,
	);

	const recompressRef = useRef<HTMLButtonElement>(null);

	const {
		items,
		processing,
		progress,
		outcome,
		error,
		setError,
		clearOutcome,
		start,
		reprocess,
		cancel,
		clear,
	} = useBatchProcessing<CompressItem>({
		fallbackErrorMessage: '画像の処理に失敗しました。',
		releaseItem: (it) => {
			URL.revokeObjectURL(it.previewUrl);
			if (it.resultUrl) URL.revokeObjectURL(it.resultUrl);
		},
		releasePatch: (patch) => {
			if (patch.resultUrl) URL.revokeObjectURL(patch.resultUrl);
		},
		onRunComplete: () => trackRun(), // 圧縮実行の分析計測
	});

	useSharedUrlOpenTracking(trackSharedUrlOpen);

	/** 1ファイルを現在の設定で圧縮する */
	const compressItem = useCallback(
		async (item: CompressItem): Promise<Partial<CompressItem>> => {
			const core = toCoreOptions(options);
			const result =
				options.useTargetSize && options.format !== 'png'
					? await compressToTargetSize(item.file, options.targetKB, core)
					: await compressImage(item.file, core);
			return { result, resultUrl: URL.createObjectURL(result.blob) };
		},
		[options],
	);

	const handleFilesSelect = useCallback(
		(files: File[]) => {
			const countCheck = validateFileCount(files.length);
			if (!countCheck.ok) {
				setError(countCheck.message);
				return;
			}
			const valid: File[] = [];
			const errors: string[] = [];
			for (const file of files) {
				const v = validateImageFile(file);
				if (v.ok) valid.push(file);
				else errors.push(`${file.name}: ${v.message}`);
			}
			setError(errors.length > 0 ? errors.join('\n') : null);
			clearOutcome();
			if (valid.length === 0) return;

			const next: CompressItem[] = valid.map((file) => ({
				id: createId(),
				file,
				previewUrl: URL.createObjectURL(file),
				status: 'pending',
			}));
			start(next, compressItem);
		},
		[setError, clearOutcome, start, compressItem],
	);

	const handleRecompress = useCallback(() => {
		reprocess((it) => {
			if (it.resultUrl) URL.revokeObjectURL(it.resultUrl);
			return {
				...it,
				status: 'pending' as const,
				result: undefined,
				resultUrl: undefined,
				error: undefined,
			};
		}, compressItem);
	}, [reprocess, compressItem]);

	const handleClear = clear;

	const handleDownload = useCallback((item: CompressItem) => {
		if (item.result) downloadBlob(item.result.blob, item.result.fileName);
	}, []);

	const handleDownloadOriginal = useCallback((item: CompressItem) => {
		downloadBlob(item.file, item.file.name);
	}, []);

	const handleDownloadZip = useCallback(async () => {
		const done = items.filter(
			(
				it,
			): it is CompressItem & { result: NonNullable<CompressItem['result']> } =>
				it.status === 'done' && it.result != null,
		);
		if (done.length === 0) return;
		const names = dedupeZipNames(done.map((it) => it.result.fileName));
		const zip = await buildZip(
			done.map((it, i) => ({ name: names[i], data: it.result.blob })),
		);
		downloadBlob(zip, 'images_compressed.zip');
	}, [items]);

	const doneCount = items.filter((it) => it.status === 'done').length;

	return (
		<div className="space-y-6">
			<FileDropzone
				multiple
				onFileSelect={() => {}}
				onFilesSelect={handleFilesSelect}
				accept={ACCEPT}
				disabled={processing}
				label="画像をドラッグ＆ドロップ"
				description={`JPEG / PNG / WebP（最大${MAX_FILE_COUNT}枚・1枚50MBまで）`}
				privacyNote="画像はサーバーに送信されません。すべてブラウザ内で処理され、再エンコードによりEXIF・位置情報などのメタデータも除去されます。"
				inputAriaLabel="圧縮する画像を選択"
				data-testid="image-compress-input"
			/>

			{error && (
				<div
					className="whitespace-pre-line rounded-lg border border-destructive/50 bg-destructive/5 p-3 text-sm text-destructive"
					role="alert"
				>
					{error}
				</div>
			)}

			{items.length > 0 && (
				<>
					<CompressOptionsPanel
						options={options}
						disabled={processing}
						onChange={updateOptions}
					/>

					<div className="flex flex-wrap items-center gap-2">
						<BusyButton
							ref={recompressRef}
							onClick={handleRecompress}
							busy={processing}
						>
							<RefreshCw className="h-4 w-4" />
							<span className="ml-1">この設定で再圧縮</span>
						</BusyButton>
						<ShareSettingsButton
							getShareUrl={generateShareUrl}
							disabled={processing}
							labelClassName="ml-1"
						/>
						{doneCount >= 2 && (
							<Button
								variant="outline"
								onClick={handleDownloadZip}
								disabled={processing}
							>
								<Package className="h-4 w-4" />
								<span className="ml-1">ZIPでまとめてダウンロード</span>
							</Button>
						)}
						<Button variant="ghost" onClick={handleClear} disabled={processing}>
							<Trash2 className="h-4 w-4" />
							<span className="ml-1">クリア</span>
						</Button>
					</div>

					{processing && (
						<BatchProgressBar
							label="圧縮中…"
							progress={progress}
							onCancel={cancel}
							returnFocusRef={recompressRef}
						/>
					)}

					<BatchOutcomeNotice
						outcome={outcome}
						failureLabel="変換完了"
						successText={({ done }) =>
							`変換完了: ${done}件の画像を処理しました。結果を確認してダウンロードできます。`
						}
						detail="処理はブラウザ内で完了しています。必要な画像をダウンロードしてください。"
						savableCount={doneCount}
						data-testid="compress-completion"
					/>

					<CompressResultList
						items={items}
						processing={processing}
						onDownload={handleDownload}
						onDownloadOriginal={handleDownloadOriginal}
					/>
				</>
			)}
		</div>
	);
}
