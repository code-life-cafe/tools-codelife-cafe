import { Download, Trash2 } from 'lucide-react';
import {
	useDeferredValue,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import CopyButton from '@/components/common/CopyButton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { downloadBlob } from '@/lib/download';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import {
	type MaskChar,
	type MaskStrength,
	type MaskTarget,
	maskText,
} from '@/lib/tools/masking';
import { maskingMcpTool } from '@/lib/tools/masking.mcp';
import { provideToolsFromFactory } from '@/lib/webmcp';
import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';

const TARGET_TYPES: { id: MaskTarget; label: string }[] = [
	{ id: 'email', label: 'メールアドレス' },
	{ id: 'phone', label: '電話番号' },
	{ id: 'zipcode', label: '郵便番号' },
	{ id: 'card', label: 'カード番号' },
	{ id: 'mynumber', label: 'マイナンバー' },
	{ id: 'name', label: '氏名 (簡易)' },
];

export default function Masking() {
	useEffect(
		() => provideToolsFromFactory([generateWebMcpDescriptor(maskingMcpTool)]),
		[],
	);
	const { trackRunDebounced } = useToolAnalytics('masking');
	const [text, setText] = useState('');
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const [targets, setTargets] = useState<Set<MaskTarget>>(
		new Set(['email', 'phone', 'zipcode', 'card', 'mynumber']),
	);
	const [maskChar, setMaskChar] = useState<MaskChar>('*');
	const [strength, setStrength] = useState<MaskStrength>('partial');

	// 入力欄はすぐ反映し、マスクと色付けは手が空いたときに行う。長い文章でも1文字ごとに固まらない（#1085）
	const deferredText = useDeferredValue(text);
	const { maskedText, counts, ranges } = useMemo(() => {
		if (!deferredText)
			return {
				maskedText: '',
				counts: {
					email: 0,
					phone: 0,
					zipcode: 0,
					card: 0,
					mynumber: 0,
					name: 0,
				},
				ranges: [],
			};
		return maskText(deferredText, { targets, maskChar, strength });
	}, [deferredText, targets, maskChar, strength]);

	const totalMasked = Object.values(counts).reduce((a, b) => a + b, 0);

	useEffect(() => {
		if (text.trim() && maskedText) {
			trackRunDebounced();
		}
	}, [text, maskedText, trackRunDebounced]);

	const toggleTarget = (id: MaskTarget) => {
		setTargets((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const handleDownload = () => {
		if (!maskedText) return;
		const blob = new Blob([maskedText], { type: 'text/plain;charset=utf-8' });
		downloadBlob(blob, 'masked-text.txt');
	};

	const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
		const overlay = document.getElementById('mask-highlight-overlay');
		if (overlay) {
			overlay.scrollTop = e.currentTarget.scrollTop;
			overlay.scrollLeft = e.currentTarget.scrollLeft;
		}
	};

	const highlightNodes = useMemo(() => {
		if (!deferredText || ranges.length === 0)
			return <span>{deferredText}</span>;

		const nodes = [];
		let lastIndex = 0;
		// Sort ranges just in case
		const sorted = [...ranges].sort((a, b) => a.start - b.start);

		for (let i = 0; i < sorted.length; i++) {
			const range = sorted[i];
			if (range.start > lastIndex) {
				nodes.push(
					<span key={`t-${i}`}>
						{deferredText.slice(lastIndex, range.start)}
					</span>,
				);
			}
			nodes.push(
				<mark
					key={`m-${i}`}
					className="bg-primary/30 dark:bg-primary/50 text-transparent rounded-[2px]"
					title={range.type}
				>
					{deferredText.slice(range.start, range.end)}
				</mark>,
			);
			lastIndex = Math.max(lastIndex, range.end);
		}

		if (lastIndex < deferredText.length) {
			nodes.push(<span key="end">{deferredText.slice(lastIndex)}</span>);
		}

		return nodes;
	}, [deferredText, ranges]);

	// 色付けは入力より後に描くので、入力欄が先にスクロールしていることがある。
	// 重ね書きを描き直したら、位置を入力欄に合わせ直す（#1085）
	// biome-ignore lint/correctness/useExhaustiveDependencies: 重ね書きの中身が変わるたびに合わせ直す
	useLayoutEffect(() => {
		const overlay = document.getElementById('mask-highlight-overlay');
		const textarea = inputRef.current;
		if (!overlay || !textarea) return;
		overlay.scrollTop = textarea.scrollTop;
		overlay.scrollLeft = textarea.scrollLeft;
	}, [highlightNodes]);

	return (
		<div className="space-y-6">
			{/* Options */}
			<div className="bg-muted/30 p-4 rounded-xl border space-y-4">
				<div className="flex flex-wrap items-center gap-6">
					<div>
						<Label
							htmlFor="masking-mask-char"
							className="text-xs mb-1 block text-muted-foreground"
						>
							マスク文字
						</Label>
						<Select
							value={maskChar}
							onValueChange={(v) => setMaskChar(v as MaskChar)}
						>
							<SelectTrigger
								id="masking-mask-char"
								className="w-[100px] h-8 rounded-lg bg-background"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="*">*(アスタリスク)</SelectItem>
								<SelectItem value="●">●(黒丸)</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div>
						<Label
							htmlFor="masking-strength"
							className="text-xs mb-1 block text-muted-foreground"
						>
							強度
						</Label>
						<Select
							value={strength}
							onValueChange={(v) => setStrength(v as MaskStrength)}
						>
							<SelectTrigger
								id="masking-strength"
								className="w-[140px] h-8 rounded-lg bg-background"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="partial">部分マスク (一部残す)</SelectItem>
								<SelectItem value="full">完全マスク</SelectItem>
							</SelectContent>
						</Select>
					</div>
				</div>

				<div>
					<Label className="text-xs mb-2 block text-muted-foreground">
						自動検出対象
					</Label>
					<div className="flex flex-wrap gap-3">
						{TARGET_TYPES.map((t) => (
							<div key={t.id} className="flex items-center gap-1.5">
								<Checkbox
									id={`target-${t.id}`}
									checked={targets.has(t.id)}
									onCheckedChange={() => toggleTarget(t.id)}
								/>
								<Label
									htmlFor={`target-${t.id}`}
									className="text-sm cursor-pointer whitespace-nowrap"
								>
									{t.label}{' '}
									<Badge
										variant="secondary"
										className="ml-1 px-1 h-4 text-[10px]"
									>
										{counts[t.id]}
									</Badge>
								</Label>
							</div>
						))}
					</div>
				</div>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
				{/* Input */}
				<div>
					<div className="flex items-center justify-between mb-2">
						<Label
							htmlFor="masking-input-textarea"
							className="text-sm font-medium"
						>
							元のテキスト
						</Label>
						<Button
							variant="ghost"
							size="sm"
							onClick={() => {
								setText('');
								// 押すとボタンが無効になりフォーカスが失われるため、入力欄へ移す（#1074）
								inputRef.current?.focus();
							}}
							disabled={!text}
							className="h-8 text-muted-foreground"
						>
							<Trash2 className="h-4 w-4 mr-1" /> クリア
						</Button>
					</div>
					<div className="relative rounded-xl border border-input shadow-sm focus-within:ring-2 focus-within:ring-primary bg-background overflow-hidden flex">
						{/* 文字は入力欄が描く。ここは色付けの帯だけを描く（文字を透明にして、後回しの描画の間に二重に見えないようにする。#1085） */}
						<div
							id="mask-highlight-overlay"
							className="absolute inset-0 pointer-events-none p-3 text-sm leading-5 whitespace-pre-wrap break-words font-mono-tool overflow-hidden text-transparent"
							aria-hidden={true}
						>
							{highlightNodes}
							{/* 入力欄は末尾の改行のあとに空の行を描く。同じ高さになるように1行足す（#1089） */}
							{deferredText.endsWith('\n') && <br />}
						</div>
						<Textarea
							ref={inputRef}
							id="masking-input-textarea"
							value={text}
							onChange={(e) => setText(e.target.value)}
							onScroll={handleScroll}
							placeholder="山田太郎 (yamada@example.com) 090-1234-5678"
							resize="vertical"
							className="flex-1 h-[300px] min-h-[240px] max-h-[80dvh] bg-transparent text-foreground font-mono-tool text-sm leading-5 p-3 border-none ring-0 shadow-none focus-visible:ring-0 rounded-none relative z-10"
							spellCheck={false}
						/>
					</div>
				</div>

				{/* Output */}
				<div>
					<div className="flex items-center justify-between mb-2">
						<Label
							htmlFor="masking-output-textarea"
							className="text-sm font-medium flex items-center gap-2"
						>
							マスキング後
							{totalMasked > 0 && (
								<span className="text-xs text-green-600 font-normal">
									({totalMasked}箇所マスク済)
								</span>
							)}
						</Label>
						<div className="flex items-center gap-2">
							{maskedText && (
								<Button
									variant="outline"
									size="sm"
									onClick={handleDownload}
									className="h-8"
								>
									<Download className="h-4 w-4 mr-1" /> 保存
								</Button>
							)}
							<CopyButton text={maskedText} />
						</div>
					</div>
					<Textarea
						id="masking-output-textarea"
						value={maskedText}
						readOnly
						resize="vertical"
						className={`min-h-[240px] max-h-[80dvh] font-mono-tool text-sm leading-5 rounded-xl bg-card border shadow-sm ${
							maskedText ? 'shimmer' : ''
						}`}
						spellCheck={false}
					/>
				</div>
			</div>
		</div>
	);
}
