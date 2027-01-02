import {
	Flashlight,
	MonitorSmartphone,
	Square,
	TriangleAlert,
	Volume2,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
	hasMorseTones,
	MORSE_FLASH_SPEEDS,
	MORSE_SPEEDS,
	type MorseFlashSpeed,
	type MorseSpeed,
} from '@/lib/cipher';
import { MorseFlashScreen } from './MorseFlashScreen';
import { mayHaveTorch } from './morse-torch';
import { SegmentedToggle } from './SegmentedToggle';
import { useMorsePlayback } from './useMorsePlayback';

interface MorsePlayerProps {
	/** 再生する符号（「.」「-」、文字は空白、語は「/」で区切る） */
	code: string;
}

function wpmOf<T extends string>(
	speeds: ReadonlyArray<{ value: T; wpm: number }>,
	value: T,
): number {
	return (speeds.find((item) => item.value === value) ?? speeds[0]).wpm;
}

/** モールス符号を、音・画面の点滅・スマホのライトで再生する。 */
export function MorsePlayer({ code }: MorsePlayerProps) {
	const [speed, setSpeed] = useState<MorseSpeed>('normal');
	const [flashSpeed, setFlashSpeed] = useState<MorseFlashSpeed>('normal');
	const [withSound, setWithSound] = useState(true);
	const [lightOffered, setLightOffered] = useState(false);
	const screenRef = useRef<HTMLDivElement>(null);
	// 全画面を閉じたあとにフォーカスを戻すボタン（ライトから切り替わったときはライトのボタン）
	const pressedRef = useRef<HTMLButtonElement | null>(null);
	const soundId = useId();
	const headingId = useId();
	const { active, preparing, message, playSound, playFlash, stop, reset } =
		useMorsePlayback(screenRef);

	// サーバーで作った HTML と食い違わないよう、端末の判定は表示のあとに行う
	useEffect(() => setLightOffered(mayHaveTorch()), []);

	// 符号や速さが変わったら、古い内容の再生を止める
	// biome-ignore lint/correctness/useExhaustiveDependencies: 符号・設定の変化を再生停止のきっかけにする
	useEffect(() => {
		reset();
	}, [code, speed, flashSpeed, withSound, reset]);

	const flash = (output: 'screen' | 'light', button: HTMLButtonElement) => {
		pressedRef.current = button;
		void playFlash(output, {
			code,
			wpm: wpmOf(MORSE_FLASH_SPEEDS, flashSpeed),
			withSound,
		});
	};

	const playable = hasMorseTones(code);
	const status = preparing
		? 'カメラの使用を許可すると、ライトが点滅します。'
		: message ||
			(active === 'light'
				? 'ライトで送信中です。'
				: active
					? '再生中です。'
					: playable
						? ''
						: '符号（「.」と「-」）があると、音で再生できます。光でも送れます。');

	return (
		<div className="flex flex-col gap-4" data-testid="morse-player">
			<div className="flex flex-wrap items-center gap-3">
				<Button
					type="button"
					variant="outline"
					onClick={() =>
						active === 'sound'
							? stop()
							: void playSound({ code, wpm: wpmOf(MORSE_SPEEDS, speed) })
					}
					disabled={!playable && active !== 'sound'}
				>
					{active === 'sound' ? (
						<StopLabel />
					) : (
						<>
							<Volume2 className="mr-1 h-4 w-4" aria-hidden="true" />
							音で再生
						</>
					)}
				</Button>
				<SegmentedToggle
					label="再生の速さ"
					value={speed}
					options={MORSE_SPEEDS}
					onChange={setSpeed}
				/>
			</div>

			<section
				aria-labelledby={headingId}
				className="flex flex-col gap-3 rounded-md border p-4"
			>
				<h2 id={headingId} className="text-sm font-medium">
					光で送る（点滅）
				</h2>
				<p className="flex gap-2 text-sm text-muted-foreground">
					<TriangleAlert
						className="mt-0.5 h-4 w-4 shrink-0"
						aria-hidden="true"
					/>
					<span>
						点滅する光で、けいれんなどの発作を起こす人がいます。光に敏感な人は使わず、周りの人にも気をつけてください。ライトを人の目や、運転中の人に向けないでください。点滅は1秒に3回以下に抑えています。
					</span>
				</p>
				<div className="flex flex-wrap items-center gap-3">
					<Button
						type="button"
						variant="outline"
						onClick={(event) => flash('screen', event.currentTarget)}
						disabled={!playable}
					>
						<MonitorSmartphone className="mr-1 h-4 w-4" aria-hidden="true" />
						画面の点滅で送る
					</Button>
					{lightOffered && (
						<Button
							type="button"
							variant="outline"
							onClick={(event) =>
								active === 'light'
									? stop()
									: flash('light', event.currentTarget)
							}
							disabled={!playable && active !== 'light'}
						>
							{active === 'light' ? (
								<StopLabel />
							) : (
								<>
									<Flashlight className="mr-1 h-4 w-4" aria-hidden="true" />
									ライトで送る
								</>
							)}
						</Button>
					)}
					<SegmentedToggle
						label="点滅の速さ"
						value={flashSpeed}
						options={MORSE_FLASH_SPEEDS}
						onChange={setFlashSpeed}
					/>
				</div>
				<div className="flex items-center gap-2">
					<Checkbox
						id={soundId}
						checked={withSound}
						onCheckedChange={(checked) => setWithSound(checked === true)}
					/>
					<label htmlFor={soundId} className="text-sm">
						点滅に合わせて音も鳴らす
					</label>
				</div>
				<p className="text-sm text-muted-foreground">
					{lightOffered
						? 'ライトを点けるには、カメラの使用許可が必要です。カメラの映像は使わず、表示・保存・送信もしません。ライトを使えないときは画面の点滅に切り替えます。'
						: 'スマホのライトは、対応するスマホのブラウザでこのページを開くと使えます。'}
				</p>
			</section>

			<p role="status" className="min-h-5 text-sm text-muted-foreground">
				{status}
			</p>

			<MorseFlashScreen
				open={active === 'screen'}
				screenRef={screenRef}
				notice={message}
				onStop={stop}
				onClosed={() => pressedRef.current?.focus()}
			/>
		</div>
	);
}

function StopLabel() {
	return (
		<>
			<Square className="mr-1 h-4 w-4" aria-hidden="true" />
			停止
		</>
	);
}
