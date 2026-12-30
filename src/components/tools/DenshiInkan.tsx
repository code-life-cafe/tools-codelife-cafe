// DenshiInkan — 電子印鑑（丸印・角印・日付印）の画像を作る。
// 入力した氏名・社名は、送信も保存もしない（保存するのは書体・色などの設定だけ）。

import { Copy, Download, Loader2, RotateCcw, Stamp } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BusyButton } from '@/components/common/BusyButton';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { assetLoadErrorMessage } from '@/lib/asset-load-error';
import { downloadBlob } from '@/lib/download';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import {
	PNG_EXPORT_ERROR_MESSAGE,
	svgToPngBlob,
	toSvgBlob,
} from '@/lib/svg-export';
import {
	COLOR_PRESETS,
	DEFAULT_SEAL_SETTINGS,
	FRAME_MAX,
	FRAME_MIN,
	type GlyphLookup,
	isSealColor,
	layoutChars,
	layoutSeal,
	MAX_DATE,
	MIN_DATE,
	PNG_SIZES,
	renderSealSvg,
	SEAL_DATE_FORMAT_LABELS,
	SEAL_DATE_FORMATS,
	SEAL_FONT_IDS,
	SEAL_FONT_LABELS,
	SEAL_KIND_LABELS,
	SEAL_KINDS,
	SEAL_SUFFIX_LABELS,
	SEAL_SUFFIXES,
	type SealContent,
	type SealDateFormat,
	type SealDirection,
	type SealFontId,
	type SealKind,
	type SealSuffix,
	sanitizeSealSettings,
	sealFileName,
	TEXT_SCALE_MAX,
	TEXT_SCALE_MIN,
} from '@/lib/tools/denshi-inkan';
import { loadSealGlyphs } from '@/lib/tools/denshi-inkan-fonts';
import { canCopyImageToClipboard } from '@/lib/tools/image-merge';

const EMPTY_CONTENT: SealContent = {
	roundText: '',
	squareText: '',
	dateTop: '',
	date: '',
	dateBottom: '',
};

