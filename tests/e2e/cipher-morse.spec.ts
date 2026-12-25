import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/base';

const LP = '/cipher/morse/';
const LP_CANONICAL = `https://tools.codelife.cafe${LP}`;

const output = (page: Page) =>
	page.getByPlaceholder('変換結果がここに表示されます');
const wabunInput = (page: Page) =>
	page.getByPlaceholder(/「こんにちは」や「コンニチハ」を入力/);
const intlInput = (page: Page) =>
	page.getByPlaceholder(/「SOS」や「Hello」を入力/);
const modeButton = (page: Page, name: string) =>
	page.getByRole('group', { name: '符号の種類' }).getByRole('button', { name });
const playButton = (page: Page) =>
	page.getByTestId('morse-player').getByRole('button', { name: '音で再生' });
const stopButton = (page: Page) =>
	page.getByTestId('morse-player').getByRole('button', { name: '停止' });

/** AudioContext の生成回数と、発振器の start / stop の回数を数える。 */
async function instrumentAudio(page: Page) {
	await page.addInitScript(() => {
		const counts = { contexts: 0, starts: 0, stops: 0 };
		(window as unknown as { __audio: typeof counts }).__audio = counts;
		const Original = window.AudioContext;
		window.AudioContext = class extends Original {
			constructor(options?: AudioContextOptions) {
				super(options);
				counts.contexts++;
			}
		};
		const start = OscillatorNode.prototype.start;
		OscillatorNode.prototype.start = function (when?: number) {
			counts.starts++;
			return start.call(this, when);
		};
		const stop = OscillatorNode.prototype.stop;
		OscillatorNode.prototype.stop = function (when?: number) {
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
					__audio: { contexts: number; starts: number; stops: number };
				}
			).__audio,
	);

test.describe('モールス信号: 和文・欧文の切り替え（/cipher/）', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/cipher/');
		await page.getByRole('tab', { name: 'モールス信号' }).click();
	});

	test('既定は欧文で、和文に切り替えるとかなを符号にできる', async ({
		page,
	}) => {
		await expect(modeButton(page, '欧文（英数字）')).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		await intlInput(page).fill('SOS');
		await expect(output(page)).toHaveValue('... --- ...');

		await modeButton(page, '和文（かな）').click();
		await expect(modeButton(page, '和文（かな）')).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		// 入力は残り、方式だけが変わる。英字は和文の符号がないので除外を通知する
		await expect(wabunInput(page)).toHaveValue('SOS');
		await expect(output(page)).toHaveValue('');
		await expect(page.getByTestId('morse-notice')).toContainText(
			'一部の文字は変換されません（3件を除外）',
		);

		await wabunInput(page).fill('こんにちは');
		await expect(output(page)).toHaveValue('---- .-.-. -.-. ..-. -...');
		await expect(page.getByTestId('morse-notice')).toHaveCount(0);
		await wabunInput(page).fill('コンニチハ');
		await expect(output(page)).toHaveValue('---- .-.-. -.-. ..-. -...');
	});

	test('和文: 濁点・半濁点は別の符号で後ろに付き、小書きは大きいかなにして通知する', async ({
		page,
	}) => {
		await modeButton(page, '和文（かな）').click();
		await wabunInput(page).fill('がっこう ぱん');
		await expect(output(page)).toHaveValue(
			'.-.. .. .--. ---- ..- / -... ..--. .-.-.',
		);
		await expect(page.getByTestId('morse-notice')).toContainText(
			'小書きのかな（ャ・ッ など）は大きいかなとして符号化しました',
		);
		await wabunInput(page).fill('漢字とカナ');
		await expect(output(page)).toHaveValue('..-.. .-.. .-.');
		await expect(page.getByTestId('morse-notice')).toContainText(
			'「漢」「字」',
		);
	});

	test('和文の復号: 濁点を結合して戻し、未定義の符号は「?」にして通知する', async ({
		page,
	}) => {
		await modeButton(page, '和文（かな）').click();
		await page.getByRole('button', { name: 'デコード（文字に戻す）' }).click();
		await wabunInput(page).fill('.-.. .. .--. ---- ..- / -... ..--. .-.-.');
		await expect(output(page)).toHaveValue('ガツコウ パン');
		await expect(page.getByTestId('morse-notice')).toHaveCount(0);

		// 「・」「－」で書かれた符号も読める
		await wabunInput(page).fill(
			'－－－－ ・－・－・ －・－・ ・・－・ －・・・',
		);
		await expect(output(page)).toHaveValue('コンニチハ');

		await wabunInput(page).fill('.- ..--..');
		await expect(output(page)).toHaveValue('イ?');
		const notice = page.getByTestId('morse-notice');
		await expect(notice).toContainText('未定義の符号が1件');
		await expect(notice).toContainText('「..--..」');
		await expect(notice).toContainText(
			'「符号の種類」を欧文に切り替えてください',
		);
		await expect(notice).not.toContainText('正規の疑問符');
	});

	test('同じ符号でも、選んだ方式で別の文字に戻る', async ({ page }) => {
		await page.getByRole('button', { name: 'デコード（文字に戻す）' }).click();
		await intlInput(page).fill('.- / ... --- ...');
		await expect(output(page)).toHaveValue('A SOS');
		await modeButton(page, '和文（かな）').click();
		await expect(output(page)).toHaveValue('イ ラレラ');
		await expect(page.getByText('「.-」は欧文で A、和文で イ')).toBeVisible();
	});

	test('対応表は方式に合わせて切り替わる（和文はかな50・記号5・数字10）', async ({
		page,
	}) => {
		const table = page.getByTestId('cipher-mapping');
		await expect(
			table.getByTestId('cipher-mapping-latin').locator('li'),
		).toHaveCount(26);
		await modeButton(page, '和文（かな）').click();
		await expect(table.getByTestId('cipher-mapping-latin')).toHaveCount(0);
		const kana = table.getByTestId('cipher-mapping-kana').locator('li');
		await expect(kana).toHaveCount(50);
		await expect(kana.first()).toHaveText('イ→は.-');
		await expect(
			table.getByTestId('cipher-mapping-symbol').locator('li'),
		).toHaveCount(5);
		await expect(
			table.getByTestId('cipher-mapping-digit').locator('li'),
		).toHaveCount(10);
	});

	test('タブを切り替えて戻ると、方式は欧文に戻る', async ({ page }) => {
		await modeButton(page, '和文（かな）').click();
		await page.getByRole('tab', { name: 'ROT13' }).click();
		await page.getByRole('tab', { name: 'モールス信号' }).click();
		await expect(modeButton(page, '欧文（英数字）')).toHaveAttribute(
			'aria-pressed',
			'true',
		);
	});

	test('方式・向き・速さの切り替えと再生をキーボードで操作できる', async ({
		page,
	}) => {
		const wabun = modeButton(page, '和文（かな）');
		await wabun.focus();
		await page.keyboard.press('Enter');
		await expect(wabun).toHaveAttribute('aria-pressed', 'true');
		await expect(wabun).toBeFocused();
		const fast = page
			.getByRole('group', { name: '再生の速さ' })
			.getByRole('button', { name: '速い' });
		await fast.focus();
		await page.keyboard.press('Space');
		await expect(fast).toHaveAttribute('aria-pressed', 'true');
		await wabunInput(page).fill('ヘ');
		await playButton(page).focus();
		await page.keyboard.press('Enter');
		// 再生が終わると「音で再生」に戻り、フォーカスは同じボタンに残る
		await expect(playButton(page)).toBeVisible();
		await expect(playButton(page)).toBeFocused();
	});
});

