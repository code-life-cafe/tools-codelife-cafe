import { useEffect, useId, useMemo, useState } from 'react';
import CopyButton from '@/components/common/CopyButton';
import {
	type GuessModel,
	type GuessPart,
	guessLostCharacters,
	joinGuess,
	MAX_GUESS_GAPS,
	parseGuessModel,
} from '@/lib/tools/mojibake-guess';

type Gap = Extract<GuessPart, { kind: 'gap' }>;

/** 選び直しの欄の見出しに出す、欠けた箇所の前後の文字数。 */
const CONTEXT_LENGTH = 6;
/** 「�のまま」を選んだときの値。候補の番号（0以上）と重ならない。 */
const KEEP_LOST = -1;

let modelPromise: Promise<GuessModel> | undefined;

/** 推定用の表は大きいので、推定が要るときに初めて読み込む。失敗したら、次の機会に読み直す。 */
function loadModel(): Promise<GuessModel> {
	modelPromise ??= import('@/lib/tools/mojibake-guess-model.json')
		.then((module) => parseGuessModel(module.default))
		.catch((error: unknown) => {
			modelPromise = undefined;
			throw error;
		});
	return modelPromise;
}

/** 画面に出す1か所ぶん。前後の文字は、選び直しの欄の見出しに使う。 */
type GapView = { gap: Gap; before: string; after: string };

function listGaps(parts: readonly GuessPart[]): GapView[] {
	return parts.flatMap((part, index) => {
		if (part.kind !== 'gap') return [];
		const previous = parts[index - 1];
		const following = parts[index + 1];
		return [
			{
				gap: part,
				before:
					previous?.kind === 'text'
						? [...previous.text].slice(-CONTEXT_LENGTH).join('')
						: '',
				after:
					following?.kind === 'text'
						? [...following.text].slice(0, CONTEXT_LENGTH).join('')
						: '',
			},
		];
	});
}

/**
 * 「�」が残った候補の下に出す、欠けた文字の推定。
 * 推定した文字は印を付けて示し、箇所ごとに選び直せる。入力は送信も保存もしない。
 * 選び直しは、そのときの入力とあわせて持ち、別の入力には使わない。
 */
