import { Download, FileJson, Sparkles, Zap } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import CopyButton from '@/components/common/CopyButton';
import { FileDropzone } from '@/components/common/FileDropzone';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { downloadBlob } from '@/lib/download';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import {
	buildCsvBlob,
	type ConvertResult,
	type CsvToJsonOptions,
	csvToJson,
	type JsonToCsvOptions,
	jsonToCsv,
} from '@/lib/tools/json-csv';
import { csvToJsonMcpTool, jsonToCsvMcpTool } from '@/lib/tools/json-csv.mcp';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';
import { ConvertOptionsPanel, type Direction } from './ConvertOptionsPanel';

// 1MB以上の入力は自動変換を停止し、手動の「変換」ボタンに切り替える
const MANUAL_MODE_THRESHOLD = 1024 * 1024;
const MAX_INPUT_FILE_SIZE = 10 * 1024 * 1024;

const SAMPLE_JSON = JSON.stringify(
	[
		{
			name: '山田太郎',
			age: 30,
			contact: { email: 'taro@example.com', tel: '03-1234-5678' },
			tags: ['営業', 'リーダー'],
		},
		{
			name: '鈴木花子',
			age: 25,
			contact: { email: 'hanako@example.com', tel: '06-9876-5432' },
			tags: ['開発'],
		},
	],
	null,
	2,
);

const SAMPLE_CSV = [
	'name,age,department,active',
	'山田太郎,30,営業部,true',
	'鈴木花子,25,開発部,false',
	'佐藤次郎,41,人事部,true',
].join('\r\n');

// 変換結果と、その変換に使った入力・設定のスナップショット
type ConvertedState = {
	result: ConvertResult;
	input: string;
	direction: Direction;
	jsonOpts: JsonToCsvOptions;
	csvOpts: CsvToJsonOptions;
};

