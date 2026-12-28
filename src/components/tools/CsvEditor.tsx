import {
	Braces,
	Download,
	FileSpreadsheet,
	Filter,
	Lock,
	PieChart,
	Plus,
	RotateCcw,
	Table,
	Trash2,
	Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CopyButton from '@/components/common/CopyButton';
import {
	type EncodingLossChoice,
	EncodingLossDialog,
} from '@/components/common/EncodingLossDialog';
import ShareSettingsButton from '@/components/common/ShareSettingsButton';
import { ChartPanel } from '@/components/csv-editor/ChartPanel';
import { FilterPanel } from '@/components/csv-editor/FilterPanel';
import { SheetPicker } from '@/components/csv-editor/SheetPicker';
import { SortPanel } from '@/components/csv-editor/SortPanel';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { CSV_EDITOR_ROWS_PER_PAGE } from '@/lib/constants';
import { downloadBlob } from '@/lib/download';
import type { UnrepresentableReport } from '@/lib/encoding/encode';
import { useSharedUrlOpenTracking } from '@/lib/hooks/useSharedUrlOpenTracking';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import { csvEditorMcpTool } from '@/lib/tools/csv-editor.mcp';
import {
	CSV_SAVE_ENCODING_LABEL,
	type CsvData,
	type CsvSaveEncoding,
	DEFAULT_CSV_SAVE_ENCODING,
	decodeCsvFile,
	editedFileName,
	exportCsv,
	exportCsvJson,
	getColumnLabel,
	parseCsv,
	sanitizeCsvEditorSettings,
} from '@/lib/tools/csv-editor.ts';
import {
	type Column,
	type FilterGroup,
	inferColumnType,
	queryRows,
	type SortKey,
} from '@/lib/tools/table-query';
import {
	isDecompressionStreamSupported,
	parseXlsx,
	type SheetData,
} from '@/lib/tools/xlsx-reader';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

const ROWS_PER_PAGE = CSV_EDITOR_ROWS_PER_PAGE;

export default function CsvEditor() {
	useEffect(
		() => provideToolsFromFactory([generateWebMcpDescriptor(csvEditorMcpTool)]),
		[],
	);
	const { trackRun, trackSharedUrlOpen } = useToolAnalytics('csv-editor');

	const [settings, updateSettings, generateShareUrl] = useToolSettings(
		'csv-editor',
		{
			delimiter: ',',
			hasHeader: true,
		},
		sanitizeCsvEditorSettings,
	);

	const { delimiter, hasHeader } = settings;
	const [activeTab, setActiveTab] = useState('input');
	const [inputText, setInputText] = useState('');

	useSharedUrlOpenTracking(trackSharedUrlOpen);

	// Multi-sheet XLSX support
	const [sheets, setSheets] = useState<SheetData[]>([]);
	const [activeSheetIdx, setActiveSheetIdx] = useState(0);

	// Source of truth table data
	const [csvData, setCsvData] = useState<CsvData | null>(null);
	const [error, setError] = useState<string>('');
	const [pendingCsv, setPendingCsv] = useState<{
		bytes: Uint8Array;
		name: string;
		delimiter: string;
	} | null>(null);
	const [fileEncoding, setFileEncoding] = useState<'utf-8' | 'shift-jis'>(
		'utf-8',
	);
	// 保存の文字コードとファイル名は、読み込んだファイルに合わせる（設定としては保存しない）。
	const [saveEncoding, setSaveEncoding] = useState<CsvSaveEncoding>(
		DEFAULT_CSV_SAVE_ENCODING,
	);
	const [sourceName, setSourceName] = useState<string | null>(null);
	const [lossReport, setLossReport] = useState<UnrepresentableReport | null>(
		null,
	);
	const saveButtonRef = useRef<HTMLButtonElement>(null);
	const [currentPage, setCurrentPage] = useState(1);

	// Query pipeline states
	const [filterGroup, setFilterGroup] = useState<FilterGroup>({
		combinator: 'and',
		conditions: [],
	});
	const [sortKeys, setSortKeys] = useState<SortKey[]>([]);

	// Undo stack for row/cell edits only
	const [undoStack, setUndoStack] = useState<string[][][]>([]);
	const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
	// 改行を全部消しても、編集中のセルは textarea のまま保つ（入力欄の切替でフォーカスを失わないため）
	const [multilineEditingCell, setMultilineEditingCell] = useState<
		string | null
	>(null);
	const clearButtonRef = useRef<HTMLButtonElement>(null);

	const fileInputRef = useRef<HTMLInputElement>(null);
	const fileUploadButtonRef = useRef<HTMLButtonElement>(null);

	// Columns definition with type inference
	const columns: Column[] = useMemo(() => {
		if (!csvData || csvData.colCount === 0) return [];
		const result: Column[] = [];
		const headerRow =
			hasHeader && csvData.rows.length > 0 ? csvData.rows[0] : null;
		const sampleRows = hasHeader ? csvData.rows.slice(1) : csvData.rows;

		for (let c = 0; c < csvData.colCount; c++) {
			const colId = `c${c}`;
			const name =
				headerRow?.[c] && headerRow[c].trim() !== ''
					? headerRow[c]
					: `列 ${getColumnLabel(c)}`;
			const samples = sampleRows.map((r) => r[c] ?? '');
			const colType = inferColumnType(samples);
			result.push({ id: colId, name, type: colType });
		}
		return result;
	}, [csvData, hasHeader]);

	// Display indices after filtering & sorting
	const displayIndices = useMemo(() => {
		if (!csvData) return [];
		// If header is enabled, row index 0 is header row
		const dataIndices = hasHeader
			? Array.from(
					{ length: Math.max(0, csvData.rows.length - 1) },
					(_, i) => i + 1,
				)
			: Array.from({ length: csvData.rows.length }, (_, i) => i);

		return queryRows(csvData.rows, columns, {
			filter: filterGroup,
			sortKeys,
		}).filter((idx) => dataIndices.includes(idx));
	}, [csvData, columns, filterGroup, sortKeys, hasHeader]);

	// Sync table edits to text area when on input tab
	useEffect(() => {
		if (csvData && activeTab === 'edit') {
			setInputText(exportCsv(csvData, delimiter));
		}
	}, [csvData, delimiter, activeTab]);

	// Push current state to undo stack before mutation
	const pushUndo = useCallback(() => {
		if (!csvData) return;
		setUndoStack((prev) => [...prev.slice(-19), csvData.rows]);
	}, [csvData]);

	const handleUndo = () => {
		if (undoStack.length === 0) return;
		const previousRows = undoStack[undoStack.length - 1];
		setUndoStack((prev) => prev.slice(0, -1));
		if (previousRows) {
			const maxCols = Math.max(...previousRows.map((r) => r.length), 1);
			setCsvData({ rows: previousRows, colCount: maxCols });
		}
	};

	const resetQueryState = useCallback(() => {
		setFilterGroup({ combinator: 'and', conditions: [] });
		setSortKeys([]);
	}, []);

	// Parse CSV text input
	const handleParse = () => {
		if (!inputText.trim()) {
			setCsvData(null);
			setSheets([]);
			setError('');
			return;
		}
		const { data, error: err } = parseCsv(inputText, delimiter);
		if (err) {
			setError(err);
			setCsvData(null);
		} else {
			setCsvData(data);
			setSheets([{ name: 'Sheet1', rows: data.rows }]);
			setActiveSheetIdx(0);
			setError('');
			setActiveTab('edit');
			setCurrentPage(1);
			setUndoStack([]);
			resetQueryState();
			trackRun(); // 解析成功を計測
		}
	};

	// File Upload Handler (.csv, .tsv, .xlsx)
	const loadCsvText = (
		text: string,
		name: string,
		mappedDelim: string,
		encoding: CsvSaveEncoding,
	) => {
		const { data, error: err } = parseCsv(text, mappedDelim);
		if (err) {
			setError(err);
			return;
		}
		setSaveEncoding(encoding);
		setSourceName(name);
		if (mappedDelim !== delimiter) updateSettings({ delimiter: mappedDelim });
		setInputText(text);
		setCsvData(data);
		setSheets([{ name, rows: data.rows }]);
		setActiveSheetIdx(0);
		setError('');
		setPendingCsv(null);
		setActiveTab('edit');
		setCurrentPage(1);
		setUndoStack([]);
		resetQueryState();
		trackRun('file-input');
	};

	const processFile = async (file: File) => {
		setError('');
		setPendingCsv(null);
		const fileNameLower = file.name.toLowerCase();
		const isXlsx = fileNameLower.endsWith('.xlsx');
		const isTsv = fileNameLower.endsWith('.tsv');

		if (isXlsx) {
			if (!isDecompressionStreamSupported()) {
				setError(
					'お使いのブラウザは .xlsx ファイルの直接読み込みに対応していません。Excel で CSV としてエクスポートしてからお試しください。Chrome / Edge / Safari の最新版であれば直接読み込めます。',
				);
				return;
			}
			try {
				const res = await parseXlsx(file);
				if (res.sheets.length === 0) {
					setError('有効なシートが見つかりませんでした。');
					return;
				}
				setSheets(res.sheets);
				setSaveEncoding(DEFAULT_CSV_SAVE_ENCODING);
				setSourceName(file.name);
				setActiveSheetIdx(0);
				const activeRows = res.sheets[0].rows;
				const maxCols = Math.max(...activeRows.map((r) => r.length), 1);
				setCsvData({ rows: activeRows, colCount: maxCols });
				setInputText(
					exportCsv({ rows: activeRows, colCount: maxCols }, delimiter),
				);
				setActiveTab('edit');
				setCurrentPage(1);
				setUndoStack([]);
				resetQueryState();
				trackRun('file-input'); // XLSX解析成功を計測
			} catch (err) {
				setError(err instanceof Error ? err.message : String(err));
			}
		} else {
			// CSV / TSV
			const mappedDelim = isTsv ? '\t' : delimiter;
			try {
				const bytes = new Uint8Array(await file.arrayBuffer());
				const decoded = decodeCsvFile(bytes);
				if (decoded === null) {
					setFileEncoding('utf-8');
					setPendingCsv({ bytes, name: file.name, delimiter: mappedDelim });
					return;
				}
				loadCsvText(decoded.text, file.name, mappedDelim, decoded.saveEncoding);
			} catch (err) {
				setError(
					err instanceof Error
						? err.message
						: 'ファイルの読み込みに失敗しました。',
				);
			}
		}
	};

	const handleEncodingSelection = () => {
		if (!pendingCsv) return;
		try {
			const decoded = decodeCsvFile(pendingCsv.bytes, fileEncoding);
			if (decoded !== null)
				loadCsvText(
					decoded.text,
					pendingCsv.name,
					pendingCsv.delimiter,
					decoded.saveEncoding,
				);
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: 'ファイルの読み込みに失敗しました。',
			);
		}
	};

	const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;
		processFile(file);
		if (fileInputRef.current) fileInputRef.current.value = '';
	};

	const handleSelectSheet = (idx: number) => {
		if (!sheets[idx]) return;
		if (csvData) {
			setSheets((prev) =>
				prev.map((s, i) =>
					i === activeSheetIdx ? { ...s, rows: csvData.rows } : s,
				),
			);
		}
		setActiveSheetIdx(idx);
		const targetRows = sheets[idx].rows;
		const maxCols = Math.max(...targetRows.map((r) => r.length), 1);
		setCsvData({ rows: targetRows, colCount: maxCols });
		setInputText(exportCsv({ rows: targetRows, colCount: maxCols }, delimiter));
		setCurrentPage(1);
		setUndoStack([]);
	};

	// Downloads
	const saveCsv = async (encoding: CsvSaveEncoding, confirmed = false) => {
		if (!csvData) return;
		const text = exportCsv(csvData, delimiter);
		const fileName = editedFileName(sourceName, delimiter);
		try {
			if (encoding === 'sjis') {
				// Shift_JIS のときだけ、変換の部品を読み込む。
				const { encodeText, findUnrepresentableChars } = await import(
					'@/lib/encoding/encode'
				);
				if (!confirmed) {
					const report = findUnrepresentableChars(text, 'SJIS');
					if (report.count > 0) {
						// 表せない文字を、知らせなしで「?」に置き換えない。
						setLossReport(report);
						return;
					}
				}
				const bytes = new Uint8Array(encodeText(text, 'SJIS'));
				downloadBlob(new Blob([bytes], { type: 'text/csv' }), fileName);
			} else {
				const blob = new Blob(
					[encoding === 'utf8-bom' ? `\uFEFF${text}` : text],
					{ type: 'text/csv;charset=utf-8' },
				);
				downloadBlob(blob, fileName);
			}
			setError('');
		} catch {
			// 変換の部品を読み込めなかったときなど。ブラウザの英語のメッセージは出さない。
			setError(
				'CSVの保存に失敗しました。通信の状態を確かめるか、ページを再読み込みして、もう一度お試しください。',
			);
		}
	};

	const handleDownload = () => saveCsv(saveEncoding);

	const handleLossChoice = (choice: EncodingLossChoice) => {
		setLossReport(null);
		if (choice === 'utf8') {
			setSaveEncoding('utf8-bom');
			saveCsv('utf8-bom');
		} else if (choice === 'proceed') {
			saveCsv('sjis', true);
		}
	};

	const handleDownloadJson = () => {
		if (!csvData) return;
		try {
			const resultStr = exportCsvJson(csvData, hasHeader);
			const blob = new Blob([resultStr], {
				type: 'application/json;charset=utf-8',
			});
			downloadBlob(blob, 'exported.json');
			setError('');
		} catch (err) {
			setError(
				err instanceof Error ? err.message : 'JSONの保存に失敗しました。',
			);
		}
	};

	const csvResultText = useMemo(
		() => (csvData ? exportCsv(csvData, delimiter) : null),
		[csvData, delimiter],
	);

	// Editor Cell / Row Mutations
	const updateCell = (
		originalRowIdx: number,
		colIdx: number,
		value: string,
	) => {
		if (!csvData) return;
		pushUndo();
		const newRows = [...csvData.rows];
		newRows[originalRowIdx] = [...newRows[originalRowIdx]];
		newRows[originalRowIdx][colIdx] = value;
		setCsvData({ ...csvData, rows: newRows });
	};

	const addRow = () => {
		if (!csvData) return;
		pushUndo();
		const newRow = Array(csvData.colCount).fill('');
		const newRows = [...csvData.rows, newRow];
		setCsvData({ ...csvData, rows: newRows });
		setCurrentPage(Math.ceil((displayIndices.length + 1) / ROWS_PER_PAGE));
	};

	const removeRow = (originalRowIdx: number) => {
		if (!csvData) return;
		pushUndo();
		const newRows = [...csvData.rows];
		newRows.splice(originalRowIdx, 1);

		if (newRows.length === 0) {
			newRows.push(Array(csvData.colCount).fill(''));
		}
		setCsvData({ ...csvData, rows: newRows });
	};

	const addColumn = () => {
		if (!csvData) return;
		pushUndo();
		const newColCount = csvData.colCount + 1;
		const newRows = csvData.rows.map((r, rIdx) => {
			if (rIdx === 0 && hasHeader) {
				return [...r, getColumnLabel(newColCount - 1)];
			}
			return [...r, ''];
		});
		setCsvData({ rows: newRows, colCount: newColCount });
	};

	const removeColumn = (colIdx: number) => {
		if (!csvData) return;
		if (csvData.colCount <= 1) return;
		pushUndo();
		const newColCount = csvData.colCount - 1;
		const newRows = csvData.rows.map((r) => {
			const nr = [...r];
			nr.splice(colIdx, 1);
			return nr;
		});
		setCsvData({ rows: newRows, colCount: newColCount });
	};

	// Column Header Click Sort Helper
	const handleHeaderClick = (colId: string) => {
		const existing = sortKeys.find((k) => k.columnId === colId);
		if (!existing) {
			setSortKeys([{ columnId: colId, direction: 'asc' }]);
		} else if (existing.direction === 'asc') {
			setSortKeys([{ columnId: colId, direction: 'desc' }]);
		} else {
			setSortKeys([]);
		}
	};

	const clearData = () => {
		setClearConfirmOpen(false);
		setError('');
		setCsvData(null);
		setSheets([]);
		setInputText('');
		setActiveTab('input');
		setFilterGroup({ combinator: 'and', conditions: [] });
		setSortKeys([]);
		setUndoStack([]);
		setSaveEncoding(DEFAULT_CSV_SAVE_ENCODING);
		setSourceName(null);
	};

	// Pagination Math
	const totalDisplayRows = displayIndices.length;
	const totalPages = Math.ceil(totalDisplayRows / ROWS_PER_PAGE) || 1;

	useEffect(() => {
		if (currentPage > totalPages) {
			setCurrentPage(totalPages);
		}
	}, [currentPage, totalPages]);

	const startIndex = (currentPage - 1) * ROWS_PER_PAGE;
	const endIndex = Math.min(startIndex + ROWS_PER_PAGE, totalDisplayRows);
	const currentPageIndices = displayIndices.slice(startIndex, endIndex);

	return (
		<div className="space-y-6">
			{/* Top Control Bar */}
			<div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-muted/30 p-4 rounded-xl border">
				<div className="flex items-center gap-4 flex-wrap">
					<div>
						<Label
							htmlFor="csv-editor-delimiter"
							className="text-xs mb-1 block text-muted-foreground"
						>
							区切り文字
						</Label>
						<Select
							value={delimiter}
							onValueChange={(v) => updateSettings({ delimiter: v })}
						>
							<SelectTrigger
								id="csv-editor-delimiter"
								className="w-[140px] h-8 rounded-lg bg-background"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value=",">カンマ (CSV)</SelectItem>
								<SelectItem value="\t">タブ (TSV)</SelectItem>
								<SelectItem value=";">セミコロン</SelectItem>
								<SelectItem value="|">パイプ (|)</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="pt-5 hidden sm:flex items-center gap-2">
						<Checkbox
							id="has-header"
							checked={hasHeader}
							onCheckedChange={(v) => updateSettings({ hasHeader: !!v })}
						/>
						<Label
							htmlFor="has-header"
							className="text-sm cursor-pointer whitespace-nowrap"
						>
							1行目をヘッダーとする
						</Label>
					</div>

					<div className="pt-5 flex items-center gap-2">
						<input
							type="file"
							accept=".csv,.tsv,.xlsx,.txt"
							className="hidden"
							ref={fileInputRef}
							onChange={handleFileUpload}
						/>
						<Button
							ref={fileUploadButtonRef}
							variant="outline"
							size="sm"
							onClick={() => fileInputRef.current?.click()}
							className="h-8"
							aria-label="ファイル読込 (.csv / .tsv / .xlsx)"
						>
							<Upload className="h-4 w-4 mr-1 sm:mr-2" />
							<span className="sm:hidden">読込</span>
							<span className="hidden sm:inline">
								ファイル読込 (.csv / .tsv / .xlsx)
							</span>
						</Button>
						<ShareSettingsButton
							getShareUrl={generateShareUrl}
							size="sm"
							className="h-8 flex items-center gap-1.5"
						/>
					</div>
				</div>

				<div className="flex flex-wrap gap-2 w-full sm:w-auto">
					{csvData && (
						<>
							<Button
								variant="outline"
								size="sm"
								onClick={handleUndo}
								disabled={undoStack.length === 0}
								className="h-8 flex-1 sm:flex-none"
								title="元に戻す (Undo)"
								aria-label="元に戻す (Undo)"
							>
								<RotateCcw className="h-4 w-4 mr-1 sm:mr-2" />
								<span>元に戻す</span>
							</Button>
							<CopyButton
								text={csvResultText ?? ''}
								className="h-8 flex-1 sm:flex-none"
							/>
							<Button
								variant="outline"
								size="sm"
								onClick={handleDownloadJson}
								className="h-8 flex-1 sm:flex-none"
							>
								<Braces className="h-4 w-4 mr-1 sm:mr-2" />
								<span>JSONを保存</span>
							</Button>
							<div className="flex items-center gap-2 w-full min-w-0 sm:w-auto">
								<Label
									htmlFor="csv-save-encoding"
									className="text-xs text-muted-foreground whitespace-nowrap"
								>
									保存の文字コード
								</Label>
								<Select
									value={saveEncoding}
									onValueChange={(value: CsvSaveEncoding) =>
										setSaveEncoding(value)
									}
								>
									<SelectTrigger
										id="csv-save-encoding"
										className="h-8 min-w-0 flex-1 sm:w-[230px] sm:flex-none rounded-lg bg-background [&>span]:truncate"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{(
											Object.keys(CSV_SAVE_ENCODING_LABEL) as CsvSaveEncoding[]
										).map((value) => (
											<SelectItem key={value} value={value}>
												{CSV_SAVE_ENCODING_LABEL[value]}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
							<Button
								ref={saveButtonRef}
								variant="default"
								size="sm"
								onClick={handleDownload}
								className="h-8 flex-1 sm:flex-none"
							>
								<Download className="h-4 w-4 mr-1 sm:mr-2" />
								<span>{delimiter === '\t' ? 'TSV' : 'CSV'}を保存</span>
							</Button>
						</>
					)}
					<Button
						ref={clearButtonRef}
						variant="outline"
						size="sm"
						onClick={() => setClearConfirmOpen(true)}
						disabled={!inputText && !csvData}
						className="h-8 flex-1 sm:flex-none text-destructive border-destructive/40 sm:ml-2"
						aria-label="全消去（入力と編集内容をすべて消去）"
					>
						<Trash2 className="h-4 w-4 mr-1 sm:mr-2" />
						<span>全消去</span>
					</Button>
				</div>
			</div>

			<Dialog
				open={pendingCsv !== null}
				onOpenChange={(open) => {
					if (!open) {
						setPendingCsv(null);
						setError('');
					}
				}}
			>
				<DialogContent
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						fileUploadButtonRef.current?.focus();
					}}
				>
					<DialogHeader>
						<DialogTitle>読み込み文字コードの選択</DialogTitle>
						<DialogDescription>
							文字コードを自動判別できませんでした。ファイルの文字コードを選択してください。読み込みが完了するまで既存のデータは保持されます。
						</DialogDescription>
					</DialogHeader>
					<Label htmlFor="csv-file-encoding">文字コード</Label>
					<Select
						value={fileEncoding}
						onValueChange={(value: 'utf-8' | 'shift-jis') =>
							setFileEncoding(value)
						}
					>
						<SelectTrigger id="csv-file-encoding">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="utf-8">UTF-8</SelectItem>
							<SelectItem value="shift-jis">Shift-JIS</SelectItem>
						</SelectContent>
					</Select>
					{error && (
						<p role="alert" className="text-destructive text-sm">
							{error}
						</p>
					)}
					<DialogFooter>
						<Button
							variant="outline"
							onClick={() => {
								setPendingCsv(null);
								setError('');
							}}
						>
							キャンセル
						</Button>
						<Button onClick={handleEncodingSelection}>
							選択した文字コードで読み込む
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			<EncodingLossDialog
				report={lossReport}
				encodingLabel="Shift_JIS"
				onChoose={handleLossChoice}
				onCloseAutoFocus={(event) => {
					// DialogTrigger を使わない制御ダイアログなので、戻り先を明示する。
					event.preventDefault();
					saveButtonRef.current?.focus();
				}}
			/>

			<Dialog open={clearConfirmOpen} onOpenChange={setClearConfirmOpen}>
				<DialogContent
					onCloseAutoFocus={(e) => {
						// DialogTriggerを使わない制御ダイアログのため、戻り先を明示する。
						// 全消去後はボタンが無効化されるので入力欄へ、取消時はボタンへ戻す
						e.preventDefault();
						if (clearButtonRef.current?.disabled) {
							document.querySelector<HTMLTextAreaElement>('textarea')?.focus();
						} else {
							clearButtonRef.current?.focus();
						}
					}}
				>
					<DialogHeader>
						<DialogTitle>全消去の確認</DialogTitle>
						<DialogDescription>
							入力と編集内容をすべて消去します。元に戻す（Undo）履歴も失われ、この操作は取り消せません。
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button
							variant="outline"
							onClick={() => setClearConfirmOpen(false)}
						>
							キャンセル
						</Button>
						<Button variant="destructive" onClick={clearData}>
							すべて消去する
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{error && !pendingCsv && (
				<div
					role="alert"
					className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive"
				>
					<p>{error}</p>
					{csvData && (
						<p className="mt-1">
							読み込みに失敗しました。表示中のデータは読み込み前のもので、編集内容は保持されています。
						</p>
					)}
				</div>
			)}

			{/* Main Tabs */}
			<Tabs value={activeTab} onValueChange={setActiveTab}>
				<TabsList
					aria-label="編集画面の切り替え"
					className="grid w-full grid-cols-4 max-w-[600px]"
				>
					<TabsTrigger value="input">テキスト</TabsTrigger>
					<TabsTrigger value="edit" disabled={!csvData}>
						<Table className="h-3.5 w-3.5 mr-1 hidden sm:inline" /> テーブル
					</TabsTrigger>
					<TabsTrigger value="filter-sort" disabled={!csvData}>
						<Filter className="h-3.5 w-3.5 mr-1 hidden sm:inline" />{' '}
						絞込・ソート
					</TabsTrigger>
					<TabsTrigger value="chart" disabled={!csvData}>
						<PieChart className="h-3.5 w-3.5 mr-1 hidden sm:inline" /> グラフ
					</TabsTrigger>
				</TabsList>

				{/* Text Input Tab */}
				<TabsContent value="input" className="mt-4 space-y-4">
					<div className="flex items-center justify-between">
						<Label>CSV / TSV テキストデータ</Label>
						<Button size="sm" onClick={handleParse} disabled={!inputText}>
							パースして編集へ
						</Button>
					</div>
					<Textarea
						value={inputText}
						onChange={(e) => setInputText(e.target.value)}
						placeholder="名前,年齢,部署&#10;田中,25,開発&#10;佐藤,30,営業"
						className="min-h-[400px] font-mono-tool text-sm leading-5 rounded-xl border"
						spellCheck={false}
					/>
				</TabsContent>

				{/* Table Edit Tab */}
				<TabsContent
					value="edit"
					className="mt-4 border rounded-xl bg-card overflow-hidden flex flex-col min-h-[500px]"
				>
					{!csvData ? (
						<div className="flex-1 flex flex-col items-center justify-center text-muted-foreground p-8">
							<FileSpreadsheet className="h-12 w-12 mb-4 opacity-20" />
							<p>
								データがありません。テキスト入力またはファイル読み込みを行ってください。
							</p>
						</div>
					) : (
						<div className="flex flex-col h-full w-full overflow-hidden">
							<SheetPicker
								sheets={sheets}
								activeSheet={activeSheetIdx}
								onSelectSheet={handleSelectSheet}
							/>

							{/* Pagination & Stats Top Bar */}
							<div className="border-b bg-muted/20 p-2 flex items-center justify-between flex-wrap gap-2">
								<div className="flex items-center gap-2">
									<Button
										variant="outline"
										size="sm"
										onClick={addRow}
										className="h-8 text-xs"
									>
										<Plus className="h-3 w-3 mr-1" /> 行を追加
									</Button>
									<Button
										variant="outline"
										size="sm"
										onClick={addColumn}
										className="h-8 text-xs"
									>
										<Plus className="h-3 w-3 mr-1" /> 列を追加
									</Button>
								</div>

								<div className="flex items-center gap-4 text-sm">
									<span className="text-muted-foreground text-xs">
										全 {csvData.rows.length - (hasHeader ? 1 : 0)} 行中{' '}
										{totalDisplayRows} 行表示 ({csvData.colCount} 列)
									</span>
									<div className="flex items-center gap-1">
										<Button
											variant="ghost"
											size="sm"
											disabled={currentPage === 1}
											onClick={() => setCurrentPage((p) => p - 1)}
											className="h-8 px-2"
										>
											前へ
										</Button>
										<span className="w-20 text-center text-xs">
											{currentPage} / {totalPages}
										</span>
										<Button
											variant="ghost"
											size="sm"
											disabled={currentPage === totalPages}
											onClick={() => setCurrentPage((p) => p + 1)}
											className="h-8 px-2"
										>
											次へ
										</Button>
									</div>
								</div>
							</div>

							{/* Table Container */}
							<div className="flex-1 overflow-auto bg-background p-4 relative">
								<table className="w-max border-collapse font-mono-tool text-sm min-w-full">
									<thead>
										<tr>
											<th className="border bg-muted/50 w-10 sticky top-0 left-0 z-20" />
											{columns.map((col, cIdx) => {
												const activeSort = sortKeys.find(
													(k) => k.columnId === col.id,
												);
												return (
													<th
														key={col.id}
														className="border bg-muted/50 p-1.5 min-w-[140px] sticky top-0 z-10 group select-none cursor-pointer hover:bg-muted/70 transition-colors"
														onClick={() => handleHeaderClick(col.id)}
													>
														<div className="flex items-center justify-between px-1">
															<div className="flex items-center gap-1 overflow-hidden">
																<span className="font-semibold text-foreground truncate">
																	{col.name}
																</span>
																<span className="text-[10px] text-muted-foreground font-normal">
																	({col.type})
																</span>
															</div>
															<div className="flex items-center gap-1">
																{activeSort && (
																	<span className="text-primary text-xs font-bold">
																		{activeSort.direction === 'asc' ? '↑' : '↓'}
																	</span>
																)}
																{csvData.colCount > 1 && (
																	<button
																		type="button"
																		onClick={(e) => {
																			e.stopPropagation();
																			removeColumn(cIdx);
																		}}
																		className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-0.5 hover:bg-red-100 hover:text-red-700 rounded text-muted-foreground transition-opacity"
																		title="列を削除"
																	>
																		<Trash2 className="h-3 w-3" />
																	</button>
																)}
															</div>
														</div>
													</th>
												);
											})}
										</tr>
									</thead>
									<tbody>
										{currentPageIndices.map((origRowIdx, relativeIndex) => {
											const rowData = csvData.rows[origRowIdx] ?? [];
											return (
												<tr
													key={`r-${origRowIdx}`}
													className="group hover:bg-muted/10"
												>
													<td className="border bg-muted/30 text-center sticky left-0 z-10 w-10 p-0">
														<div className="group/row-actions flex items-center justify-center relative w-full h-full min-h-[36px]">
															<span className="text-xs text-muted-foreground group-hover:opacity-0 group-focus-within/row-actions:opacity-0 transition-opacity absolute">
																{startIndex + relativeIndex + 1}
															</span>
															<button
																type="button"
																onClick={() => removeRow(origRowIdx)}
																className="opacity-0 group-hover:opacity-100 group-focus-within/row-actions:opacity-100 p-1 hover:bg-red-100 hover:text-red-700 rounded text-muted-foreground transition-opacity absolute"
																title="行を削除"
															>
																<Trash2 className="h-3 w-3" />
															</button>
														</div>
													</td>
													{columns.map((col, cIdx) => (
														<td
															key={`c-${origRowIdx}-${col.id}`}
															className="border p-0 min-w-[140px]"
														>
															{/* input[type=text] は改行を除去するため、セル内改行を含む値は textarea で編集する（#570） */}
															{/[\r\n]/.test(rowData[cIdx] ?? '') ||
															multilineEditingCell ===
																`${origRowIdx}:${cIdx}` ? (
																<textarea
																	onFocus={() =>
																		setMultilineEditingCell(
																			`${origRowIdx}:${cIdx}`,
																		)
																	}
																	onBlur={() => setMultilineEditingCell(null)}
																	value={rowData[cIdx] ?? ''}
																	rows={Math.min(
																		6,
																		(rowData[cIdx] ?? '').split(/\r\n|\r|\n/)
																			.length,
																	)}
																	onChange={(e) =>
																		updateCell(origRowIdx, cIdx, e.target.value)
																	}
																	className="block w-full h-full min-h-[36px] px-2 py-1 bg-transparent border-none resize-none focus:outline-none focus:ring-1 focus:ring-primary focus:bg-background transition-colors"
																/>
															) : (
																<input
																	type="text"
																	value={rowData[cIdx] ?? ''}
																	onChange={(e) =>
																		updateCell(origRowIdx, cIdx, e.target.value)
																	}
																	className="w-full h-full min-h-[36px] px-2 py-1 bg-transparent border-none focus:outline-none focus:ring-1 focus:ring-primary focus:bg-background transition-colors"
																/>
															)}
														</td>
													))}
												</tr>
											);
										})}
									</tbody>
								</table>
							</div>
						</div>
					)}
				</TabsContent>

				{/* Filter & Sort Tab */}
				<TabsContent value="filter-sort" className="mt-4 space-y-4">
					<FilterPanel
						columns={columns}
						filterGroup={filterGroup}
						onChangeFilterGroup={(fg) => {
							setFilterGroup(fg);
							setCurrentPage(1);
						}}
					/>
					<SortPanel
						columns={columns}
						sortKeys={sortKeys}
						onChangeSortKeys={(sk) => {
							setSortKeys(sk);
							setCurrentPage(1);
						}}
					/>
				</TabsContent>

				{/* Chart Tab */}
				<TabsContent value="chart" className="mt-4">
					{csvData && (
						<ChartPanel
							rows={csvData.rows}
							displayIndices={displayIndices}
							columns={columns}
						/>
					)}
				</TabsContent>
			</Tabs>

			{/* Privacy Note */}
			<div className="flex items-center justify-center gap-1 text-center text-xs text-muted-foreground pt-4 border-t">
				<Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
				データはサーバーに送信されません。すべてブラウザ内で処理されます。
			</div>
		</div>
	);
}
