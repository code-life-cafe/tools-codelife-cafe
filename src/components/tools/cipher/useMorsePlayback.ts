import {
	type RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from 'react';
import {
	buildMorseTimeline,
	isMorseLit,
	MAX_MORSE_TONES,
	type MorseTimeline,
} from '@/lib/cipher';
import {
	MorseTorchError,
	type MorseTorchFailure,
	openMorseTorch,
} from './morse-torch';

/** 音の高さ（Hz）と音量。 */
const TONE_FREQUENCY = 600;
const TONE_VOLUME = 0.25;
/** 音の立ち上がり・立ち下がり（秒）。0にすると「プツッ」という雑音が出る。 */
const TONE_RAMP = 0.005;
/** 再生開始までの余白（秒）。 */
const START_DELAY = 0.05;
/** 点滅の前後の、光らない時間（秒）。全画面への切り替わりが点滅の1回に重ならないようにする。 */
const FLASH_LEAD = 1;
const FLASH_TAIL = 0.5;

const TORCH_FALLBACK_MESSAGES: Record<MorseTorchFailure, string> = {
	denied:
		'カメラの使用が許可されなかったため、ライトの代わりに画面の点滅で送ります。',
	'no-torch':
		'この端末ではライトを使えないため、代わりに画面の点滅で送ります。',
	failed:
		'カメラを開けなかったため、ライトの代わりに画面の点滅で送ります。別のアプリがカメラを使っていないか確かめてください。',
};

export type MorseOutput = 'sound' | 'screen' | 'light';

type AudioContextConstructor = typeof AudioContext;

function getAudioContextConstructor(): AudioContextConstructor | null {
	if (typeof window === 'undefined') return null;
	const w = window as typeof window & {
		webkitAudioContext?: AudioContextConstructor;
	};
	return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** 音の予定を組む。delay 秒後を再生の始まりとし、すでに過ぎた符号は鳴らさない。 */
function scheduleTones(
	context: AudioContext,
	timeline: MorseTimeline,
	delay: number,
	onEnded: () => void,
): OscillatorNode {
	const oscillator = context.createOscillator();
	const gain = context.createGain();
	oscillator.type = 'sine';
	oscillator.frequency.value = TONE_FREQUENCY;
	const origin = context.currentTime + delay;
	gain.gain.setValueAtTime(0, context.currentTime);
	for (const tone of timeline.tones) {
		if (delay + tone.start < 0) continue;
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
		oscillator.disconnect();
		gain.disconnect();
		onEnded();
	};
	oscillator.start(context.currentTime);
	oscillator.stop(origin + timeline.duration + START_DELAY);
	return oscillator;
}

interface PlayOptions {
	code: string;
	wpm: number;
	/** 光で送るときに、音も鳴らすか */
	withSound?: boolean;
	/** 画面に添えて伝えること */
	notice?: string;
}

/**
 * モールス符号を音・画面・ライトで再生する。同時に再生するのは常に1つだけ。
 * AudioContext とカメラは、再生を始めるときに初めて使う。
 */
export function useMorsePlayback(screenRef: RefObject<HTMLElement | null>) {
	const [active, setActive] = useState<MorseOutput | null>(null);
	/** ライトの準備（カメラの許可待ち）の間か */
	const [preparing, setPreparing] = useState(false);
	const [message, setMessage] = useState('');
	const contextRef = useRef<AudioContext | null>(null);
	const oscillatorRef = useRef<OscillatorNode | null>(null);
	// 再生1回ごとの中止の合図。開始の待ち（音の resume、カメラの許可）の間に止められた・
	// 押し直された再生を捨て、点滅・カメラ・画面の消灯防止もこの合図で片付ける。
	const sessionRef = useRef<AbortController | null>(null);

	const stop = useCallback(() => {
		sessionRef.current?.abort();
		sessionRef.current = null;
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
		setActive(null);
		setPreparing(false);
	}, []);

	const reset = useCallback(() => {
		stop();
		setMessage('');
	}, [stop]);

	// 画面から外れるときに再生を止め、AudioContext を閉じる
	useEffect(
		() => () => {
			stop();
			void contextRef.current?.close().catch(() => undefined);
			contextRef.current = null;
		},
		[stop],
	);

	const begin = (): AbortSignal => {
		stop();
		const session = new AbortController();
		sessionRef.current = session;
		return session.signal;
	};

	/** 使える状態の AudioContext を返す。ブラウザが音に対応していなければ null。 */
	const readyAudio = async (): Promise<AudioContext | null> => {
		const AudioContextClass = getAudioContextConstructor();
		if (!AudioContextClass) return null;
		contextRef.current ??= new AudioContextClass();
		const context = contextRef.current;
		if (context.state === 'suspended') await context.resume();
		return context;
	};

	const playSound = async ({ code, wpm }: PlayOptions) => {
		if (!getAudioContextConstructor()) {
			setMessage('このブラウザでは音を再生できません。');
			return;
		}
		const timeline = buildMorseTimeline(code, wpm);
		if (timeline.tones.length === 0) return;
		const signal = begin();
		try {
			const context = await readyAudio();
			if (!context || signal.aborted) return;
			const oscillator = scheduleTones(context, timeline, START_DELAY, () => {
				if (oscillatorRef.current !== oscillator) return;
				oscillatorRef.current = null;
				setActive(null);
			});
			oscillatorRef.current = oscillator;
			setActive('sound');
			setMessage(truncationMessage(timeline));
		} catch (error) {
			console.error(error);
			if (signal.aborted) return;
			stop();
			setMessage('音を再生できませんでした。');
		}
	};

	const playFlash = async (
		output: 'screen' | 'light',
		options: PlayOptions,
	): Promise<void> => {
		const { code, wpm, withSound, notice = '' } = options;
		const timeline = buildMorseTimeline(code, wpm);
		if (timeline.tones.length === 0) return;
		const signal = begin();
		const notices = [notice, truncationMessage(timeline)];

		// 音の準備は、ボタンを押した操作の中で始める必要がある。遅れても点滅は待たせない。
		const audio = withSound ? readyAudio().catch(() => null) : null;
		if (withSound && !getAudioContextConstructor()) {
			notices.push('このブラウザでは音を鳴らせないため、光だけで送ります。');
		}

		let actual = output;
		let setTorch: ((lit: boolean) => void) | null = null;
		if (output === 'light') {
			setActive('light');
			setPreparing(true);
			setMessage('');
			try {
				setTorch = await openMorseTorch(signal, (worked) => {
					if (!worked) {
						// torch があると答えながら点けられない端末。ライトがない場合と同じに扱う
						void playFlash('screen', {
							...options,
							notice: TORCH_FALLBACK_MESSAGES['no-torch'],
						});
						return;
					}
					stop();
					setMessage('ライトを使えなくなったため、止めました。');
				});
			} catch (error) {
				if (signal.aborted) return;
				const reason =
					error instanceof MorseTorchError ? error.reason : 'failed';
				notices.unshift(TORCH_FALLBACK_MESSAGES[reason]);
				actual = 'screen';
			}
			if (signal.aborted) return;
			setPreparing(false);
		}

		setActive(actual);
		setMessage(notices.filter(Boolean).join(' '));

		// 見えていない間は画面の書き換えが止まり、ライトが点いたままになりうるので、離れたら止める
		const stopWhenHidden = () => {
			if (!document.hidden) return;
			stop();
			setMessage('ページを離れたため、止めました。');
		};
		document.addEventListener('visibilitychange', stopWhenHidden, { signal });
		if (document.hidden) {
			stopWhenHidden();
			return;
		}
		keepScreenOn(signal);

		const origin = performance.now() + FLASH_LEAD * 1000;
		void audio
			?.then((context) => {
				const delay = (origin - performance.now()) / 1000;
				if (!context || signal.aborted || delay + timeline.duration <= 0)
					return;
				oscillatorRef.current = scheduleTones(context, timeline, delay, () => {
					oscillatorRef.current = null;
				});
			})
			.catch(console.error);

		let lit = false;
		const frame = () => {
			if (signal.aborted) return;
			const seconds = (performance.now() - origin) / 1000;
			if (seconds >= timeline.duration + FLASH_TAIL) {
				stop();
				return;
			}
			const next = isMorseLit(timeline, seconds);
			if (setTorch) {
				if (next !== lit) setTorch(next);
			} else if (screenRef.current) {
				screenRef.current.dataset.lit = String(next);
			}
			lit = next;
			requestAnimationFrame(frame);
		};
		requestAnimationFrame(frame);
	};

	return { active, preparing, message, playSound, playFlash, stop, reset };
}

function truncationMessage(timeline: MorseTimeline): string {
	return timeline.truncated
		? `長い符号のため、先頭の${MAX_MORSE_TONES.toLocaleString('ja-JP')}符号だけを再生します。`
		: '';
}

/** 送信の途中で画面が自動で消えないようにする。対応していない端末では何もしない。 */
function keepScreenOn(signal: AbortSignal) {
	void navigator.wakeLock
		?.request('screen')
		.then((lock) => {
			const release = () => void lock.release().catch(() => undefined);
			if (signal.aborted) release();
			else signal.addEventListener('abort', release, { once: true });
		})
		.catch(() => undefined);
}
