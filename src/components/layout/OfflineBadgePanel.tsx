import {
	AlertTriangle,
	CheckCircle2,
	Lightbulb,
	MonitorDown,
	RefreshCw,
	Smartphone,
	TabletSmartphone,
} from 'lucide-react';
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from '@/components/ui/popover';
import type { OfflineBadgePanelProps } from './offline-badge-types';

/** 一括ダウンロードだけでは使えない機能の案内（#1146） */
function AiModelNote() {
	return (
		<p className="text-xs text-muted-foreground leading-relaxed">
			背景削除・文字起こし・画像の文字認識は、AIのモデルやデータが大きいため、一括ダウンロードに含みません。オンラインで一度使うと、そのとき使ったモデルが保存され、オフラインでも使えます。画像アップスケールの「最高品質」は、オフラインでは使えません。
		</p>
	);
}

/**
 * ヘッダーのオフライン表示の説明パネル。
 * Radix Popover を含むため、OfflineBadge から初回に開く操作で遅延読み込みする。
 */
export default function OfflineBadgePanel({
	trigger,
	defaultOpen,
	state,
	progress,
	cacheInfo,
	updating,
	startPrecache,
}: OfflineBadgePanelProps) {
	// 保存に使う大きさ（圧縮前）。Service Worker が答えるまでは出さない
	const sizeLabel =
		cacheInfo.totalBytes > 0
			? `約${Math.round(cacheInfo.totalBytes / (1024 * 1024))}MB`
			: null;
	return (
		<Popover defaultOpen={defaultOpen}>
			<PopoverTrigger asChild>{trigger}</PopoverTrigger>
			{/* 背の低い画面では、はみ出した分をパネルの中でスクロールして読めるようにする */}
			<PopoverContent
				className="w-80 max-h-(--radix-popover-content-available-height) overflow-y-auto"
				align="end"
			>
				<div className="space-y-3">
					{state === 'ready' ? (
						<>
							<h4 className="font-semibold text-sm flex items-center gap-1.5 text-safety">
								<CheckCircle2 className="h-4 w-4 text-safety" />
								オフラインの準備が完了しました
							</h4>
							<p className="text-sm text-muted-foreground leading-relaxed">
								ツールと画面（計{cacheInfo.totalCount}
								ファイル）がブラウザにキャッシュされました。これでインターネットに接続していなくてもツールをご利用いただけます。
							</p>
							<AiModelNote />
							<p className="text-xs text-muted-foreground leading-relaxed">
								サイトが更新されたときは、次にオンラインで開いたときに、変わったファイルだけを自動でダウンロードします。
							</p>
						</>
					) : state === 'downloading' ? (
						<>
							<h4 className="font-semibold text-sm flex items-center gap-1.5 text-primary">
								<RefreshCw className="h-4 w-4 animate-spin text-primary" />
								{updating
									? 'オフライン保存を更新中...'
									: 'オフラインアセットをダウンロード中...'}
							</h4>
							<p className="text-sm text-muted-foreground leading-relaxed">
								{updating
									? 'サイトが更新されたため、変わったファイルだけをダウンロードしています。このまましばらくお待ちください。'
									: 'ツールをオフラインで利用できるようにアセットをダウンロードしています。このまましばらくお待ちください。'}
							</p>
							<div className="space-y-1.5">
								<div className="w-full bg-secondary h-2 rounded-full overflow-hidden">
									<div
										className="bg-primary h-full transition-all duration-300 ease-out"
										style={{ width: `${progress.percentage}%` }}
									/>
								</div>
								<div className="flex justify-between text-xs text-muted-foreground">
									<span>{progress.percentage}% 完了</span>
									<span>
										{progress.loaded} / {progress.total} ファイル
									</span>
								</div>
							</div>
						</>
					) : state === 'stale' ? (
						<>
							<h4 className="font-semibold text-sm flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
								<AlertTriangle className="h-4 w-4" aria-hidden="true" />
								オフライン保存の更新が必要です
							</h4>
							<p className="text-sm text-muted-foreground leading-relaxed">
								サイトの更新や通信の中断で、保存が不完全になっています（
								{cacheInfo.cachedCount} / {cacheInfo.totalCount}
								ファイルを保存済み）。このままでは、オフラインで開けないツールがあります。足りないファイルだけをダウンロードします。
							</p>
							<button
								type="button"
								onClick={startPrecache}
								className="w-full inline-flex items-center justify-center rounded-md text-sm font-medium bg-primary text-primary-foreground shadow hover:bg-primary/90 h-9 px-4 py-2 cursor-pointer font-sans"
							>
								足りないファイルをダウンロード
							</button>
						</>
					) : state === 'error' ? (
						<>
							<h4 className="font-semibold text-sm flex items-center gap-1.5 text-destructive">
								<AlertTriangle className="h-4 w-4 text-destructive" />
								有効化に失敗しました
							</h4>
							<p className="text-sm text-muted-foreground leading-relaxed">
								データの保存中にエラーが発生しました。ネットワーク接続を確認し、ページを再読み込みしてから再度お試しください。
							</p>
							<button
								type="button"
								onClick={startPrecache}
								className="w-full inline-flex items-center justify-center rounded-md text-sm font-medium bg-primary text-primary-foreground shadow hover:bg-primary/90 h-9 px-4 py-2 cursor-pointer font-sans"
							>
								もう一度試す
							</button>
						</>
					) : (
						<>
							<h4 className="flex items-center gap-1.5 font-semibold text-sm">
								<TabletSmartphone
									className="h-4 w-4 shrink-0"
									aria-hidden="true"
								/>
								オフラインでツールを使う
							</h4>
							<p className="text-sm text-muted-foreground leading-relaxed font-sans">
								ツールと画面（約{cacheInfo.totalCount || '---'}
								アセット{sizeLabel ? `、${sizeLabel}` : ''}
								）を一括ダウンロードし、インターネット接続がない状態でも利用できるようにします。
							</p>
							<p className="text-xs text-muted-foreground leading-relaxed">
								{sizeLabel
									? `端末に${sizeLabel}を保存します。モバイル回線では通信量にご注意ください。`
									: 'モバイル回線では通信量にご注意ください。'}
								サイトが更新されたときは、変わったファイルだけを自動でダウンロードします。
							</p>
							<AiModelNote />
							<button
								type="button"
								onClick={startPrecache}
								className="w-full inline-flex items-center justify-center rounded-md text-sm font-medium bg-primary text-primary-foreground shadow hover:bg-primary/90 min-h-9 px-4 py-2 cursor-pointer font-sans"
							>
								オフラインモードを有効化（一括ダウンロード）
							</button>
							<div className="border-t border-border/60 my-2 pt-2">
								<p className="flex items-center gap-1 text-xs text-muted-foreground mb-1.5">
									<Lightbulb
										className="h-3.5 w-3.5 shrink-0"
										aria-hidden="true"
									/>
									PWAとしてインストールすることもできます：
								</p>
								<div className="rounded-md bg-muted p-2.5 text-xs text-muted-foreground space-y-1">
									<p className="flex items-center gap-1.5">
										<Smartphone
											className="h-3.5 w-3.5 shrink-0"
											aria-hidden="true"
										/>
										<span>
											<strong>iOS/Safari:</strong> 共有 → ホーム画面に追加
										</span>
									</p>
									<p className="flex items-center gap-1.5">
										<Smartphone
											className="h-3.5 w-3.5 shrink-0"
											aria-hidden="true"
										/>
										<span>
											<strong>Android/Chrome:</strong> アプリをインストール
										</span>
									</p>
									<p className="flex items-center gap-1.5">
										<MonitorDown
											className="h-3.5 w-3.5 shrink-0"
											aria-hidden="true"
										/>
										<span>
											<strong>PC/Chrome:</strong> アドレスバー右の ＋ をクリック
										</span>
									</p>
								</div>
							</div>
						</>
					)}
				</div>
			</PopoverContent>
		</Popover>
	);
}
