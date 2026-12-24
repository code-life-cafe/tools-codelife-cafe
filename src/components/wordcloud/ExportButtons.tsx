import {
	AlertCircle,
	FileCode,
	FileSpreadsheet,
	Image as ImageIcon,
} from 'lucide-react';
import { useState } from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { Button } from '@/components/ui/button';
import { downloadBlob } from '@/lib/download';
import {
	PNG_EXPORT_ERROR_MESSAGE,
	svgToPngBlob,
	toSvgBlob,
} from '@/lib/svg-export';
import type {
	PlacedWord,
	WordCloudLayoutOptions,
	WordFrequency,
} from '@/lib/tools/wordcloud/index.ts';
import { toCsv, toSvg } from '@/lib/tools/wordcloud/index.ts';

interface ExportButtonsProps {
	frequencies: WordFrequency[];
	placedWords: PlacedWord[];
	layoutOptions: WordCloudLayoutOptions;
	disabled?: boolean;
}

function getFormattedTimestamp(): string {
	const now = new Date();
	const yyyy = now.getFullYear();
	const mm = String(now.getMonth() + 1).padStart(2, '0');
	const dd = String(now.getDate()).padStart(2, '0');
	const hh = String(now.getHours()).padStart(2, '0');
	const min = String(now.getMinutes()).padStart(2, '0');
	return `${yyyy}${mm}${dd}-${hh}${min}`;
}

export function ExportButtons({
	frequencies,
	placedWords,
	layoutOptions,
	disabled,
}: ExportButtonsProps) {
	const hasData = frequencies.length > 0 && placedWords.length > 0;
	// PNGにできなかった結果。今の結果と同じ間だけエラーを出し、分析し直せば消える
	const [pngFailedWords, setPngFailedWords] = useState<PlacedWord[] | null>(
		null,
	);

	const handleDownloadCsv = () => {
		const csvContent = toCsv(frequencies);
		const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
		downloadBlob(blob, `wordcloud-${getFormattedTimestamp()}.csv`);
	};

	const handleDownloadSvg = () => {
		downloadBlob(
			toSvgBlob(toSvg(placedWords, layoutOptions)),
			`wordcloud-${getFormattedTimestamp()}.svg`,
		);
	};

	const handleDownloadPng = async () => {
		setPngFailedWords(null);
		try {
			const png = await svgToPngBlob(toSvg(placedWords, layoutOptions), {
				width: layoutOptions.width,
				height: layoutOptions.height,
			});
			downloadBlob(png, `wordcloud-${getFormattedTimestamp()}.png`);
		} catch {
			setPngFailedWords(placedWords);
		}
	};

	return (
		<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 shadow-sm">
			<div>
				<h4 className="font-semibold text-sm">結果のエクスポート</h4>
				<p className="text-xs text-muted-foreground">
					画像（PNG/SVG）または頻度一覧（CSV）として保存できます
				</p>
			</div>

			<div className="flex flex-wrap items-center gap-2">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={handleDownloadPng}
					disabled={disabled || !hasData}
					className="h-9 gap-1.5 text-xs font-medium"
				>
					<ImageIcon className="h-4 w-4 text-blue-500" />
					PNG ダウンロード
				</Button>

				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={handleDownloadSvg}
					disabled={disabled || !hasData}
					className="h-9 gap-1.5 text-xs font-medium"
				>
					<FileCode className="h-4 w-4 text-purple-500" />
					SVG ダウンロード
				</Button>

				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={handleDownloadCsv}
					disabled={disabled || !frequencies.length}
					className="h-9 gap-1.5 text-xs font-medium"
				>
					<FileSpreadsheet className="h-4 w-4 text-emerald-500" />
					CSV ダウンロード
				</Button>
			</div>

			{pngFailedWords === placedWords && (
				<ErrorMessage
					className="w-full"
					icon={<AlertCircle className="h-4 w-4 shrink-0" />}
				>
					{PNG_EXPORT_ERROR_MESSAGE}
				</ErrorMessage>
			)}
		</div>
	);
}
