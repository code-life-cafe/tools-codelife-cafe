import { ArrowLeftRight, FileJson, Trash2 } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import CopyButton from '@/components/common/CopyButton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import { useToolSettings } from '@/lib/hooks/useToolSettings';
import {
	compareJsonTexts,
	DEFAULT_JSON_DIFF_SETTINGS,
	DIFF_KIND_LABELS,
	describeType,
	formatDiffAsText,
	formatValue,
	type JsonDiffEntry,
	type JsonDiffKind,
	type JsonDiffSettings,
	sanitizeJsonDiffSettings,
} from '@/lib/tools/json-diff';
import { jsonDiffMcpTool } from '@/lib/tools/json-diff.mcp';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

// WebMCP: 単一ソースの定義（src/lib/tools/json-diff.mcp.ts）からディスクリプタを生成する
const WEBMCP_TOOLS = [generateWebMcpDescriptor(jsonDiffMcpTool)];

const SAMPLE_BEFORE = `{
  "id": 1001,
  "name": "山田 太郎",
  "email": "taro@example.com",
  "roles": ["admin", "editor"],
  "profile": { "age": 30, "city": "東京" },
  "active": true
}`;

const SAMPLE_AFTER = `{
  "id": 1001,
  "name": "山田 太郎",
  "email": "taro.yamada@example.com",
  "roles": ["editor", "viewer"],
  "profile": { "age": "30", "city": "東京", "zip": "100-0001" },
  "updatedAt": "2026-12-10"
}`;

/** 画面に出す差分の件数の上限（これを超える分はコピー用テキストにだけ含める） */
const MAX_VISIBLE_ENTRIES = 500;
/** 一覧で値を省略する長さ */
const VALUE_PREVIEW_LENGTH = 200;

const KIND_BORDER: Record<JsonDiffKind, string> = {
	added: 'border-l-safety',
	removed: 'border-l-destructive',
	changed: 'border-l-chart-4',
};

const KIND_SIGN: Record<JsonDiffKind, string> = {
	added: '+',
	removed: '−',
	changed: '~',
};

function DiffValue({ label, entry }: { label: string; entry: JsonDiffEntry }) {
	const value = label === '変更前' ? entry.before : entry.after;
	if (value === undefined) return null;
	return (
		<div className="min-w-0">
			<dt className="text-xs text-muted-foreground">
				{label}（{describeType(value)}）
			</dt>
			<dd className="font-mono-tool text-sm break-all whitespace-pre-wrap">
				{formatValue(value, VALUE_PREVIEW_LENGTH)}
			</dd>
		</div>
	);
}

/**
 * JSON diff（構造比較）。
 * useToolSettings で保存するのは比較方法の設定値だけで、入力したJSONは保存しない。
 */
