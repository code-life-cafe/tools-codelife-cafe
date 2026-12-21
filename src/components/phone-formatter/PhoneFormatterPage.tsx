/**
 * 電話番号フォーマッタ オーケストレーターコンポーネント
 * 全状態管理・モード切り替え
 */
import { Info } from 'lucide-react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { phoneFormatterMcpTool } from '@/lib/phone-formatter/phone-formatter.mcp';
import type { BulkResult, ParseResult } from '@/lib/phone-formatter/types';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';
import BulkInput from './BulkInput';
import ExportButtons from './ExportButtons';
import ModeToggle from './ModeToggle';
import ResultCard from './ResultCard';
import ResultTable from './ResultTable';
import SingleInput from './SingleInput';

const DEFAULT_VISIBLE_COLUMNS = ['#', 'input', 'e164', 'type', 'status'];
const STORAGE_KEY = 'phone-formatter-mode';
const WEBMCP_TOOLS = [generateWebMcpDescriptor(phoneFormatterMcpTool)];

export default function PhoneFormatterPage() {
	const { trackRun } = useToolAnalytics('phone-formatter');

	useEffect(() => {
		return provideToolsFromFactory(WEBMCP_TOOLS);
	}, []);

	// 初回描画はサーバー描画と同じ 'single' にし、保存したモードは描画前に復元する
	// （useState の初期化で読むとハイドレーションが食い違う。Issue #940）
	const [mode, setMode] = useState<'single' | 'bulk'>('single');
	useLayoutEffect(() => {
		try {
			if (localStorage.getItem(STORAGE_KEY) === 'bulk') {
				setMode('bulk');
			}
		} catch {
			// localStorage が使えない環境では既定の単一入力のままにする
		}
	}, []);

	const [singleResult, setSingleResult] = useState<ParseResult | null>(null);
	const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
	const [visibleColumns, setVisibleColumns] = useState<string[]>(
		DEFAULT_VISIBLE_COLUMNS,
	);

	// モード切替時にステートをリセット
	const handleModeChange = (newMode: 'single' | 'bulk') => {
		setMode(newMode);
		setSingleResult(null);
		setBulkResult(null);
		setVisibleColumns(DEFAULT_VISIBLE_COLUMNS);
	};

	return (
		<div className="space-y-6">
			{/* プライバシー通知 */}
			<div className="flex items-start gap-2 rounded-lg bg-safety/5 border border-safety/20 px-4 py-3">
				<span aria-hidden="true" className="text-safety mt-0.5">
					<Info className="h-4 w-4 shrink-0" />
				</span>
				<p className="text-xs text-muted-foreground">
					このツールは完全にブラウザ上で動作します。電話番号がサーバーに送信されることはありません。
				</p>
			</div>

			{/* モード切り替え */}
			<ModeToggle mode={mode} onModeChange={handleModeChange} />

			{/* 単一入力モード */}
			{mode === 'single' && (
				<div className="space-y-4">
					<SingleInput
						onResult={(result) => {
							setSingleResult(result);
							if (result) trackRun();
						}}
					/>
					<ResultCard result={singleResult} />
				</div>
			)}

			{/* 一括入力モード */}
			{mode === 'bulk' && (
				<div className="space-y-6">
					<BulkInput
						onBulkResult={(result) => {
							setBulkResult(result);
							setVisibleColumns(DEFAULT_VISIBLE_COLUMNS);
							if (result) trackRun();
						}}
					/>

					{bulkResult && bulkResult.results.length > 0 && (
						<>
							<hr className="border-border" />
							<ResultTable
								results={bulkResult.results}
								summary={bulkResult.summary}
								visibleColumns={visibleColumns}
								onVisibleColumnsChange={setVisibleColumns}
							/>
							<ExportButtons
								results={bulkResult.results}
								visibleColumns={visibleColumns}
							/>
						</>
					)}
				</div>
			)}
		</div>
	);
}
