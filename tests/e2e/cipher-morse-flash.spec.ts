import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

const player = (page: Page) => page.getByTestId('morse-player');
const screen = (page: Page) => page.getByTestId('morse-flash-screen');
const button = (page: Page, name: string) =>
	player(page).getByRole('button', { name });
const input = (page: Page) => page.getByPlaceholder(/「SOS」や「Hello」を入力/);

type TorchOptions = {
	/** getCapabilities の torch。undefined なら項目ごと返さない */
	torch?: boolean | boolean[];
	/** 開いてからこの回数だけ、torch をまだ返さない */
	lateBy?: number;
	/** getUserMedia の失敗（DOMException の name） */
	error?: string;
	/** 許可の返事を、__camera.grant() を呼ぶまで保留する */
	hold?: boolean;
	/** この回数目の applyConstraints を失敗させる */
	failAt?: number;
	/** 指で操作する端末・torch を知っているブラウザか（既定はどちらも true） */
	coarse?: boolean;
	known?: boolean;
};

type CameraLog = {
	requests: MediaStreamConstraints[];
	/** 点灯・消灯の命令と時刻 */
	torch: { lit: boolean; at: number }[];
	opened: number;
	stopped: number;
	grant: () => void;
	end: () => void;
};

/** カメラとライトを模擬する。映像トラックは canvas から作った本物を使う。 */
async function mockTorch(page: Page, options: TorchOptions) {
	await page.addInitScript((o: TorchOptions) => {
		let grant = () => {};
		const granted = new Promise<void>((resolve) => {
			grant = resolve;
		});
		let current: MediaStreamTrack | undefined;
		const log = {
			requests: [] as MediaStreamConstraints[],
			torch: [] as { lit: boolean; at: number }[],
			opened: 0,
			stopped: 0,
			grant,
			end: () => current?.dispatchEvent(new Event('ended')),
		};
		Object.assign(window, { __camera: log });
		const matchMedia = window.matchMedia.bind(window);
		window.matchMedia = (query) =>
			query === '(pointer: coarse)'
				? ({ matches: o.coarse ?? true } as MediaQueryList)
				: matchMedia(query);
		const devices = navigator.mediaDevices;
		devices.getSupportedConstraints = () =>
			({ torch: o.known ?? true }) as MediaTrackSupportedConstraints;
		devices.getUserMedia = async (constraints) => {
			log.requests.push(constraints ?? {});
			if (o.hold) await granted;
			if (o.error) throw new DOMException('mock', o.error);
			const stream = document.createElement('canvas').captureStream();
			const [track] = stream.getVideoTracks();
			current = track;
			log.opened++;
			let asked = 0;
			track.getCapabilities = () =>
				(asked++ < (o.lateBy ?? 0) || o.torch === undefined
					? {}
					: { torch: o.torch }) as MediaTrackCapabilities;
			let applied = 0;
			track.applyConstraints = async (c) => {
				if (++applied === o.failAt) throw new Error('mock');
				const [set] = (c?.advanced ?? []) as { torch?: boolean }[];
				log.torch.push({ lit: set.torch === true, at: performance.now() });
			};
			const stop = track.stop.bind(track);
			track.stop = () => {
				log.stopped++;
				stop();
			};
			return stream;
		};
	}, options);
}

const camera = (page: Page) =>
	page.evaluate(() => {
		const { requests, torch, opened, stopped } = (
			window as unknown as { __camera: CameraLog }
		).__camera;
		return { requests, torch, opened, stopped };
	});

async function open(page: Page, text = 'SOS SOS SOS SOS') {
	await page.goto('/cipher/');
	await page.getByRole('tab', { name: 'モールス信号' }).click();
	if (text) await input(page).fill(text);
}

/** 点滅する面の白黒の変化を、画面の色と時刻で記録する。 */
async function recordFlashes(page: Page) {
	await page.addInitScript(() => {
		const changes: { color: string; at: number }[] = [];
		Object.assign(window, { __flashes: changes });
		const look = () => {
			const area = document.querySelector('[data-testid="morse-flash-area"]');
			if (area) {
				const color = getComputedStyle(area).backgroundColor;
				if (changes.at(-1)?.color !== color) {
					changes.push({ color, at: performance.now() });
				}
			}
			requestAnimationFrame(look);
		};
		requestAnimationFrame(look);
	});
}

