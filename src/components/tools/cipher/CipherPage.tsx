import { useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
	Tabs,
	TabsList,
	TabsTrigger,
	tabsSharedPanelProps,
} from '@/components/ui/tabs';
import {
	type CipherAlgorithm,
	type CipherDirection,
	caesarCipher,
	caesarMapping,
	describeCodeDecodeNotice,
	describeCodeEncodeNotice,
	describeMorseDecodeNotice,
	describeMorseEncodeNotice,
	getMaxShift,
	kanaGridDecode,
	kanaGridEncode,
	kanaGridMapping,
	type MappingGroup,
	type MorseMode,
	morseDecode,
	morseEncode,
	morseMapping,
	type NumberCharset,
	numberDecode,
	numberEncode,
	numberMapping,
	reverseString,
	rot13,
	rot13Mapping,
} from '@/lib/cipher';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import {
	convertCipherMcpTool,
	crackCaesarMcpTool,
} from '@/lib/tools/cipher.mcp';
import { applySolveMethod, solveCipher } from '@/lib/tools/cipher-solve';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';
import { AlgorithmInfo } from './AlgorithmInfo';
import { BruteForcePanel } from './BruteForcePanel';
import { DirectionToggle } from './DirectionToggle';
import { type CipherTab, InputPanel } from './InputPanel';
import { MappingTable } from './MappingTable';
import { MorsePlayer } from './MorsePlayer';
import { OutputPanel } from './OutputPanel';
import { SegmentedToggle } from './SegmentedToggle';
import { ShiftSlider } from './ShiftSlider';
import { SolvePanel } from './SolvePanel';

const WEBMCP_TOOLS = [
	generateWebMcpDescriptor(convertCipherMcpTool),
	generateWebMcpDescriptor(crackCaesarMcpTool),
];

const CODE_DIRECTION_OPTIONS = [
	{ value: 'encode', label: '文字 → 数字' },
	{ value: 'decode', label: '数字 → 文字' },
] as const;

const MORSE_MODE_OPTIONS = [
	{ value: 'intl', label: '欧文（英数字）' },
	{ value: 'wabun', label: '和文（かな）' },
] as const;

const MORSE_DIRECTION_OPTIONS = [
	{ value: 'encode', label: 'エンコード（符号化）' },
	{ value: 'decode', label: 'デコード（文字に戻す）' },
] as const;

const MORSE_PLACEHOLDERS: Record<MorseMode, string> = {
	intl: '「SOS」や「Hello」を入力...（復号する場合は「... --- ...」）',
	wabun:
		'「こんにちは」や「コンニチハ」を入力...（復号する場合は「---- .-.-. -.-. ..-. -...」）',
};

const NUMBER_CHARSET_OPTIONS = [
	{ value: 'kana', label: 'かな（あ=1〜ん=46）' },
	{ value: 'latin', label: '英字（A=1〜Z=26）' },
] as const;

interface CipherPageProps {
	/** 最初に開く方式（用途別ページ用。既定はシーザー暗号） */
	initialTab?: CipherAlgorithm;
	/** モールス信号の符号の種類の初期値（用途別ページ用。既定は欧文） */
	initialMorseMode?: MorseMode;
}

