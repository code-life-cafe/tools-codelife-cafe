import {
	AlertTriangle,
	ArrowDown,
	ArrowUp,
	Download,
	GripVertical,
	ListPlus,
	Loader2,
	RefreshCw,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import CopyButton from '@/components/common/CopyButton';
import { TypingErrorStatus } from '@/components/common/TypingErrorStatus';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import {
	Tabs,
	TabsList,
	TabsTrigger,
	tabsSharedPanelProps,
} from '@/components/ui/tabs';
import { downloadBlob } from '@/lib/download';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import {
	type DummyRecord,
	type ExportFormat,
	FIELD_LABELS,
	type FieldType,
	formatDummyRecords,
	generateDummyRecords,
	validateDummyDataInput,
} from '@/lib/tools/dummy-data';
import { dummyDataMcpTool } from '@/lib/tools/dummy-data.mcp';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

// WebMCP: 単一ソースの定義（src/lib/tools/dummy-data.mcp.ts）からディスクリプタを生成する
const WEBMCP_TOOLS = [generateWebMcpDescriptor(dummyDataMcpTool)];

const PRESETS: Record<string, FieldType[]> = {
	顧客リスト: ['name', 'kana', 'email', 'phone', 'zipcode', 'address'],
	社員名簿: ['name', 'kana', 'department', 'email', 'phone'],
	注文データ: ['date', 'name', 'number', 'address'],
};

interface FieldItem {
	id: FieldType;
	label: string;
}

const ALL_FIELDS: FieldItem[] = (Object.keys(FIELD_LABELS) as FieldType[]).map(
	(id) => ({ id, label: FIELD_LABELS[id] }),
);

export default function DummyDataGenerator() {
	// --- WebMCP Tool Registration ---
	useEffect(() => {
		return provideToolsFromFactory(WEBMCP_TOOLS);
	}, []);

	const { trackRunDebounced, markRunInteraction, canTrackAutoRun } =
		useToolAnalytics('dummy-data', {
			requireInteractionForAutoRun: true,
		});
	const [fields, setFields] = useState<FieldItem[]>(ALL_FIELDS);
	const [selectedFields, setSelectedFields] = useState<Set<FieldType>>(
		new Set(['name', 'kana', 'email', 'phone']),
	);
	// 入力途中（空など）を表示できるよう文字列で持つ。数値化すると空が「0」、続けて打つと「05」になる（#814）
	const [countText, setCountText] = useState('10');
	const count = countText.trim() === '' ? Number.NaN : Number(countText);
	const [format, setFormat] = useState<ExportFormat>('json');
	const formatTabsId = useId();

	const [refreshKey, setRefreshKey] = useState(0);

	const activeFields = useMemo(() => {
		return fields.filter((f) => selectedFields.has(f.id)).map((f) => f.id);
	}, [fields, selectedFields]);

	const validationError = useMemo(() => {
		return validateDummyDataInput(count, activeFields);
	}, [count, activeFields]);

	const [records, setRecords] = useState<DummyRecord[] | null>(null);
	const [outputData, setOutputData] = useState('');
	const [isGenerating, setIsGenerating] = useState(true);

	// レコードの再抽選。format切替では再実行しない（activeFields/count/refreshKeyのみに反応）。
	useEffect(() => {
		void refreshKey;
		const shouldTrackRun = canTrackAutoRun();
		setRecords(null);
		if (validationError) {
			setIsGenerating(false);
			return;
		}

		setIsGenerating(true);
		const timer = setTimeout(() => {
			try {
				setRecords(generateDummyRecords(activeFields, count));
				if (shouldTrackRun) trackRunDebounced();
			} catch (_e) {
				setRecords(null);
			}
			setIsGenerating(false);
		}, 50);
		return () => clearTimeout(timer);
	}, [
		activeFields,
		count,
		refreshKey,
		validationError,
		trackRunDebounced,
		canTrackAutoRun,
	]);

	// 生成済みレコードの整形のみ。乱数の再抽選は行わない。
	useEffect(() => {
		if (validationError || records === null) {
			setOutputData('');
			return;
		}
		try {
			setOutputData(formatDummyRecords(records, activeFields, format));
		} catch (_e) {
			setOutputData('');
		}
	}, [records, activeFields, format, validationError]);

	const previewData = useMemo(() => {
		if (!outputData) return [];
		if (format === 'json') {
			try {
				const parsed = JSON.parse(outputData);
				return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
			} catch {
				return [];
			}
		}
		const lines = outputData.split('\n');
		const head = lines[0];
		const rows = lines.slice(1, 21);
		return [{ __previewText: `${head}\n${rows.join('\n')}` }];
	}, [outputData, format]);

	// Drag and Drop ordering
	const handleDragStart = (e: React.DragEvent, index: number) => {
		e.dataTransfer.setData('fieldIndex', index.toString());
	};

	const moveField = (from: number, to: number) => {
		setFields((prev) => {
			if (to < 0 || to >= prev.length) return prev;
			const next = [...prev];
			const [moved] = next.splice(from, 1);
			next.splice(to, 0, moved);
			return next;
		});
	};

	const handleDrop = (e: React.DragEvent, dropIndex: number) => {
		e.preventDefault();
		const dragIndex = parseInt(e.dataTransfer.getData('fieldIndex'), 10);
		if (dragIndex === dropIndex || Number.isNaN(dragIndex)) return;
		moveField(dragIndex, dropIndex);
	};

	// キーボードで並べ替えたとき、端に着いて押したボタンが無効になったら
	// 反対向きのボタンへフォーカスを移す（フォーカスがbodyへ落ちないように。#814）
	const fieldListRef = useRef<HTMLDivElement>(null);
	const pendingFocusRef = useRef<{
		id: FieldType;
		dir: 'up' | 'down';
	} | null>(null);
	useEffect(() => {
		const pending = pendingFocusRef.current;
		if (!pending) return;
		pendingFocusRef.current = null;
		const index = fields.findIndex((f) => f.id === pending.id);
		if (index === -1) return;
		const atEdge =
			pending.dir === 'up' ? index === 0 : index === fields.length - 1;
		const dir = atEdge ? (pending.dir === 'up' ? 'down' : 'up') : pending.dir;
		fieldListRef.current
			?.querySelector<HTMLButtonElement>(
				`[data-move="${dir}"][data-field="${pending.id}"]`,
			)
			?.focus();
	}, [fields]);

	const handleMoveClick = (
		id: FieldType,
		index: number,
		dir: 'up' | 'down',
	) => {
		pendingFocusRef.current = { id, dir };
		moveField(index, dir === 'up' ? index - 1 : index + 1);
	};

	const toggleField = (id: FieldType) => {
		setSelectedFields((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const applyPreset = (key: string) => {
		const preset = PRESETS[key];
		if (preset) {
			setSelectedFields(new Set(preset));
			const orderedFields = [...ALL_FIELDS].sort((a, b) => {
				const aIdx = preset.indexOf(a.id);
				const bIdx = preset.indexOf(b.id);
				if (aIdx === -1 && bIdx === -1) return 0;
				if (aIdx === -1) return 1;
				if (bIdx === -1) return -1;
				return aIdx - bIdx;
			});
			setFields(orderedFields);
		}
	};

	const handleDownload = () => {
		if (!outputData || validationError || isGenerating || records === null)
			return;
		const blob = new Blob([outputData], { type: 'text/plain;charset=utf-8' });
		downloadBlob(blob, `dummy-data.${format}`);
	};

	return (
		<div
			className="space-y-8"
			onPointerDownCapture={markRunInteraction}
			onKeyDownCapture={markRunInteraction}
			onInputCapture={markRunInteraction}
		>
			<TypingErrorStatus message={validationError} resetKey={countText} />
			<div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
				{/* Left column: Configuration */}
				<div className="lg:col-span-4 space-y-6">
					<Card className="rounded-xl border-2">
						<CardContent className="p-4 space-y-4">
							<div className="flex items-center justify-between border-b pb-2">
								<Label className="font-semibold text-base flex items-center gap-2">
									<ListPlus className="h-4 w-4" /> フィールド設定
								</Label>
								<Select onValueChange={applyPreset}>
									<SelectTrigger
										aria-label="フィールドのプリセットを選ぶ"
										className="w-[120px] h-7 text-xs rounded"
									>
										<SelectValue placeholder="プリセット" />
									</SelectTrigger>
									<SelectContent>
										{Object.keys(PRESETS).map((key) => (
											<SelectItem key={key} value={key}>
												{key}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>

							<div className="text-xs text-muted-foreground mb-2">
								ドラッグ&ドロップ、または矢印ボタンで並べ替えできます
							</div>

							<div
								ref={fieldListRef}
								className="flex flex-col gap-2 border rounded-md p-2 bg-muted/20"
							>
								{fields.map((f, i) => (
									// biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop item
									<div
										key={f.id}
										draggable
										onDragStart={(e) => handleDragStart(e, i)}
										onDragOver={(e) => e.preventDefault()}
										onDrop={(e) => handleDrop(e, i)}
										className="flex items-center gap-2 p-2 bg-card border rounded-md shadow-sm cursor-grab active:cursor-grabbing hover:border-primary/50 transition-colors"
									>
										<GripVertical className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
										<Checkbox
											id={`field-${f.id}`}
											checked={selectedFields.has(f.id)}
											onCheckedChange={() => toggleField(f.id)}
											className="flex-shrink-0"
										/>
										<Label
											htmlFor={`field-${f.id}`}
											className="text-sm cursor-pointer flex-1 whitespace-nowrap overflow-hidden text-ellipsis"
											title={f.label}
										>
											{f.label}
										</Label>
										<div className="flex flex-shrink-0 gap-1">
											<Button
												type="button"
												variant="outline"
												size="icon"
												className="h-6 w-6"
												disabled={i === 0}
												onClick={() => handleMoveClick(f.id, i, 'up')}
												aria-label={`${f.label}を前へ移動`}
												data-move="up"
												data-field={f.id}
											>
												<ArrowUp className="h-3 w-3" aria-hidden="true" />
											</Button>
											<Button
												type="button"
												variant="outline"
												size="icon"
												className="h-6 w-6"
												disabled={i === fields.length - 1}
												onClick={() => handleMoveClick(f.id, i, 'down')}
												aria-label={`${f.label}を後ろへ移動`}
												data-move="down"
												data-field={f.id}
											>
												<ArrowDown className="h-3 w-3" aria-hidden="true" />
											</Button>
										</div>
									</div>
								))}
							</div>
						</CardContent>
					</Card>

					<Card className="rounded-xl border-2">
						<CardContent className="p-4 space-y-4">
							<div>
								<Label
									htmlFor="dummy-data-count"
									className="font-semibold text-sm mb-2 block"
								>
									生成件数 (1〜1000)
								</Label>
								<Input
									id="dummy-data-count"
									type="number"
									min={1}
									max={1000}
									value={countText}
									onChange={(e) => setCountText(e.target.value)}
									className={`rounded-xl ${validationError ? 'border-destructive focus-visible:ring-destructive' : ''}`}
								/>
							</div>

							<div>
								<Label className="font-semibold text-sm mb-2 block">
									出力形式
								</Label>
								<Tabs
									value={format}
									onValueChange={(v) => setFormat(v as ExportFormat)}
									panelIdBase={formatTabsId}
									sharedPanel
								>
									<TabsList
										aria-label="出力形式"
										className="grid w-full grid-cols-3"
									>
										<TabsTrigger value="json">JSON</TabsTrigger>
										<TabsTrigger value="csv">CSV</TabsTrigger>
										<TabsTrigger value="tsv">TSV</TabsTrigger>
									</TabsList>
								</Tabs>
							</div>

							<Button
								onClick={() => setRefreshKey((k) => k + 1)}
								className="w-full rounded-xl"
								variant="secondary"
								disabled={!!validationError}
							>
								<RefreshCw className="h-4 w-4 mr-2" />
								再生成
							</Button>
						</CardContent>
					</Card>
				</div>

				{/* Right column: Preview & Output */}
				<div className="lg:col-span-8 flex flex-col h-full">
					<div className="flex items-center justify-between mb-4">
						<Label className="text-base font-semibold">
							データプレビュー (最大20件)
						</Label>
						<div className="flex gap-2">
							<Button
								variant="outline"
								size="sm"
								onClick={handleDownload}
								disabled={
									!outputData ||
									!!validationError ||
									isGenerating ||
									records === null
								}
							>
								<Download className="h-4 w-4 mr-1" /> 保存
							</Button>
							<CopyButton
								text={outputData}
								disabled={
									!outputData ||
									!!validationError ||
									isGenerating ||
									records === null
								}
							/>
						</div>
					</div>

					<div
						{...tabsSharedPanelProps(formatTabsId, format)}
						className="flex-1 rounded-xl border border-input shadow-sm bg-card overflow-hidden flex flex-col min-h-[500px] relative"
					>
						{isGenerating && (
							<div className="absolute inset-0 z-10 bg-background/50 backdrop-blur-[1px] flex flex-col items-center justify-center">
								<Loader2 className="h-8 w-8 animate-spin text-primary mb-2" />
								<span className="text-primary text-sm font-medium">
									生成中...
								</span>
							</div>
						)}

						{validationError ? (
							<div className="flex-1 flex flex-col items-center justify-center text-destructive p-8 text-center bg-destructive/5">
								<AlertTriangle className="h-10 w-10 mb-2 opacity-80" />
								<p
									className="font-semibold text-base"
									data-testid="dummy-data-error"
								>
									{validationError}
								</p>
							</div>
						) : activeFields.length === 0 ? (
							<div className="flex-1 flex items-center justify-center text-muted-foreground p-8 text-center">
								左側のパネルから出力したいフィールドを選択してください
							</div>
						) : format === 'json' ? (
							// biome-ignore lint/a11y/useSemanticElements: <pre> の整形表示を保ったまま名前付きの領域にする（#747）
							<pre
								// biome-ignore lint/a11y/noNoninteractiveTabindex: 横スクロールする出力にキーボードで入るため（#747）
								tabIndex={0}
								role="region"
								aria-label="生成データのプレビュー"
								data-testid="dummy-data-preview"
								className="p-4 font-mono-tool text-sm text-foreground overflow-auto flex-1 h-full shimmer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
							>
								{JSON.stringify(previewData, null, 2)}
								{count > 20 && '\n\n... (表示のみ20件に制限)'}
							</pre>
						) : previewData[0]?.__previewText ? (
							// biome-ignore lint/a11y/useSemanticElements: <pre> の整形表示を保ったまま名前付きの領域にする（#747）
							<pre
								// biome-ignore lint/a11y/noNoninteractiveTabindex: 横スクロールする出力にキーボードで入るため（#747）
								tabIndex={0}
								role="region"
								aria-label="生成データのプレビュー"
								data-testid="dummy-data-preview"
								className="p-4 font-mono-tool text-sm text-foreground overflow-auto flex-1 h-full shimmer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
							>
								{previewData[0].__previewText}
								{count > 20 && '\n... (表示のみ20件に制限)'}
							</pre>
						) : null}
					</div>
				</div>
			</div>
		</div>
	);
}
