import { Button } from '@/components/ui/button';
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog';
import type { UnrepresentableReport } from '@/lib/encoding/encode';

export type EncodingLossChoice = 'cancel' | 'utf8' | 'proceed';

interface EncodingLossDialogProps {
	/** null のときは閉じている */
	report: UnrepresentableReport | null;
	/** 保存しようとしている文字コードの表示名（例: Shift_JIS） */
	encodingLabel: string;
	onChoose: (choice: EncodingLossChoice) => void;
	/** 閉じたあとにフォーカスを戻す先 */
	onCloseAutoFocus?: (event: Event) => void;
}

/** 改行やタブなど、そのままでは見えない文字は名前で出す */
function visibleChar(char: string): string {
	return /^[\p{C}\p{Z}]$/u.test(char) ? '（見えない文字）' : `「${char}」`;
}

/**
 * 保存先の文字コードで表せない文字があるときに、保存の前に知らせる。
 * 知らせを見たうえで選んだときだけ、「?」に置き換えたファイルを保存する。
 */
export function EncodingLossDialog({
	report,
	encodingLabel,
	onChoose,
	onCloseAutoFocus,
}: EncodingLossDialogProps) {
	const rest = report ? report.kinds - report.samples.length : 0;
	return (
		<Dialog
			open={report !== null}
			onOpenChange={(open) => {
				if (!open) onChoose('cancel');
			}}
		>
			<DialogContent onCloseAutoFocus={onCloseAutoFocus}>
				<DialogHeader>
					<DialogTitle>
						{encodingLabel}で表せない文字が
						{report?.count.toLocaleString() ?? 0}個あります
					</DialogTitle>
					<DialogDescription>
						このまま{encodingLabel}
						で保存すると、次の文字が「?」に置き換わり、元に戻せません。BOM付きのUTF-8なら、すべての文字をそのまま保存でき、Excelでも開けます。
					</DialogDescription>
				</DialogHeader>
				{report && (
					<ul className="text-sm space-y-1 max-h-40 overflow-y-auto rounded-md border bg-muted/30 p-3">
						{report.samples.map((sample) => (
							<li key={sample.char} className="break-all">
								<span className="font-medium">{visibleChar(sample.char)}</span>
								<span className="text-muted-foreground">
									（{sample.codePoint}）{sample.line.toLocaleString()}行目
									{sample.count > 1 &&
										` ほか${(sample.count - 1).toLocaleString()}か所`}
								</span>
							</li>
						))}
						{rest > 0 && (
							<li className="text-muted-foreground">
								ほか{rest.toLocaleString()}種類
							</li>
						)}
					</ul>
				)}
				<DialogFooter className="gap-2">
					<Button variant="outline" onClick={() => onChoose('cancel')}>
						キャンセル
					</Button>
					<Button variant="outline" onClick={() => onChoose('proceed')}>
						「?」に置き換えて保存
					</Button>
					<Button onClick={() => onChoose('utf8')}>
						UTF-8（BOM付き）で保存
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
