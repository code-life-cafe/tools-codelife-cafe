// スマホのライトを、背面カメラの torch で点ける。映像は読み取らない。

/** ライトを使えなかった理由 */
export type MorseTorchFailure = 'denied' | 'no-torch' | 'failed';

export class MorseTorchError extends Error {
	readonly reason: MorseTorchFailure;
	constructor(reason: MorseTorchFailure) {
		super(`torch: ${reason}`);
		this.name = 'MorseTorchError';
		this.reason = reason;
	}
}

/** カメラを開いてから、ライトの有無が分かるまで待つ長さ（ミリ秒）。 */
const CAPABILITY_TIMEOUT = 1500;
const CAPABILITY_INTERVAL = 100;

/**
 * ライトを使える見込みがあるか。PC にもカメラはあるため、指で操作する端末に限る。
 * 実際に使えるかどうかは、カメラを開くまで分からない。
 */
export function mayHaveTorch(): boolean {
	const devices = navigator.mediaDevices;
	if (!devices?.getUserMedia || !devices.getSupportedConstraints) return false;
	const supported = devices.getSupportedConstraints() as { torch?: boolean };
	return (
		supported.torch === true && window.matchMedia('(pointer: coarse)').matches
	);
}

function hasTorch(track: MediaStreamTrack): boolean {
	// 仕様は真偽値の配列、Chrome と Safari の実装は真偽値
	const { torch } = (track.getCapabilities?.() ?? {}) as {
		torch?: boolean | boolean[];
	};
	return Array.isArray(torch) ? torch.includes(true) : torch === true;
}

/** カメラを開いた直後は、機種によって torch がまだ出てこない。 */
async function waitForTorch(
	track: MediaStreamTrack,
	signal: AbortSignal,
): Promise<boolean> {
	for (let waited = 0; !signal.aborted; waited += CAPABILITY_INTERVAL) {
		if (hasTorch(track)) return true;
		if (waited >= CAPABILITY_TIMEOUT) return false;
		await new Promise((resolve) => setTimeout(resolve, CAPABILITY_INTERVAL));
	}
	return false;
}

/**
 * 背面カメラを開き、ライトを点ける・消す関数を返す。
 * signal を中止するとカメラを閉じ、ライトも消える（許可を待つ間の中止も含む）。
 * onLost は、ライトを使えなくなったときに1回だけ呼ぶ。worked は、それまでに一度でも点いたか。
 */
export async function openMorseTorch(
	signal: AbortSignal,
	onLost: (worked: boolean) => void,
): Promise<(lit: boolean) => void> {
	let stream: MediaStream;
	try {
		stream = await navigator.mediaDevices.getUserMedia({
			video: { facingMode: { ideal: 'environment' } },
			audio: false,
		});
	} catch (error) {
		const name = error instanceof DOMException ? error.name : '';
		if (name === 'NotAllowedError') throw new MorseTorchError('denied');
		if (name === 'NotFoundError') throw new MorseTorchError('no-torch');
		throw new MorseTorchError('failed');
	}

	const close = () => {
		for (const track of stream.getTracks()) track.stop();
	};
	if (signal.aborted) {
		close();
		throw new MorseTorchError('failed');
	}
	signal.addEventListener('abort', close, { once: true });

	const [track] = stream.getVideoTracks();
	if (!track || !(await waitForTorch(track, signal))) {
		close();
		throw new MorseTorchError('no-torch');
	}

	let lost = false;
	let worked = false;
	const lose = () => {
		if (lost || signal.aborted) return;
		lost = true;
		onLost(worked);
	};
	track.addEventListener('ended', lose);

	let wanted = false;
	let applied = false;
	let busy = false;
	// 切り替えは1つずつ行い、待つ間に変わったら最後の状態だけを反映する（命令をためない）
	return (lit) => {
		wanted = lit;
		if (busy) return;
		busy = true;
		void (async () => {
			try {
				while (wanted !== applied && !signal.aborted) {
					const next = wanted;
					await track.applyConstraints({
						advanced: [{ torch: next } as MediaTrackConstraintSet],
					});
					applied = next;
					worked ||= next;
				}
			} catch {
				lose();
			} finally {
				busy = false;
			}
		})();
	};
}
