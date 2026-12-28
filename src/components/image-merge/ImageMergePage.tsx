// ImageMergePage — 画像連結・コンタクトシートツールのオーケストレーター
// すべてブラウザ内（Canvas API）で処理し、画像はサーバーに送信されない。
// プレビューと出力は同一の computeLayout / drawMerged から生成し乖離させない。
// プレビューは画素数が大きいときだけ縮小して描く（出力はフル解像度。#738）。

import { Copy, Download, Loader2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BusyButton } from '@/components/common/BusyButton';
import { FileDropzone } from '@/components/common/FileDropzone';
import { FormatFallbackNotice } from '@/components/common/FormatFallbackNotice';
import { Button } from '@/components/ui/button';
import { downloadBlob } from '@/lib/download';
import { useSingleResultProcessing } from '@/lib/hooks/useSingleResultProcessing.ts';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { resolveEncodedFormat } from '@/lib/image-canvas';
import {
	extractPastedImages,
	shouldLeavePasteToTarget,
} from '@/lib/image-paste';
import { createId } from '@/lib/tools/image-common';
import {
	assertCanvasWithinLimit,
	buildMergedFilename,
	canCopyImageToClipboard,
	computeLayout,
	computePreviewScale,
	copyRenderedPngToClipboard,
	createPreviewBitmap,
	DEFAULT_MERGE_OPTIONS,
	drawMerged,
	exportCanvas,
	type ImageSize,
	loadImageBitmap,
	MAX_FILE_COUNT,
	type MergeOptions,
	mergeImages,
	releaseCanvas,
	scaleLayout,
	validateBatch,
	validateImageFile,
	waitForNextPaint,
} from '@/lib/tools/image-merge';
import { MergeOptionsPanel } from './MergeOptionsPanel';
import { type MergeImageItem, SortableImageList } from './SortableImageList';

const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif';

// bitmap は出力用のフル解像度。previewBitmap は大きい画像だけ持つプレビュー描画用の縮小版（#738）
type LoadedItem = MergeImageItem & {
	bitmap: ImageBitmap;
	previewBitmap: ImageBitmap | null;
};

function releaseItem(it: LoadedItem) {
	URL.revokeObjectURL(it.previewUrl);
	it.bitmap.close();
	it.previewBitmap?.close();
}

