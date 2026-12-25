import {
	AlertCircle,
	AlertTriangle,
	Check,
	ChevronDown,
	ChevronRight,
	Download,
	Expand,
	Eye,
	FileCode,
	Loader2,
	Maximize2,
	Minimize2,
	RotateCcw,
	Share2,
	Shrink,
	Sparkles,
	Trash2,
	Wand2,
	ZoomIn,
	ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { BusyButton } from '@/components/common/BusyButton';
import CopyButton from '@/components/common/CopyButton';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { Button } from '@/components/ui/button';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
	Tabs,
	TabsList,
	TabsTrigger,
	tabsPanelProps,
} from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { downloadBlob } from '@/lib/download';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import { PNG_EXPORT_ERROR_MESSAGE, toSvgBlob } from '@/lib/svg-export';
import {
	MONO_THEME_VARIABLES,
	mermaidSvgToPng,
	renderMermaidSvg,
	SAMPLE_MERMAID_CODES,
	serializeMermaidSvg,
} from '@/lib/tools/mermaid';
import { mermaidMcpTool, mermaidRenderMcpTool } from '@/lib/tools/mermaid.mcp';
import { drawWithRepair } from '@/lib/tools/mermaid-auto-repair';
import { suitsDarkBackground } from '@/lib/tools/mermaid-background';
import {
	type MermaidRepairResult,
	repairMermaidCode,
} from '@/lib/tools/mermaid-repair';
import { useCopyFeedback } from '@/lib/useCopyFeedback';
import { cn } from '@/lib/utils';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

const DEBOUNCE_MS = 250;
const MIN_ZOOM = 0.2;
const ZOOM_STEP = 0.2;
const WHEEL_ZOOM_FACTOR = 0.1;

interface MermaidSettings extends Record<string, unknown> {
	autoRepair: boolean;
	theme: 'mono' | 'default' | 'dark' | 'forest';
	isExpanded: boolean;
}

const DEFAULT_SETTINGS: MermaidSettings = {
	autoRepair: true,
	// デフォルトはモノクロ配色とし、サイトのライト/ダークモードに追従させる
	theme: 'mono',
	// プレビューの視認性を優先し、フルサイズ表示をデフォルトにする
	isExpanded: true,
};

const VALID_THEMES = ['mono', 'default', 'dark', 'forest'] as const;

/**
 * 復元時の設定検証。旧バージョンで保存された「neutral」テーマは、
 * 選択肢から無くなり Select が空表示になってしまうため「mono」へ移行する。
 */
function validateMermaidSettings(
	value: unknown,
	defaults: MermaidSettings,
): MermaidSettings {
	const result: MermaidSettings = { ...defaults };
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		return result;
	}

	const raw = value as Record<string, unknown>;
	if (typeof raw.autoRepair === 'boolean') {
		result.autoRepair = raw.autoRepair;
	}
	if (typeof raw.isExpanded === 'boolean') {
		result.isExpanded = raw.isExpanded;
	}

	const rawTheme = raw.theme;
	if (rawTheme === 'neutral') {
		result.theme = 'mono';
	} else if (
		typeof rawTheme === 'string' &&
		(VALID_THEMES as readonly string[]).includes(rawTheme)
	) {
		result.theme = rawTheme as MermaidSettings['theme'];
	}

	return result;
}

/**
 * サイトのライト/ダークモード（html要素の`dark`クラス）を検知するフック
 */
function useSiteDarkMode(): boolean {
	const [isDark, setIsDark] = useState<boolean>(false);

	useEffect(() => {
		const update = () => {
			setIsDark(document.documentElement.classList.contains('dark'));
		};
		update();

		const observer = new MutationObserver((mutations) => {
			for (const mutation of mutations) {
				if (mutation.attributeName === 'class') {
					update();
				}
			}
		});
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['class'],
		});

		return () => observer.disconnect();
	}, []);

	return isDark;
}

