import { AlertTriangle, Download, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ClampedNumberInput } from '@/components/common/ClampedNumberInput';
import CopyButton from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { downloadBlob } from '@/lib/download';
import { useToolAnalytics } from '@/lib/hooks/useToolAnalytics';
import {
	type DummyPhone,
	formatPhonesAsCsv,
	formatPhonesAsText,
	generateDummyPhones,
	PHONE_COUNT_MAX,
	PHONE_COUNT_MIN,
	PHONE_TYPE_LABELS,
	PHONE_TYPES,
	type PhoneType,
	phoneText,
	validatePhoneOptions,
} from '@/lib/tools/dummy-phone';

const PREVIEW_LIMIT = 100;

/**
 * ダミー電話番号だけを作る画面（/dummy-data/phone/、#943）。
 * 設定は保存しない（本体 /dummy-data/ の「前回設定」とも共有しない）。
 */
export default function DummyPhoneGenerator() {
	const { trackRunDebounced, markRunInteraction, canTrackAutoRun } =
		useToolAnalytics('dummy-data', { requireInteractionForAutoRun: true });
	const [types, setTypes] = useState<Set<PhoneType>>(
		new Set<PhoneType>(['mobile', 'fixed', 'ip']),
	);
	const [count, setCount] = useState(10);
	// ハイフンは表示だけを切り替える（番号は作り直さない）
	const [hyphen, setHyphen] = useState(true);
	const [refreshKey, setRefreshKey] = useState(0);
	// 乱数はハイドレーション後に作る（サーバーとクライアントで値がずれないように）
	const [phones, setPhones] = useState<DummyPhone[] | null>(null);

	const selectedTypes = useMemo(
		() => PHONE_TYPES.filter((t) => types.has(t)),
		[types],
	);
	const validationError = validatePhoneOptions(count, selectedTypes);

	useEffect(() => {
		void refreshKey;
		if (validationError) {
			setPhones(null);
			return;
		}
		setPhones(generateDummyPhones({ count, types: selectedTypes }));
		if (canTrackAutoRun()) trackRunDebounced();
	}, [
		count,
		selectedTypes,
		refreshKey,
		validationError,
		canTrackAutoRun,
		trackRunDebounced,
	]);

	const text = phones ? formatPhonesAsText(phones, hyphen) : '';
	const ready = phones !== null && !validationError;

	const toggleType = (type: PhoneType, checked: boolean) => {
		setTypes((prev) => {
			const next = new Set(prev);
			if (checked) next.add(type);
			else next.delete(type);
			return next;
		});
	};

	const download = (kind: 'txt' | 'csv') => {
		if (!phones) return;
		const body =
			kind === 'csv'
				? formatPhonesAsCsv(phones, hyphen)
				: formatPhonesAsText(phones, hyphen);
		downloadBlob(
			new Blob([body], { type: 'text/plain;charset=utf-8' }),
			`dummy-phone.${kind}`,
		);
	};

	return (
		<div
			className="space-y-6"
			onPointerDownCapture={markRunInteraction}
			onKeyDownCapture={markRunInteraction}
			onInputCapture={markRunInteraction}
		>
			<div className="grid gap-4 sm:grid-cols-2">
				<fieldset className="space-y-2">
					<legend className="mb-2 text-sm font-semibold">電話番号の種類</legend>
					{PHONE_TYPES.map((type) => (
						<div key={type} className="flex items-center gap-2">
							<Checkbox
								id={`phone-type-${type}`}
								checked={types.has(type)}
								onCheckedChange={(v) => toggleType(type, v === true)}
							/>
							<Label htmlFor={`phone-type-${type}`} className="text-sm">
								{PHONE_TYPE_LABELS[type]}
							</Label>
						</div>
					))}
				</fieldset>
				<div className="space-y-4">
					<div>
						<Label
							htmlFor="dummy-phone-count"
							className="mb-2 block text-sm font-semibold"
						>
							生成件数（{PHONE_COUNT_MIN}〜
							{PHONE_COUNT_MAX.toLocaleString('ja-JP')}）
						</Label>
						<ClampedNumberInput
							id="dummy-phone-count"
							value={count}
							min={PHONE_COUNT_MIN}
							max={PHONE_COUNT_MAX}
							onValueChange={setCount}
							className="max-w-[10rem] rounded-xl"
						/>
					</div>
					<div className="flex items-center gap-2">
						<Checkbox
							id="dummy-phone-hyphen"
							checked={hyphen}
							onCheckedChange={(v) => setHyphen(v === true)}
						/>
						<Label htmlFor="dummy-phone-hyphen" className="text-sm">
							ハイフンを入れる（090-1234-5678）
						</Label>
					</div>
				</div>
			</div>

			<div className="flex flex-wrap gap-2">
				<Button
					type="button"
					variant="secondary"
					onClick={() => setRefreshKey((k) => k + 1)}
					disabled={!!validationError}
				>
					<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
					再生成
				</Button>
				<CopyButton text={text} disabled={!ready} size="default" />
				<Button
					type="button"
					variant="outline"
					onClick={() => download('txt')}
					disabled={!ready}
				>
					<Download className="mr-2 h-4 w-4" aria-hidden="true" />
					テキストで保存
				</Button>
				<Button
					type="button"
					variant="outline"
					onClick={() => download('csv')}
					disabled={!ready}
				>
					<Download className="mr-2 h-4 w-4" aria-hidden="true" />
					CSVで保存
				</Button>
			</div>

			{validationError ? (
				<p
					role="alert"
					className="flex items-center gap-2 rounded-xl border border-destructive/50 bg-destructive/5 p-4 text-sm text-destructive"
				>
					<AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
					{validationError}
				</p>
			) : (
				<div>
					<p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
						{phones
							? `${phones.length.toLocaleString('ja-JP')}件を生成しました${phones.length > PREVIEW_LIMIT ? `（表示は先頭${PREVIEW_LIMIT}件。コピー・保存は全件）` : ''}`
							: '生成中...'}
					</p>
					<ul
						data-testid="dummy-phone-list"
						aria-label="生成した電話番号"
						className="grid gap-x-6 gap-y-1 rounded-xl border bg-card p-4 font-mono-tool text-sm sm:grid-cols-2 lg:grid-cols-3"
					>
						{phones?.slice(0, PREVIEW_LIMIT).map((p, i) => (
							<li
								// biome-ignore lint/suspicious/noArrayIndexKey: 生成ごとに作り直す一覧で、同じ番号が並ぶこともある
								key={i}
								className="flex min-w-0 items-baseline justify-between gap-2"
							>
								<span className="break-all">{phoneText(p, hyphen)}</span>
								<span className="shrink-0 text-xs text-muted-foreground">
									{PHONE_TYPE_LABELS[p.type]}
								</span>
							</li>
						))}
					</ul>
				</div>
			)}
		</div>
	);
}