export function ImageMergePage() {
	const { trackRun } = useToolAnalytics('image-merge');
	const [items, setItems] = useState<LoadedItem[]>([]);
	const [options, setOptions] = useState<MergeOptions>(DEFAULT_MERGE_OPTIONS);
	const [outputSize, setOutputSize] = useState<{
		width: number;
		height: number;
	} | null>(null);
	// 画像の読み込み中フラグ（結合結果の生成・ダウンロードは useSingleResultProcessing が管理）
	const [loadingFiles, setLoadingFiles] = useState(false);
	// ファイル受付時のエラー（非対応形式・上限超過・デコード失敗）。
	// プレビュー/書き出しのエラー（useSingleResultProcessing の error）とは責務を分け、
	// 正常分のプレビューが完成しても拒否したファイルの通知が消えないようにする。
	// 次のファイル追加か「すべてクリア」で更新・解除する。
	const [fileError, setFileError] = useState<string | null>(null);
	// WebP を書き出せず、PNG で保存したかどうか（#1134）
	const [formatFellBack, setFormatFellBack] = useState(false);
	// 結果（結合画像）はダウンロード後にUIで参照しないため、React状態に保持しない
	const { processing, error, setError, run } = useSingleResultProcessing<void>({
		fallbackErrorMessage: '画像の書き出しに失敗しました。',
		onRunComplete: trackRun,
	});
	// クリップボードへのコピー（#790）。結果は通知だけで、画像は保持しない
	const [copying, setCopying] = useState(false);
	const [copyNotice, setCopyNotice] = useState<{
		kind: 'success' | 'error';
		message: string;
	} | null>(null);
	const busy = loadingFiles || processing || copying;
	const busyRef = useRef(false);
	busyRef.current = busy;

	const canvasRef = useRef<HTMLCanvasElement>(null);
	const itemsRef = useRef<LoadedItem[]>([]);
	itemsRef.current = items;

	// アンマウント時に object URL と ImageBitmap を解放する
	useEffect(() => {
		return () => {
			for (const it of itemsRef.current) releaseItem(it);
		};
	}, []);

	// プレビュー（= 出力）を再描画する。items / options 変更時に走る。
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		// 画像や設定が変わったら、前の結果に対するコピー通知と、保存形式の知らせは消す
		setCopyNotice(null);
		setFormatFellBack(false);
		if (items.length === 0) {
			const ctx = canvas.getContext('2d');
			canvas.width = 0;
			canvas.height = 0;
			ctx?.clearRect(0, 0, canvas.width, canvas.height);
			setOutputSize(null);
			setError(null);
			return;
		}

		// 操作（余白・並び替えなど）の直後の描画を待たせないよう、プレビューの描き直しは
		// 次のフレームを描いた後に回す（#738）。連続した変更は最後の1回だけ描く。
		let frame = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const draw = () => {
			const sizes: ImageSize[] = items.map((it) => ({
				width: it.width,
				height: it.height,
			}));
			const layout = computeLayout(sizes, options);
			try {
				// 上限チェックは出力（フル解像度）のレイアウトで行い、ダウンロード時と同じ判定にする
				assertCanvasWithinLimit(layout);
				// プレビューは縮小レイアウトで表示用canvasへ直接描く（#738）。
				// フル解像度の結合を毎回作ると、スマホ写真数枚で次の描画まで1〜2秒かかっていた。
				// 出力サイズの表示とダウンロードはフル解像度のまま。
				const preview = scaleLayout(
					layout,
					computePreviewScale(layout.width, layout.height),
				);
				const ctx = canvas.getContext('2d');
				if (!ctx) {
					throw new Error('Canvas 2D コンテキストの取得に失敗しました');
				}
				canvas.width = preview.width;
				canvas.height = preview.height;
				drawMerged(
					ctx,
					items.map((it) => it.previewBitmap ?? it.bitmap),
					preview,
					options,
				);
				setOutputSize({ width: layout.width, height: layout.height });
				setError(null);
			} catch (err) {
				setOutputSize(null);
				setError(
					err instanceof Error
						? err.message
						: 'プレビューの生成に失敗しました。',
				);
			}
		};
		frame = requestAnimationFrame(() => {
			timer = setTimeout(draw, 0);
		});
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(timer);
		};
	}, [items, options, setError]);

	const handleFilesSelect = useCallback(async (files: File[]) => {
		const existing = itemsRef.current;
		const totalCount = existing.length + files.length;
		const totalSize =
			existing.reduce((sum, it) => sum + it.file.size, 0) +
			files.reduce((sum, f) => sum + f.size, 0);
		const batchCheck = validateBatch(totalCount, totalSize);
		if (!batchCheck.ok) {
			setFileError(batchCheck.message);
			return;
		}

		const valid: File[] = [];
		const errors: string[] = [];
		for (const file of files) {
			const v = validateImageFile(file);
			if (v.ok) valid.push(file);
			else errors.push(`${file.name}: ${v.message}`);
		}
		if (valid.length === 0) {
			setFileError(errors.join('\n'));
			return;
		}

		setLoadingFiles(true);
		const loaded: LoadedItem[] = [];
		for (const file of valid) {
			try {
				const bitmap = await loadImageBitmap(file);
				let previewBitmap: ImageBitmap | null = null;
				try {
					previewBitmap = await createPreviewBitmap(bitmap);
				} catch {
					// 縮小に失敗してもフル解像度から描けるため、プレビューは元画像で続ける
				}
				loaded.push({
					id: createId(),
					file,
					previewUrl: URL.createObjectURL(file),
					width: bitmap.width,
					height: bitmap.height,
					bitmap,
					previewBitmap,
				});
			} catch {
				errors.push(`${file.name}: 画像の読み込みに失敗しました。`);
			}
		}
		setLoadingFiles(false);
		setFileError(errors.length > 0 ? errors.join('\n') : null);
		if (loaded.length > 0) {
			setItems((prev) => [...prev, ...loaded]);
		}
	}, []);

	// 貼り付け（Ctrl+V / ⌘V）で画像を追加する（#790）。paste イベントだけを使い、
	// クリップボードの読み取り許可は求めない。画像を含まない貼り付けと、
	// 文字入力欄への文字を含む貼り付けは既定の動作のままにする。数値欄にフォーカスが
	// 残っていても、画像だけの貼り付けは画像として受ける（#855）。
	useEffect(() => {
		const onPaste = (event: ClipboardEvent) => {
			const images = extractPastedImages(event.clipboardData);
			if (images.length === 0) return;
			if (
				shouldLeavePasteToTarget(
					event.target as HTMLElement | null,
					event.clipboardData,
				)
			) {
				return;
			}
			event.preventDefault();
			if (busyRef.current) return;
			void handleFilesSelect(images);
		};
		document.addEventListener('paste', onPaste);
		return () => document.removeEventListener('paste', onPaste);
	}, [handleFilesSelect]);

	const handleReorder = useCallback((from: number, to: number) => {
		setItems((prev) => {
			if (to < 0 || to >= prev.length) return prev;
			const next = [...prev];
			const [moved] = next.splice(from, 1);
			next.splice(to, 0, moved);
			return next;
		});
	}, []);

	// 最後の1枚の削除・すべてクリアで一覧が空になったら、フォーカスを画像の追加（ドロップゾーン）へ移す（#813）
	const dropzoneRef = useRef<HTMLDivElement>(null);
	const focusDropzoneRef = useRef(false);
	useEffect(() => {
		if (items.length > 0 || !focusDropzoneRef.current) return;
		focusDropzoneRef.current = false;
		dropzoneRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
	}, [items]);

	const handleRemove = useCallback((id: string) => {
		if (itemsRef.current.length === 1) focusDropzoneRef.current = true;
		setItems((prev) => {
			const target = prev.find((it) => it.id === id);
			if (target) releaseItem(target);
			return prev.filter((it) => it.id !== id);
		});
	}, []);

	const handleClear = useCallback(() => {
		for (const it of itemsRef.current) releaseItem(it);
		focusDropzoneRef.current = true;
		setItems([]);
		setFileError(null);
		setError(null);
		setOutputSize(null);
		setFormatFellBack(false);
	}, [setError]);

	const handleDownload = useCallback(async () => {
		const canvas = canvasRef.current;
		if (!canvas || items.length === 0) return;

		setFormatFellBack(false);
		await run(1, async () => {
			// 処理中の表示を先に描き、フル解像度の結合はその後に行う（#816。スマホのINP対策）
			await waitForNextPaint();
			const sizes: ImageSize[] = items.map((it) => ({
				width: it.width,
				height: it.height,
			}));
			const layout = computeLayout(sizes, options);
			const merged = mergeImages(
				items.map((it) => it.bitmap),
				layout,
				options,
			);
			try {
				const blob = await exportCanvas(merged, options);
				// WebP を書き出せないブラウザは PNG を返す。名前は実際の形式から付ける（#1134）
				const encoded = resolveEncodedFormat(blob, options.output);
				setFormatFellBack(encoded !== options.output);
				downloadBlob(blob, buildMergedFilename(encoded));
			} finally {
				releaseCanvas(merged);
			}
		});
	}, [items, options, run]);

	const handleCopy = useCallback(async () => {
		if (items.length === 0) return;
		if (!canCopyImageToClipboard()) {
			setCopyNotice({
				kind: 'error',
				message:
					'このブラウザは画像のコピーに対応していません。ダウンロードを使ってください。',
			});
			return;
		}
		setCopying(true);
		try {
			const sizes: ImageSize[] = items.map((it) => ({
				width: it.width,
				height: it.height,
			}));
			const layout = computeLayout(sizes, options);
			// 結合は次の描画の後に回す（#816）。ClipboardItem はこの操作の中で同期的に作られる
			await copyRenderedPngToClipboard(() =>
				mergeImages(
					items.map((it) => it.bitmap),
					layout,
					options,
				),
			);
			setCopyNotice({
				kind: 'success',
				message: `結合画像をPNGでコピーしました（${layout.width}×${layout.height}px）。`,
			});
			trackRun();
		} catch {
			setCopyNotice({
				kind: 'error',
				message:
					'クリップボードへのコピーに失敗しました。ダウンロードを使ってください。',
			});
		} finally {
			setCopying(false);
		}
	}, [items, options, trackRun]);

	// ファイル受付エラーとプレビュー/書き出しエラーは独立に発生しうるため、両方をまとめて表示する
	const alertMessage = [fileError, error].filter(Boolean).join('\n');

	return (
		<div className="space-y-6">
			<div ref={dropzoneRef}>
				<FileDropzone
					multiple
					onFileSelect={() => {}}
					onFilesSelect={(files) => void handleFilesSelect(files)}
					onValidationError={setFileError}
					accept={ACCEPT}
					disabled={busy}
					label="画像をドラッグ＆ドロップ"
					description={`クリックして選択、または貼り付け（Ctrl+V）でも追加できます（最大${MAX_FILE_COUNT}枚）`}
					privacyNote="画像はサーバーに送信されません。すべてブラウザ内で処理されます。"
					inputAriaLabel="結合する画像を選択"
					data-testid="image-merge-input"
				/>
			</div>

			{alertMessage && (
				<div
					role="alert"
					className="whitespace-pre-wrap rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
				>
					{alertMessage}
				</div>
			)}

			{/*
				一覧・オプション・プレビューは画像の有無に関係なく常に表示し、高さを先に確保する。
				ファイル選択ダイアログやドロップの後は「直前の操作」と見なされないため、
				初回追加でこの領域が挿入されると下の本文が押し下げられてCLSになる（#517）。
			*/}
			<div className="space-y-2">
				<div className="flex items-center justify-between">
					<p className="text-sm font-semibold">
						画像一覧（{items.length}枚 / ドラッグまたは矢印で並び替え）
					</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={handleClear}
						disabled={busy || items.length === 0}
					>
						<Trash2 className="mr-1 h-4 w-4" />
						すべてクリア
					</Button>
				</div>
				{/* 画像カード1段分（約171px）を空の状態でも確保する */}
				<div className="min-h-[172px]" data-testid="merge-image-list-area">
					{items.length > 0 ? (
						<SortableImageList
							items={items}
							disabled={busy}
							onReorder={handleReorder}
							onRemove={handleRemove}
						/>
					) : (
						<p className="flex h-[172px] items-center justify-center rounded-lg border border-dashed border-border px-4 text-center text-sm text-muted-foreground">
							まだ画像がありません。上の枠から画像を追加してください。
						</p>
					)}
				</div>
			</div>

			<MergeOptionsPanel
				options={options}
				disabled={busy}
				onChange={setOptions}
			/>

			<div className="space-y-2">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<p className="text-sm font-semibold">プレビュー</p>
					<div className="flex flex-wrap items-center gap-2">
						<BusyButton
							type="button"
							variant="outline"
							onClick={() => void handleCopy()}
							busy={busy}
							disabled={!busy && (items.length === 0 || !outputSize)}
						>
							{copying ? (
								<Loader2 className="mr-1 h-4 w-4 animate-spin" />
							) : (
								<Copy className="mr-1 h-4 w-4" />
							)}
							結合画像をコピー
						</BusyButton>
						<BusyButton
							type="button"
							onClick={() => void handleDownload()}
							busy={busy}
							disabled={!busy && (items.length === 0 || !outputSize)}
						>
							{busy && !copying ? (
								<Loader2 className="mr-1 h-4 w-4 animate-spin" />
							) : (
								<Download className="mr-1 h-4 w-4" />
							)}
							結合画像をダウンロード
						</BusyButton>
					</div>
				</div>
				{/* 出力サイズは別の行に置き、表示の有無で見出しの折り返しが変わらないようにする */}
				<p className="min-h-5 text-sm text-muted-foreground">
					{outputSize
						? `出力サイズ: ${outputSize.width}×${outputSize.height}px`
						: '画像を追加すると出力サイズを表示します'}
				</p>
				<p className="text-xs text-muted-foreground">
					コピーは出力形式の設定にかかわらずPNGになります。
				</p>
				{/* コピーの結果。高さを先に確保し、表示の有無で下のプレビューを動かさない */}
				<p
					role="status"
					data-testid="merge-copy-status"
					className={`min-h-5 text-sm ${
						copyNotice?.kind === 'error'
							? 'text-destructive'
							: 'text-muted-foreground'
					}`}
				>
					{copyNotice?.message ?? ''}
				</p>
				<FormatFallbackNotice
					show={formatFellBack}
					data-testid="merge-format-fallback"
				/>
				<div className="min-h-[200px] overflow-auto rounded-lg border border-border bg-[repeating-conic-gradient(#0001_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-4">
					{!outputSize && (
						<p className="flex h-[166px] items-center justify-center text-center text-sm text-muted-foreground">
							結合結果のプレビューがここに表示されます
						</p>
					)}
					<canvas
						ref={canvasRef}
						data-testid="merge-preview-canvas"
						aria-label="結合プレビュー"
						className={
							outputSize ? 'mx-auto block h-auto max-w-full' : 'hidden'
						}
					/>
				</div>
			</div>
		</div>
	);
}

export default ImageMergePage;