const flashes = (page: Page) =>
	page.evaluate(
		() =>
			(window as unknown as { __flashes: { color: string; at: number }[] })
				.__flashes,
	);

/** 変化の時刻の列から、短点1つ（200ミリ秒）を単位にした長さの列を作る。 */
const units = (changes: { at: number }[]) =>
	changes.slice(1).map((c, i) => Math.round((c.at - changes[i].at) / 200));

/** AudioContext の生成と、発振器の start / stop の回数を数える。 */
async function countAudio(page: Page) {
	await page.addInitScript(() => {
		const counts = { starts: 0, stops: 0, contexts: 0 };
		Object.assign(window, { __audio: counts });
		const Base = window.AudioContext;
		window.AudioContext = class extends Base {
			constructor() {
				super();
				counts.contexts++;
			}
		};
		const { start, stop } = OscillatorNode.prototype;
		OscillatorNode.prototype.start = function (when) {
			counts.starts++;
			return start.call(this, when);
		};
		OscillatorNode.prototype.stop = function (when) {
			counts.stops++;
			return stop.call(this, when);
		};
	});
}

const audioCounts = (page: Page) =>
	page.evaluate(
		() =>
			(
				window as unknown as {
					__audio: { starts: number; stops: number; contexts: number };
				}
			).__audio,
	);

/** ページが隠れた（別のアプリやタブへ移った）ことにする。 */
const hidePage = (page: Page) =>
	page.evaluate(() => {
		Object.defineProperty(document, 'hidden', { get: () => true });
		document.dispatchEvent(new Event('visibilitychange'));
	});

