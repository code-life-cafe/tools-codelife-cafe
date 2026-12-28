import { createHash } from 'node:crypto';
import path from 'node:path';
import { expect, test } from './fixtures/base.ts';

// tests/e2e/fixtures/hash-sample.txt（scripts/generate-fixtures.ts で生成）の既知ハッシュ値
const FIXTURE = {
	path: path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'hash-sample.txt'),
	md5: '0815c77156afa38b4fd65109f46b55de',
	sha1: '8dc4cf8bb64e0d795012d71e2266b4820f877152',
	sha256: '7b7077ac778313b109b267afadc2be2f4ea36b519acce86d3ff9e07a65a70ca1',
	crc32: 'ebf9b3f3',
};

const ABC_SHA256 =
	'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const KONNICHIWA_SHA256 =
	'125aeadf27b0459b8760c13a3d80912dfa8a81a68261906f60d87f4a0268646c';

/** 計算自体は本物を使い、次のSHA-256の完了だけを明示的に保留する。 */
async function pauseNextSha256(page: import('@playwright/test').Page) {
	await page.evaluate(() => {
		const digest = crypto.subtle.digest.bind(crypto.subtle);
		crypto.subtle.digest = async (algorithm, data) => {
			const result = await digest(algorithm, data);
			if (algorithm === 'SHA-256') {
				crypto.subtle.digest = digest;
				document.documentElement.dataset.hashPaused = 'true';
				await new Promise<void>((resolve) => {
					window.addEventListener('resume-hash', () => resolve(), {
						once: true,
					});
				});
			}
			return result;
		};
	});
}

async function resumeHash(page: import('@playwright/test').Page) {
	await page.evaluate(async () => {
		window.dispatchEvent(new Event('resume-hash'));
		// Promiseの継続とReactの描画が済んでから、古い結果の混入を確認する。
		await new Promise<void>((resolve) => {
			requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
		});
	});
}

