// ImageEditPage — 画像クロップ・回転・反転ツールのオーケストレーター
// FileDropzone で受け取り → CropOverlay + EditToolbar で操作 → EditPreview で確認 → DL/ZIP

import { Download, Loader2, Trash2 } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { BatchOutcomeNotice } from '@/components/common/BatchOutcomeNotice';
import { BatchProgressBar } from '@/components/common/BatchProgressBar';
import { BusyButton } from '@/components/common/BusyButton';
import { FileDropzone } from '@/components/common/FileDropzone';
import { FormatFallbackNotice } from '@/components/common/FormatFallbackNotice';
import { Button } from '@/components/ui/button';
import { downloadBlob } from '@/lib/download';
import { useBatchProcessing } from '@/lib/hooks/useBatchProcessing';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import {
	ANIMATED_FIRST_FRAME_NOTICE,
	describeExportFailure,
	detectAnimatedImage,
	LARGE_EXPORT_PIXELS,
} from '@/lib/tools/animated-image';
import { createId } from '@/lib/tools/image-common';
import {
	applyEdit,
	buildEditedZip,
	type CropRect,
	computeCenterCrop,
	DEFAULT_EDIT_OPS,
	downloadEditedFile,
	type EditOps,
	type EditResult,
	loadBitmap,
	MAX_FILE_COUNT,
	validateEditBatch,
	validateEditImageFile,
} from '@/lib/tools/image-edit';
import { CropOverlay } from './CropOverlay';
import { EditPreview } from './EditPreview';
import {
	type AspectPreset,
	aspectPresetToRatio,
	EditToolbar,
} from './EditToolbar';

const ACCEPT = 'image/jpeg,image/png,image/webp';

type EditItem = {
	id: string;
	status: 'pending' | 'done' | 'error';
	error?: string;
	file: File;
	previewUrl: string;
	bitmap: ImageBitmap | null;
};

async function prepareDownload(results: EditResult[]): Promise<() => void> {
	if (results.length === 1) return () => downloadEditedFile(results[0]);
	const zip = await buildEditedZip(results);
	return () => downloadBlob(zip, 'edited.zip');
}

function releaseEditItem(item: EditItem): void {
	URL.revokeObjectURL(item.previewUrl);
	item.bitmap?.close();
}

