import { AlertTriangle, Loader2, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { Button } from '@/components/ui/button';
import { decodeImageFile, QrWorkerFailureError } from '@/lib/tools/qr-reader';

const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const MAX_FILE_SIZE = 15 * 1024 * 1024; // 1ファイルあたり15MB
const MAX_TOTAL_SIZE = 80 * 1024 * 1024; // バッチ合計80MB
const MAX_FILES = 30;

interface ImageUploaderProps {
	onDecoded: (fileName: string, values: string[]) => void;
	/** ページへ貼り付けられた、まだ読み取っていない画像 */
	pastedFiles?: File[] | null;
	onPastedFilesTaken?: () => void;
	/**
	 * 結果を1つしか使わない画面で指定する。1つ見つかったら終え、
	 * 読み取り中に新しい画像を入れたら、前の画像の残りは読まない
	 */
	singleResult?: boolean;
	/** 画像を選ぶ欄。画像の読み取りへ切り替えたときにフォーカスを移すために使う */
	dropzoneRef?: React.Ref<HTMLButtonElement>;
}

type BatchState = {
	total: number;
	done: number;
	currentFileName: string | null;
} | null;

export default function ImageUploader({
	onDecoded,
	pastedFiles,
	onPastedFilesTaken,
	singleResult = false,
	dropzoneRef,
}: ImageUploaderProps) {
	const [isDragOver, setIsDragOver] = useState(false);
	const [batch, setBatch] = useState<BatchState>(null);
	const [error, setError] = useState<string | null>(null);
	const [zeroDetectHint, setZeroDetectHint] = useState(false);
	// 読み取り中に足された画像を、足した回ごとに並べる。null なら読み取り中ではない
	const queueRef = useRef<File[][] | null>(null);
	// 読み取り中に親の設定（通知音など）が変わっても、最新の値で通知する
	const onDecodedRef = useRef(onDecoded);
	onDecodedRef.current = onDecoded;
	const fileInputRef = useRef<HTMLInputElement>(null);

	const validateBatch = useCallback((files: File[]): string | null => {
		if (files.length === 0) return null;
		if (files.length > MAX_FILES) {
			return `一度に読み込めるのは${MAX_FILES}ファイルまでです`;
		}
		const invalid = files.find((f) => !ACCEPTED_TYPES.includes(f.type));
		if (invalid) {
			return '対応形式: PNG、JPG、WEBP、GIF のみ';
		}
		const tooLarge = files.find((f) => f.size > MAX_FILE_SIZE);
		if (tooLarge) {
			return `ファイルサイズは1件あたり${MAX_FILE_SIZE / 1024 / 1024}MB以下にしてください`;
		}
		const totalSize = files.reduce((sum, f) => sum + f.size, 0);
		if (totalSize > MAX_TOTAL_SIZE) {
			return `合計ファイルサイズは${MAX_TOTAL_SIZE / 1024 / 1024}MB以下にしてください`;
		}
		return null;
	}, []);

	const stopReading = useCallback(() => {
		queueRef.current = null;
		setBatch(null);
	}, []);

	// 画面から消えたあとに結果を渡すと、そのとき使われている別の結果を上書きしてしまう
	useEffect(() => stopReading, [stopReading]);

	const processFiles = useCallback(
		async (files: File[]) => {
			// 前の画像についての案内は、新しい画像を入れた時点で古くなる
			setZeroDetectHint(false);
			const validationError = validateBatch(files);
			setError(validationError);
			if (validationError) return;

			const runningQueue = singleResult ? null : queueRef.current;
			if (runningQueue) {
				runningQueue.push(files);
				setBatch((prev) =>
					prev ? { ...prev, total: prev.total + files.length } : prev,
				);
				return;
			}

			setBatch({ total: files.length, done: 0, currentFileName: null });
			const queue = [files];
			queueRef.current = queue;
			let hasEmptyBatch = false;
			let workerFailure: string | null = null;

			// 読み取り中に push された分も、続けてこのループが読む
			for (const batchFiles of queue) {
				let detectedAny = false;
				let workerFailed = false;

				for (const file of batchFiles) {
					setBatch((prev) =>
						prev ? { ...prev, currentFileName: file.name } : prev,
					);

					let values: string[] = [];
					try {
						const symbols = await decodeImageFile(file.name, file);
						values = symbols.map((s) => s.text);
					} catch (e) {
						// 破損ファイル等はスキップして続行。
						// 読み取り部品が使えなかった画像は、QRコードの有無が分からないので分けて伝える
						if (e instanceof QrWorkerFailureError) {
							workerFailed = true;
							workerFailure = e.message;
						}
					}
					// 待っている間に止められた場合は、結果を破棄して終える
					if (queueRef.current !== queue) return;

					if (values.length > 0) {
						detectedAny = true;
						onDecodedRef.current(file.name, values);
						if (singleResult) {
							stopReading();
							return;
						}
					}
					setBatch((prev) => (prev ? { ...prev, done: prev.done + 1 } : prev));
				}

				if (!detectedAny && !workerFailed) hasEmptyBatch = true;
			}

			stopReading();
			setZeroDetectHint(hasEmptyBatch);
			if (workerFailure) setError(workerFailure);
		},
		[validateBatch, singleResult, stopReading],
	);

	// 受け取ったらすぐ親の値を消す。残すと、タブを往復したときに同じ画像を読み直す
	useEffect(() => {
		if (!pastedFiles) return;
		onPastedFilesTaken?.();
		void processFiles(pastedFiles);
	}, [pastedFiles, onPastedFilesTaken, processFiles]);

	const handleFileSelect = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			const files = Array.from(e.target.files ?? []);
			e.target.value = '';
			if (files.length > 0) processFiles(files);
		},
		[processFiles],
	);

	const handleDrop = useCallback(
		(e: React.DragEvent) => {
			e.preventDefault();
			e.stopPropagation();
			setIsDragOver(false);
			const files = Array.from(e.dataTransfer.files);
			if (files.length > 0) processFiles(files);
		},
		[processFiles],
	);

	return (
		<div className="space-y-3">
			<button
				ref={dropzoneRef}
				type="button"
				onDragOver={(e) => {
					e.preventDefault();
					setIsDragOver(true);
				}}
				onDragLeave={(e) => {
					e.preventDefault();
					setIsDragOver(false);
				}}
				onDrop={handleDrop}
				onClick={() => fileInputRef.current?.click()}
				onKeyDown={(e) => {
					// 切り替えボタンで Enter を押し続けても、移った先のファイル選択まで開かない
					if (e.repeat && e.key === 'Enter') e.preventDefault();
				}}
				className={`flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
					isDragOver
						? 'border-primary bg-primary/5'
						: 'border-border hover:border-primary/50'
				}`}
			>
				<Upload className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
				<p className="text-sm font-medium">
					画像をドラッグ＆ドロップ、またはクリックして選択
				</p>
				<p className="text-xs text-muted-foreground">
					複数ファイル選択可能・PNG/JPG/WEBP/GIF・1件
					{MAX_FILE_SIZE / 1024 / 1024}
					MBまで
				</p>
			</button>
			{/* HTML仕様上 button の内容にインタラクティブ要素は置けないため、input は button の外に置く */}
			<input
				ref={fileInputRef}
				type="file"
				accept={ACCEPTED_TYPES.join(',')}
				multiple
				className="hidden"
				onChange={handleFileSelect}
				aria-label="QRコード画像を選択"
			/>

			{batch && (
				<div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 text-sm">
					<Loader2
						className="h-4 w-4 shrink-0 animate-spin text-primary"
						aria-hidden="true"
					/>
					<div className="flex-1 min-w-0">
						<p className="truncate">
							処理中: {batch.currentFileName ?? ''}（{batch.done}/{batch.total}
							）
						</p>
						<div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
							<div
								className="h-full bg-primary transition-all"
								style={{
									width: `${batch.total > 0 ? (batch.done / batch.total) * 100 : 0}%`,
								}}
							/>
						</div>
					</div>
					<Button variant="ghost" size="sm" onClick={stopReading}>
						キャンセル
					</Button>
				</div>
			)}

			{error && (
				<ErrorMessage
					icon={<AlertTriangle className="h-4 w-4 shrink-0" />}
					action={
						<Button
							variant="ghost"
							size="sm"
							className="ml-auto"
							aria-label="エラーを閉じる"
							onClick={() => setError(null)}
						>
							<X className="h-4 w-4" aria-hidden="true" />
						</Button>
					}
				>
					{error}
				</ErrorMessage>
			)}

			{zeroDetectHint && (
				<div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-muted-foreground">
					QRコードが見つかりませんでした。画像がはっきり写っているか、QRコードが画像内に含まれているかご確認ください。汚れ・かすれ・不鮮明な画像は、
					<a
						href="/qr-restore/"
						className="font-medium text-primary underline underline-offset-2"
					>
						QRコード復元
					</a>
					で補正しながら読み取れる場合があります。
				</div>
			)}
		</div>
	);
}
