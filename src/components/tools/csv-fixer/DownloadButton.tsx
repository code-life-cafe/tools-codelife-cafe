import { AlertCircle, CheckCircle2, Download, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { EncodingLossChoice } from '@/components/common/EncodingLossDialog';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { Button } from '@/components/ui/button';
import { downloadBlob } from '@/lib/download';
import { convertEncoding, inspectConversion } from '@/lib/encoding/convert';
import type { UnrepresentableReport } from '@/lib/encoding/encode';
import type {
	ConversionOptions as EncodingConversionOptions,
	EncodingType,
} from '@/lib/encoding/types';
import { cn } from '@/lib/utils';
import { getConversionErrorMessage } from './shared';

interface DownloadButtonProps {
	buffer: ArrayBuffer;
	originalFilename: string;
	sourceEncoding: EncodingType;
	options: EncodingConversionOptions;
	disabled: boolean;
	onConverted?: () => void;
	/** 出力の文字コードで表せない文字があるとき、保存の前に利用者へ確かめる */
	confirmLoss: (
		report: UnrepresentableReport,
		returnFocusTo?: HTMLElement | null,
	) => Promise<EncodingLossChoice>;
	globalStatus?:
		| 'idle'
		| 'detecting'
		| 'ready'
		| 'converting'
		| 'done'
		| 'error';
}

export function DownloadButton({
	buffer,
	originalFilename,
	sourceEncoding,
	options,
	disabled,
	onConverted,
	confirmLoss,
	globalStatus,
}: DownloadButtonProps) {
	const [status, setStatus] = useState<
		'idle' | 'converting' | 'success' | 'error'
	>('idle');
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const buttonRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		setStatus('idle');
		setErrorMessage(null);
	}, []);

	const handleDownload = async () => {
		if (disabled || status === 'converting') return;

		setStatus('converting');
		setErrorMessage(null);

		try {
			await new Promise((res) =>
				requestAnimationFrame(() => requestAnimationFrame(res)),
			);

			// 表せない文字を、知らせなしで「?」に置き換えない。
			let effectiveOptions = options;
			const report = inspectConversion(buffer, sourceEncoding, options);
			if (report.count > 0) {
				// 変換中はボタンが無効でフォーカスを持てないので、戻り先としてボタンを渡す。
				const choice = await confirmLoss(report, buttonRef.current);
				if (choice === 'cancel') {
					setStatus('idle');
					return;
				}
				if (choice === 'utf8')
					effectiveOptions = {
						...options,
						outputEncoding: 'UTF8',
						addBom: true,
					};
			}

			const { blob, fileName } = convertEncoding(
				buffer,
				sourceEncoding,
				effectiveOptions,
				originalFilename,
			);

			downloadBlob(blob, fileName);

			setStatus('success');
			onConverted?.();

			setTimeout(() => {
				setStatus((prev) => (prev === 'success' ? 'idle' : prev));
			}, 3000);
		} catch (e: unknown) {
			console.error('Conversion error:', e);
			setStatus('error');
			setErrorMessage(getConversionErrorMessage(e));
		}
	};

	return (
		<div className="w-full flex flex-col items-center">
			<Button
				ref={buttonRef}
				onClick={handleDownload}
				disabled={disabled || status === 'converting'}
				size="lg"
				className={cn(
					'w-full max-w-sm h-14 text-base font-semibold shadow-md transition-all',
					status === 'success' && 'bg-green-600 hover:bg-green-700 text-white',
				)}
			>
				{status === 'converting' || globalStatus === 'converting' ? (
					<>
						<Loader2 className="mr-2 h-5 w-5 animate-spin" />
						変換中...
					</>
				) : status === 'success' || globalStatus === 'done' ? (
					<>
						<CheckCircle2 className="mr-2 h-5 w-5 animate-in zoom-in" />
						ダウンロード完了
					</>
				) : (
					<>
						<Download className="mr-2 h-5 w-5" />
						変換してダウンロード
					</>
				)}
			</Button>

			{status === 'error' && errorMessage && (
				<ErrorMessage
					className="mt-3 gap-0 rounded-md border-0 bg-destructive/10 px-3 py-2"
					icon={<AlertCircle className="w-4 h-4 mr-2 shrink-0" />}
				>
					{errorMessage}
				</ErrorMessage>
			)}
		</div>
	);
}
