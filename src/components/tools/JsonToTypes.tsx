import { FileJson, Trash2 } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import CopyButton from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import {
	convertJsonToTypes,
	DEFAULT_JSON_TO_TYPES_SETTINGS,
	type JsonToTypesSettings,
	MAX_ROOT_NAME_LENGTH,
	OUTPUT_FORMAT_LABELS,
	OUTPUT_FORMATS,
	sanitizeJsonToTypesSettings,
	sanitizeRootName,
} from '@/lib/tools/json-to-types';
import { jsonToTypesMcpTool } from '@/lib/tools/json-to-types.mcp';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

// WebMCP: 単一ソースの定義（src/lib/tools/json-to-types.mcp.ts）からディスクリプタを生成する
const WEBMCP_TOOLS = [generateWebMcpDescriptor(jsonToTypesMcpTool)];

const SAMPLE_JSON = `{
  "id": 1001,
  "name": "山田 太郎",
  "email": "taro@example.com",
  "tags": ["admin", "editor"],
  "profile": { "age": 30, "city": "東京" },
  "orders": [
    { "orderId": "A-001", "total": 3980, "shippedAt": "2026-12-01" },
    { "orderId": "A-002", "total": 1200, "shippedAt": null, "coupon": "WINTER" }
  ]
}`;

/**
 * JSON → TypeScript型・Zodスキーマ・JSON Schema 生成。
 * useToolSettings で保存するのは出力形式とルートの型名だけで、入力したJSONは保存しない。
 */
export default function JsonToTypes() {
	// --- WebMCP Tool Registration ---
	useEffect(() => {
		return provideToolsFromFactory(WEBMCP_TOOLS);
	}, []);

	const id = useId();
	const { trackRunDebounced } = useToolAnalytics('json-to-types');
	const [settings, updateSettings] = useToolSettings<JsonToTypesSettings>(
		'json-to-types',
		DEFAULT_JSON_TO_TYPES_SETTINGS,
		sanitizeJsonToTypesSettings,
	);
	const [input, setInput] = useState('');
	const inputRef = useRef<HTMLTextAreaElement>(null);

	const result = useMemo(
		() => convertJsonToTypes(input, settings.format, settings.rootName),
		[input, settings.format, settings.rootName],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: 設定の変更でも出力が変わるため、再計測のトリガーとして依存に含める
	useEffect(() => {
		if (input.trim()) trackRunDebounced();
	}, [input, settings, trackRunDebounced]);

	const inputId = `${id}-input`;
	const rootNameId = `${id}-root-name`;
	const formatLabelId = `${id}-format-label`;
	const outputId = `${id}-output`;
	const error = result.status === 'error' ? result.error : undefined;
	const output = result.status === 'ok' ? result.code : '';
	const effectiveRootName = sanitizeRootName(settings.rootName);

	return (
		<div className="space-y-6">
			<div className="flex flex-wrap items-center gap-2">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={() => setInput(SAMPLE_JSON)}
				>
					<FileJson className="h-4 w-4 mr-1" />
					サンプルを入れる
				</Button>
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={input === ''}
					onClick={() => {
						setInput('');
						// 押すとボタンが無効になりフォーカスが失われるため、入力欄へ移す（#1074）
						inputRef.current?.focus();
					}}
				>
					<Trash2 className="h-4 w-4 mr-1" />
					クリア
				</Button>
			</div>

			<div className="min-w-0">
				<Label htmlFor={inputId} className="text-sm font-medium mb-2 block">
					JSON
				</Label>
				<Textarea
					ref={inputRef}
					id={inputId}
					value={input}
					onChange={(e) => setInput(e.target.value)}
					placeholder='{"id": 1, "name": "山田", "tags": ["admin"]}'
					spellCheck={false}
					aria-invalid={error ? true : undefined}
					aria-describedby={error ? `${inputId}-error` : undefined}
					className="h-64 max-h-[70vh] font-mono-tool rounded-xl focus:ring-2 focus:ring-primary"
				/>
				{error && (
					<p
						id={`${inputId}-error`}
						role="alert"
						className="mt-2 text-sm text-destructive"
					>
						{error}
					</p>
				)}
			</div>

			<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
				<div className="space-y-2 min-w-0">
					<p className="text-sm font-medium" id={formatLabelId}>
						出力形式
					</p>
					<ToggleGroup
						type="single"
						variant="outline"
						className="flex-wrap justify-start"
						value={settings.format}
						onValueChange={(v) => {
							const next = OUTPUT_FORMATS.find((format) => format === v);
							if (next) updateSettings({ format: next });
						}}
						aria-labelledby={formatLabelId}
					>
						{OUTPUT_FORMATS.map((format) => (
							<ToggleGroupItem key={format} value={format}>
								{OUTPUT_FORMAT_LABELS[format]}
							</ToggleGroupItem>
						))}
					</ToggleGroup>
				</div>
				<div className="space-y-2 min-w-0">
					<Label htmlFor={rootNameId} className="text-sm font-medium block">
						ルートの型名
					</Label>
					<Input
						id={rootNameId}
						value={settings.rootName}
						maxLength={MAX_ROOT_NAME_LENGTH}
						onChange={(e) => updateSettings({ rootName: e.target.value })}
						placeholder="Root"
						spellCheck={false}
						autoComplete="off"
						aria-describedby={`${rootNameId}-hint`}
						className="font-mono-tool"
					/>
					<p
						id={`${rootNameId}-hint`}
						className="text-xs text-muted-foreground"
					>
						使用する型名:{' '}
						<code className="font-mono-tool wrap-anywhere">
							{effectiveRootName}
						</code>
						（空欄なら Root）
					</p>
				</div>
			</div>

			<section aria-labelledby={`${id}-result-heading`} className="space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 id={`${id}-result-heading`} className="text-base font-semibold">
						生成結果（{OUTPUT_FORMAT_LABELS[settings.format]}）
					</h2>
					<CopyButton text={output} label="コードをコピー" disabled={!output} />
				</div>
				<div aria-live="polite" data-testid="json-to-types-status">
					{result.status === 'empty' && (
						<p className="text-sm text-muted-foreground">
							JSONを入力すると、ここに型定義が表示されます。
						</p>
					)}
					{result.status === 'error' && (
						<p className="text-sm text-muted-foreground">
							JSONの構文エラーを直すと、型定義が表示されます。
						</p>
					)}
				</div>
				{output && (
					// biome-ignore lint/a11y/useSemanticElements: <pre> の整形表示を保ったまま名前付きの領域にする（#747 と同じ）
					<pre
						id={outputId}
						data-testid="json-to-types-output"
						// biome-ignore lint/a11y/noNoninteractiveTabindex: スクロールする出力にキーボードで入るため（#747 と同じ）
						tabIndex={0}
						role="region"
						aria-label={`生成された${OUTPUT_FORMAT_LABELS[settings.format]}のコード`}
						className="max-h-[70vh] overflow-auto rounded-xl border border-border bg-muted/40 p-4 font-mono-tool text-sm whitespace-pre outline-none focus-visible:ring-2 focus-visible:ring-ring"
					>
						{output}
					</pre>
				)}
			</section>
		</div>
	);
}