export function CipherPage({
	initialTab = 'caesar',
	initialMorseMode = 'intl',
}: CipherPageProps = {}) {
	const { trackRunDebounced } = useToolAnalytics('cipher');

	useEffect(() => {
		return provideToolsFromFactory(WEBMCP_TOOLS);
	}, []);
	const [activeTab, setActiveTab] = useState<CipherTab>(initialTab);
	const [input, setInput] = useState('');

	// Caesar specific state
	const [caesarShift, setCaesarShift] = useState(3);
	const [caesarDirection, setCaesarDirection] =
		useState<CipherDirection>('encode');

	// Morse specific state
	const [morseDirection, setMorseDirection] =
		useState<CipherDirection>('encode');
	const [morseMode, setMorseMode] = useState<MorseMode>(initialMorseMode);

	// 五十音座標・文字↔数字の状態
	const [kanaGridDirection, setKanaGridDirection] =
		useState<CipherDirection>('encode');
	const [numberDirection, setNumberDirection] =
		useState<CipherDirection>('encode');
	const [numberCharset, setNumberCharset] = useState<NumberCharset>('kana');

	const handleTabChange = (value: string) => {
		setActiveTab(value as CipherTab);
		// 「まとめて解読」へは、ほかのタブに貼った暗号文をそのまま持っていく（#1184）
		if (value !== 'solve') setInput('');
		// Options are not reset per the prompt to keep things simple, or we can reset them:
		setCaesarShift(3);
		setCaesarDirection('encode');
		setMorseDirection('encode');
		setMorseMode(initialMorseMode);
		setKanaGridDirection('encode');
		setNumberDirection('encode');
		setNumberCharset('kana');
	};

	// かなが入力から消えると上限が45→25に下がる。保持値が上限を超えていても、
	// 出力・対応表・スライダーは同じ有効値（上限以下）を使う（#801）
	const maxShift = getMaxShift(input);
	const effectiveShift = Math.min(caesarShift, maxShift);

	// まとめて解読。入力の描画を優先し、遅延値で全方式を試す（#1184）
	const solveInput = useDeferredValue(activeTab === 'solve' ? input : '');
	const solved = useMemo(() => solveCipher(solveInput), [solveInput]);
	const [solveChoice, setSolveChoice] = useState({ input: '', key: '' });
	// 選んだ候補は、その入力の間だけ有効。未選択なら、有力な先頭の候補だけを自動で出す
	const solveKey =
		solveChoice.input === solveInput && solveChoice.key
			? solveChoice.key
			: solved.confident && !solved.inputLooksPlain
				? solved.candidates[0].key
				: null;
	const solveOutput = useMemo(() => {
		const candidate = solved.candidates.find((c) => c.key === solveKey);
		return candidate ? applySolveMethod(solveInput, candidate.method) : '';
	}, [solved, solveKey, solveInput]);

	const { output: convertedOutput, notice } = useMemo((): {
		output: string;
		notice: string;
	} => {
		if (!input) return { output: '', notice: '' };

		try {
			switch (activeTab) {
				case 'caesar':
					return {
						output: caesarCipher(input, {
							shift: effectiveShift,
							direction: caesarDirection,
						}).output,
						notice: '',
					};
				case 'rot13':
					return { output: rot13(input).output, notice: '' };
				case 'reverse':
					return { output: reverseString(input).output, notice: '' };
				case 'morse': {
					if (morseDirection === 'encode') {
						const r = morseEncode(input, morseMode);
						return {
							output: r.output,
							notice: describeMorseEncodeNotice(r),
						};
					}
					const r = morseDecode(input, morseMode);
					return {
						output: r.output,
						notice: describeMorseDecodeNotice(r, morseMode),
					};
				}
				case 'kana-grid': {
					if (kanaGridDirection === 'encode') {
						const r = kanaGridEncode(input);
						return { output: r.output, notice: describeCodeEncodeNotice(r) };
					}
					const r = kanaGridDecode(input);
					return { output: r.output, notice: describeCodeDecodeNotice(r) };
				}
				case 'number': {
					if (numberDirection === 'encode') {
						const r = numberEncode(input, numberCharset);
						return { output: r.output, notice: describeCodeEncodeNotice(r) };
					}
					const r = numberDecode(input, numberCharset);
					return { output: r.output, notice: describeCodeDecodeNotice(r) };
				}
				default:
					return { output: '', notice: '' };
			}
		} catch (err) {
			console.error(err);
			return { output: 'エラーが発生しました', notice: '' };
		}
	}, [
		input,
		activeTab,
		effectiveShift,
		caesarDirection,
		morseDirection,
		morseMode,
		kanaGridDirection,
		numberDirection,
		numberCharset,
	]);

	const output = activeTab === 'solve' ? solveOutput : convertedOutput;

	// 対応表は入力に関係なく、選んでいる方式と設定だけで決まる
	const mapping = useMemo((): {
		caption: string;
		groups: MappingGroup[];
	} | null => {
		switch (activeTab) {
			case 'caesar':
				return {
					caption: `シフト${effectiveShift}で${
						caesarDirection === 'encode' ? 'エンコード' : 'デコード'
					}するときの対応です。左の文字が右の文字になります。シフト数は英字とかなのそれぞれの並びに適用するため、26以上のシフトでは英字が一周します。`,
					groups: caesarMapping(effectiveShift, caesarDirection),
				};
			case 'rot13':
				return {
					caption:
						'英字を13文字ずらしたときの対応です。もう一度変換すると元に戻ります。',
					groups: rot13Mapping(),
				};
			case 'morse':
				return {
					caption:
						morseMode === 'wabun'
							? '和文モールス符号です。「.」が短点（トン）、「-」が長点（ツー）です。濁点・半濁点は、かなの符号の後ろに続けます（ガ → .-.. ..）。同じ符号でも欧文では別の文字になります。'
							: '欧文（国際）モールス符号です。「.」が短点（トン）、「-」が長点（ツー）です。同じ符号でも和文では別の文字になります。',
					groups: morseMapping(morseMode),
				};
			case 'kana-grid':
				return {
					caption:
						'1桁目が行（あ行=1 … ら行=9、わ行=0）、2桁目が段（あ段=1 … お段=5）です。濁点は04、半濁点は05を基字の後ろに置きます。',
					groups: kanaGridMapping(),
				};
			case 'number':
				return {
					caption:
						numberCharset === 'kana'
							? 'かなの並び順の番号です。濁点・半濁点は番号の後ろに「゛」「゜」を付けます（が → 6゛）。'
							: '英字の並び順の番号です。大文字と小文字は同じ番号になります。',
					groups: numberMapping(numberCharset),
				};
			default:
				return null;
		}
	}, [activeTab, effectiveShift, caesarDirection, numberCharset, morseMode]);

	const hasResult =
		activeTab === 'solve'
			? solved.candidates.length > 0
			: output !== '' && output !== 'エラーが発生しました';
	// biome-ignore lint/correctness/useExhaustiveDependencies: 結果が変わるたびに計測の待ち時間を数え直す
	useEffect(() => {
		if (input.trim() && hasResult) trackRunDebounced();
	}, [input, output, hasResult, trackRunDebounced]);

	const tabsId = useId();

	const openSolveTab = () => {
		handleTabChange('solve');
		// 押したボタンは消えるので、フォーカスを移り先のタブへ渡す
		document.getElementById(`${tabsId}-tab-solve`)?.focus();
	};

	return (
		<div className="space-y-6">
			<p className="text-sm text-muted-foreground">
				遊び・パズル・学習向けの変換と簡易難読化です。秘密情報を保護する安全な暗号化には使えません。
			</p>
			<p className="text-sm text-muted-foreground" data-testid="cipher-privacy">
				無料・登録不要です。入力した文字は送信せず、ブラウザ内だけで処理します。
			</p>
			<Tabs
				defaultValue={initialTab}
				value={activeTab}
				onValueChange={handleTabChange}
				className="w-full"
				panelIdBase={tabsId}
				sharedPanel
			>
				<div className="overflow-x-auto pb-2">
					<TabsList
						aria-label="暗号の種類"
						className="w-full justify-start md:w-auto h-12"
					>
						<TabsTrigger value="caesar" className="text-base px-6 py-2">
							シーザー暗号
						</TabsTrigger>
						<TabsTrigger value="solve" className="text-base px-6 py-2">
							まとめて解読
						</TabsTrigger>
						<TabsTrigger value="rot13" className="text-base px-6 py-2">
							ROT13
						</TabsTrigger>
						<TabsTrigger value="reverse" className="text-base px-6 py-2">
							文字列反転
						</TabsTrigger>
						<TabsTrigger value="morse" className="text-base px-6 py-2">
							モールス信号
						</TabsTrigger>
						<TabsTrigger value="kana-grid" className="text-base px-6 py-2">
							五十音座標
						</TabsTrigger>
						<TabsTrigger value="number" className="text-base px-6 py-2">
							文字↔数字
						</TabsTrigger>
					</TabsList>
				</div>

				<div
					{...tabsSharedPanelProps(tabsId, activeTab)}
					className="flex flex-col gap-2"
				>
					{activeTab === 'caesar' && (
						<div className="my-4 p-4 border rounded-md">
							<div className="mb-4 space-y-2">
								<Button
									type="button"
									variant="outline"
									className="h-auto whitespace-normal"
									onClick={() => {
										setInput('こんにちは');
										setCaesarShift(3);
										setCaesarDirection('encode');
									}}
								>
									ひらがなの例文を試す（こんにちは・シフト3）
								</Button>
								<p className="text-sm text-muted-foreground">
									かな46文字を循環します。濁音・半濁音は基字をずらし、濁点・半濁点を残して可能なら再結合します。小書きかな・長音・漢字などはシフトしません。
								</p>
							</div>
							<div className="flex flex-col md:flex-row md:items-center gap-6 justify-between">
								<DirectionToggle
									direction={caesarDirection}
									onChange={setCaesarDirection}
								/>
								<div className="flex-1 max-w-sm">
									<ShiftSlider
										shift={effectiveShift}
										maxShift={maxShift}
										onChange={setCaesarShift}
									/>
								</div>
							</div>
						</div>
					)}

					{activeTab === 'morse' && (
						<div className="my-4 flex flex-col gap-3">
							<SegmentedToggle
								label="符号の種類"
								value={morseMode}
								options={MORSE_MODE_OPTIONS}
								onChange={setMorseMode}
							/>
							<SegmentedToggle
								label="変換の向き"
								value={morseDirection}
								options={MORSE_DIRECTION_OPTIONS}
								onChange={setMorseDirection}
							/>
							<p className="text-sm text-muted-foreground">
								{morseMode === 'wabun'
									? '和文はカタカナ・ひらがなを符号にします（ひらがなはカタカナと同じ符号）。濁点・半濁点は文字の後ろに別の符号として付き、小書きのかな（ャ・ッ など）は大きいかなとして符号化します。同じ符号でも欧文と和文では別の文字になります（「.-」は欧文で A、和文で イ）。'
									: '欧文は英字・数字・記号を符号にします。日本語を符号にするときは「和文（かな）」を選んでください。同じ符号でも欧文と和文では別の文字になります（「.-」は欧文で A、和文で イ）。'}
							</p>
						</div>
					)}

					{activeTab === 'kana-grid' && (
						<div className="my-4 space-y-2">
							<SegmentedToggle
								label="変換の向き"
								value={kanaGridDirection}
								options={CODE_DIRECTION_OPTIONS}
								onChange={setKanaGridDirection}
							/>
							<p className="text-sm text-muted-foreground">
								五十音表の行と段を2桁の数字にします（あ=11、こ=25）。ポケベルの2タッチ入力のかな部分と同じ並びです。
							</p>
						</div>
					)}

					{activeTab === 'number' && (
						<div className="my-4 flex flex-col gap-3">
							<SegmentedToggle
								label="文字の種類"
								value={numberCharset}
								options={NUMBER_CHARSET_OPTIONS}
								onChange={setNumberCharset}
							/>
							<SegmentedToggle
								label="変換の向き"
								value={numberDirection}
								options={CODE_DIRECTION_OPTIONS}
								onChange={setNumberDirection}
							/>
						</div>
					)}

					{activeTab === 'solve' && (
						<p className="mt-4 text-sm text-muted-foreground">
							暗号の種類がわからないときに、シーザー暗号（全シフト）・ROT13・文字列反転・モールス信号（欧文・和文）・五十音座標・文字↔数字で一度に戻し、日本語か英語として読めそうな順に並べます。並び順は文字のつながりやすさによる推測で、正解を保証しません。2つの方式を重ねた暗号には対応しません。
						</p>
					)}

					<div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
						<InputPanel
							algorithm={activeTab}
							placeholder={
								activeTab === 'morse'
									? MORSE_PLACEHOLDERS[morseMode]
									: undefined
							}
							value={input}
							onChange={setInput}
							onClear={() => setInput('')}
						/>
						<OutputPanel
							value={output}
							placeholder={
								activeTab === 'solve'
									? '下の候補を選ぶと、全文がここに表示されます'
									: undefined
							}
						/>
					</div>

					{activeTab === 'solve' && solveInput.trim() && (
						<div className="mt-4">
							<SolvePanel
								result={solved}
								selectedKey={solveKey}
								onSelect={(key) => setSolveChoice({ input: solveInput, key })}
							/>
						</div>
					)}

					{notice && (
						<p
							role="status"
							data-testid="morse-notice"
							className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
						>
							{notice}
						</p>
					)}

					{activeTab === 'morse' && (
						<div className="mt-4">
							<MorsePlayer
								code={morseDirection === 'encode' ? output : input}
							/>
						</div>
					)}

					{activeTab === 'caesar' && (
						<div className="mt-4">
							<BruteForcePanel
								input={input}
								currentShift={effectiveShift}
								onSelectShift={(shift) => {
									setCaesarShift(shift);
									setCaesarDirection('decode');
								}}
								onSolveAll={openSolveTab}
							/>
						</div>
					)}

					{/* 全候補パネル（鍵不明の入口）を先に置き、対応表はその下に置く */}
					{mapping && (
						<div className="mt-4">
							<MappingTable caption={mapping.caption} groups={mapping.groups} />
						</div>
					)}
				</div>
			</Tabs>

			{activeTab !== 'solve' && <AlgorithmInfo algorithm={activeTab} />}
		</div>
	);
}