test.describe('モールス信号: 音の再生', () => {
	test.beforeEach(async ({ page }) => {
		await instrumentAudio(page);
		await page.goto('/cipher/');
		await page.getByRole('tab', { name: 'モールス信号' }).click();
	});

	test('符号がないと再生できず、入力や方式の切り替えだけでは音を作らない', async ({
		page,
	}) => {
		await expect(playButton(page)).toBeDisabled();
		await expect(page.getByTestId('morse-player')).toContainText(
			'符号（「.」と「-」）があると、音で再生できます。',
		);
		await intlInput(page).fill('SOS');
		await expect(output(page)).toHaveValue('... --- ...');
		await expect(playButton(page)).toBeEnabled();
		await modeButton(page, '和文（かな）').click();
		await page
			.getByRole('group', { name: '再生の速さ' })
			.getByRole('button', { name: 'ゆっくり' })
			.click();
		expect(await audioCounts(page)).toEqual({
			contexts: 0,
			starts: 0,
			stops: 0,
		});
	});

	test('再生ボタンで鳴らし、停止ボタンで止められる', async ({ page }) => {
		await page
			.getByRole('group', { name: '再生の速さ' })
			.getByRole('button', { name: 'ゆっくり' })
			.click();
		await intlInput(page).fill('SOS SOS SOS SOS');
		await playButton(page).click();
		await expect(stopButton(page)).toBeVisible();
		await expect(stopButton(page)).toBeFocused();
		await expect(page.getByTestId('morse-player')).toContainText(
			'再生中です。',
		);
		expect(await audioCounts(page)).toMatchObject({ contexts: 1, starts: 1 });

		await stopButton(page).click();
		await expect(playButton(page)).toBeVisible();
		await expect(playButton(page)).toBeFocused();
		await expect(page.getByTestId('morse-player')).not.toContainText(
			'再生中です。',
		);

		// 2回目の再生では AudioContext を作り直さない
		await playButton(page).click();
		await expect(stopButton(page)).toBeVisible();
		expect(await audioCounts(page)).toMatchObject({ contexts: 1, starts: 2 });
	});

	test('短い符号は鳴り終わると自動で止まる', async ({ page }) => {
		await page
			.getByRole('group', { name: '再生の速さ' })
			.getByRole('button', { name: '速い' })
			.click();
		await intlInput(page).fill('E');
		await expect(output(page)).toHaveValue('.');
		await playButton(page).click();
		await expect(playButton(page)).toBeVisible();
		expect(await audioCounts(page)).toMatchObject({ contexts: 1, starts: 1 });
	});

	test('再生中に入力・速さ・タブを変えると止まる', async ({ page }) => {
		const slow = page
			.getByRole('group', { name: '再生の速さ' })
			.getByRole('button', { name: 'ゆっくり' });
		await slow.click();
		await intlInput(page).fill('SOS SOS SOS SOS');
		await playButton(page).click();
		await expect(stopButton(page)).toBeVisible();
		await intlInput(page).fill('SOS SOS SOS');
		await expect(playButton(page)).toBeVisible();

		await playButton(page).click();
		await expect(stopButton(page)).toBeVisible();
		await page
			.getByRole('group', { name: '再生の速さ' })
			.getByRole('button', { name: '標準' })
			.click();
		await expect(playButton(page)).toBeVisible();

		await playButton(page).click();
		await expect(stopButton(page)).toBeVisible();
		const before = await audioCounts(page);
		await page.getByRole('tab', { name: 'ROT13' }).click();
		await expect(page.getByTestId('morse-player')).toHaveCount(0);
		await expect
			.poll(async () => (await audioCounts(page)).stops)
			.toBeGreaterThan(before.stops);
	});

	test('デコードでは入力した符号を再生する', async ({ page }) => {
		await page.getByRole('button', { name: 'デコード（文字に戻す）' }).click();
		await expect(playButton(page)).toBeDisabled();
		await intlInput(page).fill('・・・ －－－ ・・・');
		await expect(output(page)).toHaveValue('SOS');
		await playButton(page).click();
		await expect(stopButton(page)).toBeVisible();
	});

	test('再生開始の待ちの間にもう一度押しても、発振器は1つしか始まらない（#904）', async ({
		page,
	}) => {
		// AudioContext が suspended で始まり、resume がすぐには終わらない環境を再現する。
		await page.addInitScript(() => {
			const Base = window.AudioContext;
			const control = {
				calls: 0,
				resolved: 0,
				released: false,
				pending: [] as (() => void)[],
			};
			Object.assign(window, {
				__resume: control,
				__releaseResume: () => {
					control.released = true;
					for (const run of control.pending.splice(0)) run();
				},
			});
			window.AudioContext = class extends Base {
				get state() {
					return control.released ? super.state : 'suspended';
				}
				resume() {
					control.calls++;
					const real = () => super.resume();
					return new Promise<void>((resolve) => {
						control.pending.push(() => {
							void real().then(() => {
								control.resolved++;
								resolve();
							});
						});
					});
				}
			};
		});
		await page.goto('/cipher/');
		await page.getByRole('tab', { name: 'モールス信号' }).click();
		const resumeState = () =>
			page.evaluate(
				() =>
					(
						window as unknown as {
							__resume: { calls: number; resolved: number };
						}
					).__resume,
			);
		const release = () =>
			page.evaluate(() =>
				(
					window as unknown as { __releaseResume: () => void }
				).__releaseResume(),
			);

		await intlInput(page).fill('SOS SOS SOS SOS');
		await playButton(page).click();
		await playButton(page).click();
		await expect.poll(async () => (await resumeState()).calls).toBe(2);
		expect((await audioCounts(page)).starts).toBe(0);
		await release();
		await expect.poll(async () => (await resumeState()).resolved).toBe(2);
		await expect(stopButton(page)).toBeVisible();
		expect((await audioCounts(page)).starts).toBe(1);
		// 始まった1つは「停止」で止められる
		await stopButton(page).click();
		await expect(playButton(page)).toBeVisible();
		expect((await audioCounts(page)).stops).toBeGreaterThanOrEqual(2);
	});

	test('再生開始の待ちの間に符号が変わったら、古い符号では鳴らさない（#904）', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			const Base = window.AudioContext;
			const control = {
				resolved: 0,
				released: false,
				pending: [] as (() => void)[],
			};
			Object.assign(window, {
				__resume: control,
				__releaseResume: () => {
					control.released = true;
					for (const run of control.pending.splice(0)) run();
				},
			});
			window.AudioContext = class extends Base {
				get state() {
					return control.released ? super.state : 'suspended';
				}
				resume() {
					const real = () => super.resume();
					return new Promise<void>((resolve) => {
						control.pending.push(() => {
							void real().then(() => {
								control.resolved++;
								resolve();
							});
						});
					});
				}
			};
		});
		await page.goto('/cipher/');
		await page.getByRole('tab', { name: 'モールス信号' }).click();
		await intlInput(page).fill('SOS SOS SOS SOS');
		await playButton(page).click();
		await intlInput(page).fill('TEST');
		await expect(output(page)).toHaveValue('- . ... -');
		await page.evaluate(() =>
			(window as unknown as { __releaseResume: () => void }).__releaseResume(),
		);
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(window as unknown as { __resume: { resolved: number } }).__resume
							.resolved,
				),
			)
			.toBe(1);
		expect((await audioCounts(page)).starts).toBe(0);
		await expect(playButton(page)).toBeVisible();
	});

	test('選んだ速さが、再生する長さに反映される（#904）', async ({ page }) => {
		// 発振器を止める予定時刻（現在時刻からの秒数）を記録する。
		// 音の時計は予定を組む間にも進み、その分だけ短く測ってしまうため、
		// 再生を1回予定するごとに1秒だけ進む時計に置き換える（#986）。
		await page.addInitScript(() => {
			const scheduled: number[] = [];
			Object.assign(window, { __scheduledStops: scheduled });
			Object.defineProperty(BaseAudioContext.prototype, 'currentTime', {
				get: () => scheduled.length,
			});
			const stop = OscillatorNode.prototype.stop;
			OscillatorNode.prototype.stop = function (when?: number) {
				if (when !== undefined) scheduled.push(when - this.context.currentTime);
				return stop.call(this, when);
			};
		});
		await page.goto('/cipher/');
		await page.getByRole('tab', { name: 'モールス信号' }).click();
		await intlInput(page).fill('E');
		await expect(output(page)).toHaveValue('.');
		const speedGroup = page.getByRole('group', { name: '再生の速さ' });
		const scheduled = () =>
			page.evaluate(
				() =>
					(window as unknown as { __scheduledStops: number[] })
						.__scheduledStops,
			);

		// 短点1つの長さは 1.2 ÷ WPM 秒。前後に 0.05 秒ずつの余白がある。
		await speedGroup.getByRole('button', { name: 'ゆっくり' }).click();
		await playButton(page).click();
		await expect.poll(async () => (await scheduled()).length).toBe(1);
		await expect(playButton(page)).toBeVisible();
		await speedGroup.getByRole('button', { name: '速い' }).click();
		await playButton(page).click();
		await expect.poll(async () => (await scheduled()).length).toBe(2);
		const [slow, fast] = await scheduled();
		expect(slow).toBeCloseTo(1.2 / 8 + 0.1, 2);
		expect(fast).toBeCloseTo(1.2 / 22 + 0.1, 2);
	});

	test('2,000符号を超えると、先頭だけを再生すると知らせる（#904）', async ({
		page,
	}) => {
		await page
			.getByRole('group', { name: '再生の速さ' })
			.getByRole('button', { name: '速い' })
			.click();
		await intlInput(page).fill('E'.repeat(2001));
		await playButton(page).click();
		await expect(stopButton(page)).toBeVisible();
		await expect(page.getByTestId('morse-player')).toContainText(
			'長い符号のため、先頭の2,000符号だけを再生します。',
		);
		await stopButton(page).click();
		await expect(playButton(page)).toBeVisible();

		// ちょうど 2,000 符号なら、打ち切りの知らせは出ない
		await intlInput(page).fill('E'.repeat(2000));
		await playButton(page).click();
		await expect(stopButton(page)).toBeVisible();
		await expect(page.getByTestId('morse-player')).toContainText(
			'再生中です。',
		);
	});

	test('音を再生できないブラウザでは、その旨を表示する（#904）', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			Object.assign(window, {
				AudioContext: undefined,
				webkitAudioContext: undefined,
			});
		});
		await page.goto('/cipher/');
		await page.getByRole('tab', { name: 'モールス信号' }).click();
		await intlInput(page).fill('SOS');
		await playButton(page).click();
		await expect(page.getByTestId('morse-player')).toContainText(
			'このブラウザでは音を再生できません。',
		);
		await expect(playButton(page)).toBeVisible();
	});

	test('再生しても外部へのリクエストが発生しない', async ({ page }) => {
		const external: string[] = [];
		const origin = new URL(page.url()).origin;
		page.on('request', (request) => {
			const url = request.url();
			if (!url.startsWith(origin) && !url.startsWith('data:')) {
				external.push(url);
			}
		});
		await modeButton(page, '和文（かな）').click();
		await wabunInput(page).fill('ひみつ');
		await playButton(page).click();
		await expect(stopButton(page)).toBeVisible();
		await stopButton(page).click();
		expect(external).toEqual([]);
	});
});

