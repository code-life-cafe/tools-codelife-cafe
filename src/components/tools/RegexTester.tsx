import { MoveDiagonal2, Trash2, XCircle } from 'lucide-react';
import {
	type UIEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import CopyButton from '@/components/common/CopyButton';
import ShareSettingsButton from '@/components/common/ShareSettingsButton';
import { TypingErrorStatus } from '@/components/common/TypingErrorStatus';
import {
	Accordion,
	AccordionContent,
	AccordionItem,
	AccordionTrigger,
} from '@/components/ui/accordion';
import { Badge } from '@/components/ui/badge';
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
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useSharedUrlOpenTracking } from '@/lib/hooks/useSharedUrlOpenTracking';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import type { RegexResult } from '@/lib/tools/regex-tester';
import {
	COMMON_PATTERNS,
	decodeLegacyRegexSettingsParam,
	decodeRegexShareFragment,
	encodeRegexShareFragment,
	MAX_DISPLAY_MATCHES,
	MAX_MATCHES,
	REGEX_PERSISTED_DEFAULTS,
	sanitizeRegexTesterPersistedSettings,
	testRegex,
} from '@/lib/tools/regex-tester';

export default function RegexTester() {
	const {
		trackRunDebounced,
		trackSharedUrlOpen,
		markRunInteraction,
		canTrackAutoRun,
	} = useToolAnalytics('regex-tester', { requireInteractionForAutoRun: true });

	// パターン・置換文字列は個人情報を含みうるため、localStorageと共有URLのクエリには保存しない。
	const [settings, updateSettings, generateShareUrl] = useToolSettings(
		'regex-tester',
		REGEX_PERSISTED_DEFAULTS,
		sanitizeRegexTesterPersistedSettings,
	);
	const { flags, showReplace } = settings;

	// 共有URLのフラグメント（または旧形式のクエリ）から開いた場合だけ、その値で始める。
	const [initialShared] = useState(() => {
		if (typeof window === 'undefined') return null;
		const fromHash = decodeRegexShareFragment(window.location.hash);
		if (fromHash) return fromHash;
		return decodeLegacyRegexSettingsParam(
			new URLSearchParams(window.location.search).get('settings'),
		);
	});
	const [pattern, setPattern] = useState(
		initialShared?.pattern ?? '\\d{3}-\\d{4}',
	);
	const [replacement, setReplacement] = useState(
		initialShared?.replacement ?? '',
	);
	const [includeInputsInShare, setIncludeInputsInShare] = useState(false);
	const [text, setText] = useState('郵便番号: 100-0001 と 530-0001');
	const inputRef = useRef<HTMLTextAreaElement>(null);

	useSharedUrlOpenTracking(trackSharedUrlOpen, initialShared !== null);

	// 読み込んだパターン・置換文字列をアドレスバーと履歴に残さない
	// （フラグ等の設定は復元済みで、localStorageにも保存されている）。
	useEffect(() => {
		if (!initialShared) return;
		const url = new URL(window.location.href);
		url.hash = '';
		url.searchParams.delete('settings');
		window.history.replaceState(window.history.state, '', url.toString());
	}, [initialShared]);

	// Auto-sync flags
	const toggleFlag = (flag: string) => {
		updateSettings((prev) => {
			const nextFlags = prev.flags.includes(flag)
				? prev.flags.replace(flag, '')
				: prev.flags + flag;
			return { ...prev, flags: nextFlags };
		});
	};

	const [result, setResult] = useState<RegexResult>({ matches: [] });

	useEffect(() => {
		// 入力が変わったら、要らなくなった判定の Worker をすぐ止める
		const controller = new AbortController();
		const shouldTrackRun = canTrackAutoRun();
		testRegex(
			pattern,
			flags,
			text,
			showReplace ? replacement : undefined,
			controller.signal,
		).then((r) => {
			if (!controller.signal.aborted) {
				setResult(r);
				// テスト実行の分析計測
				if (shouldTrackRun) trackRunDebounced();
			}
		});
		return () => controller.abort();
	}, [
		pattern,
		flags,
		text,
		showReplace,
		replacement,
		trackRunDebounced,
		canTrackAutoRun,
	]);

	// Handle synchronized scrolling for highlight overlay
	const handleScroll = (e: UIEvent<HTMLTextAreaElement>) => {
		const textarea = e.currentTarget;
		const overlay = document.getElementById('highlight-overlay');
		const gutter = document.getElementById('regex-line-numbers');
		if (overlay) {
			overlay.scrollTop = textarea.scrollTop;
			// テキストエリアとオーバーレイ（textarea vs div）は内部の文字幅計算がわずかに
			// 異なるため、生のscrollLeftをそのまま渡すと横スクロール最右端で数px
			// ずれることがある。可視領域の右端がコンテンツ末尾に十分近い場合は、
			// 明示的にオーバーレイ側の最大値へ揃えて末尾の見切れ・ズレを防ぐ。
			const RIGHT_EDGE_TOLERANCE_PX = 24;
			const isNearRightEdge =
				textarea.scrollLeft + textarea.clientWidth >=
				textarea.scrollWidth - RIGHT_EDGE_TOLERANCE_PX;
			overlay.scrollLeft = isNearRightEdge
				? overlay.scrollWidth - overlay.clientWidth
				: textarea.scrollLeft;
		}
		if (gutter) {
			gutter.scrollTop = textarea.scrollTop;
		}
	};

	// Generate highlight nodes
	const highlightNodes = useMemo(() => {
		if (result.error || result.matches.length === 0 || !pattern) {
			return <span>{text}</span>;
		}

		const nodes = [];
		let lastIndex = 0;

		// Sort matches by index to render sequentially (just in case)
		const sorted = [...result.matches].sort((a, b) => a.index - b.index);

		for (let i = 0; i < sorted.length; i++) {
			const match = sorted[i];
			if (match.index > lastIndex) {
				nodes.push(
					<span key={`t-${i}`}>{text.slice(lastIndex, match.index)}</span>,
				);
			}
			nodes.push(
				<mark
					key={`m-${i}`}
					className="bg-primary/30 dark:bg-primary/50 text-transparent rounded-[2px]"
				>
					{match.value}
				</mark>,
			);
			lastIndex = match.index + match.value.length;
		}

		if (lastIndex < text.length) {
			nodes.push(<span key="end">{text.slice(lastIndex)}</span>);
		}
		return nodes;
	}, [text, result.matches, result.error, pattern]);

	const getShareUrl = useCallback(() => {
		const url = new URL(generateShareUrl());
		url.hash = includeInputsInShare
			? encodeRegexShareFragment({ pattern, replacement })
			: '';
		return url.toString();
	}, [generateShareUrl, includeInputsInShare, pattern, replacement]);

	return (
		<div
			className="space-y-8"
			onPointerDownCapture={markRunInteraction}
			onKeyDownCapture={markRunInteraction}
			onInputCapture={markRunInteraction}
		>
			{/* 判定は非同期なので、待ち直しの起点は結果ではなく入力にする */}
			<TypingErrorStatus
				message={result.error}
				resetKey={`${pattern}\n${flags}\n${text}`}
			/>
			{/* Pattern Input Area */}
			<div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
				<div className="lg:col-span-3 space-y-4">
					<div>
						<div className="flex flex-wrap items-center justify-between gap-2 mb-2">
							<Label className="text-sm font-medium">正規表現パターン</Label>
							<div className="flex max-w-full flex-wrap items-center gap-2">
								<ShareSettingsButton
									getShareUrl={getShareUrl}
									size="sm"
									className="h-8 text-xs rounded-xl flex items-center gap-1.5"
									iconClassName="h-3 w-3"
								/>
								<Select
									onValueChange={(val) => {
										const pat = COMMON_PATTERNS.find((p) => p.label === val);
										if (pat) {
											setPattern(pat.pattern);
											updateSettings({ flags: pat.flags });
										}
									}}
								>
									<SelectTrigger
										aria-label="よく使うパターンから選ぶ"
										className="w-[180px] max-w-full min-w-0 h-8 text-xs rounded-xl"
									>
										<SelectValue placeholder="よく使うパターン" />
									</SelectTrigger>
									<SelectContent>
										{COMMON_PATTERNS.map((p) => (
											<SelectItem key={p.label} value={p.label}>
												{p.label}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
						</div>
						<div className="mb-2 flex items-start gap-2">
							<Checkbox
								id="regex-share-include-inputs"
								className="mt-0.5"
								checked={includeInputsInShare}
								onCheckedChange={(v) => setIncludeInputsInShare(v === true)}
								aria-describedby="regex-share-include-note"
							/>
							<div className="space-y-0.5">
								<Label
									htmlFor="regex-share-include-inputs"
									className="text-xs font-medium cursor-pointer"
								>
									共有URLにパターンと置換文字列を含める
								</Label>
								<p
									id="regex-share-include-note"
									className="text-xs text-muted-foreground"
								>
									オフのときはフラグと置換モードだけを共有し、パターンと置換文字列はこの端末にも保存しません。オンにすると、URLを知る人は誰でもパターンと置換文字列を読めます。個人情報や社外秘の文字列を含めないでください。パターンと置換文字列はURLの「#」以降に入れ、ページを開くときの通信には含めません。読み込み後はアドレスバーからも消します。
								</p>
							</div>
						</div>
						<div className="flex items-center gap-2">
							<div className="text-xl font-mono text-muted-foreground">/</div>
							<Input
								value={pattern}
								onChange={(e) => setPattern(e.target.value)}
								className={`font-mono-tool text-base rounded-xl focus:ring-2 focus:ring-primary ${
									result.error
										? 'border-red-500 ring-red-500 focus:ring-red-500'
										: ''
								}`}
								placeholder="\d{3}-\d{4}"
							/>
							<div className="text-xl font-mono text-muted-foreground">/</div>
							<Input
								value={flags}
								onChange={(e) => updateSettings({ flags: e.target.value })}
								className="w-24 font-mono-tool text-base rounded-xl focus:ring-2 focus:ring-primary"
								placeholder="gim"
							/>
						</div>
						{result.error && (
							<p className="text-red-500 text-sm mt-2 flex items-center gap-1">
								<XCircle className="h-4 w-4" /> {result.error}
							</p>
						)}
					</div>

					<div className="flex flex-wrap gap-4">
						{Object.entries({
							g: 'Global (全件一致)',
							i: 'Ignore Case (大文字小文字区別なし)',
							m: 'Multiline (複数行)',
							s: 'Dot All (.が改行に一致)',
							u: 'Unicode',
						}).map(([flag, desc]) => (
							<div key={flag} className="flex items-center gap-2">
								<Checkbox
									id={`flag-${flag}`}
									checked={flags.includes(flag)}
									onCheckedChange={() => toggleFlag(flag)}
								/>
								<Label
									htmlFor={`flag-${flag}`}
									className="text-sm cursor-pointer leading-snug sm:leading-none sm:whitespace-nowrap"
								>
									<span className="font-mono bg-muted px-1 py-0.5 rounded mr-1">
										{flag}
									</span>
									{desc}
								</Label>
							</div>
						))}
					</div>
				</div>

				<div className="lg:col-span-1 border rounded-xl p-4 bg-card flex flex-col items-center justify-center">
					<div className="text-sm text-muted-foreground mb-2">マッチ数</div>
					<div
						className={`text-4xl font-bold ${result.matches.length > 0 ? 'text-primary' : 'text-muted-foreground'}`}
					>
						{result.matches.length}
						{result.truncated ? '+' : ''}
					</div>
					{result.truncated && (
						<div
							className="mt-2 text-xs text-muted-foreground text-center"
							data-testid="regex-truncated-note"
						>
							{MAX_MATCHES}
							件を超える一致があります（正確な総数は集計していません）
						</div>
					)}
				</div>
			</div>

			<hr />

			{/* Test String Area */}
			<div className="space-y-4">
				<div className="flex items-center justify-between">
					<Label
						htmlFor="regex-test-string-textarea"
						className="text-sm font-medium"
					>
						テスト文字列
					</Label>
					<Button
						variant="outline"
						size="sm"
						onClick={() => {
							setText('');
							// 押すとボタンが無効になりフォーカスが失われるため、入力欄へ移す（#1074）
							inputRef.current?.focus();
						}}
						disabled={!text}
					>
						<Trash2 className="h-4 w-4 mr-1" />
						クリア
					</Button>
				</div>

				{/* Highlight Overlay Container */}
				<div
					className="group/regex-input relative flex h-[240px] min-h-[240px] max-h-[80dvh] resize-none overflow-hidden rounded-xl border border-input bg-background shadow-sm focus-within:ring-2 focus-within:ring-primary md:resize-y"
					data-resize="vertical"
				>
					{/* 行番号ガター */}
					<div
						id="regex-line-numbers"
						className="shrink-0 h-full min-h-0 w-12 border-r bg-muted/40 text-right pr-2 py-2 overflow-hidden whitespace-nowrap text-xs text-muted-foreground font-mono-tool select-none z-10"
						aria-hidden="true"
					>
						{Array.from(
							{ length: Math.max((text.match(/\n/g) || []).length + 1, 8) },
							(_, i) => i + 1,
						).map((num) => (
							<div key={num} className="leading-5 h-5">
								{num}
							</div>
						))}
					</div>
					{/* コンテンツラッパー */}
					<div className="relative h-full min-h-0 flex-1">
						{/* Highlight Layer */}
						<div
							id="highlight-overlay"
							className="absolute inset-0 pointer-events-none px-3 py-2 text-sm whitespace-pre font-mono-tool overflow-hidden [scrollbar-gutter:stable]"
							aria-hidden="true"
						>
							{highlightNodes}
							{/* 入力欄は末尾の改行のあとに空の行を描く。同じ高さになるように1行足す（#1089） */}
							{text.endsWith('\n') && <br />}
						</div>
						{/* Actual Textarea（縦リサイズは外枠が担うため無効化） */}
						<Textarea
							ref={inputRef}
							id="regex-test-string-textarea"
							value={text}
							onChange={(e) => setText(e.target.value)}
							onScroll={handleScroll}
							resize="none"
							wrap="off"
							// 行の高さは、重ね書き（text-sm）と行番号（leading-5）に合わせて 20px に固定する。
							// 指定しないと、狭い幅では共通部品の text-base の 1.5 倍（21px）になり、1行ごとに 1px ずれる（#1089）
							className="h-full min-h-0 w-full overflow-auto whitespace-pre field-sizing-fixed [scrollbar-gutter:stable] bg-transparent text-foreground font-mono-tool text-sm leading-5 border-none ring-0 shadow-none focus-visible:ring-0 rounded-none"
							spellCheck={false}
						/>
					</div>
					<span
						aria-hidden="true"
						data-slot="textarea-resize-handle"
						className="pointer-events-none absolute bottom-1 right-1 hidden cursor-ns-resize items-center justify-center text-muted-foreground/50 transition-colors duration-150 motion-reduce:transition-none md:flex md:group-hover/regex-input:text-muted-foreground md:group-focus-within/regex-input:text-muted-foreground"
					>
						<MoveDiagonal2 className="h-3.5 w-3.5" />
					</span>
				</div>
			</div>

			<div className="flex items-center gap-3 mb-2">
				<Switch
					id="replace-mode-switch"
					checked={showReplace}
					onCheckedChange={(val) => updateSettings({ showReplace: val })}
				/>
				<Label
					htmlFor="replace-mode-switch"
					className="text-sm font-medium whitespace-nowrap cursor-pointer"
				>
					置換モードを有効にする
				</Label>
			</div>

			<div className="relative">
				<div
					className={`grid grid-cols-1 md:grid-cols-2 gap-6 items-start transition-all duration-300 ${!showReplace && 'opacity-30 grayscale blur-[1px] select-none pointer-events-none'}`}
				>
					<div>
						<Label className="text-sm font-medium mb-2 block">置換文字列</Label>
						<Input
							value={replacement}
							onChange={(e) => setReplacement(e.target.value)}
							placeholder="***-**** または $1 など"
							className="font-mono-tool rounded-xl bg-background"
							disabled={!showReplace}
						/>
						<p className="text-xs text-muted-foreground mt-2">
							キャプチャグループは <code>$1</code>, <code>$2</code>{' '}
							などで参照できます。
						</p>
						{result.truncated && (
							<p
								className="text-xs text-muted-foreground mt-1"
								data-testid="regex-replace-scope-note"
							>
								置換はマッチ数の表示上限（{MAX_MATCHES}
								件）に関係なく、すべての一致が対象です。
							</p>
						)}
					</div>
					<div>
						<div className="flex items-center justify-between mb-2">
							<Label
								htmlFor="regex-replace-output-textarea"
								className="text-sm font-medium"
							>
								置換結果
							</Label>
							<CopyButton text={result.replacedText || ''} />
						</div>
						<Textarea
							id="regex-replace-output-textarea"
							value={result.replacedText}
							readOnly
							resize="vertical"
							className="min-h-[240px] max-h-[80dvh] font-mono-tool rounded-xl bg-muted/50"
						/>
					</div>
				</div>
				{!showReplace && (
					<button
						type="button"
						className="absolute inset-0 z-10 cursor-pointer rounded-xl flex items-center justify-center hover:bg-muted/5 transition-colors group"
						onClick={() => updateSettings({ showReplace: true })}
						title="クリックして置換モードを有効化"
					>
						<div className="opacity-0 group-hover:opacity-100 transition-opacity bg-background/80 px-4 py-2 rounded-lg font-medium shadow-sm border border-border text-sm">
							クリックして有効化
						</div>
					</button>
				)}
			</div>

			{/* Match Results Panel */}
			{result.matches.length > 0 && (
				<Accordion
					type="single"
					collapsible
					className="w-full pt-4 border-t mt-4 border-none"
					defaultValue="matches"
				>
					<AccordionItem value="matches" className="border-none">
						<AccordionTrigger
							headingLevel={2}
							className="hover:no-underline py-2"
						>
							<div className="flex items-center gap-2">
								<span className="text-sm font-medium">マッチ詳細</span>
								<Badge
									variant="secondary"
									className="rounded-full px-2.5 font-mono"
								>
									{result.matches.length}件{result.truncated ? '以上' : ''}
								</Badge>
							</div>
						</AccordionTrigger>
						<AccordionContent className="pt-2">
							<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[400px] overflow-y-auto px-1 pb-2 scrollbar-thin">
								{result.matches
									.slice(0, MAX_DISPLAY_MATCHES)
									.map((match, i) => (
										<Card
											key={`match-${match.index}`}
											className="rounded-xl overflow-hidden text-sm"
										>
											<div className="bg-muted px-3 py-1.5 border-b flex justify-between items-center text-xs">
												<span className="font-semibold text-muted-foreground">
													Match #{i + 1}
												</span>
												<span className="text-muted-foreground">
													Index: {match.index}
												</span>
											</div>
											<CardContent className="p-3 bg-card font-mono-tool">
												<div className="break-all font-medium text-foreground">
													{match.value}
												</div>

												{match.groups.length > 0 && (
													<div className="mt-3 space-y-1.5 border-t pt-2 border-border/50">
														{Array.from(match.groups.entries()).map(
															([gi, group]) => (
																<div
																	key={`group-${gi}`}
																	className="flex gap-2 text-xs items-start"
																>
																	<Badge
																		variant="secondary"
																		className="px-1 text-[10px] h-4 leading-4 flex-shrink-0"
																	>
																		Group {gi + 1}
																	</Badge>
																	<span className="break-all opacity-80">
																		{group ?? '(undefined)'}
																	</span>
																</div>
															),
														)}
													</div>
												)}
											</CardContent>
										</Card>
									))}
								{result.matches.length > MAX_DISPLAY_MATCHES && (
									<div className="col-span-full text-center text-xs text-muted-foreground py-4">
										... 以降の {result.matches.length - MAX_DISPLAY_MATCHES}
										{result.truncated ? '件以上' : '件'}
										は一覧で省略されています（一覧は最大{MAX_DISPLAY_MATCHES}
										件表示）
									</div>
								)}
							</div>
						</AccordionContent>
					</AccordionItem>
				</Accordion>
			)}
		</div>
	);
}