export default function LostCharacterGuess({ input }: { input: string }) {
	const id = useId();
	const [model, setModel] = useState<GuessModel | null>(null);
	const [failed, setFailed] = useState(false);
	const [selection, setSelection] = useState<{
		input: string;
		choices: Record<number, number>;
	}>({ input, choices: {} });
	const choices = selection.input === input ? selection.choices : {};
	const [open, setOpen] = useState(false);

	useEffect(() => {
		let active = true;
		loadModel().then(
			(loaded) => {
				if (active) setModel(loaded);
			},
			() => {
				if (active) setFailed(true);
			},
		);
		return () => {
			active = false;
		};
	}, []);

	const result = useMemo(
		() => (model ? guessLostCharacters(input, model) : null),
		[input, model],
	);
	const gaps = useMemo(
		() => (result?.status === 'guessed' ? listGaps(result.parts) : []),
		[result],
	);

	// 推定できる箇所がないとき（文字の途中で切れている、など）は、候補の下に出る理由だけで足りる。
	if (result?.status === 'none') return null;

	let status = '欠けた文字を推定しています。';
	if (failed) {
		status =
			'推定に使うデータを読み込めませんでした。通信の状態を確かめて、ページを開き直してください。';
	} else if (result?.status === 'too-many') {
		status = `欠けた箇所が${MAX_GUESS_GAPS}か所を超えるため、推定しません。文章を短く分けて貼り付けてください。`;
	} else if (result) {
		status = `欠けた${gaps.length}か所について、文字の推定を試しました。`;
	}
	// 候補の件数は呼び出し側が読み上げで知らせるので、二重にならないよう、ここでは aria-live を付けない。
	const header = (
		<>
			<h4 id={`${id}-heading`} className="text-sm font-semibold">
				欠けた文字の推定（参考）
			</h4>
			<p className="text-sm text-muted-foreground">{status}</p>
		</>
	);
	if (result?.status !== 'guessed') {
		return (
			<section
				aria-labelledby={`${id}-heading`}
				className="space-y-3 border-t border-border pt-3"
				data-testid="mojibake-guess"
			>
				{header}
			</section>
		);
	}

	const { parts } = result;
	const empty = gaps.filter(({ gap }) => gap.options.length === 0).length;
	const unsure = gaps.filter(
		({ gap }) => gap.options.length > 0 && !gap.confident,
	).length;
	let gapIndex = 0;
	let offset = 0;

	return (
		<section
			aria-labelledby={`${id}-heading`}
			className="space-y-3 border-t border-border pt-3"
			data-testid="mojibake-guess"
		>
			{header}
			<p className="text-sm text-muted-foreground">
				下線の文字は、残ったデータと前後の文字から推定したものです。元の文章と違うことがあるので、名前・数字・日付などは必ず確かめてください。
				{unsure > 0 &&
					`点線の${unsure}か所は、とくに確からしさが低い箇所です。`}
				{empty > 0 &&
					`「�」の${empty}か所は、手がかりが足りないか、欠けが続く箇所が多いため、推定できませんでした。`}
			</p>
			<CopyButton text={joinGuess(parts, choices)} label="推定した文をコピー" />
			<section
				aria-label="推定した文"
				// 長い文では縦にスクロールするので、キーボードでも動かせるようにする（#747 と同じ）。
				// biome-ignore lint/a11y/noNoninteractiveTabindex: スクロールする領域に、キーボードで入れるようにするため
				tabIndex={0}
				className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-muted/50 p-3 text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring"
				data-testid="mojibake-guess-text"
			>
				{parts.map((part) => {
					const key = offset;
					offset += part.kind === 'text' ? part.text.length : 1;
					if (part.kind === 'text') return <span key={key}>{part.text}</span>;
					const choice = choices[gapIndex++] ?? 0;
					if (part.options.length === 0) return <span key={key}>�</span>;
					return (
						<mark
							key={key}
							data-confident={part.confident}
							className={`rounded-sm bg-primary/10 text-foreground underline decoration-2 underline-offset-4 ${
								part.confident ? 'decoration-solid' : 'decoration-dotted'
							}`}
						>
							{part.options[choice] ?? '\ufffd'}
						</mark>
					);
				})}
			</section>
			<details
				className="text-sm"
				onToggle={(event) => setOpen(event.currentTarget.open)}
			>
				<summary className="cursor-pointer font-medium">
					ほかの文字を選ぶ（{gaps.length}か所）
				</summary>
				{open && (
					<ol className="mt-3 grid gap-3 sm:grid-cols-2">
						{gaps.map(({ gap, before, after }, index) => {
							const selectId = `${id}-gap-${index}`;
							return (
								<li
									// 箇所の並びは入力ごとに決まり、入れ替わらない。
									key={selectId}
									className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2"
								>
									<label htmlFor={selectId} className="min-w-0 break-all">
										<span className="text-muted-foreground">{index + 1}. </span>
										{before}
										<span aria-hidden="true">［　］</span>
										<span className="sr-only">、空欄、</span>
										{after}
									</label>
									<select
										id={selectId}
										value={
											gap.options.length > 0 ? (choices[index] ?? 0) : KEEP_LOST
										}
										onChange={(event) =>
											setSelection({
												input,
												choices: {
													...choices,
													[index]: Number(event.target.value),
												},
											})
										}
										className="h-9 shrink-0 rounded-md border border-input bg-background px-2"
									>
										{gap.options.map((option, optionIndex) => (
											<option key={option} value={optionIndex}>
												{option}
											</option>
										))}
										<option value={KEEP_LOST}>�のまま</option>
									</select>
								</li>
							);
						})}
					</ol>
				)}
			</details>
		</section>
	);
}