test.describe('モールス信号の専用ページ（/cipher/morse/）', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto(LP);
	});

	test('SEO: 固有のタイトル・説明・canonical・構造化データとFAQ', async ({
		page,
	}) => {
		await expect(page).toHaveTitle(
			'モールス信号変換ツール｜日本語（和文）・英語対応、音で再生 | CODE:LIFE Tools',
		);
		const description = await page
			.locator('meta[name="description"]')
			.getAttribute('content');
		expect(description?.length).toBeGreaterThanOrEqual(80);
		expect(description?.length).toBeLessThanOrEqual(120);
		expect(description).toContain('和文モールス符号');
		await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
			'href',
			LP_CANONICAL,
		);
		await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
			'content',
			'https://tools.codelife.cafe/og/cipher.png',
		);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'モールス信号変換：日本語（和文）と英語に対応',
		);
		const faq = page.getByRole('region', { name: 'よくある質問 (FAQ)' });
		await expect(faq.locator('dt')).toHaveCount(6);
		const data = await page
			.locator('script[type="application/ld+json"]')
			.allTextContents();
		const graphs = data.flatMap((value) => JSON.parse(value)['@graph'] ?? []);
		for (const type of ['SoftwareApplication', 'FAQPage', 'BreadcrumbList']) {
			expect(graphs.some((node) => node['@type'] === type)).toBe(true);
		}
		const app = graphs.find((node) => node['@type'] === 'SoftwareApplication');
		expect(app.url).toBe(LP_CANONICAL);
		// 構造化データのパンくずは、画面のパンくず（3階層）と同じ
		const breadcrumbs = graphs.find(
			(node) => node['@type'] === 'BreadcrumbList',
		);
		expect(
			breadcrumbs.itemListElement.map(
				(item: { name: string; item: string }) => [item.name, item.item],
			),
		).toEqual([
			['ホーム', 'https://tools.codelife.cafe/'],
			['シーザー暗号変換・解読ツール', 'https://tools.codelife.cafe/cipher/'],
			['モールス信号変換', LP_CANONICAL],
		]);
		await expect(
			page.getByRole('navigation', { name: 'パンくずリスト' }),
		).toHaveText(
			/ホーム\s*›\s*シーザー暗号変換・解読ツール\s*›\s*モールス信号変換/,
		);
		const structuredFaq = graphs.find((node) => node['@type'] === 'FAQPage');
		expect(structuredFaq.mainEntity).toHaveLength(6);
		for (const question of structuredFaq.mainEntity) {
			await expect(faq).toContainText(question.name);
			await expect(faq).toContainText(question.acceptedAnswer.text);
		}
	});

	test('最初からモールス信号の和文が選ばれ、例のとおりに変換できる', async ({
		page,
	}) => {
		await expect(
			page.getByRole('tab', { name: 'モールス信号' }),
		).toHaveAttribute('aria-selected', 'true');
		await expect(modeButton(page, '和文（かな）')).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		await wabunInput(page).fill('こんにちは');
		await expect(output(page)).toHaveValue('---- .-.-. -.-. ..-. -...');
		const examples = page.getByRole('region', {
			name: 'モールス信号の変換・解読の例',
		});
		await expect(examples).toContainText('---- .-.-. -.-. ..-. -...');

		await page.getByRole('button', { name: 'デコード（文字に戻す）' }).click();
		await wabunInput(page).fill('.-.. .. .--. ---- ..-');
		await expect(output(page)).toHaveValue('ガツコウ');
		await expect(examples).toContainText('「ガツコウ」');

		// ほかの方式へ切り替えて戻っても、このページでは和文に戻る
		await page.getByRole('tab', { name: 'ROT13' }).click();
		await page.getByRole('tab', { name: 'モールス信号' }).click();
		await expect(modeButton(page, '和文（かな）')).toHaveAttribute(
			'aria-pressed',
			'true',
		);
	});

	test('和文・欧文の符号一覧表を載せ、本体ページと相互にリンクする', async ({
		page,
	}) => {
		const wabun = page.getByRole('region', {
			name: '和文モールス符号の一覧表（日本語）',
		});
		await expect(
			wabun.getByTestId('wabun-table-kana').locator('li'),
		).toHaveCount(50);
		await expect(
			wabun.getByTestId('wabun-table-kana').locator('li').first(),
		).toHaveText(/イ\s*\.-/);
		await expect(
			wabun.getByTestId('wabun-table-symbol').locator('li'),
		).toHaveCount(5);
		const intl = page.getByRole('region', {
			name: '欧文モールス符号の一覧表（英字・数字・記号）',
		});
		await expect(
			intl.getByTestId('intl-table-latin').locator('li'),
		).toHaveCount(26);
		await expect(
			intl.getByTestId('intl-table-digit').locator('li'),
		).toHaveCount(10);

		await page
			.getByRole('link', {
				name: 'シーザー暗号変換・解読ツールへ',
				exact: true,
			})
			.click();
		await expect(page).toHaveURL(/\/cipher\/$/);
		await page
			.getByRole('link', { name: /モールス信号変換（和文・欧文の符号一覧表/ })
			.click();
		await expect(page).toHaveURL(/\/cipher\/morse\/$/);
	});

	test('サイトマップに載る', async ({ request }) => {
		const sitemap = await (await request.get('/sitemap-0.xml')).text();
		expect(sitemap).toContain(`<loc>${LP_CANONICAL}</loc>`);
	});

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`変換結果・通知・対応表を表示した状態で A/AA 違反がない（${colorScheme}）`, async ({
			page,
		}) => {
			await page.emulateMedia({ colorScheme });
			await wabunInput(page).fill('がっこう 漢字');
			await expect(page.getByTestId('morse-notice')).toBeVisible();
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
			expect(
				violations.map((v) => ({
					id: v.id,
					targets: v.nodes.map((n) => n.target.join(' ')),
				})),
			).toEqual([]);
		});
	}

	test('PC・スマホで横にはみ出さない', async ({ page }) => {
		await wabunInput(page).fill('こんにちは '.repeat(20));
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			await expect(page.getByTestId('morse-player')).toBeVisible();
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
		}
	});
});
