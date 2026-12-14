import { useId, useRef, useState } from 'react';
import { BusyButton } from '@/components/common/BusyButton';
import CopyButton from '@/components/common/CopyButton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import {
	BCRYPT_COSTS,
	BCRYPT_DEFAULT_COST,
	BCRYPT_MAX_PASSWORD_BYTES,
	BCRYPT_SLOW_COST,
	type BcryptImpl,
	exceedsBcryptPasswordLimit,
	generateBcryptHash,
	parseBcryptHash,
	verifyBcryptHash,
} from '@/lib/tools/bcrypt';

let bcryptPromise: Promise<BcryptImpl> | null = null;

/** bcryptjs は欄を使う時だけ読み込む。失敗したら次の操作で再試行する */
function loadBcrypt(): Promise<BcryptImpl> {
	bcryptPromise ??= import('bcryptjs').then(
		(m) => m.default as BcryptImpl,
		(error: unknown) => {
			bcryptPromise = null;
			throw error;
		},
	);
	return bcryptPromise;
}

function prefetchBcrypt() {
	loadBcrypt().catch(() => {});
}

const LOAD_ERROR =
	'bcryptの計算機能を読み込めませんでした。通信状態を確認して、もう一度お試しください。';

type VerifyResult = { match: boolean } | null;

/**
 * bcrypt ハッシュの生成・照合欄。
 * パスワードとハッシュは秘密情報になり得るため、保存（localStorage・URL）も計測もしない。
 */