test.describe('モールス信号: 画面の点滅', () => {
	test('符号のとおりに黒と白で点滅し、終わると閉じてフォーカスが戻る', async ({
		page,
	}) => {
		await recordFlashes(page);
		await open(page, 'AE');
		await button(page, '画面の点滅で送る').click();
		await expect(screen(page)).toBeVisible();
		await expect(screen(page)).toHaveCount(0);
		await expect(button(page, '画面の点滅で送る')).toBeFocused();
		const changes = await flashes(page);
		const black = 'rgb(0, 0, 0)';
		expect(changes.map((c) => c.color === black)).toEqual([
			true,
			false,
			true,
			false,
			true,
			false,
			true,
		]);
		// 「.- .」＝ 短点1・間1・長点3・文字の間3・短点1（最初の黒は1秒の余白）
		expect(units(changes).slice(1)).toEqual([1, 1, 3, 3, 1]);
		expect(changes[1].at - changes[0].at).toBeGreaterThan(800);
	});

	test('最も速い点滅でも、どの1秒間にも3回を超えて光らない', async ({
		page,
	}) => {
		await recordFlashes(page);
		await open(page, '5');
		await expect(
			page
				.getByRole('group', { name: '点滅の速さ' })
				.getByRole('button', { name: '標準' }),
		).toHaveAttribute('aria-pressed', 'true');
		await button(page, '画面の点滅で送る').click();
		await expect(screen(page)).toBeVisible();
		await expect(screen(page)).toHaveCount(0);
		const changes = await flashes(page);
		const onsets = changes.filter((c) => c.color !== 'rgb(0, 0, 0)');
		expect(onsets).toHaveLength(5);
		for (let i = 3; i < onsets.length; i++) {
			expect(onsets[i].at - onsets[i - 3].at).toBeGreaterThan(1000);
		}
	});

	for (const [how, act] of [
		[
			'停止ボタン',
			(p: Page) => p.getByRole('button', { name: '点滅を止める' }).click(),
		],
		['画面を押す', (p: Page) => p.getByTestId('morse-flash-area').click()],
		['Esc', (p: Page) => p.keyboard.press('Escape')],
	] as const) {
		test(`${how}で止まり、フォーカスが戻る`, async ({ page }) => {
			await open(page);
			await button(page, '画面の点滅で送る').focus();
			await page.keyboard.press('Enter');
			await expect(
				page.getByRole('dialog', { name: '画面の点滅で送信中' }),
			).toBeVisible();
			await act(page);
			await expect(screen(page)).toHaveCount(0);
			await expect(button(page, '画面の点滅で送る')).toBeFocused();
		});
	}

	test('点滅に合わせて音を鳴らし、外すと AudioContext を作らない', async ({
		page,
	}) => {
		await countAudio(page);
		await open(page);
		const sound = player(page).getByRole('checkbox', {
			name: '点滅に合わせて音も鳴らす',
		});
		await expect(sound).toBeChecked();
		await sound.click();
		await button(page, '画面の点滅で送る').click();
		await expect(screen(page)).toBeVisible();
		await page.keyboard.press('Escape');
		expect((await audioCounts(page)).contexts).toBe(0);

		await sound.click();
		await button(page, '画面の点滅で送る').click();
		await expect.poll(async () => (await audioCounts(page)).starts).toBe(1);
		await page.keyboard.press('Escape');
		// 終わりの予約で1回、止めたときに1回
		await expect.poll(async () => (await audioCounts(page)).stops).toBe(2);
	});

	test('音を使えないブラウザでも点滅し、その旨を伝える', async ({ page }) => {
		await page.addInitScript(() => {
			Object.assign(window, {
				AudioContext: undefined,
				webkitAudioContext: undefined,
			});
		});
		await open(page);
		await button(page, '画面の点滅で送る').click();
		await expect(screen(page)).toContainText(
			'このブラウザでは音を鳴らせないため、光だけで送ります。',
		);
	});

	test('音の再生中に押すと、前の音を止めてから点滅を始める', async ({
		page,
	}) => {
		await countAudio(page);
		await open(page);
		await player(page)
			.getByRole('checkbox', { name: '点滅に合わせて音も鳴らす' })
			.click();
		await button(page, '音で再生').click();
		await expect(button(page, '停止')).toBeVisible();
		// 終わりの予約で1回
		expect(await audioCounts(page)).toMatchObject({ starts: 1, stops: 1 });
		await button(page, '画面の点滅で送る').click();
		await expect(screen(page)).toBeVisible();
		expect(await audioCounts(page)).toMatchObject({ starts: 1, stops: 2 });
		await page.keyboard.press('Escape');
		await expect(button(page, '音で再生')).toBeVisible();
	});

	test('符号がないと押せず、注意書きは押す前から見える', async ({ page }) => {
		await open(page, '');
		await expect(button(page, '画面の点滅で送る')).toBeDisabled();
		await expect(player(page)).toContainText('光に敏感な人は使わず');
		await expect(player(page)).toContainText('1秒に3回以下');
	});

	test('ページを離れると止まる', async ({ page }) => {
		await open(page);
		await button(page, '画面の点滅で送る').click();
		await expect(screen(page)).toBeVisible();
		await hidePage(page);
		await expect(screen(page)).toHaveCount(0);
		await expect(player(page)).toContainText(
			'ページを離れたため、止めました。',
		);
	});
});

