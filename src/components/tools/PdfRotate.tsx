// PdfRotate — PDFページ回転ツール
// 全ページまたは指定ページを90°単位で回転し、回転済みPDFをダウンロードする。
// すべてブラウザ内で処理し、PDFはサーバーに送信されない。

import { Download, Loader2, RotateCw } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { FileDropzone } from '@/components/common/FileDropzone';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { downloadBlob } from '@/lib/download';
import { formatBytes } from '@/lib/format-bytes';
import { useSingleResultProcessing } from '@/lib/hooks/useSingleResultProcessing';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import {
	ENCRYPTED_PDF_MESSAGE,
	loadPdfInfo,
	parsePageRanges,
	validatePdfFile,
} from '@/lib/tools/pdf';
import {
	isRotateAngle,
	type RotateAngle,
	rotatedFileName,
	rotatePdf,
} from '@/lib/tools/pdf-rotate';

type TargetMode = 'all' | 'pages';

type RotateOutput = {
	blob: Blob;
	fileName: string;
	rotatedCount: number;
	angle: RotateAngle;
};

const ANGLE_LABELS: Record<RotateAngle, string> = {
	90: '右に90°',
	180: '180°',
	270: '左に90°',
};

export default function PdfRotate() {
	const { trackRun } = useToolAnalytics('pdf-rotate');
	const [file, setFile] = useState<File | null>(null);
	const [pageCount, setPageCount] = useState(0);
	const [loading, setLoading] = useState(false);
	const [angle, setAngle] = useState<RotateAngle>(90);
	const [target, setTarget] = useState<TargetMode>('all');
	const [pagesInput, setPagesInput] = useState('');
	const { processing, result, clearResult, error, setError, run, cancel } =
		useSingleResultProcessing<RotateOutput>({
			fallbackErrorMessage: '処理に失敗しました。',
		});
	// 読み込み中に別ファイルが選択された場合、古い読み込み結果で上書きしないためのトークン。
	// 「選択をクリア」でも進めるため、処理中にクリアされたかの判定にも使う。
	const loadIdRef = useRef(0);

	const baseName = useMemo(
		() => (file ? file.name.replace(/\.pdf$/i, '') : 'document'),
		[file],
	);

	const pagesParse = useMemo(
		() =>
			pageCount > 0 && target === 'pages'
				? parsePageRanges(pagesInput, pageCount)
				: null,
		[pagesInput, pageCount, target],
	);
	// 未入力時はエラーを出さずボタンだけ無効にする
	const showParseErrors =
		pagesParse !== null && !pagesParse.ok && pagesInput.trim() !== '';
	const canRun =
		!processing &&
		!loading &&
		file !== null &&
		pageCount > 0 &&
		(target === 'all' || pagesParse?.ok === true);

	const handleFileSelect = useCallback(
		async (selected: File) => {
			const loadId = ++loadIdRef.current;
			// 前の読み込み中に選び直した場合、前の読み込みの finally は
			// loadId 不一致で setLoading(false) しないため、ここで戻す
			setLoading(false);
			setError(null);
			clearResult();
			setFile(null);
			setPageCount(0);

			const v = await validatePdfFile(selected);
			if (loadId !== loadIdRef.current) return;
			if (!v.ok || v.kind !== 'pdf') {
				setError(
					v.ok
						? 'PDFファイルを選択してください。'
						: `${selected.name}: ${v.message}`,
				);
				return;
			}
			setLoading(true);
			try {
				const bytes = new Uint8Array(await selected.arrayBuffer());
				const info = await loadPdfInfo(bytes);
				if (loadId !== loadIdRef.current) return;
				if (info.encrypted) {
					setError(`${selected.name}: ${ENCRYPTED_PDF_MESSAGE}`);
					return;
				}
				setFile(selected);
				setPageCount(info.pageCount);
			} catch {
				if (loadId !== loadIdRef.current) return;
				setError(
					`${selected.name}: PDFを読み込めませんでした。ファイルが破損している可能性があります。`,
				);
			} finally {
				if (loadId === loadIdRef.current) setLoading(false);
			}
		},
		[clearResult, setError],
	);

	const handleClear = useCallback(() => {
		loadIdRef.current++;
		// 処理中なら中断し、結果の表示・自動ダウンロードを行わない
		cancel();
		setLoading(false);
		setFile(null);
		setPageCount(0);
		setError(null);
		setPagesInput('');
		clearResult();
	}, [cancel, clearResult, setError]);

	const handleRun = useCallback(async () => {
		if (!file || pageCount === 0) return;
		let pages: number[] | undefined;
		if (target === 'pages') {
			const parsed = parsePageRanges(pagesInput, pageCount);
			if (!parsed.ok) return;
			pages = parsed.ranges.flat();
		}
		const selectedAngle = angle;
		const loadId = loadIdRef.current;
		await run(1, async (onProgress) => {
			try {
				// bytes はこのスコープ内のみで保持し、処理完了後に参照を解放する
				const bytes = new Uint8Array(await file.arrayBuffer());
				const rotated = await rotatePdf(bytes, {
					angle: selectedAngle,
					pages,
				});
				onProgress(1, 1);
				trackRun();
				const blob = new Blob([rotated.bytes as Uint8Array<ArrayBuffer>], {
					type: 'application/pdf',
				});
				const fileName = rotatedFileName(baseName);
				// 処理中に「選択をクリア」された場合はダウンロードしない
				if (loadId === loadIdRef.current) downloadBlob(blob, fileName);
				return {
					blob,
					fileName,
					rotatedCount: rotated.rotatedPages.length,
					angle: selectedAngle,
				};
			} catch (err) {
				throw err instanceof Error
					? new Error(`処理に失敗しました: ${err.message}`)
					: err;
			}
		});
	}, [file, pageCount, target, pagesInput, angle, baseName, run, trackRun]);

	return (
		<div className="space-y-6">
			<FileDropzone
				onFileSelect={(f) => void handleFileSelect(f)}
				onValidationError={(message) => setError(message)}
				accept="application/pdf,.pdf"
				disabled={processing}
				label="PDFをドラッグ＆ドロップ"
				description="PDFファイル（1ファイル100MBまで）"
				privacyNote="PDFはサーバーに送信されません。すべてブラウザ内で処理されます。"
				inputAriaLabel="回転するPDFを選択"
				selectedFileName={file?.name ?? null}
				onClear={file ? handleClear : undefined}
				data-testid="pdf-rotate-input"
			/>

			{error && (
				<div
					className="whitespace-pre-line rounded-lg border border-destructive/50 bg-destructive/5 p-3 text-sm text-destructive"
					role="alert"
				>
					{error}
				</div>
			)}

			{loading && (
				<div className="flex items-center gap-2 text-sm text-muted-foreground">
					<Loader2 className="h-4 w-4 animate-spin text-primary" />
					<span>PDFを読み込み中…</span>
				</div>
			)}

			{file && pageCount > 0 && (
				<>
					<p className="text-sm" data-testid="pdf-page-count">
						<span className="font-medium wrap-anywhere">{file.name}</span>
						<span className="ml-2 text-muted-foreground">
							全{pageCount}ページ・{formatBytes(file.size)}
						</span>
					</p>

					<div className="space-y-2">
						<p className="text-sm font-medium" id="pdf-rotate-angle-label">
							回転の向き
						</p>
						<ToggleGroup
							type="single"
							variant="outline"
							value={String(angle)}
							onValueChange={(v) => {
								const next = Number(v);
								if (isRotateAngle(next)) {
									setAngle(next);
									clearResult();
								}
							}}
							aria-labelledby="pdf-rotate-angle-label"
							disabled={processing}
						>
							{([90, 180, 270] as const).map((a) => (
								<ToggleGroupItem
									key={a}
									value={String(a)}
									aria-label={ANGLE_LABELS[a]}
								>
									{ANGLE_LABELS[a]}
								</ToggleGroupItem>
							))}
						</ToggleGroup>
						<p className="text-xs text-muted-foreground">
							元から回転が付いているページは、その向きからさらに回転します。
						</p>
					</div>

					<div className="space-y-2">
						<p className="text-sm font-medium" id="pdf-rotate-target-label">
							回転するページ
						</p>
						<ToggleGroup
							type="single"
							variant="outline"
							value={target}
							onValueChange={(v) => {
								if (v === 'all' || v === 'pages') {
									setTarget(v);
									clearResult();
								}
							}}
							aria-labelledby="pdf-rotate-target-label"
							disabled={processing}
						>
							<ToggleGroupItem value="all" aria-label="全ページ">
								全ページ
							</ToggleGroupItem>
							<ToggleGroupItem value="pages" aria-label="指定ページ">
								指定ページ
							</ToggleGroupItem>
						</ToggleGroup>
						{target === 'pages' && (
							<div className="space-y-1">
								<label
									className="text-sm font-medium"
									htmlFor="pdf-rotate-pages"
								>
									回転するページ番号
								</label>
								<p
									id="pdf-rotate-pages-hint"
									className="text-sm text-muted-foreground"
								>
									カンマ区切りで指定します（範囲は「1-3」、最後までは「8-」）。
								</p>
								<Input
									id="pdf-rotate-pages"
									value={pagesInput}
									onChange={(e) => {
										setPagesInput(e.target.value);
										clearResult();
									}}
									placeholder="例: 1,3-5"
									disabled={processing}
									aria-invalid={showParseErrors || undefined}
									aria-describedby={
										showParseErrors
											? 'pdf-rotate-pages-hint pdf-rotate-page-errors'
											: 'pdf-rotate-pages-hint'
									}
								/>
							</div>
						)}
					</div>

					{showParseErrors && pagesParse && !pagesParse.ok && (
						<ul
							id="pdf-rotate-page-errors"
							className="space-y-1 rounded-lg border border-destructive/50 bg-destructive/5 p-3 text-sm text-destructive"
							role="alert"
							data-testid="rotate-page-errors"
						>
							{pagesParse.errors.map((e) => (
								<li key={`${e.index}-${e.token}`}>
									{e.index + 1}文字目: {e.message}
								</li>
							))}
						</ul>
					)}

					<div className="flex flex-wrap items-center gap-2">
						<Button onClick={() => void handleRun()} disabled={!canRun}>
							<RotateCw className="h-4 w-4" aria-hidden="true" />
							<span className="ml-1">回転してダウンロード</span>
						</Button>
					</div>

					{processing && (
						<div
							className="flex items-center gap-2 text-sm text-muted-foreground"
							aria-live="polite"
						>
							<Loader2 className="h-4 w-4 animate-spin text-primary" />
							<span>処理中…</span>
						</div>
					)}

					{result && (
						<div
							className="flex items-center gap-3 rounded-lg border border-border bg-card p-2 sm:p-3"
							data-testid="rotate-result"
						>
							<div className="min-w-0 flex-1 text-sm" aria-live="polite">
								<p className="truncate font-medium" title={result.fileName}>
									{result.fileName}
								</p>
								<p className="text-xs text-muted-foreground">
									{result.rotatedCount}ページを{ANGLE_LABELS[result.angle]}
									回転しました・{formatBytes(result.blob.size)}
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
				</>
			)}

			<p className="text-xs text-muted-foreground">
				ページの向き（回転情報）だけを書き換えます。ページの内容・順番は変わりません。電子署名付きのPDFは、回転すると署名が無効になります。
			</p>
		</div>
	);
}
