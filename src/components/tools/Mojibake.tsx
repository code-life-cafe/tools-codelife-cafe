import { RotateCcw, Trash2, Wand2 } from 'lucide-react';
import {
	useDeferredValue,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from 'react';
import CopyButton from '@/components/common/CopyButton';
import LostCharacterGuess from '@/components/tools/mojibake/LostCharacterGuess';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
	Tabs,
	TabsList,
	TabsTrigger,
	tabsPanelProps,
} from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import {
	analyzeMojibake,
	GARBLE_REASON_MESSAGES,
	garbleNotes,
	garbleRestoreLabel,
	garbleSkippedNote,
	garbleText,
	MAX_GARBLE_INPUT_LENGTH,
	MAX_MOJIBAKE_INPUT_LENGTH,
	MOJIBAKE_REASON_MESSAGES,
} from '@/lib/tools/mojibake';
import { mojibakeMcpTool } from '@/lib/tools/mojibake.mcp';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

const WEBMCP_TOOLS = [generateWebMcpDescriptor(mojibakeMcpTool)];

/** 「こんにちは、世界」を UTF-8 で保存し、Shift_JIS として読んだときの表示。 */
const SAMPLE_TEXT = '縺薙ｓ縺ｫ縺｡縺ｯ縲∽ｸ也阜';
/** 「文字化けを作る」のサンプル。 */
const GARBLE_SAMPLE_TEXT = 'こんにちは、世界';
/** 件数の文が同じまま、作った結果だけが変わったときに、読み上げに出す知らせ。 */
const GARBLE_UPDATE_NOTICE = '文字化けした文章を更新しました。';
/** 件数の文が同じまま、復元の候補や理由だけが変わったときに、読み上げに出す知らせ。 */
const RESTORE_UPDATE_NOTICE = '復元の候補を更新しました。';
/** 知らせを出すまでに、入力が止まるのを待つ時間。打つたびに読み上げないため。 */
const UPDATE_NOTICE_DELAY_MS = 1000;
/**
 * 出した知らせを消すまでの時間。残したままだと、あとからこの場所を読んだときや、
 * 別のタブから戻ったとき（パネルは隠れるだけで残る）に、いつのものか分からない知らせが読まれる。
 */
const UPDATE_NOTICE_CLEAR_MS = 7000;

/** 欠けた文字を推定できる候補（UTF-8 の文章を Shift_JIS として読んだ文字化け）。 */
const GUESS_CANDIDATE_ID = 'utf-8@shift_jis';

type Mode = 'restore' | 'garble';

const TAB_TRIGGER_CLASS =
	'rounded-lg px-2 sm:px-6 text-xs sm:text-sm font-medium transition-all data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md';

/**
 * 件数の文（summary）が同じまま、結果の内容（signature）だけが変わったときに出す、読み上げ専用の短い知らせを返す。
 * 件数の文は aria-live で読み上げられるが、件数が同じだと文が変わらず、結果が変わったことが音声で伝わらないため。
 * 知らせは、入力が止まってから出し、しばらくすると消す。2つのタブで使う。
 */
function useUpdateNotice(
	signature: string,
	summary: string,
	message: string,
): string {
	const [notice, setNotice] = useState('');
	const announced = useRef({ signature, summary });
	useEffect(() => {
		const previous = announced.current;
		if (previous.signature === signature) return;
		announced.current = { signature, summary };
		// 続けて同じ知らせを出すときも読み上げられるように、いったん空にする。
		setNotice('');
		// 件数の文が変わったときは、そちらが読み上げられるので、重ねて知らせない。
		if (previous.summary !== summary) return;
		const timer = window.setTimeout(() => {
			setNotice(message);
		}, UPDATE_NOTICE_DELAY_MS);
		return () => window.clearTimeout(timer);
	}, [signature, summary, message]);
	useEffect(() => {
		if (notice === '') return;
		const timer = window.setTimeout(() => {
			setNotice('');
		}, UPDATE_NOTICE_CLEAR_MS);
		return () => window.clearTimeout(timer);
	}, [notice]);
	return notice;
}

/**
 * 文字化け変換（元に戻す・作る）。入力したテキストは保存も送信もしない（設定の保存対象もない）。
 */
