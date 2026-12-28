import { Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import CopyButton from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import {
	convertKana,
	DEFAULT_KANA_SETTINGS,
	KANA_MODE_LABELS,
	KANA_MODES,
	type KanaMode,
	type KanaSettings,
	LONG_VOWEL_LABELS,
	LONG_VOWEL_STYLES,
	ROMAJI_SYSTEM_LABELS,
	ROMAJI_SYSTEMS,
	sanitizeKanaSettings,
} from '@/lib/tools/kana-converter';
import { kanaConverterMcpTool } from '@/lib/tools/kana-converter.mcp';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

// WebMCP: 単一ソースの定義（src/lib/tools/kana-converter.mcp.ts）からディスクリプタを生成する
const WEBMCP_TOOLS = [generateWebMcpDescriptor(kanaConverterMcpTool)];

const PLACEHOLDERS: Record<KanaMode, string> = {
	'hira-to-kata': 'やまだ たろう → ヤマダ タロウ',
	'kata-to-hira': 'ヤマダ タロウ → やまだ たろう',
	'kana-to-romaji': 'やまだ たろう → yamada tarou',
	'romaji-to-hira': 'yamada tarou → やまだ たろう',
	'romaji-to-kata': 'yamada tarou → ヤマダ タロウ',
};

const MODE_NOTES: Record<KanaMode, string> = {
	'hira-to-kata':
		'ひらがなだけをカタカナにします。漢字・英数字・記号はそのままです。',
	'kata-to-hira':
		'カタカナだけをひらがなにします。長音「ー」と、漢字・英数字・記号はそのままです。',
	'kana-to-romaji':
		'ひらがな・カタカナをローマ字にします。漢字は変換しません。助詞の「は」「へ」は ha・he になります。',
	'romaji-to-hira':
		'ヘボン式・訓令式・ローマ字入力のつづりを受け付けます。かなにできない文字はそのままです。大文字を含む語は、全体をかなにできるときだけ変換します（NHK・iPhone などはそのまま）。',
	'romaji-to-kata':
		'ヘボン式・訓令式・ローマ字入力のつづりを受け付けます。かなにできない文字はそのままです。大文字を含む語は、全体をかなにできるときだけ変換します（NHK・iPhone などはそのまま）。',
};

function ChoiceGroup<T extends string>({
	legend,
	values,
	labels,
	value,
	onChange,
}: {
	legend: string;
	values: readonly T[];
	labels: Record<T, string>;
	value: T;
	onChange: (value: T) => void;
}) {
	return (
		<fieldset className="min-w-0">
			<legend className="mb-2 text-sm font-medium">{legend}</legend>
			<div className="flex flex-wrap gap-2">
				{values.map((item) => (
					<Button
						key={item}
						type="button"
						size="sm"
						variant={item === value ? 'default' : 'outline'}
						aria-pressed={item === value}
						onClick={() => onChange(item)}
					>
						{labels[item]}
					</Button>
				))}
			</div>
		</fieldset>
	);
}

/**
 * かな変換（ひらがな⇔カタカナ・ローマ字）。
 * useToolSettings で保存するのは変換モードなどの設定値だけで、入力本文は保存しない。
 */
export default function KanaConverter() {
	// --- WebMCP Tool Registration ---
	useEffect(() => {
		return provideToolsFromFactory(WEBMCP_TOOLS);
	}, []);

	const id = useId();
	const { trackRunDebounced } = useToolAnalytics('kana-converter');
	const [settings, updateSettings] = useToolSettings<KanaSettings>(
		'kana-converter',
		DEFAULT_KANA_SETTINGS,
		sanitizeKanaSettings,
	);
	const [input, setInput] = useState('');
	const inputRef = useRef<HTMLTextAreaElement>(null);

	const output = input ? convertKana(input, settings) : '';

	// biome-ignore lint/correctness/useExhaustiveDependencies: 設定の変更でも変換結果が変わるため、再計測のトリガーとして依存に含める
	useEffect(() => {
		if (input) {
			trackRunDebounced();
		}
	}, [input, settings, trackRunDebounced]);

	const inputId = `${id}-input`;
	const outputId = `${id}-output`;
	const noteId = `${id}-note`;

	return (
		<div className="space-y-6">
			<ChoiceGroup
				legend="変換の種類"
				values={KANA_MODES}
				labels={KANA_MODE_LABELS}
				value={settings.mode}
				onChange={(mode) => updateSettings({ mode })}
			/>

			{settings.mode === 'kata-to-hira' && (
				<div className="flex items-center gap-2">
					<Checkbox
						id={`${id}-half-width`}
						checked={settings.halfWidth}
						onCheckedChange={(checked) =>
							updateSettings({ halfWidth: checked === true })
						}
					/>
					<Label
						htmlFor={`${id}-half-width`}
						className="text-sm cursor-pointer"
					>
						半角カタカナ（ｶﾀｶﾅ）もひらがなにする
					</Label>
				</div>
			)}

			{settings.mode === 'kana-to-romaji' && (
				<div className="space-y-4 rounded-xl border border-border p-4">
					<ChoiceGroup
						legend="ローマ字の方式"
						values={ROMAJI_SYSTEMS}
						labels={ROMAJI_SYSTEM_LABELS}
						value={settings.system}
						onChange={(system) => updateSettings({ system })}
					/>
					<ChoiceGroup
						legend="長音「ー」の書き方"
						values={LONG_VOWEL_STYLES}
						labels={LONG_VOWEL_LABELS}
						value={settings.longVowel}
						onChange={(longVowel) => updateSettings({ longVowel })}
					/>
					<div className="flex items-center gap-2">
						<Checkbox
							id={`${id}-upper`}
							checked={settings.upperCase}
							onCheckedChange={(checked) =>
								updateSettings({ upperCase: checked === true })
							}
						/>
						<Label htmlFor={`${id}-upper`} className="text-sm cursor-pointer">
							大文字で出力する（YAMADA）
						</Label>
					</div>
				</div>
			)}

			<div>
				<Label htmlFor={inputId} className="text-sm font-medium mb-2 block">
					入力テキスト
				</Label>
				<Textarea
					ref={inputRef}
					id={inputId}
					value={input}
					onChange={(e) => setInput(e.target.value)}
					placeholder={PLACEHOLDERS[settings.mode]}
					aria-describedby={noteId}
					className="min-h-[160px] font-mono-tool rounded-xl focus:ring-2 focus:ring-primary"
				/>
				<p id={noteId} className="mt-2 text-sm text-muted-foreground">
					{MODE_NOTES[settings.mode]}
				</p>
			</div>

			<div>
				<div className="flex items-center justify-between mb-2">
					<Label htmlFor={outputId} className="text-sm font-medium">
						変換結果
					</Label>
					<div className="flex gap-2">
						<CopyButton text={output} />
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => {
								setInput('');
								// 押すとボタンが無効になりフォーカスが失われるため、入力欄へ移す（#1074）
								inputRef.current?.focus();
							}}
							disabled={!input}
						>
							<Trash2 className="h-4 w-4 mr-1" />
							クリア
						</Button>
					</div>
				</div>
				<Textarea
					id={outputId}
					value={output}
					readOnly
					placeholder="変換結果がここに表示されます..."
					className="min-h-[160px] font-mono-tool rounded-xl bg-muted/50"
				/>
			</div>
		</div>
	);
}
