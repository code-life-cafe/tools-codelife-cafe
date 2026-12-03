import { ChevronDown, Table2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from '@/components/ui/collapsible';
import type { MappingGroup } from '@/lib/cipher';

interface MappingTableProps {
	/** 表の内容を一文で説明する（例: シフト3でエンコードするときの対応） */
	caption: string;
	groups: MappingGroup[];
}

/**
 * 対応表（どの文字がどの文字・数字になるか）。
 * 46文字でも横スクロールにならないよう、表ではなく折り返す一覧で並べる。
 */
export function MappingTable({ caption, groups }: MappingTableProps) {
	const [isOpen, setIsOpen] = useState(true);

	return (
		<Collapsible
			open={isOpen}
			onOpenChange={setIsOpen}
			className="w-full rounded-md border bg-card p-4 shadow-sm"
			data-testid="cipher-mapping"
		>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex items-center gap-2">
					<Table2 className="h-5 w-5 text-primary" aria-hidden="true" />
					<h3 className="font-medium">対応表</h3>
				</div>
				<CollapsibleTrigger asChild>
					<Button variant="outline" size="sm">
						{isOpen ? '対応表を閉じる' : '対応表を開く'}
						<ChevronDown
							className={`h-4 w-4 transition-transform duration-200 ${
								isOpen ? 'rotate-180' : ''
							}`}
							aria-hidden="true"
						/>
					</Button>
				</CollapsibleTrigger>
			</div>
			<CollapsibleContent className="mt-3 space-y-4">
				<p className="text-sm text-muted-foreground">{caption}</p>
				{groups.map((group) => (
					<div key={group.id} className="space-y-2">
						<p className="text-sm font-medium">{group.label}</p>
						<ul
							aria-label={group.label}
							data-testid={`cipher-mapping-${group.id}`}
							className="flex flex-wrap gap-1 font-mono text-sm"
						>
							{group.pairs.map((pair) => (
								<li
									key={pair.from}
									className="flex items-center gap-1 rounded-sm border bg-muted/40 px-2 py-1"
								>
									<span>{pair.from}</span>
									<span className="text-muted-foreground" aria-hidden="true">
										→
									</span>
									<span className="sr-only">は</span>
									<span className="font-semibold">{pair.to}</span>
								</li>
							))}
						</ul>
					</div>
				))}
			</CollapsibleContent>
		</Collapsible>
	);
}