export function JsonCsvPage() {
	useEffect(
		() =>
			provideToolsFromFactory([
				generateWebMcpDescriptor(jsonToCsvMcpTool),
				generateWebMcpDescriptor(csvToJsonMcpTool),
			]),
		[],
	);
	const { trackRun, trackRunDebounced } = useToolAnalytics('json-csv');
	const [direction, setDirection] = useState<Direction>('json-to-csv');
	const [input, setInput] = useState('');
	const [converted, setConverted] = useState<ConvertedState | null>(null);
	const [jsonOpts, setJsonOpts] = useState<JsonToCsvOptions>({
		delimiter: ',',
		includeHeader: true,
		flattenNested: true,
		newline: '\r\n',
		neutralizeFormulas: false,
	});
	const [csvOpts, setCsvOpts] = useState<CsvToJsonOptions>({
		delimiter: 'auto',
		hasHeader: true,
		inferTypes: true,
		unflattenDotKeys: false,
	});
	const [withBom, setWithBom] = useState(true);
	// 入力操作ごとに進める版番号。読込中のファイルが後から完了しても、新しい入力を上書きさせない
	const inputVersionRef = useRef(0);

	const isManualMode = input.length >= MANUAL_MODE_THRESHOLD;

	// 入力・変換方向・変換設定のいずれかが結果の生成時点と異なれば、結果は古い
	const isStale =
		converted !== null &&
		(converted.input !== input ||
			converted.direction !== direction ||
			converted.jsonOpts !== jsonOpts ||
			converted.csvOpts !== csvOpts);
	// 手動モードでは自動再変換が走らないため、古い結果は表示もコピー・保存もさせない
	const result = isStale && isManualMode ? null : (converted?.result ?? null);
	const canExport = !isStale && result?.ok === true && !!result.output;

	const setResult = useCallback(
		(
			next: ConvertResult | null,
			source: Pick<
				ConvertedState,
				'input' | 'direction' | 'jsonOpts' | 'csvOpts'
			>,
		) => setConverted(next ? { result: next, ...source } : null),
		[],
	);

	const convert = useCallback(() => {
		const source = { input, direction, jsonOpts, csvOpts };
		if (!input.trim()) {
			setResult(null, source);
			return;
		}
		try {
			setResult(
				direction === 'json-to-csv'
					? jsonToCsv(input, jsonOpts)
					: csvToJson(input, csvOpts),
				source,
			);
		} catch {
			setResult(
				{
					ok: false,
					error: '変換に失敗しました。入力データや変換設定を確認してください。',
				},
				source,
			);
		}
		trackRunDebounced();
	}, [input, direction, jsonOpts, csvOpts, trackRunDebounced, setResult]);

	// 自動変換（300ms debounce）。1MB以上は手動実行に切り替え
	useEffect(() => {
		if (isManualMode) return;
		const timer = setTimeout(convert, 300);
		return () => clearTimeout(timer);
	}, [convert, isManualMode]);

	const handleDirectionChange = useCallback((value: string) => {
		inputVersionRef.current += 1;
		setDirection(value as Direction);
		setConverted(null);
	}, []);

	const handleFileSelect = useCallback(
		async (file: File) => {
			const version = ++inputVersionRef.current;
			try {
				const text = await file.text();
				if (version !== inputVersionRef.current) return;
				setInput(text);
				const converted =
					direction === 'json-to-csv'
						? jsonToCsv(text, jsonOpts)
						: csvToJson(text, csvOpts);
				setResult(converted, { input: text, direction, jsonOpts, csvOpts });
				// 1MB以上は自動変換(debounce)が走らないため、直接変換の成功時にここで計測する
				if (text.length >= MANUAL_MODE_THRESHOLD && converted.ok) {
					trackRun();
				}
			} catch (_error) {
				if (version !== inputVersionRef.current) return;
				setResult(
					{ ok: false, error: 'ファイルの読み込みに失敗しました。' },
					{ input, direction, jsonOpts, csvOpts },
				);
			}
		},
		[direction, jsonOpts, csvOpts, trackRun, input, setResult],
	);

	const handleSample = useCallback(() => {
		const sampleText = direction === 'json-to-csv' ? SAMPLE_JSON : SAMPLE_CSV;
		inputVersionRef.current += 1;
		setInput(sampleText);
		setResult(
			direction === 'json-to-csv'
				? jsonToCsv(sampleText, jsonOpts)
				: csvToJson(sampleText, csvOpts),
			{ input: sampleText, direction, jsonOpts, csvOpts },
		);
	}, [direction, jsonOpts, csvOpts, setResult]);

	const handleDownload = useCallback(() => {
		if (!canExport || !result?.ok) return;
		if (direction === 'json-to-csv') {
			// Preview = Export: 画面表示と同じ output からBlobを生成する
			downloadBlob(buildCsvBlob(result.output, withBom), 'converted.csv');
		} else {
			downloadBlob(
				new Blob([result.output], { type: 'application/json;charset=utf-8' }),
				'converted.json',
			);
		}
	}, [result, canExport, direction, withBom]);

	const output = result?.ok ? result.output : '';
	const inputLabel = direction === 'json-to-csv' ? 'JSON' : 'CSV';
	const outputLabel = direction === 'json-to-csv' ? 'CSV' : 'JSON';

	return (
		<Tabs
			value={direction}
			onValueChange={handleDirectionChange}
			className="gap-4"
		>
			{/* 変換方向トグル */}
			<TabsList aria-label="変換の向き" className="w-full grid grid-cols-2">
				<TabsTrigger value="json-to-csv">JSON → CSV</TabsTrigger>
				<TabsTrigger value="csv-to-json">CSV → JSON</TabsTrigger>
			</TabsList>

			<TabsContent value={direction} className="space-y-4">
				{/* オプション */}
				<ConvertOptionsPanel
					direction={direction}
					jsonOpts={jsonOpts}
					csvOpts={csvOpts}
					withBom={withBom}
					onJsonOptsChange={setJsonOpts}
					onCsvOptsChange={setCsvOpts}
					onWithBomChange={setWithBom}
				/>

				{/* 入力 / 出力 2ペイン（モバイルは縦積み） */}
				<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
					{/* 入力ペイン */}
					<div className="space-y-2">
						<div className="flex items-center justify-between min-h-8">
							<span className="text-sm font-semibold">{inputLabel} 入力</span>
							<Button
								variant="outline"
								size="sm"
								onClick={handleSample}
								className="gap-1.5"
							>
								<Sparkles className="h-3.5 w-3.5" />
								サンプルデータ
							</Button>
						</div>
						<Textarea
							value={input}
							onChange={(e) => {
								inputVersionRef.current += 1;
								setInput(e.target.value);
							}}
							placeholder={
								direction === 'json-to-csv'
									? '[{"name":"山田太郎","age":30}] のようなJSON配列を入力'
									: 'name,age\n山田太郎,30 のようなCSVを入力'
							}
							className="min-h-64 font-mono text-sm"
							aria-label={`${inputLabel}入力`}
						/>
						<FileDropzone
							onFileSelect={handleFileSelect}
							onValidationError={(message) => {
								// 読込中のファイルより後に選ばれた拒否ファイルのエラーを、遅れて完了した読込で上書きさせない
								inputVersionRef.current += 1;
								setResult(
									{ ok: false, error: message },
									{ input, direction, jsonOpts, csvOpts },
								);
							}}
							accept=".json,.csv,.txt"
							maxSizeBytes={MAX_INPUT_FILE_SIZE}
							validationMessage="ファイルサイズは10MB以下にしてください。"
							label="ファイルから読み込み"
							description="JSON / CSV / テキストファイル（.json .csv .txt）"
							inputAriaLabel="変換するファイルを選択"
							data-testid="json-csv-file-input"
						/>
						{isManualMode && isStale && (
							<p
								className="text-xs text-amber-600 dark:text-amber-400"
								role="status"
								data-testid="json-csv-stale-notice"
							>
								入力または設定が変更されました。「変換」を押すと結果を更新します。
							</p>
						)}
						{isManualMode && (
							<div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
								<Zap className="h-4 w-4 shrink-0 text-amber-500" />
								<span className="text-muted-foreground">
									1MB以上の入力のため自動変換を停止しています。
								</span>
								<Button
									size="sm"
									className="ml-auto shrink-0"
									onClick={convert}
								>
									変換
								</Button>
							</div>
						)}
					</div>

					{/* 出力ペイン */}
					<div className="space-y-2">
						<div className="flex flex-wrap items-center justify-between min-h-8 gap-2">
							<span className="text-sm font-semibold">{outputLabel} 出力</span>
							<div className="flex flex-wrap items-center gap-2">
								{canExport && result?.ok && (
									<>
										<Badge variant="outline" className="text-xs">
											{result.rowCount}行を変換しました
										</Badge>
										<CopyButton text={output} size="sm" />
										<Button
											variant="outline"
											size="sm"
											onClick={handleDownload}
											className="gap-1.5"
										>
											<Download className="h-3.5 w-3.5" />
											ダウンロード
										</Button>
									</>
								)}
							</div>
						</div>
						{result && !result.ok ? (
							<div
								className="rounded-lg border border-destructive/50 bg-destructive/5 p-4 text-sm text-destructive min-h-64"
								role="alert"
								data-testid="json-csv-error"
							>
								<p className="font-medium">変換エラー</p>
								<p className="mt-1">{result.error}</p>
							</div>
						) : (
							<Textarea
								value={output}
								readOnly
								placeholder={`変換結果（${outputLabel}）がここに表示されます`}
								className="min-h-64 font-mono text-sm bg-muted/30"
								aria-label={`${outputLabel}出力`}
							/>
						)}
						{direction === 'json-to-csv' &&
							canExport &&
							result?.ok &&
							(result.formulaCells ?? 0) > 0 && (
								<p
									className="text-xs text-amber-700 dark:text-amber-400"
									role="status"
									data-testid="json-csv-formula-notice"
								>
									{jsonOpts.neutralizeFormulas
										? `${result.formulaCells}個のセルの先頭に ' を付けました（表計算ソフトで数式として動かないようにするため）。元の値のまま出力するには「数式を無効化」をオフにしてください。`
										: `${result.formulaCells}個のセルが = + - @ などで始まっています。Excelなどで開くと数式として扱われることがあります。文字のまま開きたい場合は「数式を無効化」をオンにしてください。`}
								</p>
							)}
						{direction === 'json-to-csv' && canExport && (
							<p className="flex items-center gap-1.5 text-xs text-muted-foreground">
								<FileJson className="h-3.5 w-3.5 shrink-0" />
								ダウンロード時は
								{withBom
									? 'BOM付きUTF-8で保存されます（Excelで文字化けしません）'
									: 'BOMなしUTF-8で保存されます'}
								。
							</p>
						)}
					</div>
				</div>
			</TabsContent>
		</Tabs>
	);
}
