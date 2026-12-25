import { Info } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import AutosaveToggle from '@/components/qr-reader/AutosaveToggle';
import BeepToggle from '@/components/qr-reader/BeepToggle';
import CameraScanner from '@/components/qr-reader/CameraScanner';
import ExportBar from '@/components/qr-reader/ExportBar';
import ImageUploader from '@/components/qr-reader/ImageUploader';
import ModeTabs, { type ScanMode } from '@/components/qr-reader/ModeTabs';
import ResultsList from '@/components/qr-reader/ResultsList';
import ScanToast from '@/components/qr-reader/ScanToast';
import { useSwitchToImageMode } from '@/components/qr-reader/useSwitchToImageMode';
import { Button } from '@/components/ui/button';
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog';
import { tabsSharedPanelProps } from '@/components/ui/tabs';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import {
	extractPastedImages,
	shouldLeavePasteToTarget,
} from '@/lib/image-paste';
import {
	addResult,
	buildCsv,
	clearResults,
	downloadCsv,
	initBeepAudioContext,
	loadAutosaveSetting,
	loadBeepSetting,
	loadResults,
	playBeep,
	type ScanResult,
	saveAutosaveSetting,
	saveBeepSetting,
	saveResults,
	terminateWorker,
	vibrateDevice,
} from '@/lib/tools/qr-reader';

const SCAN_TOAST_DURATION_MS = 1000;

// 共通の Dialog は aria-modal を持たず、サイト内検索は data-slot を持たない。
// 画面を覆わない Popover も role="dialog" なので、role では見分けられない
const OPEN_MODAL_SELECTOR =
	'[data-slot="dialog-content"][data-state="open"], [aria-modal="true"]';

