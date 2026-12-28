import { Trash2 } from 'lucide-react';
import {
	useDeferredValue,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from 'react';
import CopyButton from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import {
	CASE_FORMAT_DESCRIPTIONS,
	CASE_FORMAT_LABELS,
	CASE_FORMATS,
	convertAllCases,
	DEFAULT_SLUG_SETTINGS,
	SLUG_SEPARATORS,
	type SlugSeparator,
	type SlugSettings,
	sanitizeSlugSettings,
	slugify,
} from '@/lib/tools/case-converter';
import {
	caseConverterMcpTool,
	slugMcpTool,
} from '@/lib/tools/case-converter.mcp';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

// WebMCP: 単一ソースの定義（src/lib/tools/case-converter.mcp.ts）からディスクリプタを生成する
const WEBMCP_TOOLS = [
	generateWebMcpDescriptor(caseConverterMcpTool),
	generateWebMcpDescriptor(slugMcpTool),
];

const SEPARATOR_LABELS: Record<SlugSeparator, string> = {
	'-': 'ハイフン（-）',
	_: 'アンダースコア（_）',
};

function ResultRow({
	id,
	label,
	description,
	value,
	multiline,
}: {
	id: string;
	label: string;
	description: string;
	value: string;
	multiline: boolean;
}) {
	return (
		<div className="min-w-0 rounded-xl border border-border p-3">
			<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
				<div className="min-w-0">
					<Label htmlFor={id} className="font-mono-tool text-sm font-medium">
						{label}
					</Label>
					<p className="text-xs text-muted-foreground">{description}</p>
				</div>
				<CopyButton
					text={value}
					label={`${label} をコピー`}
					disabled={!value.trim()}
				/>
			</div>
			<Textarea
				id={id}
				value={value}
				readOnly
				rows={multiline ? 4 : 1}
				className="min-h-0 resize-y font-mono-tool rounded-lg bg-muted/50"
			/>
		</div>
	);
}

/**
 * ケース変換とslug生成。
 * useToolSettings で保存するのはslugの設定値だけで、入力本文は保存しない。
 */
export default function CaseConverter() {
	// --- WebMCP Tool Registration ---
	useEffect(() => {
		return provideToolsFromFactory(WEBMCP_TOOLS);
	}, []);

	const id = useId();
	const { trackRunDebounced } = useToolAnalytics('case-converter');
	const [slugSettings, updateSlugSettings] = useToolSettings<SlugSettings>(
		'case-converter',
		DEFAULT_SLUG_SETTINGS,
		sanitizeSlugSettings,
	);
	const [input, setInput] = useState('');
	const inputRef = useRef<HTMLTextAreaElement>(null);

	// 入力欄はすぐ反映し、変換は手が空いたときに行う。長い文章でも1文字ごとに固まらない（#1085）
	const deferredInput = useDeferredValue(input);
	const results = useMemo(
		() => convertAllCases(deferredInput),
		[deferredInput],
	);
	const slug = useMemo(
		() => slugify(deferredInput, slugSettings),
		[deferredInput, slugSettings],
	);
	const multiline = /[\r\n]/.test(deferredInput.trim());

	// biome-ignore lint/correctness/useExhaustiveDependencies: slugの設定変更でも結果が変わるため、再計測のトリガーとして依存に含める
	useEffect(() => {
		if (input.trim()) {
			trackRunDebounced();
		}
	}, [input, slugSettings, trackRunDebounced]);

	const inputId = `${id}-input`;

	return (
		<div className="space-y-6">
			<div>
				<div className="mb-2 flex items-center justify-between">
					<Label htmlFor={inputId} className="text-sm font-medium">
						入力テキスト
					</Label>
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
				<Textarea
					ref={inputRef}
					id={inputId}
					value={input}
					onChange={(e) => setInput(e.target.value)}
					placeholder="user name / userName / user_name / Hello, World!"
					aria-describedby={`${id}-input-help`}
					className="min-h-[120px] font-mono-tool rounded-xl focus:ring-2 focus:ring-primary"
				/>
				<p
					id={`${id}-input-help`}
					className="mt-2 text-sm text-muted-foreground"
				>
					空白・記号・大文字の境目で単語に分けて変換します。複数行は1行ずつ変換します。
				</p>
			</div>

			<section aria-labelledby={`${id}-case-heading`} className="space-y-3">
				<h2 id={`${id}-case-heading`} className="text-base font-semibold">
					ケース変換の結果
				</h2>
				<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
					{CASE_FORMATS.map((format) => (
						<ResultRow
							key={format}
							id={`${id}-${format}`}
							label={CASE_FORMAT_LABELS[format]}
							description={CASE_FORMAT_DESCRIPTIONS[format]}
							value={results[format]}
							multiline={multiline}
						/>
					))}
				</div>
			</section>

			<section aria-labelledby={`${id}-slug-heading`} className="space-y-3">
				<h2 id={`${id}-slug-heading`} className="text-base font-semibold">
					slug（URL用の文字列）
				</h2>
				<div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-6">
					<fieldset className="min-w-0">
						<legend className="mb-2 text-sm font-medium">区切り文字</legend>
						<div className="flex flex-wrap gap-2">
							{SLUG_SEPARATORS.map((separator) => (
								<Button
									key={separator}
									type="button"
									size="sm"
									variant={
										separator === slugSettings.separator ? 'default' : 'outline'
									}
									aria-pressed={separator === slugSettings.separator}
									onClick={() => updateSlugSettings({ separator })}
								>
									{SEPARATOR_LABELS[separator]}
								</Button>
							))}
						</div>
					</fieldset>
					<div className="flex items-center gap-2">
						<Checkbox
							id={`${id}-ascii-only`}
							checked={slugSettings.asciiOnly}
							onCheckedChange={(checked) =>
								updateSlugSettings({ asciiOnly: checked === true })
							}
						/>
						<Label
							htmlFor={`${id}-ascii-only`}
							className="text-sm cursor-pointer"
						>
							日本語など英数字以外の文字を取り除く
						</Label>
					</div>
				</div>
				<ResultRow
					id={`${id}-slug`}
					label="slug"
					description="小文字にして、英数字以外を区切り文字にまとめます（café → cafe）"
					value={slug}
					multiline={multiline}
				/>
			</section>
		</div>
	);
}