export function MermaidPreviewPage() {
	useEffect(
		() =>
			provideToolsFromFactory([
				generateWebMcpDescriptor(mermaidMcpTool),
				generateWebMcpDescriptor(mermaidRenderMcpTool),
			]),
		[],
	);
	const containerId = useId().replace(/:/g, '_');
	const {
		trackRunDebounced,
		trackSharedUrlOpen,
		markRunInteraction,
		canTrackAutoRun,
	} = useToolAnalytics('mermaid', {
		requireInteractionForAutoRun: true,
	});
	const [settings, updateSettings, generateShareUrl] =
		useToolSettings<MermaidSettings>(
			'mermaid',
			DEFAULT_SETTINGS,
			validateMermaidSettings,
		);
	const { state: shareState, copy: copyShareUrl } = useCopyFeedback();
	const isCopied = shareState === 'copied';

	const [input, setInput] = useState<string>(
		SAMPLE_MERMAID_CODES.flowchart.code,
	);
	const [{ svg: svgHtml, suitsDark }, setDrawing] = useState<{
		svg: string;
		/** 図の中でテーマを指定しているときの、その配色に合うのが暗い背景か */
		suitsDark?: boolean;
	}>({ svg: '' });
	const [renderError, setRenderError] = useState<string | null>(null);
	const [repair, setRepair] = useState<MermaidRepairResult | null>(null);
	// 入力やスイッチを変えてから描き終わるまでの repair は、前のもの
	const currentRepair =
		settings.autoRepair && repair?.originalCode === input ? repair : null;
	// PNGにできなかった図。今の図と同じ間だけエラーを出し、図が変われば消える
	const [pngFailedSvg, setPngFailedSvg] = useState<string | null>(null);
	const [zoom, setZoom] = useState<number>(1);
	const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
	const [isPanning, setIsPanning] = useState<boolean>(false);
	const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
	const [mobileTab, setMobileTab] = useState<'editor' | 'preview'>('editor');
	const mobileTabsId = useId();
	const previewPanel = tabsPanelProps(mobileTabsId, 'preview');
	const [showChangesDetail, setShowChangesDetail] = useState<boolean>(false);
	const [isRendering, setIsRendering] = useState<boolean>(false);

	const previewContainerRef = useRef<HTMLDivElement>(null);
	const previewColumnRef = useRef<HTMLDivElement>(null);
	// 全画面表示に入る直前にフォーカスされていた要素（終了時にフォーカスを戻すため）
	const fullscreenTriggerRef = useRef<HTMLElement | null>(null);
	const panStartRef = useRef<{
		x: number;
		y: number;
		panX: number;
		panY: number;
	}>({
		x: 0,
		y: 0,
		panX: 0,
		panY: 0,
	});

	const isSiteDark = useSiteDarkMode();
	// 構文エラーの間は、前の図が隠れて残っている
	const isDiagramVisible = !!svgHtml && !renderError;

	// URLクエリパラメータから設定共有URLが開かれたかを検知して追跡
	useEffect(() => {
		if (
			typeof window !== 'undefined' &&
			window.location.search.includes('settings=')
		) {
			trackSharedUrlOpen();
		}
	}, [trackSharedUrlOpen]);

	// モノクロテーマはサイトのライト/ダークモードに追従させるため 'base' テーマへ切り替える
	const mermaidTheme = settings.theme === 'mono' ? 'base' : settings.theme;
	const mermaidThemeVariables =
		settings.theme === 'mono'
			? isSiteDark
				? MONO_THEME_VARIABLES.dark
				: MONO_THEME_VARIABLES.light
			: undefined;

	// レンダリング実行
	useEffect(() => {
		// コードの囲みだけの入力も、中身がないので描かない
		const code = settings.autoRepair
			? repairMermaidCode(input, 'extract').repairedCode
			: input;
		if (!code.trim()) {
			setDrawing({ svg: '' });
			setRenderError(null);
			setRepair(null);
			setIsRendering(false);
			return;
		}

		let cancelled = false;
		const shouldTrackRun = canTrackAutoRun();
		setIsRendering(true);

		const timer = setTimeout(async () => {
			const result = await drawWithRepair(
				input,
				settings.autoRepair,
				(code) => {
					// 次の入力を待たせないよう、残りの候補は描かない
					if (cancelled) throw new Error('入力が変わりました。');
					return renderMermaidSvg(
						code,
						containerId,
						mermaidTheme,
						mermaidThemeVariables,
					);
				},
			);
			if (cancelled) return;
			setIsRendering(false);
			setRepair(result.repair);
			if (!result.drawing) {
				setRenderError(
					result.error instanceof Error
						? result.error.message
						: '構文エラーが発生しました。',
				);
				return;
			}
			const { svg, ownBackground } = result.drawing;
			setDrawing({
				svg,
				suitsDark:
					ownBackground === undefined
						? undefined
						: suitsDarkBackground(svg, ownBackground),
			});
			setRenderError(null);
			if (shouldTrackRun) trackRunDebounced();
		}, DEBOUNCE_MS);

		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [
		input,
		settings.autoRepair,
		containerId,
		mermaidTheme,
		mermaidThemeVariables,
		trackRunDebounced,
		canTrackAutoRun,
	]);

	// プレビューの背景色は選択中の Mermaid テーマに合わせる。
	// モノクロテーマはサイトのライト/ダークモードに追従し、それ以外の色付きテーマ
	// （標準・フォレスト）は淡色配色のため、ページがダークモードでもコントラスト崩れを
	// 防ぐために常に明るいキャンバスに固定する。「ダーク」テーマ選択時は常に暗いキャンバスにする。
	// 図の中でテーマを指定しているときは、画面の選択ではなく、その図の配色に合わせる。
	const isDarkDiagramTheme =
		suitsDark ??
		(settings.theme === 'dark' || (settings.theme === 'mono' && isSiteDark));

	// 保存する図の背景。プレビューの背景（bg-neutral-900 / bg-white）と同じ色にする
	const exportBackground = isDarkDiagramTheme ? '#171717' : '#ffffff';

	// SVGエクスポート
	const handleDownloadSvg = useCallback(() => {
		const svgEl = previewContainerRef.current?.querySelector('svg');
		if (!svgEl) return;
		// 暗い図は、背景がないと、白い画面や資料の上で文字が見えない。
		// 明るい図は、色のついた資料にも貼れるよう、透明のままにする
		const svg = serializeMermaidSvg(
			svgEl,
			isDarkDiagramTheme ? exportBackground : undefined,
		);
		downloadBlob(toSvgBlob(svg), 'mermaid-diagram.svg');
	}, [isDarkDiagramTheme, exportBackground]);

	// PNGエクスポート
	const handleDownloadPng = useCallback(async () => {
		const svgEl = previewContainerRef.current?.querySelector('svg');
		if (!svgEl) return;

		setPngFailedSvg(null);
		try {
			const png = await mermaidSvgToPng(svgEl, exportBackground);
			downloadBlob(png, 'mermaid-diagram.png');
		} catch {
			setPngFailedSvg(svgHtml);
		}
	}, [svgHtml, exportBackground]);

	// サンプル読み込み
	const handleSelectSample = (sampleKey: string) => {
		const sample = SAMPLE_MERMAID_CODES[sampleKey];
		if (sample) {
			setInput(sample.code);
			setZoom(1);
			setPan({ x: 0, y: 0 });
		}
	};

	// 修復結果を入力に明示反映
	const handleApplyRepairToInput = () => {
		if (!currentRepair) return;
		setInput(currentRepair.repairedCode);
		setRepair(null);
	};

	// 倍率・位置のリセット
	const handleResetView = useCallback(() => {
		setZoom(1);
		setPan({ x: 0, y: 0 });
	}, []);

	// マウスドラッグによるプレビューの移動（MermaidLiveEditor同様のパン操作）
	const handlePreviewMouseDown = useCallback(
		(e: React.MouseEvent<HTMLDivElement>) => {
			if (!isDiagramVisible || e.button !== 0) return;
			e.preventDefault();
			setIsPanning(true);
			panStartRef.current = {
				x: e.clientX,
				y: e.clientY,
				panX: pan.x,
				panY: pan.y,
			};
		},
		[isDiagramVisible, pan],
	);

	const handlePreviewMouseMove = useCallback(
		(e: React.MouseEvent<HTMLDivElement>) => {
			if (!isPanning) return;
			const dx = e.clientX - panStartRef.current.x;
			const dy = e.clientY - panStartRef.current.y;
			setPan({
				x: panStartRef.current.panX + dx,
				y: panStartRef.current.panY + dy,
			});
		},
		[isPanning],
	);

	const handlePreviewMouseUp = useCallback(() => {
		setIsPanning(false);
	}, []);

	// マウスホイールによる拡大縮小（ページスクロールを防ぐためネイティブリスナーで登録）
	useEffect(() => {
		const container = previewContainerRef.current;
		if (!container) return;

		const handleWheel = (e: WheelEvent) => {
			if (!isDiagramVisible) return;
			e.preventDefault();
			const factor =
				e.deltaY < 0 ? 1 + WHEEL_ZOOM_FACTOR : 1 - WHEEL_ZOOM_FACTOR;
			// 上限を設けず、下限のみ MIN_ZOOM でクランプする（巨大な図を大きく拡大したい要望に対応）
			setZoom((prev) => Math.max(MIN_ZOOM, prev * factor));
		};

		container.addEventListener('wheel', handleWheel, { passive: false });
		return () => container.removeEventListener('wheel', handleWheel);
	}, [isDiagramVisible]);

	// 全画面や画面幅の切り替えで図の大きさが変わっても、枠の中央に見えている場所を保つ
	useEffect(() => {
		if (!svgHtml) return;
		const svg = previewContainerRef.current?.querySelector('svg');
		const viewBox = svg?.viewBox.baseVal;
		if (!svg || !viewBox?.width) return;

		let scale = 0;
		const observer = new ResizeObserver(([{ contentRect }]) => {
			const next = Math.min(
				contentRect.width / viewBox.width,
				contentRect.height / viewBox.height,
			);
			// スマホ幅の隠れているタブでは 0 になる
			if (next === 0) return;
			if (scale !== 0) {
				const ratio = next / scale;
				setPan(({ x, y }) => ({ x: x * ratio, y: y * ratio }));
			}
			scale = next;
		});
		observer.observe(svg);
		return () => observer.disconnect();
	}, [svgHtml]);

	// 全画面表示のトグル（ブラウザのFullscreen APIはiframe埋め込み等の権限ポリシーに
	// 依存し利用できない環境があるため使わず、CSSオーバーレイ＋stateで疑似全画面を実現する）
	const toggleFullscreen = useCallback(() => {
		setIsFullscreen((prev) => !prev);
	}, []);

	// 疑似全画面中はEscキーで解除できるようにし、背面のページスクロールをロックする
	useEffect(() => {
		if (!isFullscreen) return;

		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				setIsFullscreen(false);
			}
		};
		document.addEventListener('keydown', handleKeyDown);

		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';

		return () => {
			document.removeEventListener('keydown', handleKeyDown);
			document.body.style.overflow = previousOverflow;
		};
	}, [isFullscreen]);

	// 全画面開始時にダイアログへフォーカスを移し、終了時に元の要素へ戻す（SearchModal同様の挙動）
	useEffect(() => {
		if (isFullscreen) {
			fullscreenTriggerRef.current =
				document.activeElement as HTMLElement | null;
			previewColumnRef.current?.focus();
		} else if (fullscreenTriggerRef.current) {
			fullscreenTriggerRef.current.focus();
			fullscreenTriggerRef.current = null;
		}
	}, [isFullscreen]);

	// 全画面中はTabキーでのフォーカス移動をプレビュー列内に閉じ込める（背面要素への意図しない移動を防ぐ）
	useEffect(() => {
		if (!isFullscreen) return;

		const handleFocusTrap = (e: KeyboardEvent) => {
			if (e.key !== 'Tab') return;
			const container = previewColumnRef.current;
			if (!container) return;

			const focusable = Array.from(
				container.querySelectorAll<HTMLElement>(
					'a[href], button:not([disabled]), input:not([disabled]), [tabindex]',
				),
			).filter(
				(el) =>
					el.tabIndex !== -1 &&
					// 構文エラーの間、見えないまま残した図のリンクにはフォーカスできない
					getComputedStyle(el).visibility === 'visible',
			);
			if (focusable.length === 0) return;

			const first = focusable[0];
			const last = focusable[focusable.length - 1];
			const active = document.activeElement;

			if (e.shiftKey) {
				if (
					active === first ||
					// 全画面を開いた直後
					active === container ||
					!container.contains(active)
				) {
					e.preventDefault();
					last.focus();
				}
			} else if (active === last || !container.contains(active)) {
				e.preventDefault();
				first.focus();
			}
		};

		window.addEventListener('keydown', handleFocusTrap);
		return () => window.removeEventListener('keydown', handleFocusTrap);
	}, [isFullscreen]);

	// フルサイズモード切替時にツールレイアウトの最大幅を調整する
	const applyLayoutWidth = useCallback((expanded: boolean) => {
		const container = document.getElementById('tool-layout-container');
		if (!container) return;
		if (expanded) {
			container.classList.remove('max-w-[800px]', 'xl:max-w-5xl');
			container.classList.add('max-w-full');
		} else {
			container.classList.remove('max-w-full');
			container.classList.add('max-w-[800px]', 'xl:max-w-5xl');
		}
	}, []);

	const toggleExpand = () => {
		// 初回復元ではアニメーションせず、ユーザー操作から有効にする。
		document
			.getElementById('tool-layout-container')
			?.classList.add('transition-all', 'duration-300');
		updateSettings({ isExpanded: !settings.isExpanded });
	};

	useEffect(() => {
		applyLayoutWidth(settings.isExpanded);
	}, [settings.isExpanded, applyLayoutWidth]);

	useEffect(() => {
		return () => {
			const container = document.getElementById('tool-layout-container');
			if (container) {
				container.classList.remove('max-w-full');
				container.classList.add(
					'max-w-[800px]',
					'xl:max-w-5xl',
					'transition-all',
					'duration-300',
				);
			}
		};
	}, []);

	return (
		<div
			className="flex flex-col gap-4"
			onPointerDownCapture={markRunInteraction}
			onKeyDownCapture={markRunInteraction}
			onInputCapture={markRunInteraction}
		>
			{/* コントロールバー */}
			<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3 shadow-xs">
				<div className="flex flex-wrap items-center gap-3">
					{/* サンプル選択 */}
					<div className="flex items-center gap-1.5">
						<span className="text-xs font-medium text-muted-foreground">
							サンプル:
						</span>
						<Select onValueChange={handleSelectSample}>
							<SelectTrigger aria-label="サンプル" className="h-8 w-36 text-xs">
								<SelectValue placeholder="図を選択" />
							</SelectTrigger>
							<SelectContent>
								{Object.entries(SAMPLE_MERMAID_CODES).map(([key, item]) => (
									<SelectItem key={key} value={key} className="text-xs">
										{item.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					{/* テーマ選択 */}
					<div className="flex items-center gap-1.5">
						<span className="text-xs font-medium text-muted-foreground">
							テーマ:
						</span>
						<Select
							value={settings.theme}
							onValueChange={(val) =>
								updateSettings({
									theme: val as 'mono' | 'default' | 'dark' | 'forest',
								})
							}
						>
							<SelectTrigger aria-label="テーマ" className="h-8 w-32 text-xs">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="mono" className="text-xs">
									モノクロ（自動）
								</SelectItem>
								<SelectItem value="default" className="text-xs">
									標準
								</SelectItem>
								<SelectItem value="dark" className="text-xs">
									ダーク
								</SelectItem>
								<SelectItem value="forest" className="text-xs">
									フォレスト
								</SelectItem>
							</SelectContent>
						</Select>
					</div>

					{/* 自動修復トグル */}
					<div className="flex items-center gap-2 border-l pl-3">
						<div className="flex items-center gap-1.5">
							<Switch
								id="auto-repair"
								checked={settings.autoRepair}
								onCheckedChange={(checked) =>
									updateSettings({ autoRepair: checked })
								}
							/>
							<label
								htmlFor="auto-repair"
								className="cursor-pointer text-xs font-medium flex items-center gap-1"
							>
								<Wand2 className="size-3 text-primary" />
								日本語・AI修復
							</label>
						</div>
					</div>
				</div>

				{/* 共有・エクスポートボタン群
				    描き直しが終わるまで、プレビューは変更前の図のまま。その間は保存させない */}
				<div className="flex min-w-0 flex-wrap items-center gap-1.5">
					<Button
						variant="outline"
						size="sm"
						onClick={() => void copyShareUrl(generateShareUrl())}
						className="h-8 gap-1 text-xs"
					>
						{isCopied ? (
							<>
								<Check className="size-3.5 text-green-600" />
								コピー完了！
							</>
						) : (
							<>
								<Share2 className="size-3.5" />
								設定を共有
							</>
						)}
					</Button>
					<BusyButton
						variant="outline"
						size="sm"
						onClick={handleDownloadSvg}
						busy={isRendering}
						disabled={!isDiagramVisible}
						className="h-8 gap-1 text-xs"
					>
						<Download className="size-3.5" />
						SVG保存
					</BusyButton>
					<BusyButton
						variant="outline"
						size="sm"
						onClick={handleDownloadPng}
						busy={isRendering}
						disabled={!isDiagramVisible}
						className="h-8 gap-1 text-xs"
					>
						<Download className="size-3.5" />
						PNG保存
					</BusyButton>
					<Button
						variant="outline"
						size="sm"
						onClick={toggleExpand}
						className="h-8 gap-1 text-xs"
						title={settings.isExpanded ? '標準サイズに戻す' : '画面幅を広げる'}
					>
						{settings.isExpanded ? (
							<Minimize2 className="size-3.5" />
						) : (
							<Maximize2 className="size-3.5" />
						)}
						{settings.isExpanded ? '標準幅' : 'フルサイズ'}
					</Button>
				</div>
			</div>

			{pngFailedSvg === svgHtml && (
				<ErrorMessage icon={<AlertCircle className="size-4 shrink-0" />}>
					{PNG_EXPORT_ERROR_MESSAGE}
				</ErrorMessage>
			)}

			{/* 自動修復の通知バナー */}
			{settings.autoRepair && repair?.isModified && (
				<div className="rounded-lg border border-amber-300 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
					<div className="flex flex-wrap items-center justify-between gap-y-2 sm:flex-nowrap">
						<div className="flex items-center gap-2">
							<Sparkles className="size-4 text-amber-600 shrink-0" />
							<span className="font-semibold">
								AI構文・日本語全角記号エラーを自動修復しました（
								{repair.changes.length}件）
							</span>
						</div>
						<div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
							<Button
								variant="ghost"
								size="sm"
								className="h-6 px-2 text-xs hover:bg-amber-100 hover:text-amber-900 dark:hover:bg-amber-900/50"
								onClick={() => setShowChangesDetail(!showChangesDetail)}
							>
								{showChangesDetail ? (
									<>
										詳細を隠す <ChevronDown className="size-3 ml-1" />
									</>
								) : (
									<>
										修復内訳を見る <ChevronRight className="size-3 ml-1" />
									</>
								)}
							</Button>
							<Button
								variant="outline"
								size="sm"
								className="h-6 border-amber-400 bg-white px-2 text-xs text-amber-900 hover:bg-amber-100 hover:text-amber-900 dark:border-amber-700 dark:bg-amber-900 dark:text-amber-100"
								onClick={handleApplyRepairToInput}
							>
								修復コードをエディタに反映
							</Button>
						</div>
					</div>

					{/* 修復内訳リスト */}
					{showChangesDetail && (
						<ul className="mt-2.5 flex flex-col gap-1.5 border-t border-amber-200/80 pt-2 text-[11px] dark:border-amber-800">
							{repair.changes.map((c) => (
								<li
									key={`${c.lineNumber}-${c.rule}-${c.description}`}
									className="flex items-start gap-1.5"
								>
									<span className="font-mono text-amber-700 dark:text-amber-300">
										[行{c.lineNumber}]
									</span>
									<span>{c.description}</span>
								</li>
							))}
						</ul>
					)}
				</div>
			)}

			{/* モバイル用タブ */}
			<div className="md:hidden">
				<Tabs
					value={mobileTab}
					onValueChange={(val) => setMobileTab(val as 'editor' | 'preview')}
					panelIdBase={mobileTabsId}
				>
					<TabsList
						aria-label="表示の切り替え"
						className="grid w-full grid-cols-2"
					>
						<TabsTrigger value="editor" className="gap-1.5 text-xs">
							<FileCode className="size-3.5" />
							コード入力
						</TabsTrigger>
						<TabsTrigger value="preview" className="gap-1.5 text-xs">
							<Eye className="size-3.5" />
							プレビュー
						</TabsTrigger>
					</TabsList>
				</Tabs>
			</div>

			{/* メイングリッド（プレビューを広く取り、エディタより比率を大きくする） */}
			<div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-[2fr_3fr]">
				{/* エディタ列 */}
				<div
					{...tabsPanelProps(mobileTabsId, 'editor')}
					className={cn(
						'flex flex-col gap-2 rounded-lg border bg-card p-3 shadow-xs',
						mobileTab === 'preview' && 'hidden md:flex',
					)}
				>
					<div className="flex items-center justify-between">
						<div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
							<FileCode className="size-3.5 text-primary" />
							Mermaid コード
						</div>
						<div className="flex items-center gap-1">
							<CopyButton
								text={currentRepair?.repairedCode ?? input}
								label="コピー"
							/>
							<Button
								variant="ghost"
								size="sm"
								className="h-7 px-2 text-xs text-muted-foreground"
								onClick={() => setInput('')}
								title="クリア"
							>
								<Trash2 className="size-3.5" />
							</Button>
						</div>
					</div>

					<Textarea
						value={input}
						onChange={(e) => setInput(e.target.value)}
						placeholder="Mermaidコード、またはChatGPTなどの出力コードをそのまま貼り付けてください..."
						className="h-[65dvh] min-h-[420px] flex-1 resize-y font-mono text-xs leading-relaxed"
						spellCheck={false}
					/>
					<div className="flex items-center justify-between text-[11px] text-muted-foreground">
						<span>文字数: {input.length.toLocaleString()} 字</span>
						<span>Markdownフェンスや前後の会話文も自動抽出されます</span>
					</div>
				</div>

				{/* プレビュー列 */}
				{/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: isFullscreen時のみ role="dialog" になりaria-modalが有効になる（roleが条件式のためBiomeが静的に解決できない） */}
				<div
					ref={previewColumnRef}
					tabIndex={-1}
					id={previewPanel.id}
					// 通常時はモバイル用タブのパネル、全画面中はダイアログ（名前は aria-label）
					role={isFullscreen ? 'dialog' : previewPanel.role}
					aria-labelledby={
						isFullscreen ? undefined : previewPanel['aria-labelledby']
					}
					aria-modal={isFullscreen ? true : undefined}
					aria-label={
						isFullscreen ? 'Mermaidダイアグラムの全画面プレビュー' : undefined
					}
					className={cn(
						'flex flex-col gap-2 rounded-lg border bg-card p-3 shadow-xs',
						// 全画面中はモバイルタブの状態に関わらず常に表示する（画面幅がmd未満に変化しても閉じ込められないようにする）
						!isFullscreen && mobileTab === 'editor' && 'hidden md:flex',
						// ブラウザのFullscreen APIではなくCSSオーバーレイでウィンドウ内疑似全画面を実現する。
						// h-screen等の固定高さは使わず inset-0 のみに任せ、モバイルのアドレスバー増減による
						// 100vhのはみ出しを避ける
						isFullscreen && 'fixed inset-0 z-50',
					)}
				>
					<div className="flex items-center justify-between">
						<div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
							<Eye className="size-3.5 text-primary" />
							プレビュー
							{isRendering && (
								// 文字を点滅させると点滅中にコントラストがAAを下回るため、動きはアイコンだけに付ける
								<span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
									<Loader2 className="size-3 animate-spin" aria-hidden="true" />
									描画中...
								</span>
							)}
						</div>
						{/* ズーム・パン・フルスクリーンコントローラー */}
						<div className="flex items-center gap-1">
							<Button
								variant="ghost"
								size="sm"
								className="h-7 px-1.5 text-xs"
								onClick={() =>
									setZoom((prev) => Math.max(MIN_ZOOM, prev - ZOOM_STEP))
								}
								title="縮小"
								disabled={!svgHtml}
							>
								<ZoomOut className="size-3.5" />
							</Button>
							<span className="min-w-10 text-center font-mono text-[11px]">
								{Math.round(zoom * 100)}%
							</span>
							<Button
								variant="ghost"
								size="sm"
								className="h-7 px-1.5 text-xs"
								onClick={() =>
									setZoom((prev) => Math.max(MIN_ZOOM, prev + ZOOM_STEP))
								}
								title="拡大"
								disabled={!svgHtml}
							>
								<ZoomIn className="size-3.5" />
							</Button>
							<Button
								variant="ghost"
								size="sm"
								className="h-7 px-1.5 text-xs"
								onClick={handleResetView}
								title="倍率・位置をリセット"
								disabled={!svgHtml}
							>
								<RotateCcw className="size-3.5" />
							</Button>
							<Button
								variant="ghost"
								size="sm"
								className="h-7 px-1.5 text-xs border-l ml-1 pl-2"
								onClick={toggleFullscreen}
								title={isFullscreen ? '全画面を終了' : 'プレビューを全画面表示'}
							>
								{isFullscreen ? (
									<Shrink className="size-3.5" />
								) : (
									<Expand className="size-3.5" />
								)}
							</Button>
						</div>
					</div>

					{/* プレビュー表示エリア
					    サイトのダーク/ライトモードに関わらず、選択中の Mermaid テーマに合わせた
					    キャンバス背景を固定表示する。モノクロテーマはサイトのライト/ダークモードに
					    追従し、標準・フォレストテーマは淡色配色のため、ページがダークモードでも
					    キャンバスは白背景に固定してコントラスト崩れによる視認性低下を防ぐ。
					    マウスホイールで拡大縮小、ドラッグで移動できる（MermaidLiveEditor同様）。 */}
					{/* biome-ignore lint/a11y/useSemanticElements: 図とエラーの枠で、入力欄をまとめる fieldset ではない。img にすると、図の中のリンクが読み上げに出ない */}
					<div
						ref={previewContainerRef}
						role="group"
						aria-label="Mermaidダイアグラムのプレビュー（マウスドラッグで移動、ホイールで拡大縮小できます）"
						onMouseDown={handlePreviewMouseDown}
						onMouseMove={handlePreviewMouseMove}
						onMouseUp={handlePreviewMouseUp}
						onMouseLeave={handlePreviewMouseUp}
						className={cn(
							'relative flex flex-1 items-center justify-center rounded-md border p-4 select-none',
							// hidden の枠の中では、エラーの sticky が画面のスクロールに付いてこない
							renderError ? 'overflow-clip' : 'overflow-hidden',
							// 最初のサンプル図（426×574）が、どの画面幅でも枠を伸ばさずに収まる高さ。
							// 狭い画面では（100vw − 左右の余白126px）× 574/426 ＋ 上下の余白34px になる。
							// 図と構文エラーなどが入れ替わっても、枠と下の内容が動かないようにする
							isFullscreen
								? 'h-full min-h-0'
								: 'h-[65dvh] min-h-[clamp(420px,135vw-136px,608px)]',
							isDarkDiagramTheme ? 'bg-neutral-900' : 'bg-white',
							isDiagramVisible &&
								(isPanning ? 'cursor-grabbing' : 'cursor-grab'),
						)}
					>
						{renderError && (
							<div className="absolute inset-0 px-4">
								<div
									className={cn(
										'mx-auto flex h-full max-h-[420px] max-w-md flex-col items-center justify-center gap-2 p-4 text-center',
										// 縦に長い図の後でも、長いコードの下のほうを直しているときも画面に入るよう、
										// 枠の上のほうに出し、スクロールするとヘッダーのすぐ下に付いてくる
										!isFullscreen && 'sticky top-16',
									)}
								>
									<AlertTriangle className="size-8 text-destructive shrink-0" />
									<p className="text-xs font-semibold text-destructive">
										Mermaid構文エラー
									</p>
									<p
										className={cn(
											'font-mono text-[11px] whitespace-pre-wrap break-all p-2 rounded max-h-40 overflow-auto',
											isDarkDiagramTheme
												? 'bg-neutral-800 text-neutral-300'
												: 'bg-neutral-100 text-neutral-600',
										)}
									>
										{renderError}
									</p>
									{!settings.autoRepair && (
										<Button
											variant="outline"
											size="sm"
											className="mt-1 text-xs"
											onClick={() => updateSettings({ autoRepair: true })}
										>
											<Wand2 className="size-3 mr-1" />
											自動修復を有効にする
										</Button>
									)}
								</div>
							</div>
						)}
						{svgHtml ? (
							<div
								style={{
									transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
									transformOrigin: 'center center',
								}}
								className={cn(
									// Mermaid の SVG は width="100%"。ここに幅がないと、ブラウザの既定の 300px に縮む
									'flex w-full items-center justify-center',
									isFullscreen && 'h-full [&>svg]:max-h-full',
									!isPanning && 'transition-transform duration-100',
									// 書きかけで構文エラーになるたびに枠の高さが変わらないよう、前の図の場所を残す
									renderError && 'invisible',
								)}
								// biome-ignore lint/security/noDangerouslySetInnerHtml: mermaid.render で securityLevel: strict により生成されたSVGのみを描画
								dangerouslySetInnerHTML={{ __html: svgHtml }}
							/>
						) : renderError ? null : (
							<div
								className={cn(
									'text-center text-xs',
									isDarkDiagramTheme ? 'text-neutral-400' : 'text-neutral-500',
								)}
							>
								Mermaidコードを入力するとプレビューが表示されます
							</div>
						)}
					</div>
				</div>
			</div>
		</div>
	);
}
