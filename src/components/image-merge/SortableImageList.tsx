// SortableImageList — 投入画像のサムネイル一覧。ドラッグ並び替え（デスクトップ）と
// 上下移動ボタン（タッチ・キーボード対応）の両方で順序を変更できる。

import { ArrowDown, ArrowUp, GripVertical, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

export type MergeImageItem = {
	id: string;
	file: File;
	previewUrl: string;
	width: number;
	height: number;
};

/** 一覧の表示に必要な項目（画像→PDF など他ツールからも使う） */
export type SortableImageItem = Pick<
	MergeImageItem,
	'id' | 'file' | 'previewUrl'
>;

interface SortableImageListProps {
	items: SortableImageItem[];
	disabled?: boolean;
	/** 一覧の aria-label（既定: 結合する画像の一覧） */
	label?: string;
	onReorder: (from: number, to: number) => void;
	onRemove: (id: string) => void;
}

export function SortableImageList({
	items,
	disabled = false,
	label = '結合する画像の一覧（順序を変更できます）',
	onReorder,
	onRemove,
}: SortableImageListProps) {
	const [dragIndex, setDragIndex] = useState<number | null>(null);
	const [overIndex, setOverIndex] = useState<number | null>(null);

	// ボタン操作の後、押したボタンが消える・無効になるとフォーカスがbodyへ落ちる（#813）。
	// 次に描画した一覧で、操作の続きができるボタンへフォーカスを移す。
	// 一覧が空になったときのフォーカスは親（ImageMergePage）が受け持つ。
	const listRef = useRef<HTMLOListElement>(null);
	const pendingFocusRef = useRef<
		| { kind: 'move'; id: string; dir: 'up' | 'down' }
		| { kind: 'remove'; index: number }
		| null
	>(null);
	useEffect(() => {
		const pending = pendingFocusRef.current;
		if (!pending || items.length === 0) return;
		pendingFocusRef.current = null;
		let selector: string;
		if (pending.kind === 'remove') {
			// 同じ位置の次の画像、末尾を消したときは直前の画像の削除ボタン
			const target = items[Math.min(pending.index, items.length - 1)];
			selector = `[data-action="remove"][data-item-id="${CSS.escape(target.id)}"]`;
		} else {
			const index = items.findIndex((it) => it.id === pending.id);
			if (index === -1) return;
			const atEdge =
				pending.dir === 'up' ? index === 0 : index === items.length - 1;
			const dir = atEdge ? (pending.dir === 'up' ? 'down' : 'up') : pending.dir;
			selector = `[data-action="move-${dir}"][data-item-id="${CSS.escape(pending.id)}"]`;
		}
		listRef.current?.querySelector<HTMLButtonElement>(selector)?.focus();
	}, [items]);

	const handleDrop = (to: number) => {
		if (dragIndex !== null && dragIndex !== to) {
			onReorder(dragIndex, to);
		}
		setDragIndex(null);
		setOverIndex(null);
	};

	return (
		<ol
			ref={listRef}
			className="flex flex-wrap gap-3"
			aria-label={label}
			data-testid="merge-image-list"
		>
			{items.map((item, index) => (
				<li
					key={item.id}
					draggable={!disabled}
					onDragStart={() => setDragIndex(index)}
					onDragOver={(e) => {
						e.preventDefault();
						setOverIndex(index);
					}}
					onDrop={() => handleDrop(index)}
					onDragEnd={() => {
						setDragIndex(null);
						setOverIndex(null);
					}}
					className={[
						'relative flex w-28 flex-col rounded-lg border bg-card p-2 transition-colors',
						overIndex === index && dragIndex !== null
							? 'border-primary'
							: 'border-border',
						dragIndex === index ? 'opacity-50' : '',
						disabled ? '' : 'cursor-grab',
					]
						.filter(Boolean)
						.join(' ')}
					data-testid={`merge-image-item-${index}`}
				>
					<div className="flex items-center justify-between gap-1">
						<span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
							<GripVertical className="h-3 w-3" aria-hidden="true" />
							{index + 1}
						</span>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							className="h-5 w-5 shrink-0"
							disabled={disabled}
							onClick={() => {
								pendingFocusRef.current = { kind: 'remove', index };
								onRemove(item.id);
							}}
							aria-label={`${index + 1}枚目を削除`}
							data-action="remove"
							data-item-id={item.id}
						>
							<X className="h-3 w-3" />
						</Button>
					</div>

					<img
						src={item.previewUrl}
						alt={`${index + 1}枚目: ${item.file.name}`}
						className="mt-1 h-20 w-full rounded object-contain"
					/>
					<span
						className="mt-1 truncate text-[10px] text-muted-foreground"
						title={item.file.name}
					>
						{item.file.name}
					</span>

					<div className="mt-1 flex justify-center gap-1">
						<Button
							type="button"
							variant="outline"
							size="icon"
							className="h-6 w-6"
							disabled={disabled || index === 0}
							onClick={() => {
								pendingFocusRef.current = {
									kind: 'move',
									id: item.id,
									dir: 'up',
								};
								onReorder(index, index - 1);
							}}
							aria-label={`${index + 1}枚目を前へ移動`}
							data-action="move-up"
							data-item-id={item.id}
						>
							<ArrowUp className="h-3 w-3" />
						</Button>
						<Button
							type="button"
							variant="outline"
							size="icon"
							className="h-6 w-6"
							disabled={disabled || index === items.length - 1}
							onClick={() => {
								pendingFocusRef.current = {
									kind: 'move',
									id: item.id,
									dir: 'down',
								};
								onReorder(index, index + 1);
							}}
							aria-label={`${index + 1}枚目を後ろへ移動`}
							data-action="move-down"
							data-item-id={item.id}
						>
							<ArrowDown className="h-3 w-3" />
						</Button>
					</div>
				</li>
			))}
		</ol>
	);
}