test.describe('モールス信号: ライト', () => {
	test('背面カメラのライトを符号のとおりに点滅させ、終わるとカメラを閉じる', async ({
		page,
	}) => {
		await mockTorch(page, { torch: true });
		await open(page, 'AE');
		expect((await camera(page)).requests).toEqual([]);
		await button(page, 'ライトで送る').click();
		await expect(player(page)).toContainText('ライトで送信中です。');
		await expect(screen(page)).toHaveCount(0);
		await expect(button(page, 'ライトで送る')).toBeVisible();
		const log = await camera(page);
		expect(log.requests).toEqual([
			{ video: { facingMode: { ideal: 'environment' } }, audio: false },
		]);
		expect(log.torch.map((t) => t.lit)).toEqual([
			true,
			false,
			true,
			false,
			true,
			false,
		]);
		expect(units(log.torch)).toEqual([1, 1, 3, 3, 1]);
		expect(log).toMatchObject({ opened: 1, stopped: 1 });
	});

	test('torch が配列で返る・遅れて出てくる端末でも使える', async ({ page }) => {
		await mockTorch(page, { torch: [false, true], lateBy: 3 });
		await open(page);
		await button(page, 'ライトで送る').click();
		await expect(player(page)).toContainText('ライトで送信中です。');
		await expect
			.poll(async () => (await camera(page)).torch.length)
			.toBeGreaterThan(0);
		await button(page, '停止').click();
		await expect(button(page, 'ライトで送る')).toBeFocused();
		expect((await camera(page)).stopped).toBe(1);
	});

	for (const [name, options, reason, opened] of [
		[
			'許可されない',
			{ error: 'NotAllowedError' },
			'カメラの使用が許可されなかったため',
			0,
		],
		[
			'カメラがない',
			{ error: 'NotFoundError' },
			'この端末ではライトを使えないため',
			0,
		],
		[
			'カメラを開けない',
			{ error: 'NotReadableError' },
			'カメラを開けなかったため',
			0,
		],
		['ライトがない', { torch: false }, 'この端末ではライトを使えないため', 1],
		['torch の項目がない', {}, 'この端末ではライトを使えないため', 1],
	] as const) {
		test(`${name}ときは、理由を示して画面の点滅に切り替える`, async ({
			page,
		}) => {
			await mockTorch(page, options as TorchOptions);
			await open(page);
			await button(page, 'ライトで送る').click();
			await expect(screen(page)).toContainText(reason);
			// 画面に切り替えたら、カメラは開いたままにしない
			expect(await camera(page)).toMatchObject({ opened, stopped: opened });
			await page.keyboard.press('Escape');
			await expect(button(page, 'ライトで送る')).toBeFocused();
			await expect(player(page)).toContainText(reason);
		});
	}

	test('許可を待つ間に止めると、後から開いたカメラをすぐ閉じ、点けない', async ({
		page,
	}) => {
		await mockTorch(page, { torch: true, hold: true });
		await open(page);
		await button(page, 'ライトで送る').click();
		await expect(player(page)).toContainText(
			'カメラの使用を許可すると、ライトが点滅します。',
		);
		await button(page, '停止').click();
		await page.evaluate(() =>
			(window as unknown as { __camera: CameraLog }).__camera.grant(),
		);
		await expect.poll(async () => (await camera(page)).stopped).toBe(1);
		expect((await camera(page)).torch).toEqual([]);
		await expect(button(page, 'ライトで送る')).toBeVisible();
		await expect(screen(page)).toHaveCount(0);
	});

	for (const [name, act] of [
		['符号を変える', (p: Page) => input(p).fill('E')],
		[
			'点滅の速さを変える',
			(p: Page) =>
				p
					.getByRole('group', { name: '点滅の速さ' })
					.getByRole('button', { name: 'ゆっくり' })
					.click(),
		],
		[
			'方式を変える',
			(p: Page) => p.getByRole('tab', { name: 'ROT13' }).click(),
		],
		['音で再生する', (p: Page) => button(p, '音で再生').click()],
	] as const) {
		test(`送信中に${name}と、カメラを閉じる`, async ({ page }) => {
			await mockTorch(page, { torch: true });
			await open(page);
			await button(page, 'ライトで送る').click();
			await expect(player(page)).toContainText('ライトで送信中です。');
			await act(page);
			await expect.poll(async () => (await camera(page)).stopped).toBe(1);
		});
	}

	for (const [name, options] of [
		['切り替えに失敗した', { torch: true, failAt: 2 }],
		['カメラが止まった', { torch: true }],
	] as const) {
		test(`途中で${name}ときは、止めて知らせる`, async ({ page }) => {
			await mockTorch(page, options);
			await open(page);
			await button(page, 'ライトで送る').click();
			await expect
				.poll(async () => (await camera(page)).torch.length)
				.toBeGreaterThan(0);
			if (!('failAt' in options)) {
				await page.evaluate(() =>
					(window as unknown as { __camera: CameraLog }).__camera.end(),
				);
			}
			await expect(player(page)).toContainText(
				'ライトを使えなくなったため、止めました。',
			);
			expect((await camera(page)).stopped).toBe(1);
		});
	}

	for (const [name, options] of [
		['PC', { torch: true, coarse: false }],
		['torch を知らないブラウザ', { torch: true, known: false }],
	] as const) {
		test(`${name}では「ライトで送る」を出さない`, async ({ page }) => {
			await mockTorch(page, options);
			await open(page);
			await expect(button(page, '画面の点滅で送る')).toBeEnabled();
			await expect(button(page, 'ライトで送る')).toHaveCount(0);
			await expect(player(page)).toContainText(
				'スマホのライトは、対応するスマホのブラウザ',
			);
		});
	}

	test('送信中にページを離れると、カメラを閉じる', async ({ page }) => {
		await mockTorch(page, { torch: true });
		await open(page);
		await button(page, 'ライトで送る').click();
		await expect
			.poll(async () => (await camera(page)).torch.length)
			.toBeGreaterThan(0);
		await hidePage(page);
		await expect(player(page)).toContainText(
			'ページを離れたため、止めました。',
		);
		expect((await camera(page)).stopped).toBe(1);
		await expect(button(page, 'ライトで送る')).toBeVisible();
	});

	test('許可を待つ間にページを離れると、許可されても点けずにカメラを閉じる', async ({
		page,
	}) => {
		await mockTorch(page, { torch: true, hold: true });
		await open(page);
		await button(page, 'ライトで送る').click();
		await expect(button(page, '停止')).toBeVisible();
		await hidePage(page);
		await page.evaluate(() =>
			(window as unknown as { __camera: CameraLog }).__camera.grant(),
		);
		await expect(player(page)).toContainText(
			'ページを離れたため、止めました。',
		);
		expect(await camera(page)).toMatchObject({ stopped: 1, torch: [] });
	});

	test('torch があると答えても点けられない端末では、画面の点滅に切り替える', async ({
		page,
	}) => {
		await mockTorch(page, { torch: true, failAt: 1 });
		await open(page);
		await button(page, 'ライトで送る').click();
		await expect(screen(page)).toContainText(
			'この端末ではライトを使えないため',
		);
		expect(await camera(page)).toMatchObject({ stopped: 1, torch: [] });
		await expect(page.getByTestId('morse-flash-area')).toHaveAttribute(
			'data-lit',
			'true',
		);
		await page.keyboard.press('Escape');
		await expect(button(page, 'ライトで送る')).toBeFocused();
	});
});

