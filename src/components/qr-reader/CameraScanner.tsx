import { AlertTriangle, ImageIcon, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
	countWorkerFailures,
	decodeFrame,
	evaluateCameraDetection,
	type ScanContinuityState,
	shouldGiveUpWorker,
	terminateWorkerUnlessReadingImage,
} from '@/lib/tools/qr-reader';
import { WORKER_FAILURE_MESSAGE } from '@/lib/worker-failure';

const DECODE_INTERVAL_MS = 200; // 150-250ms の範囲でスロットリング

type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

const CORNER_POSITION: Record<Corner, string> = {
	'top-left': 'top-0 left-0 border-t-4 border-l-4 rounded-tl-lg',
	'top-right': 'top-0 right-0 border-t-4 border-r-4 rounded-tr-lg',
	'bottom-left': 'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-lg',
	'bottom-right': 'bottom-0 right-0 border-b-4 border-r-4 rounded-br-lg',
};

interface CameraScannerProps {
	onDetected: (value: string) => void;
	onSwitchToImageMode: () => void;
}

type CameraStatus =
	'starting' | 'active' | 'denied' | 'unsupported' | 'error' | 'worker-failed';

export default function CameraScanner({
	onDetected,
	onSwitchToImageMode,
}: CameraScannerProps) {
	const [status, setStatus] = useState<CameraStatus>('starting');
	const videoRef = useRef<HTMLVideoElement>(null);
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const streamRef = useRef<MediaStream | null>(null);
	const rafRef = useRef<number | null>(null);
	const decodingRef = useRef(false); // Worker への同時リクエストを1件までに制限
	const cancelledRef = useRef(false); // getUserMedia 応答待ち中のアンマウント/停止を検知
	const sessionRef = useRef(0);
	const lastDecodeAtRef = useRef(0);
	const workerFailuresRef = useRef(0); // Worker の失敗が続いた回数
	const scanStateRef = useRef<ScanContinuityState>(null);
	const onDetectedRef = useRef(onDetected);
	onDetectedRef.current = onDetected;
	const [flash, setFlash] = useState(false);
	const flashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const [reducedMotion] = useState(
		() =>
			typeof window !== 'undefined' &&
			window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
	);

	// --- カメラ停止（トラック停止 + Worker 終了） ---
	const stopCamera = useCallback(() => {
		sessionRef.current++;
		scanStateRef.current = null;
		if (rafRef.current !== null) {
			cancelAnimationFrame(rafRef.current);
			rafRef.current = null;
		}
		if (flashTimeoutRef.current) {
			clearTimeout(flashTimeoutRef.current);
			flashTimeoutRef.current = null;
		}
		if (streamRef.current) {
			for (const track of streamRef.current.getTracks()) {
				track.stop();
			}
			streamRef.current = null;
		}
		terminateWorkerUnlessReadingImage();
		// Worker終了時に確実に応答が来るとは限らないため、次回起動時に
		// captureAndDecodeLoop が固まらないようここでも明示的に解除する
		decodingRef.current = false;
		// getUserMedia の応答待ち中に呼ばれた場合、後から解決するストリームを破棄する
		cancelledRef.current = true;
	}, []);

	const captureAndDecodeLoop = useCallback(() => {
		const loop = () => {
			rafRef.current = requestAnimationFrame(loop);

			const video = videoRef.current;
			if (!video || video.readyState < video.HAVE_CURRENT_DATA) return;

			const now = performance.now();
			if (now - lastDecodeAtRef.current < DECODE_INTERVAL_MS) return;
			if (decodingRef.current) return; // バックプレッシャー: 1件までに制限、フレームはキューしない

			lastDecodeAtRef.current = now;

			if (!canvasRef.current) {
				canvasRef.current = document.createElement('canvas');
			}
			const canvas = canvasRef.current;
			const width = video.videoWidth;
			const height = video.videoHeight;
			if (width === 0 || height === 0) return;

			canvas.width = width;
			canvas.height = height;
			const ctx = canvas.getContext('2d');
			if (!ctx) return;
			ctx.drawImage(video, 0, 0, width, height);

			let imageData: ImageData;
			try {
				imageData = ctx.getImageData(0, 0, width, height);
			} catch {
				return;
			}

			decodingRef.current = true;
			const session = sessionRef.current;
			decodeFrame(imageData)
				.then((symbols) => {
					if (session !== sessionRef.current) return;
					workerFailuresRef.current = countWorkerFailures(
						workerFailuresRef.current,
					);
					const value = symbols[0]?.text ?? null;
					const { isNewScan, nextState } = evaluateCameraDetection(
						scanStateRef.current,
						value,
						Date.now(),
					);
					scanStateRef.current = nextState;
					if (!isNewScan || value === null) return;
					setFlash(true);
					if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
					flashTimeoutRef.current = setTimeout(() => setFlash(false), 250);
					onDetectedRef.current(value);
				})
				.catch((error: unknown) => {
					if (session !== sessionRef.current) return;
					workerFailuresRef.current = countWorkerFailures(
						workerFailuresRef.current,
						error,
					);
					// 作り直しても失敗が続くなら、フレームごとに作り直さず理由を伝えて止める
					if (shouldGiveUpWorker(workerFailuresRef.current)) {
						stopCamera();
						setStatus('worker-failed');
						return;
					}
					// デコードエラーはフレーム単位で無視して継続
					scanStateRef.current = evaluateCameraDetection(
						scanStateRef.current,
						undefined,
						Date.now(),
					).nextState;
				})
				.finally(() => {
					if (session === sessionRef.current) decodingRef.current = false;
				});
		};
		rafRef.current = requestAnimationFrame(loop);
	}, [stopCamera]);

	const startCamera = useCallback(async () => {
		if (!navigator.mediaDevices?.getUserMedia) {
			setStatus('unsupported');
			return;
		}
		setStatus('starting');
		cancelledRef.current = false;
		const session = ++sessionRef.current;
		scanStateRef.current = null;
		workerFailuresRef.current = 0;
		try {
			const stream = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: { ideal: 'environment' } },
				audio: false,
			});
			// 許可待ちの間にアンマウント/モード切替/非表示でstopCameraが
			// 先に呼ばれている場合、このストリームをバックグラウンドで
			// 動かし続けないよう即座に破棄する
			if (cancelledRef.current || session !== sessionRef.current) {
				for (const track of stream.getTracks()) {
					track.stop();
				}
				return;
			}
			streamRef.current = stream;
			if (videoRef.current) {
				videoRef.current.srcObject = stream;
				await videoRef.current.play().catch(() => {
					// 一部ブラウザは play() を Promise 拒否するが再生自体は継続する
				});
			}
			if (cancelledRef.current || session !== sessionRef.current) {
				for (const track of stream.getTracks()) {
					track.stop();
				}
				if (streamRef.current === stream) streamRef.current = null;
				return;
			}
			setStatus('active');
			captureAndDecodeLoop();
		} catch (err) {
			if (session !== sessionRef.current) return;
			if (
				err instanceof DOMException &&
				(err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
			) {
				setStatus('denied');
			} else {
				setStatus('error');
			}
		}
	}, [captureAndDecodeLoop]);

	// --- マウント時に開始、アンマウント時にトラック停止 + Worker 終了 ---
	useEffect(() => {
		startCamera();
		return () => {
			stopCamera();
		};
		// startCamera / stopCamera は useCallback で生成され、マウント中は参照が変わらない。
		// 依存に含めてもマウント時1回・アンマウント時1回の実行タイミングは変わらない
	}, [startCamera, stopCamera]);

	// --- タブが非表示になったらカメラを停止（再表示時は再開しない: 明示的な再開が必要）---
	useEffect(() => {
		const handleVisibilityChange = () => {
			if (document.hidden) {
				stopCamera();
				setStatus('starting');
			} else if (status !== 'denied' && status !== 'unsupported') {
				startCamera();
			}
		};
		document.addEventListener('visibilitychange', handleVisibilityChange);
		return () =>
			document.removeEventListener('visibilitychange', handleVisibilityChange);
	}, [status, startCamera, stopCamera]);

	if (status === 'denied') {
		return (
			<div className="rounded-xl border border-destructive/50 bg-destructive/5 p-6 text-center space-y-3">
				<AlertTriangle
					className="mx-auto h-8 w-8 text-destructive"
					aria-hidden="true"
				/>
				<p className="text-sm text-foreground">
					カメラへのアクセスが許可されませんでした。ブラウザの設定でカメラの許可を有効にするか、画像アップロードで読み取ってください。
				</p>
				<Button
					variant="outline"
					size="sm"
					onClick={onSwitchToImageMode}
					className="h-auto min-h-8 gap-1.5 py-1 whitespace-normal"
				>
					<ImageIcon className="h-4 w-4" aria-hidden="true" />
					画像から読み取りに切り替える
				</Button>
			</div>
		);
	}

	if (status === 'unsupported') {
		return (
			<div className="rounded-xl border border-destructive/50 bg-destructive/5 p-6 text-center space-y-3">
				<AlertTriangle
					className="mx-auto h-8 w-8 text-destructive"
					aria-hidden="true"
				/>
				<p className="text-sm text-foreground">
					このブラウザまたは環境ではカメラ機能を利用できません。画像アップロードで読み取ってください。
				</p>
				<Button
					variant="outline"
					size="sm"
					onClick={onSwitchToImageMode}
					className="h-auto min-h-8 gap-1.5 py-1 whitespace-normal"
				>
					<ImageIcon className="h-4 w-4" aria-hidden="true" />
					画像から読み取りに切り替える
				</Button>
			</div>
		);
	}

	if (status === 'error' || status === 'worker-failed') {
		return (
			<div
				role="alert"
				className="rounded-xl border border-destructive/50 bg-destructive/5 p-6 text-center space-y-3"
			>
				<AlertTriangle
					className="mx-auto h-8 w-8 text-destructive"
					aria-hidden="true"
				/>
				<p className="text-sm text-foreground">
					{status === 'worker-failed'
						? WORKER_FAILURE_MESSAGE
						: 'カメラの起動に失敗しました。別のアプリがカメラを使用していないかご確認のうえ、再度お試しください。'}
				</p>
				<Button variant="outline" size="sm" onClick={startCamera}>
					再試行
				</Button>
			</div>
		);
	}

	return (
		<div className="relative mx-auto w-full max-w-[480px] aspect-square overflow-hidden rounded-xl border border-border bg-black">
			<video
				ref={videoRef}
				playsInline
				autoPlay
				muted
				className="h-full w-full object-cover"
			/>
			{status === 'starting' && (
				<div className="absolute inset-0 flex items-center justify-center bg-black/40">
					<Loader2
						className="h-8 w-8 animate-spin text-white"
						aria-hidden="true"
					/>
				</div>
			)}
			{status === 'active' && (
				// 正方形ファインダー: 周囲を半透明マスクでシェーディングし、
				// 四隅コーナーマークで読み取り対象範囲を明示する（html5-qrcode方式）。
				<div
					className="pointer-events-none absolute inset-[10%] rounded-lg"
					style={{ boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)' }}
					data-testid="qr-viewfinder"
					data-flash={flash ? 'true' : 'false'}
				>
					{(Object.keys(CORNER_POSITION) as Corner[]).map((corner) => (
						<span
							key={corner}
							className={`absolute h-6 w-6 ${CORNER_POSITION[corner]} ${
								flash ? 'border-emerald-400' : 'border-white/80'
							} ${reducedMotion ? '' : 'transition-colors duration-150'}`}
						/>
					))}
				</div>
			)}
		</div>
	);
}
