// ImageToPdf — 画像→PDF変換ツール
// 複数の画像（JPEG / PNG / WebP）を並べ替え、用紙サイズ・向き・余白を指定して1つのPDFにする。
// すべてブラウザ内で処理し、画像はサーバーに送信されない。

import { Download, FileImage, Loader2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FileDropzone } from '@/components/common/FileDropzone';
import { SortableImageList } from '@/components/image-merge/SortableImageList';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { downloadBlob } from '@/lib/download';
import { formatBytes } from '@/lib/format-bytes';
import { useSingleResultProcessing } from '@/lib/hooks/useSingleResultProcessing';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import { createId } from '@/lib/tools/image-common';
import {
	buildImagePdf,
	checkBatch,
	checkImageFile,
	DEFAULT_IMAGE_TO_PDF_SETTINGS,
	type ImagePdfInput,
	MARGIN_IDS,
	MARGIN_LABELS,
	MAX_FILES,
	ORIENTATION_LABELS,
	outputFileName,
	PAGE_ORIENTATIONS,
	PAGE_SIZE_IDS,
	PAGE_SIZE_LABELS,
	type SupportedImageMime,
	sanitizeImageToPdfSettings,
} from '@/lib/tools/image-to-pdf';

const ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';

type Item = {
	id: string;
	file: File;
	mime: SupportedImageMime;
	previewUrl: string;
};

type PdfResult = {
	blob: Blob;
	fileName: string;
	pageCount: number;
};

/** WebP をブラウザ内で PNG（可逆）に変換する。pdf-lib は WebP を埋め込めないため */
async function webpToPng(file: File): Promise<Uint8Array> {
	const bitmap = await createImageBitmap(file);
	try {
		const canvas = document.createElement('canvas');
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('canvas');
		ctx.drawImage(bitmap, 0, 0);
		const blob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, 'image/png'),
		);
		canvas.width = 0;
		canvas.height = 0;
		if (!blob || blob.size === 0) throw new Error('encode');
		return new Uint8Array(await blob.arrayBuffer());
	} finally {
		bitmap.close();
	}
}

async function toPdfInput(item: Item): Promise<ImagePdfInput> {
	if (item.mime === 'image/webp') {
		try {
			return {
				name: item.file.name,
				bytes: await webpToPng(item.file),
				mime: 'image/png',
			};
		} catch {
			throw new Error(
				`${item.file.name}: 画像を読み込めませんでした。ファイルが破損している可能性があります。`,
			);
		}
	}
	return {
		name: item.file.name,
		bytes: new Uint8Array(await item.file.arrayBuffer()),
		mime: item.mime,
	};
}

