import { useEffect, useId, useMemo, useState } from 'react';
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
	type CodeDecodeResult,
	type CodeEncodeResult,
	caesarCipher,
	caesarMapping,
	getMaxShift,
	kanaGridDecode,
	kanaGridEncode,
	kanaGridMapping,
	type MappingGroup,
	type MorseDecodeResult,
	type MorseEncodeResult,
	morseDecode,
	morseEncode,
	type NumberCharset,
	numberDecode,
	numberEncode,
	numberMapping,
	reverseString,
	rot13,
	rot13Mapping,
} from '@/lib/cipher';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { AlgorithmInfo } from './AlgorithmInfo';
import { BruteForcePanel } from './BruteForcePanel';
import { DirectionToggle } from './DirectionToggle';
import { InputPanel } from './InputPanel';
import { MappingTable } from './MappingTable';
import { OutputPanel } from './OutputPanel';
import { SegmentedToggle } from './SegmentedToggle';
import { ShiftSlider } from './ShiftSlider';

const NOTICE_CHAR_LIMIT = 10;

function summarize(items: string[]): string {
	const shown = items.slice(0, NOTICE_CHAR_LIMIT).map((c) => `「${c}」`);
	const rest = items.length - NOTICE_CHAR_LIMIT;
	return rest > 0 ? `${shown.join('')}ほか${rest}種類` : shown.join('');
}

function describeMorseEncodeNotice(r: MorseEncodeResult): string {
	if (r.unsupportedCount === 0) return '';
	return `一部の文字は変換されません（${r.unsupportedCount}件を除外）: ${summarize(r.unsupportedChars)}。結果は入力の一部を欠いた不完全なものです。`;
}

function describeMorseDecodeNotice(r: MorseDecodeResult): string {
	if (r.unknownCount === 0) return '';
	return `未定義の符号が${r.unknownCount}件あり「?」に置き換えました: ${summarize(r.unknownCodes)}。出力の「?」には、正規の疑問符（..--..）と未定義の符号が混在している場合があります。`;
}

function describeCodeEncodeNotice(r: CodeEncodeResult): string {
	const parts: string[] = [];
	if (r.unsupportedCount > 0) {
		parts.push(
			`一部の文字は変換されません（${r.unsupportedCount}件を除外）: ${summarize(r.unsupportedChars)}。結果は入力の一部を欠いた不完全なものです。`,
		);
	}
	if (r.smallKanaConverted) {
		parts.push(
			'小書きのかな（ゃ・っ など）は大きいかなとして変換しました。数字から戻すと大きいかなになります。',
		);
	}
	return parts.join(' ');
}

function describeCodeDecodeNotice(r: CodeDecodeResult): string {
	if (r.unknownCount === 0) return '';
	return `文字にできない部分が${r.unknownCount}件あり「?」に置き換えました: ${summarize(r.unknownCodes)}。`;
}

const CODE_DIRECTION_OPTIONS = [
	{ value: 'encode', label: '文字 → 数字' },
	{ value: 'decode', label: '数字 → 文字' },
] as const;

const NUMBER_CHARSET_OPTIONS = [
	{ value: 'kana', label: 'かな（あ=1〜ん=46）' },
	{ value: 'latin', label: '英字（A=1〜Z=26）' },
] as const;

export function CipherPage() {
	const { trackRunDebounced } = useToolAnalytics('cipher');
	const [activeTab, setActiveTab] = useState<CipherAlgorithm>('caesar');
	const [input, setInput] = useState('');

	// Caesar specific state
	const [caesarShift, setCaesarShift] = useState(3);
	const [caesarDirection, setCaesarDirection] =
		useState<CipherDirection>('encode');

	// Morse specific state
	const [morseDirection, setMorseDirection] =
		useState<CipherDirection>('encode');

	// 五十音座標・文字↔数字の状態
	const [kanaGridDirection, setKanaGridDirection] =
		useState<CipherDirection>('encode');
	const [numberDirection, setNumberDirection] =
		useState<CipherDirection>('encode');
	const [numberCharset, setNumberCharset] = useState<NumberCharset>('kana');

	const handleTabChange = (value: string) => {
		setActiveTab(value as CipherAlgorithm);
		setInput('');
		// Options are not reset per the prompt to keep things simple, or we can reset them:
		setCaesarShift(3);
		setCaesarDirection('encode');
		setMorseDirection('encode');
		setKanaGridDirection('encode');
		setNumberDirection('encode');
		setNumberCharset('kana');
	};

	// かなが入力から消えると上限が45→25に下がる。保持値が上限を超えていても、
	// 出力・対応表・スライダーは同じ有効値（上限以下）を使う（#801）
	const maxShift = getMaxShift(input);
	const effectiveShift = Math.min(caesarShift, maxShift);

	const { output, notice } = useMemo((): {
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
						const r = morseEncode(input);
						return {
							output: r.output,
							notice: describeMorseEncodeNotice(r),
						};
					}
					const r = morseDecode(input);
					return { output: r.output, notice: describeMorseDecodeNotice(r) };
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
		kanaGridDirection,
		numberDirection,
		numberCharset,
	]);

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
	}, [activeTab, effectiveShift, caesarDirection, numberCharset]);

	useEffect(() => {
		if (input.trim() && output && output !== 'エラーが発生しました') {
			trackRunDebounced();
		}
	}, [input, output, trackRunDebounced]);

	const tabsId = useId();

	return (
		<div className="space-y-6">
			<p className="text-sm text-muted-foreground">
				遊び・パズル・学習向けの変換と簡易難読化です。秘密情報を保護する安全な暗号化には使えません。
			</p>
			<p className="text-sm text-muted-foreground" data-testid="cipher-privacy">
				無料・登録不要です。入力した文字は送信せず、ブラウザ内だけで処理します。
			</p>
			<Tabs
				defaultValue="caesar"
				value={activeTab}
				onValueChange={handleTabChange}
				className="w-full"
				panelIdBase={tabsId}
				sharedPanel
			>
				<div className="overflow-x-auto pb-2">
					<TabsList className="w-full justify-start md:w-auto h-12">
						<TabsTrigger value="caesar" className="text-base px-6 py-2">
							シーザー暗号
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

					{/* We'll also need a direction toggle for Morse */}
					{activeTab === 'morse' && (
						<div className="my-4">
							<div className="flex bg-muted p-1 rounded-md w-fit">
								<button
									type="button"
									aria-pressed={morseDirection === 'encode'}
									className={`px-4 py-1.5 rounded-sm text-sm font-medium transition-colors ${morseDirection === 'encode' ? 'bg-background shadow-sm' : 'hover:bg-muted-foreground/10'}`}
									onClick={() => setMorseDirection('encode')}
								>
									エンコード（符号化）
								</button>
								<button
									type="button"
									aria-pressed={morseDirection === 'decode'}
									className={`px-4 py-1.5 rounded-sm text-sm font-medium transition-colors ${morseDirection === 'decode' ? 'bg-background shadow-sm' : 'hover:bg-muted-foreground/10'}`}
									onClick={() => setMorseDirection('decode')}
								>
									デコード（文字に戻す）
								</button>
							</div>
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

					<div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
						<InputPanel
							algorithm={activeTab}
							value={input}
							onChange={setInput}
							onClear={() => setInput('')}
						/>
						<OutputPanel value={output} />
					</div>

					{notice && (
						<p
							role="status"
							data-testid="morse-notice"
							className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
						>
							{notice}
						</p>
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

			<AlgorithmInfo algorithm={activeTab} />
		</div>
	);
}