/** 利用者の端末の今日の日付（YYYY-MM-DD）。ハイドレーション後にだけ呼ぶ */
function todayIso(): string {
	const now = new Date();
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

type LoadedGlyphs = { key: string; glyphs: GlyphLookup };
type Notice = { kind: 'success' | 'error'; message: string };

export default function DenshiInkan() {
	const id = useId();
	const { trackRun } = useToolAnalytics('denshi-inkan');
	const [settings, updateSettings] = useToolSettings(
		'denshi-inkan',
		DEFAULT_SEAL_SETTINGS,
		sanitizeSealSettings,
	);
	const [content, setContent] = useState(EMPTY_CONTENT);
	// 字形のデータ（1〜3MB）は、ツールに触れるまで読み込まない
	const [active, setActive] = useState(false);
	const [loaded, setLoaded] = useState<LoadedGlyphs | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [retry, setRetry] = useState(0);
	const [busy, setBusy] = useState<'download' | 'copy' | null>(null);
	const [notice, setNotice] = useState<Notice | null>(null);
	const actionRef = useRef(0);

	const setField = (field: keyof SealContent, value: string) =>
		setContent((prev) => ({ ...prev, [field]: value }));

	// 今日の日付は端末の時刻で決まるため、サーバー側の描画では入れず、表示後に入れる
	useEffect(() => {
		setContent((prev) => (prev.date ? prev : { ...prev, date: todayIso() }));
	}, []);

	const result = useMemo(
		() => layoutSeal(content, settings),
		[content, settings],
	);
	const layout = result.ok ? result.layout : null;
	const font = settings.font;
	const key = layout ? `${font}\n${layoutChars(layout).join('')}` : `${font}\n`;

	// biome-ignore lint/correctness/useExhaustiveDependencies: retry は、失敗のあとに同じ内容で読み直すための合図
	useEffect(() => {
		if (!active) return;
		let cancelled = false;
		setLoadError(null);
		// 内容がまだ空でも、選んだ書体を先に読んでおく
		const chars = [...key.slice(key.indexOf('\n') + 1)];
		loadSealGlyphs(font, chars).then(
			(glyphs) => {
				if (!cancelled) setLoaded({ key, glyphs });
			},
			() => {
				if (!cancelled) setLoadError(assetLoadErrorMessage());
			},
		);
		return () => {
			cancelled = true;
		};
	}, [active, font, key, retry]);

	const ready = loaded?.key === key ? loaded.glyphs : null;
	const rendered = useMemo(
		() =>
			layout && ready
				? renderSealSvg(layout, ready, settings.color, settings.pngSize)
				: null,
		[layout, ready, settings.color, settings.pngSize],
	);
	const svg = rendered?.svg ?? null;
	const previewUrl = useMemo(
		() => (svg ? `data:image/svg+xml,${encodeURIComponent(svg)}` : null),
		[svg],
	);

	// 印影が変わったら、前の保存・コピーの知らせを消す
	// biome-ignore lint/correctness/useExhaustiveDependencies: 印影が変わったことを合図にする
	useEffect(() => {
		actionRef.current++;
		setNotice(null);
	}, [svg]);

	const createPng = (source: string) =>
		svgToPngBlob(source, {
			width: settings.pngSize,
			height: settings.pngSize,
		});

	/** 処理中に印影が変わったら、古い結果の知らせを出さない */
	const runAction = async (
		kind: 'download' | 'copy',
		action: () => Promise<string>,
		failure: string,
	) => {
		const token = ++actionRef.current;
		setBusy(kind);
		setNotice(null);
		try {
			const message = await action();
			trackRun();
			if (token === actionRef.current) setNotice({ kind: 'success', message });
		} catch {
			if (token === actionRef.current) {
				setNotice({ kind: 'error', message: failure });
			}
		} finally {
			setBusy(null);
		}
	};

	const downloadPng = () => {
		if (!svg) return;
		void runAction(
			'download',
			async () => {
				downloadBlob(await createPng(svg), sealFileName(settings.kind, 'png'));
				return `透過PNG（${settings.pngSize}×${settings.pngSize}px）を保存しました。`;
			},
			PNG_EXPORT_ERROR_MESSAGE,
		);
	};

	const downloadSvg = () => {
		if (!svg) return;
		downloadBlob(toSvgBlob(svg), sealFileName(settings.kind, 'svg'));
		setNotice({ kind: 'success', message: 'SVGを保存しました。' });
		trackRun();
	};

	const copyPng = () => {
		if (!svg) return;
		if (!canCopyImageToClipboard()) {
			setNotice({
				kind: 'error',
				message:
					'このブラウザは画像のコピーに対応していません。PNGで保存してください。',
			});
			return;
		}
		void runAction(
			'copy',
			async () => {
				// Safari は、操作の中で ClipboardItem を作る必要がある。PNG は Promise のまま渡す
				const png = createPng(svg);
				try {
					await navigator.clipboard.write([
						new ClipboardItem({ 'image/png': png }),
					]);
				} finally {
					await png.catch(() => undefined);
				}
				return '透過PNGをコピーしました。';
			},
			'クリップボードへのコピーに失敗しました。PNGで保存してください。',
		);
	};

	const inputError =
		!result.ok && result.reason === 'invalid' ? result.error : null;
	const loading = active && layout !== null && !ready && !loadError;

	return (
		<div
			className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-8"
			onFocusCapture={() => setActive(true)}
			onPointerDownCapture={() => setActive(true)}
			onInputCapture={() => setActive(true)}
		>
			<div className="min-w-0 space-y-5 lg:col-span-7">
				<div>
					<p id={`${id}-kind`} className="mb-2 text-sm font-medium">
						印鑑の種類
					</p>
					<ToggleGroup
						type="single"
						variant="outline"
						aria-labelledby={`${id}-kind`}
						className="flex-wrap"
						value={settings.kind}
						onValueChange={(value) => {
							if (value) updateSettings({ kind: value as SealKind });
						}}
					>
						{SEAL_KINDS.map((kind) => (
							<ToggleGroupItem key={kind} value={kind} className="px-3">
								{SEAL_KIND_LABELS[kind]}
							</ToggleGroupItem>
						))}
					</ToggleGroup>
				</div>

				{settings.kind === 'round' && (
					<div>
						<Label htmlFor={`${id}-round`} className="mb-2 block text-sm">
							名前（改行すると2行）
						</Label>
						<Textarea
							id={`${id}-round`}
							rows={2}
							value={content.roundText}
							onChange={(e) => setField('roundText', e.target.value)}
							placeholder="佐藤"
							autoComplete="off"
							aria-invalid={inputError ? true : undefined}
							aria-describedby={`${id}-round-help`}
							className="min-h-16 rounded-xl text-base"
						/>
						<p
							id={`${id}-round-help`}
							className="mt-1 text-sm text-muted-foreground"
						>
							縦書きです。1行6文字、2行まで入ります。
						</p>
					</div>
				)}

				{settings.kind === 'square' && (
					<div className="space-y-4">
						<div>
							<Label htmlFor={`${id}-square`} className="mb-2 block text-sm">
								社名・団体名
							</Label>
							<Textarea
								id={`${id}-square`}
								rows={3}
								value={content.squareText}
								onChange={(e) => setField('squareText', e.target.value)}
								placeholder="株式会社丸山商事"
								autoComplete="off"
								aria-invalid={inputError ? true : undefined}
								aria-describedby={`${id}-square-help`}
								className="min-h-20 rounded-xl text-base"
							/>
							<p
								id={`${id}-square-help`}
								className="mt-1 text-sm text-muted-foreground"
							>
								改行しなければ自動で並べます。改行すると、その位置で行を分けます。
							</p>
						</div>
						<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
							<div>
								<Label htmlFor={`${id}-suffix`} className="mb-2 block text-sm">
									末尾の「印」
								</Label>
								<Select
									value={settings.suffix}
									onValueChange={(value) =>
										updateSettings({ suffix: value as SealSuffix })
									}
								>
									<SelectTrigger
										id={`${id}-suffix`}
										className="w-full rounded-xl"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{SEAL_SUFFIXES.map((suffix) => (
											<SelectItem key={suffix} value={suffix}>
												{SEAL_SUFFIX_LABELS[suffix]}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
							<div>
								<Label
									htmlFor={`${id}-direction`}
									className="mb-2 block text-sm"
								>
									文字の向き
								</Label>
								<Select
									value={settings.direction}
									onValueChange={(value) =>
										updateSettings({ direction: value as SealDirection })
									}
								>
									<SelectTrigger
										id={`${id}-direction`}
										className="w-full rounded-xl"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="vertical">縦書き</SelectItem>
										<SelectItem value="horizontal">横書き</SelectItem>
									</SelectContent>
								</Select>
							</div>
						</div>
					</div>
				)}

				{settings.kind === 'date' && (
					<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
						<div>
							<Label htmlFor={`${id}-top`} className="mb-2 block text-sm">
								上段（部署名・「承認」など）
							</Label>
							<Input
								id={`${id}-top`}
								value={content.dateTop}
								onChange={(e) => setField('dateTop', e.target.value)}
								placeholder="営業部"
								autoComplete="off"
								className="rounded-xl"
							/>
						</div>
						<div>
							<Label htmlFor={`${id}-bottom`} className="mb-2 block text-sm">
								下段（名前）
							</Label>
							<Input
								id={`${id}-bottom`}
								value={content.dateBottom}
								onChange={(e) => setField('dateBottom', e.target.value)}
								placeholder="佐藤"
								autoComplete="off"
								className="rounded-xl"
							/>
						</div>
						<div>
							<Label htmlFor={`${id}-date`} className="mb-2 block text-sm">
								日付
							</Label>
							<Input
								id={`${id}-date`}
								type="date"
								min={MIN_DATE}
								max={MAX_DATE}
								value={content.date}
								onChange={(e) => setField('date', e.target.value)}
								className="rounded-xl"
							/>
						</div>
						<div>
							<Label
								htmlFor={`${id}-date-format`}
								className="mb-2 block text-sm"
							>
								日付の書き方
							</Label>
							<Select
								value={settings.dateFormat}
								onValueChange={(value) =>
									updateSettings({ dateFormat: value as SealDateFormat })
								}
							>
								<SelectTrigger
									id={`${id}-date-format`}
									className="w-full rounded-xl"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{SEAL_DATE_FORMATS.map((format) => (
										<SelectItem key={format} value={format}>
											{SEAL_DATE_FORMAT_LABELS[format]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					</div>
				)}

				{inputError && (
					<p role="alert" className="text-sm text-destructive">
						{inputError}
					</p>
				)}
			</div>

			<section
				aria-label="印影のプレビューと保存"
				className="min-w-0 space-y-4 lg:col-span-5 lg:row-span-2"
			>
				{/* 透過が分かるよう、市松模様の上に置く。印影は白い紙で使うので、ダークでも明るい地にする */}
				<div
					className="mx-auto flex aspect-square w-full max-w-72 items-center justify-center rounded-xl border border-border p-6 lg:max-w-none"
					style={{
						background:
							'repeating-conic-gradient(#eceae7 0% 25%, #ffffff 0% 50%) 50% / 20px 20px',
					}}
				>
					{previewUrl ? (
						// 高さは h-full ではなく比率で決める。WebKit では h-full だと枠が縦に伸びる
						<img
							src={previewUrl}
							alt={`${SEAL_KIND_LABELS[settings.kind]}のプレビュー`}
							data-testid="seal-preview"
							className="aspect-square w-full object-contain"
						/>
					) : (
						<div className="flex flex-col items-center rounded-lg bg-white p-3 text-center text-sm text-stone-600">
							{loading ? (
								<Loader2
									aria-hidden="true"
									className="mb-2 h-8 w-8 animate-spin"
								/>
							) : (
								<Stamp aria-hidden="true" className="mb-2 h-8 w-8" />
							)}
							{loading
								? '書体を読み込んでいます…'
								: loadError || inputError
									? 'プレビューを表示できません'
									: settings.kind === 'date'
										? '上段・下段を入力すると表示されます'
										: '文字を入力すると表示されます'}
						</div>
					)}
				</div>

				{loadError && (
					<ErrorMessage
						action={
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => setRetry((count) => count + 1)}
							>
								<RotateCcw className="h-4 w-4" />
								もう一度読み込む
							</Button>
						}
					>
						{loadError}
					</ErrorMessage>
				)}
				{rendered && rendered.missing.length > 0 && (
					<p
						role="alert"
						data-testid="seal-missing"
						className="text-sm text-destructive"
					>
						{`この書体にない文字は出ていません: ${rendered.missing.join('、')}（別の書体か、別の字でお試しください）`}
					</p>
				)}

				<div className="flex flex-wrap items-end gap-3">
					<div className="min-w-32 flex-1">
						<Label htmlFor={`${id}-size`} className="mb-2 block text-sm">
							PNGの大きさ
						</Label>
						<Select
							value={String(settings.pngSize)}
							onValueChange={(value) =>
								updateSettings({ pngSize: Number(value) })
							}
						>
							<SelectTrigger id={`${id}-size`} className="w-full rounded-xl">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{PNG_SIZES.map((size) => (
									<SelectItem key={size} value={String(size)}>
										{size}×{size}px
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<BusyButton
						type="button"
						busy={busy !== null}
						disabled={!svg}
						onClick={downloadPng}
						className="rounded-xl"
					>
						<Download className="h-4 w-4" />
						PNGで保存
					</BusyButton>
				</div>
				<div className="flex flex-wrap gap-3">
					<BusyButton
						type="button"
						variant="outline"
						busy={busy !== null}
						disabled={!svg}
						onClick={copyPng}
						className="rounded-xl"
					>
						<Copy className="h-4 w-4" />
						画像をコピー
					</BusyButton>
					<Button
						type="button"
						variant="outline"
						disabled={!svg}
						onClick={downloadSvg}
						className="rounded-xl"
					>
						<Download className="h-4 w-4" />
						SVGで保存
					</Button>
				</div>
				<p
					role="status"
					data-testid="seal-notice"
					className={
						notice?.kind === 'error'
							? 'min-h-5 text-sm text-destructive'
							: 'min-h-5 text-sm text-muted-foreground'
					}
				>
					{notice?.message}
				</p>
			</section>

			<div className="min-w-0 space-y-5 lg:col-span-7">
				<div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
					<div>
						<p id={`${id}-font`} className="mb-2 text-sm font-medium">
							書体
						</p>
						<ToggleGroup
							type="single"
							variant="outline"
							aria-labelledby={`${id}-font`}
							className="flex-wrap"
							value={font}
							onValueChange={(value) => {
								if (value) updateSettings({ font: value as SealFontId });
							}}
						>
							{SEAL_FONT_IDS.map((fontId) => (
								<ToggleGroupItem key={fontId} value={fontId} className="px-3">
									{SEAL_FONT_LABELS[fontId]}
								</ToggleGroupItem>
							))}
						</ToggleGroup>
					</div>
					<fieldset className="min-w-0">
						<legend className="mb-2 text-sm font-medium">色</legend>
						<div className="flex flex-wrap items-center gap-2">
							{COLOR_PRESETS.map(({ value, label }) => (
								<button
									key={value}
									type="button"
									aria-label={label}
									aria-pressed={settings.color === value}
									onClick={() => updateSettings({ color: value })}
									className="h-9 w-9 rounded-full border-2 border-background ring-1 ring-border outline-none focus-visible:ring-[3px] focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-foreground"
									style={{ backgroundColor: value }}
								/>
							))}
							<input
								type="color"
								aria-label="ほかの色を選ぶ"
								value={settings.color}
								onChange={(e) => {
									if (isSealColor(e.target.value)) {
										updateSettings({ color: e.target.value.toLowerCase() });
									}
								}}
								className="h-9 w-12 cursor-pointer rounded border border-border p-0.5"
							/>
						</div>
					</fieldset>
					<div>
						<p id={`${id}-frame`} className="mb-3 text-sm font-medium">
							枠の太さ: {settings.frame === 0 ? '枠なし' : `${settings.frame}%`}
						</p>
						<Slider
							aria-labelledby={`${id}-frame`}
							min={FRAME_MIN}
							max={FRAME_MAX}
							step={1}
							value={[settings.frame]}
							onValueChange={([value]) => updateSettings({ frame: value })}
						/>
					</div>
					<div>
						<p id={`${id}-scale`} className="mb-3 text-sm font-medium">
							文字の大きさ: {settings.textScale}%
						</p>
						<Slider
							aria-labelledby={`${id}-scale`}
							min={TEXT_SCALE_MIN}
							max={TEXT_SCALE_MAX}
							step={1}
							value={[settings.textScale]}
							onValueChange={([value]) => updateSettings({ textScale: value })}
						/>
					</div>
				</div>
				<p className="rounded-xl border border-border bg-muted/50 p-3 text-sm">
					作った画像は、印鑑の見た目を再現したものです。電子署名のような本人確認や改ざん検知の効力はありません。実印・銀行印や、他人の印鑑の複製には使わないでください。
				</p>
			</div>
		</div>
	);
}
