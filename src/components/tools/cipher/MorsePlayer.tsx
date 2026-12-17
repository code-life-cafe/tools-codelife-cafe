import { Square, Volume2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
	buildMorseTimeline,
	hasMorseTones,
	MAX_MORSE_TONES,
	MORSE_SPEEDS,
	type MorseSpeed,
} from '@/lib/cipher';
import { SegmentedToggle } from './SegmentedToggle';

interface MorsePlayerProps {
	/** 再生する符号（「.」「-」、文字は空白、語は「/」で区切る） */
	code: string;
}

/** 音の高さ（Hz）と音量。 */
const TONE_FREQUENCY = 600;
const TONE_VOLUME = 0.25;
/** 音の立ち上がり・立ち下がり（秒）。0にすると「プツッ」という雑音が出る。 */
const TONE_RAMP = 0.005;
/** 再生開始までの余白（秒）。 */
const START_DELAY = 0.05;

type AudioContextConstructor = typeof AudioContext;

function getAudioContextConstructor(): AudioContextConstructor | null {
	if (typeof window === 'undefined') return null;
	const w = window as typeof window & {
		webkitAudioContext?: AudioContextConstructor;
	};
	return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/**
 * モールス符号を音（Web Audio）で再生する。
 * 音は「再生」ボタンを押したときだけ鳴らし、AudioContext もそのとき初めて作る。
 */
export function MorsePlayer({ code }: MorsePlayerProps) {
	const [speed, setSpeed] = useState<MorseSpeed>('normal');
	const [playing, setPlaying] = useState(false);
	const [message, setMessage] = useState('');
	const contextRef = useRef<AudioContext | null>(null);
	const oscillatorRef = useRef<OscillatorNode | null>(null);
	// 再生の世代。開始の待ち（resume）の間に止められた・押し直された再生を、音を出す前に捨てる。
	const generationRef = useRef(0);

	const stop = useCallback(() => {
		generationRef.current++;
		const oscillator = oscillatorRef.current;
		oscillatorRef.current = null;
		if (oscillator) {
			oscillator.onended = null;
			try {
				oscillator.stop();
			} catch {
				// すでに止まっている場合は何もしない
			}
			oscillator.disconnect();
		}
		setPlaying(false);
	}, []);

	// 符号や速さが変わったら、古い内容の再生を止める
	// biome-ignore lint/correctness/useExhaustiveDependencies: code・speed の変化を再生停止のきっかけにする
	useEffect(() => {
		stop();
		setMessage('');
	}, [code, speed, stop]);

	// 画面から外れるときに音を止め、AudioContext を閉じる
	useEffect(
		() => () => {
			stop();
			void contextRef.current?.close().catch(() => undefined);
			contextRef.current = null;
		},
		[stop],
	);

	const play = async () => {
		const AudioContextClass = getAudioContextConstructor();
		if (!AudioContextClass) {
			setMessage('このブラウザでは音を再生できません。');
			return;
		}
		const wpm = MORSE_SPEEDS.find((item) => item.value === speed)?.wpm ?? 15;
		const timeline = buildMorseTimeline(code, wpm);
		if (timeline.tones.length === 0) return;

		// 前の再生（開始待ちを含む）を止めてから始める。発振器は常に1つだけにする。
		stop();
		const generation = generationRef.current;
		try {
			contextRef.current ??= new AudioContextClass();
			const context = contextRef.current;
			if (context.state === 'suspended') await context.resume();
			// 待っている間に停止・押し直し・符号や速さの変更があれば、この再生は始めない。
			if (generation !== generationRef.current) return;

			const oscillator = context.createOscillator();
			const gain = context.createGain();
			oscillator.type = 'sine';
			oscillator.frequency.value = TONE_FREQUENCY;
			const origin = context.currentTime + START_DELAY;
			gain.gain.setValueAtTime(0, context.currentTime);
			for (const tone of timeline.tones) {
				const start = origin + tone.start;
				const end = start + tone.duration;
				const ramp = Math.min(TONE_RAMP, tone.duration / 4);
				gain.gain.setValueAtTime(0, start);
				gain.gain.linearRampToValueAtTime(TONE_VOLUME, start + ramp);
				gain.gain.setValueAtTime(TONE_VOLUME, end - ramp);
				gain.gain.linearRampToValueAtTime(0, end);
			}
			oscillator.connect(gain);
			gain.connect(context.destination);
			oscillator.onended = () => {
				if (oscillatorRef.current !== oscillator) return;
				oscillatorRef.current = null;
				oscillator.disconnect();
				gain.disconnect();
				setPlaying(false);
			};
			oscillatorRef.current = oscillator;
			oscillator.start(context.currentTime);
			oscillator.stop(origin + timeline.duration + START_DELAY);
			setPlaying(true);
			setMessage(
				timeline.truncated
					? `長い符号のため、先頭の${MAX_MORSE_TONES.toLocaleString('ja-JP')}符号だけを再生します。`
					: '',
			);
		} catch (error) {
			console.error(error);
			if (generation !== generationRef.current) return;
			stop();
			setMessage('音を再生できませんでした。');
		}
	};

	const playable = hasMorseTones(code);

	return (
		<div className="flex flex-col gap-2" data-testid="morse-player">
			<div className="flex flex-wrap items-center gap-3">
				<Button
					type="button"
					variant="outline"
					onClick={() => (playing ? stop() : void play())}
					disabled={!playable && !playing}
				>
					{playing ? (
						<>
							<Square className="mr-1 h-4 w-4" aria-hidden="true" />
							停止
						</>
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
			<p role="status" className="min-h-5 text-sm text-muted-foreground">
				{message ||
					(playing
						? '再生中です。'
						: playable
							? ''
							: '符号（「.」と「-」）があると、音で再生できます。')}
			</p>
		</div>
	);
}