export default function ImageToPdf() {
	const { trackRun } = useToolAnalytics('image-to-pdf');
	const [settings, updateSettings] = useToolSettings(
		'image-to-pdf',
		DEFAULT_IMAGE_TO_PDF_SETTINGS,
		sanitizeImageToPdfSettings,
	);
	const [items, setItems] = useState<Item[]>([]);
	const [adding, setAdding] = useState(false);
	// 画像の追加時のエラー（非対応形式・上限超過）。変換時のエラーとは分けて表示する
	const [fileError, setFileError] = useState<string | null>(null);
	const {
		processing,
		progress,
		result,
		clearResult,
		error,
		setError,
		run,
		cancel,
	} = useSingleResultProcessing<PdfResult>({
		fallbackErrorMessage: 'PDFの作成に失敗しました。',
	});

	const itemsRef = useRef<Item[]>([]);
	itemsRef.current = items;
	// 「すべてクリア」で進め、処理中にクリアされた結果を自動ダウンロードしないためのトークン
	const sessionRef = useRef(0);
	const dropzoneRef = useRef<HTMLDivElement>(null);
	const focusDropzoneRef = useRef(false);

	useEffect(() => {
		return () => {
			for (const it of itemsRef.current) URL.revokeObjectURL(it.previewUrl);
		};
	}, []);

	// 最後の1枚の削除・すべてクリアで一覧が空になったら、フォーカスを画像の追加へ移す
	useEffect(() => {
		if (items.length > 0 || !focusDropzoneRef.current) return;
		focusDropzoneRef.current = false;
		dropzoneRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
	}, [items]);

	const handleFilesSelect = useCallback(
		async (files: File[]) => {
			setFileError(null);
			setError(null);
			clearResult();
			const current = itemsRef.current;
			const batchError = checkBatch(
				current.length + files.length,
				current.reduce((sum, it) => sum + it.file.size, 0) +
					files.reduce((sum, f) => sum + f.size, 0),
			);
			if (batchError) {
				setFileError(batchError);
				return;
			}
			const session = sessionRef.current;
			setAdding(true);
			const errors: string[] = [];
			const accepted: Item[] = [];
			try {
				for (const file of files) {
					const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
					const check = checkImageFile(file.size, head);
					if (!check.ok) {
						errors.push(`${file.name}: ${check.message}`);
						continue;
					}
					accepted.push({
						id: createId(),
						file,
						mime: check.mime,
						previewUrl: URL.createObjectURL(file),
					});
				}
			} finally {
				if (session === sessionRef.current) setAdding(false);
			}
			// 読み込み中に「すべてクリア」された場合は追加しない
			if (session !== sessionRef.current) {
				for (const it of accepted) URL.revokeObjectURL(it.previewUrl);
				return;
			}
			if (errors.length > 0) setFileError(errors.join('\n'));
			if (accepted.length > 0) setItems((prev) => [...prev, ...accepted]);
		},
		[clearResult, setError],
	);

	const handleReorder = useCallback(
		(from: number, to: number) => {
			if (processing) return;
			clearResult();
			setItems((prev) => {
				if (to < 0 || to >= prev.length) return prev;
				const next = [...prev];
				const [moved] = next.splice(from, 1);
				next.splice(to, 0, moved);
				return next;
			});
		},
		[processing, clearResult],
	);

	const handleRemove = useCallback(
		(id: string) => {
			if (itemsRef.current.length === 1) focusDropzoneRef.current = true;
			clearResult();
			setItems((prev) => {
				const target = prev.find((it) => it.id === id);
				if (target) URL.revokeObjectURL(target.previewUrl);
				return prev.filter((it) => it.id !== id);
			});
		},
		[clearResult],
	);

	const handleClear = useCallback(() => {
		sessionRef.current++;
		cancel();
		for (const it of itemsRef.current) URL.revokeObjectURL(it.previewUrl);
		focusDropzoneRef.current = true;
		setItems([]);
		setAdding(false);
		setFileError(null);
		setError(null);
		clearResult();
	}, [cancel, clearResult, setError]);

	const handleRun = useCallback(async () => {
		const targets = itemsRef.current;
		if (targets.length === 0) return;
		const runSettings = settings;
		const session = sessionRef.current;
		const fileName = outputFileName(targets.map((it) => it.file.name));
		await run(targets.length, async (onProgress) => {
			// bytes はこのスコープ内のみで保持し、作成完了後に参照を解放する
			const inputs: ImagePdfInput[] = [];
			for (const item of targets) inputs.push(await toPdfInput(item));
			const bytes = await buildImagePdf(inputs, runSettings, onProgress);
			inputs.length = 0;
			trackRun();
			const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], {
				type: 'application/pdf',
			});
			// 処理中に「すべてクリア」された場合はダウンロードしない
			if (session === sessionRef.current) downloadBlob(blob, fileName);
			return { blob, fileName, pageCount: targets.length };
		});
	}, [settings, run, trackRun]);

	const busy = processing || adding;
	const canRun = !busy && items.length > 0;
	const fitPage = settings.pageSize === 'fit';

	return (
		<div className="space-y-6">
			<div ref={dropzoneRef}>
				<FileDropzone
					multiple
					onFileSelect={() => {}}
					onFilesSelect={(files) => void handleFilesSelect(files)}
					accept={ACCEPT}
					disabled={busy}
					label="画像をドラッグ＆ドロップ"
					description={`JPEG / PNG / WebP（最大${MAX_FILES}枚・1枚50MBまで）`}
					privacyNote="画像はサーバーに送信されません。すべてブラウザ内で処理されます。"
					inputAriaLabel="PDFにする画像を選択"
					data-testid="image-to-pdf-input"
				/>
			</div>

			{fileError && (
				<div
					className="whitespace-pre-line rounded-lg border border-destructive/50 bg-destructive/5 p-3 text-sm text-destructive"
					role="alert"
					data-testid="image-to-pdf-file-error"
				>
					{fileError}
				</div>
			)}

			{adding && (
				<div className="flex items-center gap-2 text-sm text-muted-foreground">
					<Loader2 className="h-4 w-4 animate-spin text-primary" />
					<span>画像を読み込み中…</span>
				</div>
			)}

			{items.length > 0 && (
				<div className="space-y-2">
					<p className="text-sm text-muted-foreground">
						{items.length}
						枚（1枚＝1ページ）。ドラッグまたは矢印ボタンで順番を変えられます。
					</p>
					<SortableImageList
						items={items}
						disabled={busy}
						label="PDFにする画像の一覧（順序を変更できます）"
						onReorder={handleReorder}
						onRemove={handleRemove}
					/>
				</div>
			)}

			{items.length > 0 && (
				<div className="grid gap-4 sm:grid-cols-2">
					<div className="space-y-2 sm:col-span-2">
						<p className="text-sm font-medium" id="image-to-pdf-size-label">
							ページサイズ
						</p>
						<ToggleGroup
							type="single"
							variant="outline"
							className="flex-wrap justify-start"
							value={settings.pageSize}
							onValueChange={(v) => {
								const next = PAGE_SIZE_IDS.find((id) => id === v);
								if (next) {
									updateSettings({ pageSize: next });
									clearResult();
								}
							}}
							aria-labelledby="image-to-pdf-size-label"
							disabled={busy}
						>
							{PAGE_SIZE_IDS.map((id) => (
								<ToggleGroupItem
									key={id}
									value={id}
									aria-label={PAGE_SIZE_LABELS[id]}
								>
									{PAGE_SIZE_LABELS[id]}
								</ToggleGroupItem>
							))}
						</ToggleGroup>
					</div>

					<div className="space-y-2">
						<p
							className="text-sm font-medium"
							id="image-to-pdf-orientation-label"
						>
							向き
						</p>
						<ToggleGroup
							type="single"
							variant="outline"
							value={settings.orientation}
							onValueChange={(v) => {
								const next = PAGE_ORIENTATIONS.find((id) => id === v);
								if (next) {
									updateSettings({ orientation: next });
									clearResult();
								}
							}}
							aria-labelledby="image-to-pdf-orientation-label"
							aria-describedby="image-to-pdf-orientation-hint"
							disabled={busy || fitPage}
						>
							{PAGE_ORIENTATIONS.map((id) => (
								<ToggleGroupItem
									key={id}
									value={id}
									aria-label={ORIENTATION_LABELS[id]}
								>
									{ORIENTATION_LABELS[id]}
								</ToggleGroupItem>
							))}
						</ToggleGroup>
						<p
							id="image-to-pdf-orientation-hint"
							className="text-xs text-muted-foreground"
						>
							{fitPage
								? '「画像に合わせる」では画像の向きのままになります。'
								: '「自動」は横長の画像を横向き、それ以外を縦向きのページにします。'}
						</p>
					</div>

					<div className="space-y-2">
						<p className="text-sm font-medium" id="image-to-pdf-margin-label">
							余白
						</p>
						<ToggleGroup
							type="single"
							variant="outline"
							value={settings.margin}
							onValueChange={(v) => {
								const next = MARGIN_IDS.find((id) => id === v);
								if (next) {
									updateSettings({ margin: next });
									clearResult();
								}
							}}
							aria-labelledby="image-to-pdf-margin-label"
							disabled={busy}
						>
							{MARGIN_IDS.map((id) => (
								<ToggleGroupItem
									key={id}
									value={id}
									aria-label={MARGIN_LABELS[id]}
								>
									{MARGIN_LABELS[id]}
								</ToggleGroupItem>
							))}
						</ToggleGroup>
					</div>
				</div>
			)}

			{items.length > 0 && (
				<div className="flex flex-wrap items-center gap-2">
					<Button onClick={() => void handleRun()} disabled={!canRun}>
						<FileImage className="h-4 w-4" aria-hidden="true" />
						<span className="ml-1">PDFに変換してダウンロード</span>
					</Button>
					<Button variant="ghost" onClick={handleClear}>
						<Trash2 className="h-4 w-4" aria-hidden="true" />
						<span className="ml-1">すべてクリア</span>
					</Button>
				</div>
			)}

			{error && (
				<div
					className="whitespace-pre-line rounded-lg border border-destructive/50 bg-destructive/5 p-3 text-sm text-destructive"
					role="alert"
				>
					{error}
				</div>
			)}

			{processing && (
				<div
					className="flex items-center gap-2 text-sm text-muted-foreground"
					aria-live="polite"
				>
					<Loader2 className="h-4 w-4 animate-spin text-primary" />
					<span>
						PDFを作成中… {progress.done} / {progress.total} 枚
					</span>
				</div>
			)}

			{result && (
				<div
					className="flex items-center gap-3 rounded-lg border border-border bg-card p-2 sm:p-3"
					data-testid="image-to-pdf-result"
				>
					<div className="min-w-0 flex-1 text-sm" aria-live="polite">
						<p className="truncate font-medium" title={result.fileName}>
							{result.fileName}
						</p>
						<p className="text-xs text-muted-foreground">
							{result.pageCount}ページのPDFを作成しました・
							{formatBytes(result.blob.size)}
						</p>
					</div>
					<Button
						variant="ghost"
						size="sm"
						onClick={() => downloadBlob(result.blob, result.fileName)}
						aria-label={`${result.fileName} をダウンロード`}
					>
						<Download className="h-4 w-4" aria-hidden="true" />
						<span className="ml-1">ダウンロード</span>
					</Button>
				</div>
			)}

			<p className="text-xs text-muted-foreground">
				JPEGは再圧縮せずにそのまま埋め込みます。PNGは画素を保ったまま可逆圧縮で埋め込みます（16bitのPNGは8bitになります）。WebPはPNGに変換して埋め込みます。スマホで撮った写真の向き（回転情報）も反映します。HEIC形式には対応していません。
			</p>
		</div>
	);
}
