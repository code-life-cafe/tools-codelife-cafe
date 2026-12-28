import { FileCode, Trash2 } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import CopyButton from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import {
	DEFAULT_XML_SETTINGS,
	INDENT_TYPES,
	type IndentType,
	runXmlTool,
	sanitizeXmlSettings,
	XML_MODE_LABELS,
	XML_MODES,
	type XmlMode,
	type XmlToolSettings,
} from '@/lib/tools/xml-formatter';
import { xmlFormatterMcpTool } from '@/lib/tools/xml-formatter.mcp';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

// WebMCP: 単一ソースの定義（src/lib/tools/xml-formatter.mcp.ts）からディスクリプタを生成する
const WEBMCP_TOOLS = [generateWebMcpDescriptor(xmlFormatterMcpTool)];

const INDENT_LABELS: Record<IndentType, string> = {
	'2': 'スペース2つ',
	'4': 'スペース4つ',
	tab: 'タブ',
};

const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<orders><order id="1001" status="shipped"><customer>山田 太郎</customer><items><item sku="A-1" qty="2">ドリップバッグ</item><item sku="B-7" qty="1">マグカップ</item></items><note>午前中に &lt;配達&gt; 希望</note></order></orders>`;

const SAMPLE_JSON = `{
  "orders": {
    "order": {
      "@id": "1001",
      "@status": "shipped",
      "customer": "山田 太郎",
      "items": {
        "item": [
          { "@sku": "A-1", "@qty": "2", "#text": "ドリップバッグ" },
          { "@sku": "B-7", "@qty": "1", "#text": "マグカップ" }
        ]
      }
    }
  }
}`;

const INPUT_LABELS: Record<XmlMode, string> = {
	format: '入力（XML）',
	minify: '入力（XML）',
	'xml-to-json': '入力（XML）',
	'json-to-xml': '入力（JSON）',
};

const OUTPUT_LABELS: Record<XmlMode, string> = {
	format: '結果（整形したXML）',
	minify: '結果（圧縮したXML）',
	'xml-to-json': '結果（JSON）',
	'json-to-xml': '結果（XML）',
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
 * XML整形・圧縮とXML⇔JSON変換。
 * useToolSettings で保存するのは変換の種類とインデントだけで、入力本文は保存しない。
 */
export default function XmlFormatter() {
	// --- WebMCP Tool Registration ---
	useEffect(() => {
		return provideToolsFromFactory(WEBMCP_TOOLS);
	}, []);

	const id = useId();
	const { trackRunDebounced } = useToolAnalytics('xml-formatter');
	const [settings, updateSettings] = useToolSettings<XmlToolSettings>(
		'xml-formatter',
		DEFAULT_XML_SETTINGS,
		sanitizeXmlSettings,
	);
	const [input, setInput] = useState('');
	const inputRef = useRef<HTMLTextAreaElement>(null);

	const result = useMemo(() => runXmlTool(input, settings), [input, settings]);
	const output = result.ok ? result.output : '';
	const error = result.ok ? undefined : result.error;

	// biome-ignore lint/correctness/useExhaustiveDependencies: 設定の変更でも結果が変わるため、再計測のトリガーとして依存に含める
	useEffect(() => {
		if (input.trim()) {
			trackRunDebounced();
		}
	}, [input, settings, trackRunDebounced]);

	const inputId = `${id}-input`;
	const outputId = `${id}-output`;
	const errorId = `${id}-error`;

	return (
		<div className="space-y-6">
			<div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:gap-8">
				<ChoiceGroup
					legend="変換の種類"
					values={XML_MODES}
					labels={XML_MODE_LABELS}
					value={settings.mode}
					onChange={(mode) => updateSettings({ mode })}
				/>
				{settings.mode !== 'minify' && (
					<ChoiceGroup
						legend="インデント"
						values={INDENT_TYPES}
						labels={INDENT_LABELS}
						value={settings.indent}
						onChange={(indent) => updateSettings({ indent })}
					/>
				)}
			</div>

			<div>
				<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
					<Label htmlFor={inputId} className="text-sm font-medium">
						{INPUT_LABELS[settings.mode]}
					</Label>
					<div className="flex gap-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() =>
								setInput(
									settings.mode === 'json-to-xml' ? SAMPLE_JSON : SAMPLE_XML,
								)
							}
						>
							<FileCode className="h-4 w-4 mr-1" />
							サンプルを入れる
						</Button>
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
					ref={inputRef}
					id={inputId}
					value={input}
					onChange={(e) => setInput(e.target.value)}
					placeholder={
						settings.mode === 'json-to-xml'
							? '{"user": {"@id": "1", "name": "山田"}}'
							: '<user id="1"><name>山田</name></user>'
					}
					spellCheck={false}
					aria-invalid={error ? true : undefined}
					aria-describedby={error ? errorId : undefined}
					className="h-56 max-h-[70vh] font-mono-tool rounded-xl focus:ring-2 focus:ring-primary"
				/>
				{error && (
					<p
						id={errorId}
						role="alert"
						className="mt-2 text-sm text-destructive"
					>
						{error}
					</p>
				)}
			</div>

			<div>
				<div className="mb-2 flex items-center justify-between">
					<Label htmlFor={outputId} className="text-sm font-medium">
						{OUTPUT_LABELS[settings.mode]}
					</Label>
					<CopyButton text={output} disabled={!output} />
				</div>
				<Textarea
					id={outputId}
					value={output}
					readOnly
					spellCheck={false}
					placeholder="変換結果がここに表示されます..."
					className="h-72 max-h-[70vh] font-mono-tool rounded-xl bg-muted/50"
				/>
			</div>
		</div>
	);
}