test.describe('Hash Generator Tool', () => {
	for (const text of ['', 'abc']) {
		test(`ファイル→テキスト（${text || '空欄'}）→ファイルで結果と照合が復帰する`, async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('hash').goto();
			await page.getByRole('tab', { name: 'ファイル' }).click();
			await page.getByTestId('hash-file-input').setInputFiles(FIXTURE.path);
			const result = page.getByTestId('hash-result-sha256');
			const verdict = page.getByTestId('hash-verify-result');
			await expect(result).toContainText(FIXTURE.sha256);
			await page
				.getByLabel('期待値との照合', { exact: false })
				.fill(FIXTURE.sha256);
			await expect(verdict).toHaveText('一致（SHA-256）');

			await page.getByRole('tab', { name: 'テキスト' }).click();
			await page.getByLabel('ハッシュ計算するテキスト').fill(text);
			if (text) {
				await expect(result).toContainText(ABC_SHA256);
				await expect(verdict).toHaveText('不一致（SHA-256）');
			} else {
				await expect(result).not.toContainText(FIXTURE.sha256);
				await expect(verdict).toHaveText(
					'テキストを入力するか、ファイルを選択すると照合します',
				);
			}

			await page.getByRole('tab', { name: 'ファイル' }).click();
			await expect(
				page.getByTitle('hash-sample.txt', { exact: true }),
			).toBeVisible();
			await expect(result).toContainText(FIXTURE.sha256);
			await expect(verdict).toHaveText('一致（SHA-256）');
			await page.getByRole('button', { name: '選択をクリア' }).click();
			await expect(result).not.toContainText(FIXTURE.sha256);
			await expect(verdict).toHaveText(
				'テキストを入力するか、ファイルを選択すると照合します',
			);
			await page.getByRole('tab', { name: 'テキスト' }).click();
			await page.getByRole('tab', { name: 'ファイル' }).click();
			await expect(
				page.getByTitle('hash-sample.txt', { exact: true }),
			).toHaveCount(0);
			await expect(result).toContainText('—');
		});
	}

	test('計算中のファイルからテキストへ切り替えても古い結果が混ざらず、ファイルへ復帰できる', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('hash').goto();
		await pauseNextSha256(page);
		await page.getByRole('tab', { name: 'ファイル' }).click();
		await page.getByTestId('hash-file-input').setInputFiles(FIXTURE.path);
		await expect(page.locator('html')).toHaveAttribute(
			'data-hash-paused',
			'true',
		);
		await page.getByRole('tab', { name: 'テキスト' }).click();
		await page.getByLabel('ハッシュ計算するテキスト').fill('abc');
		const result = page.getByTestId('hash-result-sha256');
		await expect(result).toContainText(ABC_SHA256);
		await resumeHash(page);
		await expect(result).toContainText(ABC_SHA256);
		await page.getByRole('tab', { name: 'ファイル' }).click();
		await expect(result).toContainText(FIXTURE.sha256);
	});

	test('テキスト計算中にファイルへ戻っても、遅れて完了したテキスト結果が混ざらない', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('hash').goto();
		await page.getByRole('tab', { name: 'ファイル' }).click();
		await page.getByTestId('hash-file-input').setInputFiles(FIXTURE.path);
		const result = page.getByTestId('hash-result-sha256');
		await expect(result).toContainText(FIXTURE.sha256);
		await pauseNextSha256(page);
		await page.getByRole('tab', { name: 'テキスト' }).click();
		await page.getByLabel('ハッシュ計算するテキスト').fill('abc');
		await expect(page.locator('html')).toHaveAttribute(
			'data-hash-paused',
			'true',
		);
		await page.getByRole('tab', { name: 'ファイル' }).click();
		await expect(result).toContainText(FIXTURE.sha256);
		await resumeHash(page);
		await expect(result).toContainText(FIXTURE.sha256);
	});

	test('計算中のファイルを解除すると、完了後も結果と照合は復活しない', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('hash').goto();
		await pauseNextSha256(page);
		await page.getByRole('tab', { name: 'ファイル' }).click();
		await page.getByTestId('hash-file-input').setInputFiles(FIXTURE.path);
		await page
			.getByLabel('期待値との照合', { exact: false })
			.fill(FIXTURE.sha256);
		await expect(page.locator('html')).toHaveAttribute(
			'data-hash-paused',
			'true',
		);
		await page.getByRole('button', { name: '選択をクリア' }).click();
		await resumeHash(page);
		await expect(page.getByTestId('hash-result-sha256')).toContainText('—');
		await expect(page.getByTestId('hash-verify-result')).toHaveText(
			'テキストを入力するか、ファイルを選択すると照合します',
		);
		await expect(page.getByRole('progressbar')).toHaveCount(0);
	});

	test('ページが正しく表示されること', async ({ page, createToolPage }) => {
		const toolPage = createToolPage('hash');
		await toolPage.goto();
		await expect(page).toHaveTitle(
			'ハッシュ値計算・確認・照合ツール｜SHA-256・MD5対応 | CODE:LIFE Tools',
		);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'ハッシュ値計算・確認ツール',
		);
		await expect(
			page
				.getByRole('navigation', { name: 'パンくずリスト' })
				.locator('[aria-current="page"]'),
		).toHaveText('ハッシュ値計算・確認ツール');
		await expect(page.locator('meta[name="description"]')).toHaveAttribute(
			'content',
			'ファイルやテキストのハッシュ値を計算・確認できる無料ツール。SHA-256・MD5・SHA-1・SHA-512・CRC32に対応し、配布元のハッシュ値と照合できます。秘密鍵を使うHMAC（HMAC-SHA256など）の計算や、bcryptハッシュの生成・照合もできます。入力内容やファイルは外部に送信せず、ブラウザ内で処理します。',
		);
		await toolPage.expectSafetyBadge();
	});

	test('用途・FAQとJSON-LDがパスワード保存と照合の限界を説明すること', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('hash').goto();
		const useCases = page.getByRole('region', {
			name: 'こんなお困りごと・シーンでお使いいただけます',
		});
		// パスワードの用途は、パスワード保存用の方式（bcrypt）に限って案内する（#472）
		await expect(useCases).toContainText('bcryptハッシュを作りたい');
		await expect(useCases).not.toContainText('SHA-256でパスワード');
		await expect(useCases).not.toContainText('完全に同一');

		const faq = page.getByRole('region', { name: 'よくある質問 (FAQ)' });
		// bcrypt（#472）を追加したため、パスワード保存用ハッシュはbcrypt欄へ案内する
		await expect(faq).toContainText(
			'「bcrypt ハッシュの生成・照合」欄でbcryptハッシュを作成できます',
		);
		await expect(faq).toContainText('パスワード保存には適しません');
		await expect(faq).toContainText('Argon2id');
		await expect(faq).toContainText('ソルトと計算コスト');
		await expect(faq).toContainText('先頭72バイトまでしか使いません');
		await expect(faq).toContainText('安全性や配布元の真正性は保証できません');
		await expect(faq).toContainText('信頼できる配布元');
		await expect(faq).toContainText('ファイルと期待値の両方が置き換えられると');
		await expect(faq).not.toContainText('セキュリティ目的のハッシュ化');

		const howto = page.getByRole('region', { name: '使い方・手順' });
		await expect(howto).toContainText('配布元と同じアルゴリズム');
		await expect(howto).toContainText('「期待値との照合」欄');
		// HMAC（#472）: FAQ・使い方に説明があり、下の FAQPage 構造化データとも一致する
		await expect(faq).toContainText('HMACは、秘密鍵とメッセージを組み合わせて');
		await expect(faq).toContainText('外部へ送信・保存しません');
		await expect(howto).toContainText('「HMAC（鍵付きハッシュ）を計算」欄');
		// チェックサムリストの一括照合（#472）
		await expect(faq).toContainText('SHA256SUMSのようなチェックサムリスト');
		await expect(howto).toContainText(
			'「チェックサムリストで複数ファイルを一括照合」欄',
		);

		const visibleAnswers = (await faq.locator('dd').allTextContents()).map(
			(answer) => answer.trim(),
		);
		const structuredAnswers = await page
			.locator('script[type="application/ld+json"]')
			.evaluateAll((scripts) => {
				type SchemaNode = {
					'@type': string;
					mainEntity?: { acceptedAnswer: { text: string } }[];
				};
				return scripts.flatMap((script) => {
					const data = JSON.parse(script.textContent ?? '{}') as {
						'@graph'?: SchemaNode[];
					};
					return (data['@graph'] ?? [])
						.filter((node) => node['@type'] === 'FAQPage')
						.flatMap((node) =>
							(node.mainEntity ?? []).map((item) => item.acceptedAnswer.text),
						);
				});
			});
		expect(structuredAnswers).toEqual(visibleAnswers);
	});

	test('テキスト "abc" のSHA-256が既知ベクトルと一致すること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('hash');
		await toolPage.goto();

		await page.getByLabel('ハッシュ計算するテキスト').fill('abc');
		await expect(page.getByTestId('hash-result-sha256')).toContainText(
			ABC_SHA256,
		);
		await expect(page.getByTestId('hash-result-md5')).toContainText(
			'900150983cd24fb0d6963f7d28e17f72',
		);
	});

	test('日本語テキストのハッシュが決定的であること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('hash');
		await toolPage.goto();

		await page.getByLabel('ハッシュ計算するテキスト').fill('こんにちは');
		await expect(page.getByTestId('hash-result-sha256')).toContainText(
			KONNICHIWA_SHA256,
		);
	});

	test('アルゴリズムの選択切替で結果行が増減すること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('hash');
		await toolPage.goto();

		await page.getByLabel('ハッシュ計算するテキスト').fill('abc');
		await expect(page.getByTestId('hash-result-sha256')).toBeVisible();
		await expect(page.getByTestId('hash-result-sha512')).not.toBeVisible();
		await expect(page.getByTestId('hash-result-crc32')).not.toBeVisible();

		// SHA-512 を追加
		await page.getByRole('checkbox', { name: 'SHA-512' }).click();
		await expect(page.getByTestId('hash-result-sha512')).toContainText(
			/[0-9a-f]{128}/,
		);

		// MD5 を外す
		await page.getByRole('checkbox', { name: 'MD5', exact: true }).click();
		await expect(page.getByTestId('hash-result-md5')).not.toBeVisible();
	});

	test('ファイルアップロードで全選択アルゴリズムの結果が表示されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('hash');
		await toolPage.goto();

		await page.getByRole('tab', { name: 'ファイル' }).click();
		// CRC32 も選択して4アルゴリズム
		await page.getByRole('checkbox', { name: 'CRC32' }).click();
		await page.getByTestId('hash-file-input').setInputFiles(FIXTURE.path);

		await expect(page.getByTestId('hash-result-md5')).toContainText(
			FIXTURE.md5,
		);
		await expect(page.getByTestId('hash-result-sha1')).toContainText(
			FIXTURE.sha1,
		);
		await expect(page.getByTestId('hash-result-sha256')).toContainText(
			FIXTURE.sha256,
		);
		await expect(page.getByTestId('hash-result-crc32')).toContainText(
			FIXTURE.crc32,
		);
	});

	test('ファイル差し替え時に前回の結果がクリアされること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('hash');
		await toolPage.goto();

		await page.getByRole('tab', { name: 'ファイル' }).click();
		await page.getByTestId('hash-file-input').setInputFiles(FIXTURE.path);
		await expect(page.getByTestId('hash-result-sha256')).toContainText(
			FIXTURE.sha256,
		);

		// 別ファイルに差し替えると前回の値は消え、新しい値が表示される
		await page
			.getByTestId('hash-file-input')
			.setInputFiles(
				path.join(process.cwd(), 'tests', 'e2e', 'fixtures', 'utf8_no_bom.csv'),
			);
		await expect(page.getByTestId('hash-result-sha256')).not.toContainText(
			FIXTURE.sha256,
		);
		await expect(page.getByTestId('hash-result-sha256')).toContainText(
			/[0-9a-f]{64}/,
		);
	});

	test('期待値照合: 一致・不一致・判定不能・未選択アルゴリズム', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('hash');
		await toolPage.goto();

		await page.getByLabel('ハッシュ計算するテキスト').fill('abc');
		await expect(page.getByTestId('hash-result-sha256')).toContainText(
			ABC_SHA256,
		);

		const expectedInput = page.getByLabel('期待値との照合', { exact: false });
		const verifyResult = page.getByTestId('hash-verify-result');

		// 一致（大文字・ハイフン混在でも吸収される）
		await expectedInput.fill(ABC_SHA256.toUpperCase());
		await expect(verifyResult).toContainText('一致');
		await expect(verifyResult).not.toContainText('不一致');

		// 不一致
		await expectedInput.fill(`${ABC_SHA256.slice(0, 63)}0`);
		await expect(verifyResult).toContainText('不一致');

		// 判定不能な長さ
		await expectedInput.fill('abcdef1234');
		await expect(verifyResult).toContainText('判定できません');

		// CRC32 長（8桁）はデフォルト未選択 → 自動追加せず案内を表示
		await expectedInput.fill('352441c2');
		await expect(verifyResult).toContainText(
			'対象アルゴリズムを選択してください',
		);
	});

	test('期待値照合: GNU形式のチェックサム行を貼り付けて照合できる', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('hash');
		await toolPage.goto();

		await page.getByLabel('ハッシュ計算するテキスト').fill('abc');
		await expect(page.getByTestId('hash-result-sha256')).toContainText(
			ABC_SHA256,
		);

		const expectedInput = page.getByLabel('期待値との照合', { exact: false });
		const verifyResult = page.getByTestId('hash-verify-result');
		const extracted = page.getByTestId('hash-verify-extracted');

		// テキストモード（空白2個）: 一致し、抽出値とファイル名が表示される
		await expectedInput.fill(`${ABC_SHA256}  sample.txt\n`);
		await expect(verifyResult).toContainText('一致');
		await expect(verifyResult).not.toContainText('不一致');
		await expect(extracted).toContainText(ABC_SHA256);
		await expect(extracted).toContainText('SHA-256');
		await expect(extracted).toContainText('sample.txt');

		// バイナリモード（空白＋*）
		await expectedInput.fill(`${ABC_SHA256} *sample.txt`);
		await expect(verifyResult).toContainText('一致');

		// 値を変更すると不一致
		await expectedInput.fill(`${ABC_SHA256.slice(0, 63)}0  sample.txt`);
		await expect(verifyResult).toContainText('不一致');

		// ファイル名はエスケープされテキストとして表示される
		await expectedInput.fill(`${ABC_SHA256}  <b>x</b>.txt`);
		await expect(extracted).toContainText('<b>x</b>.txt');
		await expect(extracted.locator('b')).toHaveCount(0);

		// 複数行は成功扱いにしない
		await expectedInput.fill(`${ABC_SHA256}  a.txt\n${ABC_SHA256}  b.txt`);
		await expect(verifyResult).toContainText('複数行は照合できません');
		await expect(verifyResult).not.toContainText('一致');
		await expect(extracted).toHaveCount(0);

		// 不完全な行は拒否
		await expectedInput.fill(`${ABC_SHA256} sample.txt`);
		await expect(verifyResult).toContainText('形式が正しくありません');
		await expect(extracted).toHaveCount(0);
	});

	test('コピーと大文字トグルが動作すること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('hash');
		await toolPage.goto();

		await page.getByLabel('ハッシュ計算するテキスト').fill('abc');
		await expect(page.getByTestId('hash-result-sha256')).toContainText(
			ABC_SHA256,
		);

		// 大文字トグル
		await page.getByRole('switch', { name: '大文字で表示' }).click();
		await expect(page.getByTestId('hash-result-sha256')).toContainText(
			ABC_SHA256.toUpperCase(),
		);

		// コピー
		await page
			.getByTestId('hash-result-sha256')
			.getByRole('button', { name: /コピー/ })
			.click();
		await expect(
			page.getByTestId('hash-result-sha256').getByRole('button'),
		).toContainText('コピー済み');
	});

	test('上限超ファイルで日本語エラーが表示されること', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('hash');
		await toolPage.goto();

		await page.getByRole('tab', { name: 'ファイル' }).click();
		// File.prototype.size を偽装して256MB超を再現（実ファイルは作らない）
		await page.evaluate(() => {
			Object.defineProperty(File.prototype, 'size', {
				get: () => 257 * 1024 * 1024,
				configurable: true,
			});
		});
		await page.getByTestId('hash-file-input').setInputFiles(FIXTURE.path);

		await expect(page.getByRole('alert')).toContainText('ファイルサイズが上限');
	});

	test('レスポンシブ表示（375px / 1440px）', async ({
		page,
		createToolPage,
	}) => {
		const toolPage = createToolPage('hash');
		await toolPage.goto();

		await page.setViewportSize({ width: 375, height: 667 });
		const textarea = page.getByLabel('ハッシュ計算するテキスト');
		await expect(textarea).toBeVisible();
		await expect(page.getByRole('checkbox', { name: 'SHA-256' })).toBeVisible();

		await page.setViewportSize({ width: 1440, height: 900 });
		await expect(textarea).toBeVisible();
	});
	test.describe('HMAC（鍵付きハッシュ）', () => {
		// RFC 4231 Test Case 2（鍵 "Jefe"）
		const MESSAGE = 'what do ya want for nothing?';
		const SHA256_HEX =
			'5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843';
		const SHA256_BASE64 = 'W9zBRr9gdU5qBCQmCJV1x1oAPwidJzmDnexYuWTsOEM=';
		const SHA512_HEX =
			'164b7a7bfcf819e2e395fbe73b56e0a387bd64222e831fd610270cd7ea2505549758bf75c05a994a6d034f65f8f0e6fdcaeab1a34d4a6b4b636e070a38bce737';

		test('既知のテストベクタを16進数とBase64で表示し、アルゴリズムと鍵の形式を切り替えられる', async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('hash').goto();
			const panel = page.getByTestId('hmac-panel');
			const hex = panel.getByTestId('hmac-result-hex');
			const base64 = panel.getByTestId('hmac-result-base64');

			await panel.getByLabel('メッセージ').fill(MESSAGE);
			await panel.getByLabel('秘密鍵').fill('Jefe');
			await expect(hex).toContainText(SHA256_HEX);
			await expect(hex).toContainText('HMAC-SHA256');
			await expect(base64).toContainText(SHA256_BASE64);

			await panel.getByRole('combobox', { name: 'アルゴリズム' }).click();
			await page.getByRole('option', { name: 'HMAC-SHA512' }).click();
			await expect(hex).toContainText(SHA512_HEX);
			await expect(hex).toContainText('HMAC-SHA512');

			// 同じ鍵を16進数で入力しても結果は同じ（"Jefe" = 4a656665）
			await panel.getByRole('combobox', { name: '鍵の形式' }).click();
			await page.getByRole('option', { name: '16進数' }).click();
			await panel.getByLabel('秘密鍵').fill('4a656665');
			await expect(hex).toContainText(SHA512_HEX);

			// 上のハッシュ計算の入力とは独立している
			await expect(page.getByTestId('hash-result-sha256')).toContainText('—');
		});

		test('不正な16進数の鍵はエラーを表示し、結果を出さない', async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('hash').goto();
			const panel = page.getByTestId('hmac-panel');
			await panel.getByRole('combobox', { name: '鍵の形式' }).click();
			await page.getByRole('option', { name: '16進数' }).click();
			await panel.getByLabel('メッセージ').fill(MESSAGE);
			await panel.getByLabel('秘密鍵').fill('abc');

			await expect(panel.getByTestId('hmac-key-error')).toContainText('偶数桁');
			await expect(panel.getByLabel('秘密鍵')).toHaveAttribute(
				'aria-invalid',
				'true',
			);
			await expect(panel.getByTestId('hmac-result-hex')).not.toContainText(
				/[0-9a-f]{40}/,
			);

			await panel.getByLabel('秘密鍵').fill('4a656665');
			await expect(panel.getByTestId('hmac-key-error')).toHaveCount(0);
			await expect(panel.getByTestId('hmac-result-hex')).toContainText(
				SHA256_HEX,
			);
		});

		test('鍵とメッセージをURL・localStorageに保存しない', async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('hash').goto();
			const panel = page.getByTestId('hmac-panel');
			const secret = 'super-secret-key-12345';
			await panel.getByLabel('メッセージ').fill('秘密のメッセージ');
			await panel.getByLabel('秘密鍵').fill(secret);
			await expect(panel.getByTestId('hmac-result-hex')).toContainText(
				/[0-9a-f]{64}/,
			);

			expect(page.url()).not.toContain(secret);
			const stored = await page.evaluate(() =>
				JSON.stringify({ ...localStorage, ...sessionStorage }),
			);
			expect(stored).not.toContain(secret);
			expect(stored).not.toContain('秘密のメッセージ');
		});

		for (const width of [375, 1440]) {
			test(`${width}px で横にはみ出さない`, async ({
				page,
				createToolPage,
			}) => {
				await page.setViewportSize({ width, height: 900 });
				await createToolPage('hash').goto();
				const panel = page.getByTestId('hmac-panel');
				await panel.getByLabel('メッセージ').fill(MESSAGE);
				await panel.getByLabel('秘密鍵').fill('Jefe');
				await expect(panel.getByTestId('hmac-result-hex')).toContainText(
					SHA256_HEX,
				);
				await expect
					.poll(() =>
						page.evaluate(
							() => document.documentElement.scrollWidth <= window.innerWidth,
						),
					)
					.toBe(true);
			});
		}
	});

	test.describe('チェックサムリストで一括照合', () => {
		// 期待値は node:crypto で求める（実装と独立）
		const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
		const md5 = (s: string) => createHash('md5').update(s).digest('hex');
		const file = (name: string, content: string) => ({
			name,
			mimeType: 'application/octet-stream',
			buffer: Buffer.from(content),
		});

		test('一致・不一致・未選択・記載なし・読み取れない行を表示する', async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('hash').goto();
			const panel = page.getByTestId('checksum-list-panel');
			const list = [
				'# release checksums',
				`${sha256('alpha')}  ./dist/alpha.zip`,
				`MD5 (beta.txt) = ${md5('beta')}`,
				`${sha256('not-gamma')}  gamma.bin`,
				`${sha256('delta')}  delta.zip`,
				'壊れた行',
			].join('\n');
			await panel.getByLabel('チェックサムリスト').fill(list);
			await panel
				.getByTestId('checksum-list-file-input')
				.setInputFiles([
					file('alpha.zip', 'alpha'),
					file('beta.txt', 'beta'),
					file('gamma.bin', 'gamma'),
					file('extra.log', 'extra'),
				]);

			const summary = panel.getByTestId('checksum-list-summary');
			await expect(summary).toContainText(
				'一致 2件・不一致 1件・ファイル未選択 1件',
			);
			await expect(summary).not.toContainText('計算中');
			await expect(summary).toHaveAttribute('aria-live', 'polite');

			const rows = panel.getByTestId('checksum-list-results').locator('li');
			await expect(rows).toHaveCount(4);
			await expect(rows.nth(0)).toHaveAttribute('data-status', 'match');
			await expect(rows.nth(0)).toContainText('./dist/alpha.zip');
			await expect(rows.nth(1)).toHaveAttribute('data-status', 'match');
			await expect(rows.nth(1)).toContainText('MD5');
			await expect(rows.nth(2)).toHaveAttribute('data-status', 'mismatch');
			await expect(rows.nth(2)).toContainText(sha256('gamma'));
			await expect(rows.nth(3)).toHaveAttribute('data-status', 'missing');

			await expect(panel.getByTestId('checksum-list-unlisted')).toContainText(
				'extra.log',
			);
			const errors = panel.getByTestId('checksum-list-errors');
			await expect(errors).toContainText('6行目');
			await expect(errors).toContainText('壊れた行');

			// リストを後から変えても、必要なアルゴリズムを計算し直して照合する
			await panel
				.getByLabel('チェックサムリスト')
				.fill(`${md5('gamma')}  gamma.bin`);
			await expect(summary).toContainText('一致 1件・不一致 0件');
			await expect(errors).toHaveCount(0);

			// 上の単一ファイルの計算結果には影響しない
			await expect(page.getByTestId('hash-result-sha256')).toContainText('—');
		});

		test('計算中にリストを編集しても、同じファイルを並行して計算し直さない', async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('hash').goto();
			// SHA-256 の呼び出し回数を数え、1回目の完了だけを保留する
			await page.evaluate(() => {
				const digest = crypto.subtle.digest.bind(crypto.subtle);
				const w = window as unknown as { sha256Calls: number };
				w.sha256Calls = 0;
				crypto.subtle.digest = async (algorithm, data) => {
					const result = await digest(algorithm, data);
					if (algorithm === 'SHA-256') {
						w.sha256Calls++;
						if (w.sha256Calls === 1) {
							document.documentElement.dataset.hashPaused = 'true';
							await new Promise<void>((resolve) => {
								window.addEventListener('resume-hash', () => resolve(), {
									once: true,
								});
							});
						}
					}
					return result;
				};
			});
			const panel = page.getByTestId('checksum-list-panel');
			const listInput = panel.getByLabel('チェックサムリスト');
			await listInput.fill(`${sha256('alpha')}  alpha.zip`);
			await panel
				.getByTestId('checksum-list-file-input')
				.setInputFiles([file('alpha.zip', 'alpha')]);
			await expect(page.locator('html')).toHaveAttribute(
				'data-hash-paused',
				'true',
			);

			// 必要なアルゴリズムが変わらない編集（コメント追加）を、解析の待ち時間を挟んで2回行う
			await listInput.fill(`# 1\n${sha256('alpha')}  alpha.zip`);
			await page.waitForTimeout(500);
			await listInput.fill(`# 2\n${sha256('alpha')}  alpha.zip`);
			await page.waitForTimeout(500);
			await resumeHash(page);

			const summary = panel.getByTestId('checksum-list-summary');
			await expect(summary).toContainText('一致 1件・不一致 0件');
			await expect(summary).not.toContainText('計算中');
			expect(
				await page.evaluate(
					() => (window as unknown as { sha256Calls: number }).sha256Calls,
				),
			).toBe(1);
		});

		test('同名ファイルを複数選ぶと判定しない', async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('hash').goto();
			const panel = page.getByTestId('checksum-list-panel');
			await panel
				.getByLabel('チェックサムリスト')
				.fill(`${sha256('one')}  same.txt`);
			await panel
				.getByTestId('checksum-list-file-input')
				.setInputFiles([file('same.txt', 'one'), file('same.txt', 'two')]);
			await expect(panel.getByTestId('checksum-list-summary')).toContainText(
				'同名ファイルが複数 1件',
			);
			await expect(
				panel.getByTestId('checksum-list-results').locator('li'),
			).toHaveAttribute('data-status', 'duplicate-file');
		});

		test('リストとファイル名をURL・localStorageに保存しない', async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('hash').goto();
			const panel = page.getByTestId('checksum-list-panel');
			await panel
				.getByLabel('チェックサムリスト')
				.fill(`${sha256('secret')}  confidential-report.pdf`);
			await panel
				.getByTestId('checksum-list-file-input')
				.setInputFiles([file('confidential-report.pdf', 'secret')]);
			await expect(panel.getByTestId('checksum-list-summary')).toContainText(
				'一致 1件',
			);
			expect(page.url()).not.toContain('confidential');
			const stored = await page.evaluate(() =>
				JSON.stringify({ ...localStorage, ...sessionStorage }),
			);
			expect(stored).not.toContain('confidential');
			expect(stored).not.toContain(sha256('secret'));
		});

		for (const width of [375, 1440]) {
			test(`${width}px で横にはみ出さない`, async ({
				page,
				createToolPage,
			}) => {
				await page.setViewportSize({ width, height: 900 });
				await createToolPage('hash').goto();
				const panel = page.getByTestId('checksum-list-panel');
				await panel
					.getByLabel('チェックサムリスト')
					.fill(
						`${sha256('x')}  very-long-file-name-${'x'.repeat(80)}.zip\n${sha256('y')}  y.zip`,
					);
				await panel
					.getByTestId('checksum-list-file-input')
					.setInputFiles([file('y.zip', 'z')]);
				await expect(panel.getByTestId('checksum-list-summary')).toContainText(
					'不一致 1件',
				);
				await expect
					.poll(() =>
						page.evaluate(
							() => document.documentElement.scrollWidth <= window.innerWidth,
						),
					)
					.toBe(true);
			});
		}
	});

	test.describe('bcrypt', () => {
		test('キーボードで生成・照合しても、フォーカスが押したボタンに残る（#884）', async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('hash').goto();
			const panel = page.getByTestId('bcrypt-panel');
			await panel.getByLabel('パスワード', { exact: true }).fill('secret');
			const generate = panel.getByTestId('bcrypt-generate');
			await generate.focus();
			await page.keyboard.press('Enter');
			const result = panel.getByTestId('bcrypt-result');
			await expect(result).toContainText(/\$2b\$10\$/);
			await expect(generate).toBeFocused();

			const hash = (await result.locator('p').textContent())?.trim() ?? '';
			await panel.getByLabel('照合するパスワード').fill('secret');
			await panel.getByLabel('bcryptハッシュ').fill(hash);
			const verify = panel.getByTestId('bcrypt-verify');
			await verify.focus();
			await page.keyboard.press('Enter');
			await expect(panel.getByTestId('bcrypt-verify-result')).toContainText(
				'一致しました',
			);
			await expect(verify).toBeFocused();
		});
		// OpenBSD / jBCrypt の公開テストベクタ（"U*U"）
		const VECTOR =
			'$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW';
		const isBcryptChunk = (url: string) =>
			new URL(url).pathname.startsWith('/_astro/bcryptjs.');

		test('生成したハッシュを照合でき、ライブラリは欄を使うまで読み込まない', async ({
			page,
			createToolPage,
		}) => {
			const requested: string[] = [];
			page.on('request', (request) => requested.push(request.url()));
			await createToolPage('hash').goto();
			const panel = page.getByTestId('bcrypt-panel');
			await expect(panel).toBeVisible();
			expect(requested.some(isBcryptChunk)).toBe(false);

			await panel
				.getByLabel('パスワード', { exact: true })
				.fill('秘密のパスワード');
			await panel.getByRole('combobox', { name: 'コスト' }).click();
			await page.getByRole('option', { name: '4', exact: true }).click();
			await panel.getByTestId('bcrypt-generate').click();
			const result = panel.getByTestId('bcrypt-result');
			await expect(result).toContainText(/\$2b\$04\$[./A-Za-z0-9]{53}/);
			expect(requested.some(isBcryptChunk)).toBe(true);
			const hash = (await result.locator('p').textContent())?.trim() ?? '';

			const verifyResult = panel.getByTestId('bcrypt-verify-result');
			await panel.getByLabel('照合するパスワード').fill('秘密のパスワード');
			await panel.getByLabel('bcryptハッシュ').fill(hash);
			await panel.getByTestId('bcrypt-verify').click();
			await expect(verifyResult).toContainText('一致しました');

			await panel.getByLabel('照合するパスワード').fill('違うパスワード');
			await expect(verifyResult).not.toContainText('一致');
			await panel.getByTestId('bcrypt-verify').click();
			await expect(verifyResult).toContainText('一致しません');

			// パスワード・ハッシュは保存しない（URL・localStorage）
			expect(page.url()).not.toContain(encodeURIComponent('秘密'));
			const stored = await page.evaluate(() => JSON.stringify(localStorage));
			expect(stored).not.toContain('秘密');
			expect(stored).not.toContain(hash);
		});

		test('既知のベクタ（$2a$）を照合でき、不正な形式はエラーを表示する', async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('hash').goto();
			const panel = page.getByTestId('bcrypt-panel');
			await panel.getByLabel('照合するパスワード').fill('U*U');
			await panel.getByLabel('bcryptハッシュ').fill('$2b$10$abc');
			await expect(panel.getByTestId('bcrypt-hash-error')).toContainText(
				'bcryptハッシュの形式ではありません',
			);
			await expect(panel.getByTestId('bcrypt-verify')).toBeDisabled();

			// 高コストのハッシュは、照合に時間がかかることを先に知らせる
			await panel
				.getByLabel('bcryptハッシュ')
				.fill(`$2b$14$${VECTOR.slice(7)}`);
			await expect(panel.getByTestId('bcrypt-verify-slow')).toContainText(
				'コスト14',
			);

			await panel.getByLabel('bcryptハッシュ').fill(VECTOR);
			await expect(panel.getByTestId('bcrypt-hash-error')).toHaveCount(0);
			await expect(panel.getByTestId('bcrypt-verify-slow')).toHaveCount(0);
			await panel.getByTestId('bcrypt-verify').click();
			await expect(panel.getByTestId('bcrypt-verify-result')).toContainText(
				'一致しました',
			);
		});

		test('72バイトを超えるパスワードは警告する', async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('hash').goto();
			const panel = page.getByTestId('bcrypt-panel');
			const field = panel.getByLabel('パスワード', { exact: true });
			await field.fill('あ'.repeat(24));
			await expect(panel.getByTestId('bcrypt-length-warning')).toHaveCount(0);
			await field.fill('あ'.repeat(25));
			await expect(panel.getByTestId('bcrypt-length-warning')).toContainText(
				'72',
			);
			// 警告はパスワード欄の説明として関連付ける
			await expect(field).toHaveAccessibleDescription(/72/);
		});
	});

	test('入力が空のとき、照合欄は「待っています」ではなく入力を促す（#803）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('hash').goto();
		const result = page.getByTestId('hash-verify-result');
		await page
			.getByLabel(/期待値との照合/)
			.fill('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
		await expect(result).toHaveText(
			'テキストを入力するか、ファイルを選択すると照合します',
		);
		await page.getByPlaceholder(/ハッシュ値を計算するテキスト/).fill('abc');
		await expect(result).toContainText('一致（SHA-256）');
		await page.getByPlaceholder(/ハッシュ値を計算するテキスト/).fill('');
		await expect(result).toHaveText(
			'テキストを入力するか、ファイルを選択すると照合します',
		);
		await page.getByRole('tab', { name: 'ファイル' }).click();
		await expect(result).toHaveText(
			'テキストを入力するか、ファイルを選択すると照合します',
		);
	});

	test('方式ごとの桁数の表が、実際に計算した値の桁数と一致する（#1004）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('hash').goto();
		await expect(
			page.getByRole('heading', { level: 2, name: 'ハッシュ値とは' }),
		).toBeVisible();

		await page.getByRole('tab', { name: 'ファイル' }).click();
		await page.getByTestId('hash-file-input').setInputFiles(FIXTURE.path);
		const table = page.getByRole('table', { name: /方式ごとの桁数/ });
		for (const [name, id] of [
			['SHA-256', 'sha256'],
			['SHA-512', 'sha512'],
			['SHA-1', 'sha1'],
			['MD5', 'md5'],
			['CRC32', 'crc32'],
		]) {
			const checkbox = page.getByRole('checkbox', { name, exact: true });
			if (!(await checkbox.isChecked())) await checkbox.click();
			const result = page.getByTestId(`hash-result-${id}`);
			await expect(result).toContainText(/[0-9a-f]{8,}/);
			const hash = (await result.textContent())?.match(/[0-9a-f]{8,}/)?.[0];
			const row = table.getByRole('row').filter({
				has: page.getByRole('rowheader', { name, exact: true }),
			});
			await expect(row).toContainText(`${hash?.length}桁`);
		}
	});

	test('Windows・Mac・Linuxのコマンドで確認する方法を表示する（#1004）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('hash').goto();
		const section = page.getByRole('region', {
			name: 'コマンドでハッシュ値を確認する方法（Windows・Mac・Linux）',
		});
		for (const [os, sha256, md5] of [
			[
				'Windows（PowerShell）',
				'Get-FileHash "ファイル名" -Algorithm SHA256',
				'Get-FileHash "ファイル名" -Algorithm MD5',
			],
			[
				'Windows（コマンドプロンプト）',
				'certutil -hashfile "ファイル名" SHA256',
				'certutil -hashfile "ファイル名" MD5',
			],
			['Mac（ターミナル）', 'shasum -a 256 "ファイル名"', 'md5 "ファイル名"'],
			['Linux', 'sha256sum "ファイル名"', 'md5sum "ファイル名"'],
		]) {
			const card = section.getByRole('listitem').filter({
				has: page.getByRole('heading', { level: 3, name: os, exact: true }),
			});
			await expect(card.getByRole('code')).toHaveText([sha256, md5]);
		}
	});

	test('説明を足しても、375px幅で横にはみ出さない（#1004）', async ({
		page,
		createToolPage,
	}) => {
		await page.setViewportSize({ width: 375, height: 800 });
		await createToolPage('hash').goto();
		await expect(
			page.getByRole('heading', { name: /コマンドでハッシュ値を確認する方法/ }),
		).toBeVisible();
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
		);
		expect(overflow).toBe(0);
	});

	test('期待値に「sha256:」つきの値や BSD 形式の1行を貼っても照合でき、食い違いは知らせる（#1087）', async ({
		page,
		createToolPage,
	}) => {
		await createToolPage('hash').goto();
		await page.getByLabel('ハッシュ計算するテキスト').fill('abc');
		await expect(page.getByTestId('hash-result-sha256')).toContainText(
			ABC_SHA256,
		);
		const expectedInput = page.getByLabel('期待値との照合', { exact: false });
		const verifyResult = page.getByTestId('hash-verify-result');
		const extracted = page.getByTestId('hash-verify-extracted');

		// GitHub のリリースや Docker の digest の形
		await expectedInput.fill(`sha256:${ABC_SHA256}`);
		await expect(verifyResult).toContainText('一致');
		await expect(verifyResult).not.toContainText('不一致');
		await expect(page.getByTestId('hash-verify-declared')).toContainText(
			'「sha256」から決めました',
		);

		// BSD 形式
		await expectedInput.fill(`SHA256 (abc.txt) = ${ABC_SHA256}`);
		await expect(verifyResult).toContainText('一致');
		await expect(extracted).toContainText('abc.txt');

		// 値が違えば不一致
		await expectedInput.fill(`sha256:${'0'.repeat(64)}`);
		await expect(verifyResult).toContainText('不一致');

		// 名前と桁数の食い違い（途中で切れた値）
		await expectedInput.fill(`sha256:${ABC_SHA256.slice(0, 40)}`);
		await expect(verifyResult).toContainText(
			'「sha256」と書かれていますが、ハッシュ値が40桁です（SHA-256 は64桁）',
		);
		await expect(verifyResult).not.toContainText('一致（');
		await expect(extracted).toHaveCount(0);
	});
});