export default function QrReader() {
	const { trackRun } = useToolAnalytics('qr-reader');
	const [mode, setMode] = useState<ScanMode>('camera');
	const modeTabsId = useId();
	const panelRef = useRef<HTMLDivElement>(null);
	const { dropzoneRef, switchToImageMode } = useSwitchToImageMode(setMode);
	const [pastedFiles, setPastedFiles] = useState<File[] | null>(null);
	const [results, setResults] = useState<ScanResult[]>([]);
	const [autosave, setAutosave] = useState(false);
	// 複数画像の読み取り中に自動保存をOFFにしても、開始時の値で保存し続けないよう最新値を持つ
	const autosaveRef = useRef(false);
	const [beepEnabled, setBeepEnabled] = useState(false);
	const [toastMessage, setToastMessage] = useState<string | null>(null);
	const [reducedMotion] = useState(
		() =>
			typeof window !== 'undefined' &&
			window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
	);
	const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);
	const pendingRestoreRef = useRef<ScanResult[] | null>(null);

	// --- 初回マウント: autosave / beep 設定を読み込み、有効かつ残存データがあれば復元確認 ---
	useEffect(() => {
		const savedAutosave = loadAutosaveSetting();
		setAutosave(savedAutosave);
		autosaveRef.current = savedAutosave;
		if (savedAutosave) {
			const stored = loadResults();
			if (stored && stored.length > 0) {
				pendingRestoreRef.current = stored;
				setRestoreDialogOpen(true);
			}
		}
		setBeepEnabled(loadBeepSetting());
	}, []);

	// --- Worker の完全終了（ページ離脱・アンマウント時） ---
	useEffect(() => {
		return () => terminateWorker();
	}, []);

	// カメラのタブを開いたままでも貼り付けられるよう、ページ全体で受ける（#1005）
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
			if (document.querySelector(OPEN_MODAL_SELECTOR)) return;
			event.preventDefault();
			switchToImageMode();
			setPastedFiles(images);
			// 結果は下に出る。低い画面では何も起きていないように見えるので、見える位置まで動かす
			panelRef.current?.scrollIntoView({ block: 'start' });
		};
		document.addEventListener('paste', onPaste);
		return () => document.removeEventListener('paste', onPaste);
	}, [switchToImageMode]);

	const clearPastedFiles = useCallback(() => setPastedFiles(null), []);

	// --- トースト表示中のタイマーをアンマウント時にクリア ---
	useEffect(() => {
		return () => {
			if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
		};
	}, []);

	const showScanToast = (message: string) => {
		if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
		setToastMessage(message);
		toastTimeoutRef.current = setTimeout(
			() => setToastMessage(null),
			SCAN_TOAST_DURATION_MS,
		);
	};

	// 視覚（トースト）＋聴覚（ビープ、トグルON時のみ）＋触覚（対応端末のみ）の
	// 多層フィードバック。重複クールダウンを通過し結果リストに行が追加された時のみ発火する。
	const notifyScanSuccess = (message: string) => {
		showScanToast(message);
		if (beepEnabled) playBeep();
		vibrateDevice();
	};

	const handleAddValue = (rawValue: string, source: ScanResult['source']) => {
		trackRun();
		setResults((prev) => {
			const next = addResult(prev, rawValue, source);
			if (autosaveRef.current) saveResults(next);
			return next;
		});
	};

	const handleCameraDetected = (value: string) => {
		handleAddValue(value, 'camera');
		notifyScanSuccess('✓ 読み取り成功');
	};

	const handleImageDecoded = (fileName: string, values: string[]) => {
		for (const value of values) {
			handleAddValue(value, { image: fileName });
		}
		if (values.length > 0) {
			notifyScanSuccess(`✓ ${values.length}件検出`);
		}
	};

	const handleAutosaveChange = (enabled: boolean) => {
		setAutosave(enabled);
		autosaveRef.current = enabled;
		saveAutosaveSetting(enabled);
		if (enabled) {
			saveResults(results);
		} else {
			clearResults();
		}
	};

	const handleBeepChange = (enabled: boolean) => {
		setBeepEnabled(enabled);
		saveBeepSetting(enabled);
		if (enabled) initBeepAudioContext();
	};

	const handleExportCsv = () => {
		const blob = buildCsv(results);
		downloadCsv(blob);
	};

	const handleClearAll = () => {
		setResults([]);
		clearResults();
	};

	const handleConfirmRestore = () => {
		if (pendingRestoreRef.current) {
			setResults(pendingRestoreRef.current);
		}
		pendingRestoreRef.current = null;
		setRestoreDialogOpen(false);
	};

	const handleDismissRestore = () => {
		pendingRestoreRef.current = null;
		clearResults();
		setRestoreDialogOpen(false);
	};

	return (
		<div className="space-y-6">
			{/* プライバシー通知 */}
			<div className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
				<Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
				<div className="space-y-1">
					<p>
						ℹ️
						このツールは完全にブラウザ上で動作します。カメラ映像や画像はサーバーに送信されません。
					</p>
					<p>
						自動保存をONにすると、読み取り結果がこの端末のブラウザ内に平文で保存されます。共有端末では注意してください。
					</p>
				</div>
			</div>

			<div className="space-y-2">
				<ModeTabs mode={mode} onModeChange={setMode} panelIdBase={modeTabsId} />
				<p
					className="hidden text-sm text-muted-foreground pointer-fine:block"
					data-testid="qr-paste-hint"
				>
					スクリーンショットやコピーした画像は、Ctrl+V（Macは
					⌘+V）で貼り付けても読み取れます。
				</p>
			</div>

			<div
				{...tabsSharedPanelProps(modeTabsId, mode)}
				ref={panelRef}
				className="relative scroll-mt-20"
			>
				{mode === 'camera' && (
					<CameraScanner
						onDetected={handleCameraDetected}
						onSwitchToImageMode={switchToImageMode}
					/>
				)}
				{/* カメラのタブへ移っても読み取りの続きと進み具合を失わないよう、隠すだけにする */}
				<div hidden={mode !== 'image'}>
					<ImageUploader
						onDecoded={handleImageDecoded}
						pastedFiles={pastedFiles}
						onPastedFilesTaken={clearPastedFiles}
						dropzoneRef={dropzoneRef}
					/>
				</div>
				<ScanToast message={toastMessage} reducedMotion={reducedMotion} />
			</div>

			<AutosaveToggle enabled={autosave} onChange={handleAutosaveChange} />
			<BeepToggle enabled={beepEnabled} onChange={handleBeepChange} />

			<div className="space-y-3">
				<div className="flex items-center justify-between">
					<h2 className="text-sm font-semibold">
						読み取り結果（{results.length}件）
					</h2>
					<ExportBar
						resultCount={results.length}
						onExportCsv={handleExportCsv}
						onClearAll={handleClearAll}
					/>
				</div>
				<ResultsList results={results} />
			</div>

			{/* 自動保存済みデータの復元確認 */}
			<Dialog open={restoreDialogOpen} onOpenChange={setRestoreDialogOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>前回の読み取り結果を復元しますか？</DialogTitle>
						<DialogDescription>
							自動保存された読み取り結果がこの端末に残っています。復元すると一覧に表示されます。
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button variant="outline" onClick={handleDismissRestore}>
							復元せず削除する
						</Button>
						<Button onClick={handleConfirmRestore}>復元する</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