export default function ImageEditPage() {
	const { trackRun } = useToolAnalytics('image-edit');
	const [editOps, setEditOps] = useState<EditOps>(DEFAULT_EDIT_OPS);
	const [aspectPreset, setAspectPreset] = useState<AspectPreset>('free');
	const [crop, setCrop] = useState<CropRect | null>(null);
	const processRef = useRef<HTMLButtonElement>(null);
	// 動く画像を入れたときの知らせ（エラーではない。#1117）
	const [notice, setNotice] = useState<string | null>(null);
	// WebP を書き出せず、PNG で保存した回かどうか（#1134）
	const [formatFellBack, setFormatFellBack] = useState(false);

	const {
		items,
		processing,
		preparingOutput,
		progress,
		outcome,
		error,
		setError,
		hold,
		reprocess,
		cancel,
		clear: clearBatch,
	} = useBatchProcessing<EditItem>({
		fallbackErrorMessage: '処理に失敗しました',
		releaseItem: releaseEditItem,
		onRunComplete: () => trackRun(),
	});

	const failedItems = items.filter((it) => it.status === 'error');
	const isBatch = items.length > 1;
	const singleItem = items.length === 1 ? items[0] : null;
	const singleBitmap = singleItem?.bitmap ?? null;

	const initCrop = useCallback((bitmap: ImageBitmap, preset: AspectPreset) => {
		const ratio = aspectPresetToRatio(preset);
		if (ratio !== null) {
			const centered = computeCenterCrop(bitmap.width, bitmap.height, ratio);
			setCrop(centered ?? null);
		} else {
			setCrop({
				x: 0,
				y: 0,
				width: bitmap.width,
				height: bitmap.height,
			});
		}
	}, []);

	const handleFilesSelect = useCallback(
		async (files: File[]) => {
			// 選び直したら、前の回の保存についての知らせは消す
			setFormatFellBack(false);
			const batchCheck = validateEditBatch(files);
			if (!batchCheck.ok) {
				setError(batchCheck.message);
				return;
			}

			const valid: File[] = [];
			const errors: string[] = [];
			for (const file of files) {
				const v = validateEditImageFile(file);
				if (v.ok) valid.push(file);
				else errors.push(`${file.name}: ${v.message}`);
			}
			setError(errors.length > 0 ? errors.join('\n') : null);
			setNotice(null);
			if (valid.length === 0) return;

			const next: EditItem[] = [];
			const notices: string[] = [];
			for (const file of valid) {
				if ((await detectAnimatedImage(file)) !== null) {
					notices.push(`${file.name}: ${ANIMATED_FIRST_FRAME_NOTICE}`);
				}
				let bitmap: ImageBitmap | null = null;
				try {
					bitmap = await loadBitmap(file);
				} catch {
					errors.push(`${file.name}: 画像の読み込みに失敗しました`);
				}
				next.push({
					id: createId(),
					status: 'pending',
					file,
					previewUrl: URL.createObjectURL(file),
					bitmap,
				});
			}
			if (errors.length > 0) {
				setError(errors.join('\n'));
			}
			setNotice(notices.length > 0 ? notices.join('\n') : null);
			// ここでは保持のみ行い、処理（applyEdit）は「ダウンロード」ボタン押下まで開始しない
			hold(next);

			if (next.length === 1 && next[0].bitmap) {
				initCrop(next[0].bitmap, aspectPreset);
			} else {
				setCrop(null);
			}
		},
		[aspectPreset, initCrop, hold, setError],
	);

	const handleAspectChange = useCallback(
		(preset: AspectPreset) => {
			setAspectPreset(preset);
			if (singleBitmap) {
				const ratio = aspectPresetToRatio(preset);
				if (ratio !== null) {
					const centered = computeCenterCrop(
						singleBitmap.width,
						singleBitmap.height,
						ratio,
					);
					setCrop(centered ?? null);
				} else {
					setCrop({
						x: 0,
						y: 0,
						width: singleBitmap.width,
						height: singleBitmap.height,
					});
				}
			}
		},
		[singleBitmap],
	);

	const currentEditOps = useMemo<EditOps>(() => {
		if (singleBitmap && crop) {
			const isFullImage =
				crop.x === 0 &&
				crop.y === 0 &&
				crop.width === singleBitmap.width &&
				crop.height === singleBitmap.height;
			return {
				...editOps,
				crop: isFullImage ? undefined : crop,
			};
		}
		return editOps;
	}, [editOps, crop, singleBitmap]);

	const handleProcess = useCallback(() => {
		// 回ごとの配列に貯め、中断した回の遅れた結果が次の回のダウンロードへ混ざらないようにする
		const results: EditResult[] = [];
		setFormatFellBack(false);
		const processItem = async (item: EditItem) => {
			if (!item.bitmap) {
				throw new Error('画像の読み込みに失敗しました');
			}

			const ops = { ...editOps };

			if (isBatch) {
				const ratio = aspectPresetToRatio(aspectPreset);
				if (ratio !== null) {
					ops.crop =
						computeCenterCrop(item.bitmap.width, item.bitmap.height, ratio) ??
						undefined;
				}
			} else if (crop) {
				const isFullImage =
					crop.x === 0 &&
					crop.y === 0 &&
					crop.width === item.bitmap.width &&
					crop.height === item.bitmap.height;
				ops.crop = isFullImage ? undefined : crop;
			}

			let result: EditResult;
			try {
				result = await applyEdit(item.bitmap, ops, item.file.name);
			} catch (err) {
				// 大きな画像の失敗は、ブラウザが扱える大きさを超えたことが原因なので、そう伝える
				const { width, height } = item.bitmap;
				if (width * height > LARGE_EXPORT_PIXELS) {
					throw new Error(describeExportFailure(width, height));
				}
				throw err;
			}
			results.push(result);
			return {};
		};
		reprocess(
			(it) => ({ ...it, status: 'pending' as const, error: undefined }),
			processItem,
			async () => {
				const download = await prepareDownload(results);
				// 知らせは、実際に保存するときに出す。ZIP の作成中にキャンセル・失敗した回では出さない
				return () => {
					setFormatFellBack(results.some((r) => r.warnings.length > 0));
					download();
				};
			},
		);
	}, [reprocess, editOps, crop, isBatch, aspectPreset]);

	const handleClear = useCallback(() => {
		clearBatch();
		setNotice(null);
		setFormatFellBack(false);
		setCrop(null);
		setEditOps(DEFAULT_EDIT_OPS);
		setAspectPreset('free');
	}, [clearBatch]);

	return (
		<div className="space-y-6">
			<FileDropzone
				multiple
				onFileSelect={() => {}}
				onFilesSelect={handleFilesSelect}
				accept={ACCEPT}
				disabled={processing}
				label="画像をドラッグ＆ドロップ"
				description={`PNG / JPEG / WebP（最大${MAX_FILE_COUNT}枚・1枚50MBまで）`}
				privacyNote="画像はサーバーに送信されません。すべてブラウザ内で処理されます。"
				inputAriaLabel="編集する画像を選択"
				data-testid="image-edit-input"
			/>

			{error && (
				<div
					className="whitespace-pre-line rounded-lg border border-destructive/50 bg-destructive/5 p-3 text-sm text-destructive"
					role="alert"
				>
					{error}
				</div>
			)}

			{notice && (
				<div
					className="whitespace-pre-line rounded-lg border border-amber-500/50 bg-amber-500/5 p-3 text-sm text-amber-800 dark:text-amber-400"
					role="status"
					data-testid="edit-animated-notice"
				>
					{notice}
				</div>
			)}

			{items.length > 0 && (
				<div className="grid gap-6 lg:grid-cols-[1fr_280px]">
					{/* 左: 画像 + クロップ */}
					<div className="space-y-4">
						{singleBitmap && (
							<div className="overflow-hidden rounded-lg border border-border bg-muted/30">
								{/* 画像とクロップ枠の基準を一致させるため、箱自体を画像の縦横比にする。
								    object-contain の余白があると枠が横（縦）に伸びる（#775）。 */}
								<div
									className="relative mx-auto"
									style={{
										aspectRatio: `${singleBitmap.width} / ${singleBitmap.height}`,
										width: `min(100%, calc(60vh * ${singleBitmap.width} / ${singleBitmap.height}))`,
									}}
								>
									<img
										src={singleItem?.previewUrl}
										alt="編集対象"
										className="absolute inset-0 block size-full"
										draggable={false}
									/>
									{crop && (
										<CropOverlay
											crop={crop}
											imageWidth={singleBitmap.width}
											imageHeight={singleBitmap.height}
											aspectRatio={aspectPresetToRatio(aspectPreset)}
											onChange={setCrop}
										/>
									)}
								</div>
							</div>
						)}

						{isBatch && (
							<div className="space-y-2">
								<p className="text-sm text-muted-foreground">
									{items.length}枚の画像を選択中
									{aspectPreset !== 'free' && ' — 中央基準で最大切り抜きを適用'}
								</p>
								<div className="flex flex-wrap gap-2">
									{items.map((item) => (
										<div
											key={item.id}
											className="relative size-16 overflow-hidden rounded border border-border"
										>
											<img
												src={item.previewUrl}
												alt={item.file.name}
												className="size-full object-cover"
											/>
										</div>
									))}
								</div>
							</div>
						)}

						{/* プレビュー */}
						{singleBitmap && (
							<div className="space-y-1.5">
								<p className="text-sm font-medium text-muted-foreground">
									出力プレビュー
								</p>
								<EditPreview source={singleBitmap} editOps={currentEditOps} />
							</div>
						)}
					</div>

					{/* 右: ツールバー */}
					<div className="space-y-4">
						<EditToolbar
							editOps={editOps}
							aspectPreset={aspectPreset}
							isBatch={isBatch}
							onChange={(next) => {
								// 設定を変えたら、前の回の保存についての知らせは消す
								setFormatFellBack(false);
								setEditOps(next);
							}}
							onAspectChange={handleAspectChange}
						/>

						<div className="flex flex-col gap-2 pt-2 border-t border-border">
							<BusyButton
								ref={processRef}
								onClick={handleProcess}
								busy={processing}
								className="w-full"
							>
								{processing ? (
									<Loader2 className="size-4 animate-spin" />
								) : (
									<Download className="size-4" />
								)}
								<span className="ml-1">
									{isBatch
										? `${items.length}枚をZIPでダウンロード`
										: 'ダウンロード'}
								</span>
							</BusyButton>
							<Button
								variant="ghost"
								size="sm"
								onClick={handleClear}
								disabled={processing}
							>
								<Trash2 className="size-4" />
								<span className="ml-1">クリア</span>
							</Button>
						</div>

						{processing && (
							<BatchProgressBar
								label={preparingOutput && isBatch ? 'ZIPを作成中…' : '処理中…'}
								progress={progress}
								onCancel={cancel}
								returnFocusRef={processRef}
							/>
						)}

						<BatchOutcomeNotice
							outcome={outcome}
							successText={({ done }) =>
								`処理完了: ${done}件の画像を処理しました。`
							}
							savableCount={null}
							data-testid="edit-completion"
						/>
						<FormatFallbackNotice
							show={formatFellBack && !processing}
							data-testid="edit-format-fallback"
						/>
						{/* 失敗した画像ごとの理由。件数だけだと、何を直せばよいか分からない（#1117） */}
						{!processing && failedItems.length > 0 && (
							<ul
								className="space-y-1 text-sm text-destructive"
								data-testid="edit-failure-reasons"
							>
								{failedItems.map((item) => (
									<li key={item.id} className="break-all">
										{item.file.name}: {item.error ?? '処理に失敗しました'}
									</li>
								))}
							</ul>
						)}
					</div>
				</div>
			)}
		</div>
	);
}