export default function Mojibake() {
	const id = useId();
	const { trackRunDebounced } = useToolAnalytics('mojibake');
	const [mode, setMode] = useState<Mode>('restore');
	const [input, setInput] = useState('');
	const deferredInput = useDeferredValue(input);
	const result = useMemo(() => analyzeMojibake(deferredInput), [deferredInput]);
	const [garbleInput, setGarbleInput] = useState('');
	const deferredGarbleInput = useDeferredValue(garbleInput);
	const garbled = useMemo(
		() => garbleText(deferredGarbleInput),
		[deferredGarbleInput],
	);
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const garbleInputRef = useRef<HTMLTextAreaElement>(null);
	const focusInputAfterSwitch = useRef(false);

	useEffect(() => {
		return provideToolsFromFactory(WEBMCP_TOOLS);
	}, []);

	useEffect(() => {
		if (deferredInput.trim()) {
			trackRunDebounced();
		}
	}, [deferredInput, trackRunDebounced]);

	useEffect(() => {
		if (garbled.results.length > 0) {
			trackRunDebounced();
		}
	}, [garbled, trackRunDebounced]);

	// 「元に戻してみる」で切り替えたあと、切り替え先の入力欄へフォーカスを移す。
	useEffect(() => {
		if (mode === 'restore' && focusInputAfterSwitch.current) {
			focusInputAfterSwitch.current = false;
			inputRef.current?.focus();
		}
	}, [mode]);

	const tryRestore = (text: string) => {
		focusInputAfterSwitch.current = true;
		setInput(text);
		setMode('restore');
	};

	const tabsId = `${id}-mode`;
	const inputId = `${id}-input`;
	const helpId = `${id}-help`;
	const errorId = `${id}-error`;
	const tooLong = result.reasons.includes('too-long');
	const hasInput = deferredInput.trim() !== '';
	const { candidates } = result;
	const notes = result.reasons.filter(
		(reason) => reason !== 'empty' && reason !== 'too-long',
	);
	// 「�」が別の文字コードで読まれた跡がある入力では、跡も文字の欠けに見えてしまうので推定しない。
	const canGuess = !result.reasons.includes('replacement-garbled');

	let summary = '';
	if (hasInput && !tooLong) {
		summary =
			candidates.length > 0
				? `復元の候補が${candidates.length}件見つかりました。日本語として自然な順に並べています。`
				: '復元の候補は見つかりませんでした。';
	}
	// 画面に出す文（読み上げの対象）。入力がないときは案内を出す。長すぎるときは、エラーの文が出るので空にする。
	const restoreStatus =
		summary ||
		(tooLong ? '' : 'テキストを貼り付けると、ここに候補が表示されます。');
	// 候補の内容（種類・本文・欠けの数）と、下に出す理由。上の文が同じまま、これだけが変わったときは、
	// 読み上げ専用の短い知らせを出す。
	const restoreSignature = useMemo(
		() =>
			JSON.stringify([
				result.candidates.map(({ id, text, lostCount }) => [
					id,
					text,
					lostCount,
				]),
				result.reasons,
			]),
		[result],
	);
	const restoreUpdateNotice = useUpdateNotice(
		restoreSignature,
		restoreStatus,
		RESTORE_UPDATE_NOTICE,
	);

	const garbleInputId = `${id}-garble-input`;
	const garbleHelpId = `${id}-garble-help`;
	const garbleErrorId = `${id}-garble-error`;
	const garbleTooLong = garbled.reason === 'too-long';
	let garbleSummary = '文章を入力すると、ここに文字化けした表示が出ます。';
	if (garbled.results.length > 0) {
		// 一部の組み合わせしか作れなかったときは、残りが作れない理由を続ける（すべて作れたときは何も足さない）。
		garbleSummary = `${garbled.results.length}通りの文字化けを作りました。文字コードの取り違え方ごとに表示しています。${garbleSkippedNote(garbled)}`;
	} else if (garbleTooLong) {
		garbleSummary = '';
	} else if (garbled.reason === 'ascii-only') {
		garbleSummary = '文字化けは作れませんでした。';
	}

	// 作った結果の内容。件数の文（上の garbleSummary）は aria-live で読み上げられるが、件数が同じだと文が変わらない。
	// 文が同じまま内容だけが変わったときは、読み上げ専用の短い知らせを出す。
	const garbleSignature = useMemo(() => JSON.stringify(garbled), [garbled]);
	const garbleUpdateNotice = useUpdateNotice(
		garbleSignature,
		garbleSummary,
		GARBLE_UPDATE_NOTICE,
	);

	return (
		<div className="space-y-6">
			<Tabs
				value={mode}
				onValueChange={(value) => setMode(value as Mode)}
				panelIdBase={tabsId}
			>
				<TabsList
					aria-label="変換の向き"
					className="grid w-full grid-cols-2 rounded-xl bg-muted/50 p-1 group-data-[orientation=horizontal]/tabs:h-auto sm:inline-flex sm:w-fit sm:group-data-[orientation=horizontal]/tabs:h-9"
				>
					<TabsTrigger value="restore" className={TAB_TRIGGER_CLASS}>
						文字化けを元に戻す
					</TabsTrigger>
					<TabsTrigger value="garble" className={TAB_TRIGGER_CLASS}>
						文字化けを作る
					</TabsTrigger>
				</TabsList>
			</Tabs>

			<div
				{...tabsPanelProps(tabsId, 'restore')}
				hidden={mode !== 'restore'}
				className="space-y-6"
			>
				<div>
					<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
						<Label htmlFor={inputId} className="text-sm font-medium">
							文字化けしたテキスト
						</Label>
						<div className="flex gap-2">
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => setInput(SAMPLE_TEXT)}
							>
								<Wand2 className="mr-1 h-4 w-4" />
								サンプルを入力
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => {
									setInput('');
									// クリアするとボタンが無効になりフォーカスが失われるため、入力欄へ移す。
									inputRef.current?.focus();
								}}
								disabled={!input}
							>
								<Trash2 className="mr-1 h-4 w-4" />
								クリア
							</Button>
						</div>
					</div>
					<Textarea
						ref={inputRef}
						id={inputId}
						value={input}
						onChange={(e) => setInput(e.target.value)}
						placeholder={`例: ${SAMPLE_TEXT}`}
						aria-describedby={tooLong ? `${helpId} ${errorId}` : helpId}
						aria-invalid={tooLong || undefined}
						className="min-h-[160px] rounded-xl font-mono-tool focus:ring-2 focus:ring-primary"
					/>
					<p id={helpId} className="mt-2 text-sm text-muted-foreground">
						文字化けした文字をそのまま貼り付けてください（
						{input.length.toLocaleString('ja-JP')} /{' '}
						{MAX_MOJIBAKE_INPUT_LENGTH.toLocaleString('ja-JP')}
						文字）。入力したテキストは保存も送信もしません。
					</p>
					{tooLong && (
						<p
							id={errorId}
							role="alert"
							className="mt-2 text-sm font-medium text-destructive"
						>
							{MOJIBAKE_REASON_MESSAGES['too-long']}
						</p>
					)}
				</div>

				<section aria-labelledby={`${id}-result`} className="space-y-4">
					<h2 id={`${id}-result`} className="text-base font-semibold">
						復元の候補
					</h2>
					<div>
						<p aria-live="polite" className="text-sm text-muted-foreground">
							{restoreStatus}
						</p>
						{/* 件数の文が同じまま候補や理由が変わったときの知らせ。画面には表示しない。 */}
						<output className="sr-only">{restoreUpdateNotice}</output>
					</div>

					{candidates.length > 0 && (
						<ol className="space-y-4">
							{candidates.map((candidate, index) => {
								const number = index + 1;
								const outputId = `${id}-candidate-${number}`;
								return (
									<li
										key={candidate.id}
										className="space-y-2 rounded-xl border border-border p-4"
									>
										<div className="flex flex-wrap items-start justify-between gap-2">
											<div className="min-w-0 space-y-1">
												<h3 className="text-sm font-semibold">
													<label htmlFor={outputId}>候補{number}</label>
													<span
														className={`ml-2 inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${
															candidate.lostCount === 0
																? 'border-safety/50 text-foreground'
																: 'border-border text-muted-foreground'
														}`}
													>
														{candidate.lostCount === 0
															? '欠けなし'
															: `${candidate.lostCount}か所は復元できません`}
													</span>
												</h3>
												<p className="break-words text-sm text-muted-foreground">
													{candidate.description}
												</p>
											</div>
											<CopyButton
												text={candidate.text}
												label={`候補${number}をコピー`}
											/>
										</div>
										<Textarea
											id={outputId}
											value={candidate.text}
											readOnly
											className="min-h-[96px] rounded-xl bg-muted/50 font-mono-tool"
										/>
										{canGuess &&
											candidate.id === GUESS_CANDIDATE_ID &&
											candidate.lostCount > 0 && (
												<LostCharacterGuess
													key={deferredInput}
													input={deferredInput}
												/>
											)}
									</li>
								);
							})}
						</ol>
					)}

					{notes.length > 0 && (
						<ul className="space-y-2 rounded-xl border border-border bg-muted/30 p-4 text-sm">
							{notes.map((reason) => (
								<li key={reason} data-reason={reason}>
									{MOJIBAKE_REASON_MESSAGES[reason]}
								</li>
							))}
						</ul>
					)}
				</section>
			</div>

			<div
				{...tabsPanelProps(tabsId, 'garble')}
				hidden={mode !== 'garble'}
				className="space-y-6"
			>
				<div>
					<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
						<Label htmlFor={garbleInputId} className="text-sm font-medium">
							元の文章
						</Label>
						<div className="flex gap-2">
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => setGarbleInput(GARBLE_SAMPLE_TEXT)}
							>
								<Wand2 className="mr-1 h-4 w-4" />
								サンプルを入力
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => {
									setGarbleInput('');
									// クリアするとボタンが無効になりフォーカスが失われるため、入力欄へ移す。
									garbleInputRef.current?.focus();
								}}
								disabled={!garbleInput}
							>
								<Trash2 className="mr-1 h-4 w-4" />
								クリア
							</Button>
						</div>
					</div>
					<Textarea
						ref={garbleInputRef}
						id={garbleInputId}
						value={garbleInput}
						onChange={(e) => setGarbleInput(e.target.value)}
						placeholder={`例: ${GARBLE_SAMPLE_TEXT}`}
						aria-describedby={
							garbleTooLong ? `${garbleHelpId} ${garbleErrorId}` : garbleHelpId
						}
						aria-invalid={garbleTooLong || undefined}
						className="min-h-[160px] rounded-xl font-mono-tool focus:ring-2 focus:ring-primary"
					/>
					<p id={garbleHelpId} className="mt-2 text-sm text-muted-foreground">
						文字化けさせたい文章を入力してください（
						{garbleInput.length.toLocaleString('ja-JP')} /{' '}
						{MAX_GARBLE_INPUT_LENGTH.toLocaleString('ja-JP')}
						文字）。入力した文章は保存も送信もしません。
					</p>
					{garbleTooLong && (
						<p
							id={garbleErrorId}
							role="alert"
							className="mt-2 text-sm font-medium text-destructive"
						>
							{GARBLE_REASON_MESSAGES['too-long']}
						</p>
					)}
				</div>

				<section aria-labelledby={`${id}-garble-result`} className="space-y-4">
					<h2 id={`${id}-garble-result`} className="text-base font-semibold">
						文字化けした文章
					</h2>
					<div>
						<p aria-live="polite" className="text-sm text-muted-foreground">
							{garbleSummary}
						</p>
						{/* 件数の文が同じまま結果が変わったときの知らせ。画面には表示しない。 */}
						<output className="sr-only">{garbleUpdateNotice}</output>
					</div>

					{garbled.results.length > 0 && (
						<ol className="space-y-4">
							{garbled.results.map((item) => {
								const outputId = `${id}-garbled-${item.id}`;
								const itemNotes = garbleNotes(item);
								return (
									<li
										key={item.id}
										data-pattern={item.id}
										data-restore={item.restore}
										className="space-y-2 rounded-xl border border-border p-4"
									>
										<div className="flex flex-wrap items-start justify-between gap-2">
											<h3 className="min-w-0 text-sm font-semibold">
												<label htmlFor={outputId} className="break-words">
													{item.description}
												</label>
												<span
													className={`ml-2 inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${
														item.restore === 'full'
															? 'border-safety/50 text-foreground'
															: 'border-border text-muted-foreground'
													}`}
												>
													{garbleRestoreLabel(item)}
												</span>
											</h3>
											<div className="flex flex-wrap gap-2">
												{item.restore !== 'none' && (
													<Button
														type="button"
														variant="outline"
														size="sm"
														onClick={() => tryRestore(item.text)}
														aria-label={`元に戻してみる: ${item.description}`}
													>
														<RotateCcw className="mr-1 h-4 w-4" />
														元に戻してみる
													</Button>
												)}
												<CopyButton
													text={item.text}
													aria-label={`コピー: ${item.description}`}
												/>
											</div>
										</div>
										<Textarea
											id={outputId}
											value={item.text}
											readOnly
											className="min-h-[96px] rounded-xl bg-muted/50 font-mono-tool"
										/>
										{itemNotes.length > 0 && (
											<ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
												{itemNotes.map((note) => (
													<li key={note}>{note}</li>
												))}
											</ul>
										)}
									</li>
								);
							})}
						</ol>
					)}

					{garbled.reason === 'ascii-only' && (
						<ul className="space-y-2 rounded-xl border border-border bg-muted/30 p-4 text-sm">
							<li data-reason="ascii-only">
								{GARBLE_REASON_MESSAGES['ascii-only']}
							</li>
						</ul>
					)}
				</section>
			</div>
		</div>
	);
}