export function BcryptPanel() {
	const id = useId();

	// 生成
	const [password, setPassword] = useState('');
	const [cost, setCost] = useState(BCRYPT_DEFAULT_COST);
	const [generated, setGenerated] = useState<string | null>(null);
	const [generating, setGenerating] = useState(false);
	const [generateProgress, setGenerateProgress] = useState(0);
	const [generateError, setGenerateError] = useState<string | null>(null);
	const generateRunRef = useRef(0);

	// 照合
	const [verifyPassword, setVerifyPassword] = useState('');
	const [hash, setHash] = useState('');
	const [verifyResult, setVerifyResult] = useState<VerifyResult>(null);
	const [verifying, setVerifying] = useState(false);
	const [verifyError, setVerifyError] = useState<string | null>(null);
	const verifyRunRef = useRef(0);

	const parsedHash = hash.trim() === '' ? null : parseBcryptHash(hash);
	const hashError = parsedHash && !parsedHash.ok ? parsedHash.error : null;

	const handleGenerate = async () => {
		const runId = ++generateRunRef.current;
		setGenerating(true);
		setGenerateProgress(0);
		setGenerateError(null);
		setGenerated(null);
		let impl: BcryptImpl;
		try {
			impl = await loadBcrypt();
		} catch {
			if (generateRunRef.current === runId) {
				setGenerating(false);
				setGenerateError(LOAD_ERROR);
			}
			return;
		}
		try {
			const result = await generateBcryptHash(impl, password, cost, (p) => {
				if (generateRunRef.current === runId) setGenerateProgress(p);
			});
			if (generateRunRef.current === runId) setGenerated(result);
		} catch {
			if (generateRunRef.current === runId)
				setGenerateError('bcryptハッシュを生成できませんでした。');
		} finally {
			if (generateRunRef.current === runId) setGenerating(false);
		}
	};

	const handleVerify = async () => {
		if (!parsedHash?.ok) return;
		const runId = ++verifyRunRef.current;
		setVerifying(true);
		setVerifyError(null);
		setVerifyResult(null);
		let impl: BcryptImpl;
		try {
			impl = await loadBcrypt();
		} catch {
			if (verifyRunRef.current === runId) {
				setVerifying(false);
				setVerifyError(LOAD_ERROR);
			}
			return;
		}
		try {
			const match = await verifyBcryptHash(impl, verifyPassword, hash);
			if (verifyRunRef.current === runId) setVerifyResult({ match });
		} catch {
			if (verifyRunRef.current === runId)
				setVerifyError('照合できませんでした。ハッシュを確認してください。');
		} finally {
			if (verifyRunRef.current === runId) setVerifying(false);
		}
	};

	// 入力が変わったら、表示中の結果は古いので消す（計算中のものは破棄する）
	const resetGenerated = () => {
		generateRunRef.current++;
		setGenerating(false);
		setGenerated(null);
		setGenerateError(null);
	};
	const resetVerify = () => {
		verifyRunRef.current++;
		setVerifying(false);
		setVerifyResult(null);
		setVerifyError(null);
	};

	const passwordId = `${id}-password`;
	const costId = `${id}-cost`;
	const verifyPasswordId = `${id}-verify-password`;
	const hashId = `${id}-hash`;
	const hashErrorId = `${id}-hash-error`;
	const lengthWarningId = `${id}-length-warning`;
	const passwordTooLong = exceedsBcryptPasswordLimit(password);
	const slowVerify =
		parsedHash?.ok === true && parsedHash.value.cost >= BCRYPT_SLOW_COST;

	return (
		<section
			className="rounded-lg border border-border p-4 space-y-6"
			aria-labelledby={`${id}-heading`}
			data-testid="bcrypt-panel"
		>
			<div className="space-y-1">
				<h2 id={`${id}-heading`} className="text-sm font-semibold">
					bcrypt ハッシュの生成・照合
				</h2>
				<p className="text-xs text-muted-foreground">
					パスワード保存用のbcryptハッシュを作成し、既存のハッシュとパスワードが一致するかを確かめます。パスワードとハッシュはブラウザ内だけで処理し、保存・送信しません。
				</p>
			</div>

			{/* 生成 */}
			<div className="space-y-3">
				<h3 className="text-sm font-medium">生成</h3>
				<div className="grid gap-4 sm:grid-cols-[1fr_auto]">
					<div className="space-y-2 min-w-0">
						<Label htmlFor={passwordId} className="text-sm">
							パスワード
						</Label>
						<Input
							id={passwordId}
							value={password}
							onChange={(e) => {
								setPassword(e.target.value);
								resetGenerated();
							}}
							onFocus={prefetchBcrypt}
							placeholder="ハッシュ化するパスワード"
							className="font-mono"
							autoComplete="off"
							spellCheck={false}
							aria-describedby={passwordTooLong ? lengthWarningId : undefined}
						/>
					</div>
					<div className="space-y-2">
						<Label htmlFor={costId} className="text-sm">
							コスト
						</Label>
						<Select
							value={String(cost)}
							onValueChange={(v) => {
								setCost(Number(v));
								resetGenerated();
							}}
						>
							<SelectTrigger id={costId} className="w-full sm:w-[140px]">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{BCRYPT_COSTS.map((c) => (
									<SelectItem key={c} value={String(c)}>
										{c}
										{c === BCRYPT_DEFAULT_COST ? '（標準）' : ''}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
				</div>
				{/* 警告の出現を読み上げるため、領域は常に置いておく */}
				<div aria-live="polite">
					{passwordTooLong && (
						<p
							id={lengthWarningId}
							className="text-xs text-amber-700 dark:text-amber-400"
							data-testid="bcrypt-length-warning"
						>
							bcryptは先頭{BCRYPT_MAX_PASSWORD_BYTES}
							バイトまでしか使いません。これより後ろの文字は結果に影響しません（日本語は1文字3バイト）。
						</p>
					)}
				</div>
				{cost >= BCRYPT_SLOW_COST && (
					<p className="text-xs text-muted-foreground">
						コストを1上げるごとに計算時間は約2倍になります。完了まで数秒以上かかることがあります。
					</p>
				)}
				<BusyButton
					type="button"
					onClick={handleGenerate}
					busy={generating}
					data-testid="bcrypt-generate"
				>
					{generating ? '生成中…' : '生成する'}
				</BusyButton>
				<output className="block min-h-5 text-sm" aria-live="polite">
					{generating && (
						<span className="text-muted-foreground">
							計算中…
							{/* 進捗の数値は頻繁に変わるため読み上げない */}
							<span aria-hidden="true">
								{Math.round(generateProgress * 100)}%
							</span>
						</span>
					)}
					{generateError && (
						<span className="text-destructive">{generateError}</span>
					)}
				</output>
				{generated && (
					<div
						className="rounded-lg border border-border p-3"
						data-testid="bcrypt-result"
					>
						<div className="flex items-center justify-between gap-2">
							<span className="text-xs font-semibold text-muted-foreground">
								bcryptハッシュ（コスト{cost}）
							</span>
							<CopyButton text={generated} size="sm" variant="ghost" />
						</div>
						<p className="mt-1 font-mono text-sm break-all">{generated}</p>
					</div>
				)}
			</div>

			{/* 照合 */}
			<div className="space-y-3">
				<h3 className="text-sm font-medium">照合</h3>
				<div className="space-y-2">
					<Label htmlFor={verifyPasswordId} className="text-sm">
						照合するパスワード
					</Label>
					<Input
						id={verifyPasswordId}
						value={verifyPassword}
						onChange={(e) => {
							setVerifyPassword(e.target.value);
							resetVerify();
						}}
						onFocus={prefetchBcrypt}
						placeholder="確かめるパスワード"
						className="font-mono"
						autoComplete="off"
						spellCheck={false}
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor={hashId} className="text-sm">
						bcryptハッシュ
					</Label>
					<Input
						id={hashId}
						value={hash}
						onChange={(e) => {
							setHash(e.target.value);
							resetVerify();
						}}
						onFocus={prefetchBcrypt}
						placeholder="$2b$10$..."
						className="font-mono"
						autoComplete="off"
						spellCheck={false}
						aria-invalid={hashError != null}
						aria-describedby={hashError ? hashErrorId : undefined}
					/>
				</div>
				{hashError && (
					<p
						id={hashErrorId}
						className="text-sm text-destructive"
						role="alert"
						data-testid="bcrypt-hash-error"
					>
						{hashError}
					</p>
				)}
				{slowVerify && (
					<p
						className="text-xs text-muted-foreground"
						data-testid="bcrypt-verify-slow"
					>
						このハッシュはコスト
						{parsedHash?.ok ? parsedHash.value.cost : ''}
						です。照合に時間がかかり、始めると途中で止められません（止めるにはページを再読み込みしてください）。
					</p>
				)}
				<BusyButton
					type="button"
					variant="outline"
					onClick={handleVerify}
					busy={verifying}
					disabled={!verifying && !parsedHash?.ok}
					data-testid="bcrypt-verify"
				>
					{verifying ? '照合中…' : '照合する'}
				</BusyButton>
				<output
					className="block min-h-5 text-sm"
					aria-live="polite"
					data-testid="bcrypt-verify-result"
				>
					{verifying && <span className="text-muted-foreground">計算中…</span>}
					{verifyError && (
						<span className="text-destructive">{verifyError}</span>
					)}
					{verifyResult?.match === true && (
						<span className="font-semibold text-green-700 dark:text-green-400">
							一致しました（パスワードはこのハッシュに対応しています）
						</span>
					)}
					{verifyResult?.match === false && (
						<span className="font-semibold text-red-700 dark:text-red-400">
							一致しません
						</span>
					)}
				</output>
			</div>
		</section>
	);
}
