import type * as React from 'react';
import { cn } from '@/lib/utils';

type ErrorMessageProps = {
	/** 読み上げるエラー本文 */
	children: React.ReactNode;
	/** 先頭のアイコン。装飾として読み上げ対象から外す */
	icon?: React.ReactNode;
	/** 閉じるボタンなど。読み上げ対象（role="alert"）の外に置く */
	action?: React.ReactNode;
	className?: string;
	messageClassName?: string;
};

/**
 * 操作のあとに出るエラー（ファイル検証・処理失敗）の表示。
 * 本文を role="alert" に入れて支援技術へ伝える。アイコンと action は alert の外に置き、
 * 「閉じる」などのボタン名がエラー文と一緒に読み上げられないようにする（#880 候補9）。
 * 入力中に更新され続ける検証エラーには使わない（打鍵ごとに読み上げられるため）。
 */
export function ErrorMessage({
	children,
	icon,
	action,
	className,
	messageClassName,
}: ErrorMessageProps) {
	return (
		<div
			className={cn(
				'flex items-center gap-2 rounded-xl border border-destructive/50 bg-destructive/5 p-3 text-sm text-destructive',
				className,
			)}
		>
			{icon && (
				<span aria-hidden="true" className="contents">
					{icon}
				</span>
			)}
			<p role="alert" className={cn('min-w-0', messageClassName)}>
				{children}
			</p>
			{action}
		</div>
	);
}