export default function JsonDiff() {
	// --- WebMCP Tool Registration ---
	useEffect(() => {
		return provideToolsFromFactory(WEBMCP_TOOLS);
	}, []);

	const id = useId();
	const { trackRunDebounced } = useToolAnalytics('json-diff');
	const [settings, updateSettings] = useToolSettings<JsonDiffSettings>(
		'json-diff',
		DEFAULT_JSON_DIFF_SETTINGS,
		sanitizeJsonDiffSettings,
	);
	const [before, setBefore] = useState('');
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const [after, setAfter] = useState('');

	const result = useMemo(
		() => compareJsonTexts(before, after, settings),
		[before, after, settings],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: 設定の変更でも比較結果が変わるため、再計測のトリガーとして依存に含める
	useEffect(() => {
		if (before.trim() && after.trim()) {
			trackRunDebounced();
		}
	}, [before, after, settings, trackRunDebounced]);

	const beforeId = `${id}-before`;
	const afterId = `${id}-after`;
	const beforeError =
		result.status === 'error' && before.trim() ? result.beforeError : undefined;
	const afterError =
		result.status === 'error' && after.trim() ? result.afterError : undefined;
	const waitingForOther =
		result.status === 'error' && (!before.trim() || !after.trim());
	const hasInput = before !== '' || after !== '';

	const copyText =
		result.status === 'ok' ? formatDiffAsText(result.entries) : '';
	const visibleEntries =
		result.status === 'ok' ? result.entries.slice(0, MAX_VISIBLE_ENTRIES) : [];

	return (
		<div className="space-y-6">
			<div className="flex flex-wrap items-center gap-2">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={() => {
						setBefore(SAMPLE_BEFORE);
						setAfter(SAMPLE_AFTER);
					}}
				>
					<FileJson className="h-4 w-4 mr-1" />
					サンプルを入れる
				</Button>
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={!hasInput}
					onClick={() => {
						setBefore(after);
						setAfter(before);
					}}
				>
					<ArrowLeftRight className="h-4 w-4 mr-1" />
					左右を入れ替え
				</Button>
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={!hasInput}
					onClick={() => {
						setBefore('');
						setAfter('');
						// 押すとボタンが無効になりフォーカスが失われるため、入力欄へ移す（#1074）
						inputRef.current?.focus();
					}}
				>
					<Trash2 className="h-4 w-4 mr-1" />
					クリア
				</Button>
			</div>

			<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
				<div className="min-w-0">
					<Label htmlFor={beforeId} className="text-sm font-medium mb-2 block">
						変更前のJSON
					</Label>
					<Textarea
						ref={inputRef}
						id={beforeId}
						value={before}
						onChange={(e) => setBefore(e.target.value)}
						placeholder='{"name": "山田", "age": 30}'
						spellCheck={false}
						aria-invalid={beforeError ? true : undefined}
						aria-describedby={beforeError ? `${beforeId}-error` : undefined}
						className="h-64 max-h-[70vh] font-mono-tool rounded-xl focus:ring-2 focus:ring-primary"
					/>
					{beforeError && (
						<p
							id={`${beforeId}-error`}
							role="alert"
							className="mt-2 text-sm text-destructive"
						>
							変更前: {beforeError}
						</p>
					)}
				</div>
				<div className="min-w-0">
					<Label htmlFor={afterId} className="text-sm font-medium mb-2 block">
						変更後のJSON
					</Label>
					<Textarea
						id={afterId}
						value={after}
						onChange={(e) => setAfter(e.target.value)}
						placeholder='{"name": "山田", "age": 31}'
						spellCheck={false}
						aria-invalid={afterError ? true : undefined}
						aria-describedby={afterError ? `${afterId}-error` : undefined}
						className="h-64 max-h-[70vh] font-mono-tool rounded-xl focus:ring-2 focus:ring-primary"
					/>
					{afterError && (
						<p
							id={`${afterId}-error`}
							role="alert"
							className="mt-2 text-sm text-destructive"
						>
							変更後: {afterError}
						</p>
					)}
				</div>
			</div>

			<div className="flex items-center gap-2">
				<Checkbox
					id={`${id}-ignore-order`}
					checked={settings.ignoreArrayOrder}
					onCheckedChange={(checked) =>
						updateSettings({ ignoreArrayOrder: checked === true })
					}
				/>
				<Label
					htmlFor={`${id}-ignore-order`}
					className="text-sm cursor-pointer"
				>
					配列の並び順の違いを無視する
				</Label>
			</div>

			<section aria-labelledby={`${id}-result-heading`} className="space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 id={`${id}-result-heading`} className="text-base font-semibold">
						比較結果
					</h2>
					<CopyButton
						text={copyText}
						label="差分をコピー"
						disabled={!copyText}
					/>
				</div>

				<div aria-live="polite" data-testid="json-diff-status">
					{result.status === 'empty' && (
						<p className="text-sm text-muted-foreground">
							2つのJSONを入力すると、ここに差分が表示されます。
						</p>
					)}
					{waitingForOther && (
						<p className="text-sm text-muted-foreground">
							もう一方のJSONも入力してください。
						</p>
					)}
					{result.status === 'error' && !waitingForOther && (
						<p className="text-sm text-muted-foreground">
							JSONの構文エラーを直すと、差分が表示されます。
						</p>
					)}
					{result.status === 'ok' && result.entries.length === 0 && (
						<p className="text-sm font-medium">
							差分はありません。2つのJSONは同じ内容です
							{settings.ignoreArrayOrder
								? '（キーと配列の並び順の違いは無視しています）。'
								: '（キーの並び順の違いは無視しています）。'}
						</p>
					)}
					{result.status === 'ok' && result.entries.length > 0 && (
						<div className="flex flex-wrap items-center gap-2 text-sm">
							<span className="font-medium">
								{result.entries.length.toLocaleString('ja-JP')}件の差分
								{result.truncated ? '（上限に達したため以降は省略）' : ''}
							</span>
							<Badge variant="outline">追加 {result.counts.added}</Badge>
							<Badge variant="outline">削除 {result.counts.removed}</Badge>
							<Badge variant="outline">変更 {result.counts.changed}</Badge>
						</div>
					)}
				</div>

				{visibleEntries.length > 0 && (
					<ul className="space-y-2" data-testid="json-diff-list">
						{visibleEntries.map((entry) => (
							<li
								key={`${entry.kind}:${entry.path}`}
								data-kind={entry.kind}
								className={`min-w-0 rounded-lg border border-border border-l-4 p-3 ${KIND_BORDER[entry.kind]}`}
							>
								<div className="mb-1 flex flex-wrap items-center gap-2">
									<Badge variant="outline">
										<span aria-hidden="true">{KIND_SIGN[entry.kind]}</span>
										{DIFF_KIND_LABELS[entry.kind]}
									</Badge>
									<code className="font-mono-tool text-sm break-all">
										{entry.path}
									</code>
								</div>
								<dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
									<DiffValue label="変更前" entry={entry} />
									<DiffValue label="変更後" entry={entry} />
								</dl>
							</li>
						))}
					</ul>
				)}
				{result.status === 'ok' &&
					result.entries.length > MAX_VISIBLE_ENTRIES && (
						<p className="text-sm text-muted-foreground">
							画面には先頭の{MAX_VISIBLE_ENTRIES}
							件を表示しています。「差分をコピー」にはすべての差分が含まれます。
						</p>
					)}
			</section>
		</div>
	);
}