test.describe('モールス信号: 光で送る欄の表示と通信', () => {
	test('送信中も外部へのリクエストがなく、何も保存しない', async ({ page }) => {
		await mockTorch(page, { torch: true });
		await open(page, 'HIMITSU');
		const sent: string[] = [];
		page.on('request', (request) => sent.push(request.url()));
		const stored = () =>
			page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
		const before = await stored();
		await button(page, 'ライトで送る').click();
		await expect
			.poll(async () => (await camera(page)).torch.length)
			.toBeGreaterThan(0);
		await button(page, '停止').click();
		await button(page, '画面の点滅で送る').click();
		await expect(screen(page)).toBeVisible();
		await page.keyboard.press('Escape');
		const origin = new URL(page.url()).origin;
		expect(sent.filter((url) => !url.startsWith(origin))).toEqual([]);
		expect(await stored()).toBe(before);
	});

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`A/AA 違反がない（${colorScheme}、再生欄と全画面）`, async ({
			page,
		}) => {
			await page.emulateMedia({ colorScheme });
			await mockTorch(page, { torch: true });
			await open(page);
			await expect(button(page, 'ライトで送る')).toBeEnabled();
			const check = async () => {
				await page.evaluate(() =>
					Promise.all(
						document
							.getAnimations()
							.filter((a) => a.effect?.getTiming().iterations !== Infinity)
							.map((a) => a.finished.catch(() => undefined)),
					),
				);
				const { violations } = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
					.analyze();
				expect(violations.map((v) => v.id)).toEqual([]);
			};
			await check();
			await button(page, '画面の点滅で送る').click();
			await expect(screen(page)).toBeVisible();
			await check();
		});
	}

	test('320px・375px・1440px で横にはみ出さない', async ({ page }) => {
		await mockTorch(page, { torch: true });
		await open(page);
		for (const width of [320, 375, 1440]) {
			await page.setViewportSize({ width, height: 800 });
			await expect(button(page, 'ライトで送る')).toBeVisible();
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
		}
	});
});
