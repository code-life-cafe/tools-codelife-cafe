import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import sharp from 'sharp';
import { expect, test } from './fixtures/base.ts';

for (const csv of [
	'カテゴリ,値\n売上,10',
	'カテゴリ,値\nゼロ前,0\n売上,10\nゼロ後,0',
]) {
	test(
		'円グラフの100%の円がプレビュー・SVG・PNGで一致する（#573）: ' +
			csv.split('\n').length +
			'行',
		async ({ page, createToolPage }) => {
			await createToolPage('csv-editor').goto();
			await page.getByRole('textbox').first().fill(csv);
			await page.getByRole('button', { name: 'パースして編集へ' }).click();
			await page.getByRole('tab', { name: /グラフ/ }).click();
			await page.getByRole('tabpanel').getByRole('combobox').first().click();
			await page.getByRole('option', { name: '円グラフ', exact: true }).click();

			const svg = page.getByRole('tabpanel').locator('svg[viewBox]:has(text)');
			const circle = svg.locator('circle');
			await expect(circle).toHaveCount(1);
			await expect(circle).toBeVisible();
			await expect(svg.locator('path')).toHaveCount(0);
			await expect(svg).toContainText('売上: 10');

			const svgDownloadPromise = page.waitForEvent('download');
			await page.getByRole('button', { name: /SVG ダウンロード/ }).click();
			const svgDownload = await svgDownloadPromise;
			const svgText = await readFile(await svgDownload.path(), 'utf-8');
			expect(
				await svg.evaluate((node, text) => {
					const container = document.createElement('div');
					container.innerHTML = text;
					return node.isEqualNode(container.querySelector('svg'));
				}, svgText),
			).toBe(true);

			const pngDownloadPromise = page.waitForEvent('download');
			await page.getByRole('button', { name: /PNG ダウンロード/ }).click();
			const pngDownload = await pngDownloadPromise;
			const { data, info } = await sharp(
				await readFile(await pngDownload.path()),
			)
				.ensureAlpha()
				.raw()
				.toBuffer({ resolveWithObject: true });
			const width = Number(await svg.getAttribute('width'));
			const height = Number(await svg.getAttribute('height'));
			expect(info.width).toBe(width * 2);
			expect(info.height).toBe(height * 2);
			const cx = Number(await circle.getAttribute('cx'));
			const cy = Number(await circle.getAttribute('cy'));
			const radius = Number(await circle.getAttribute('r'));
			const fill = await circle.getAttribute('fill');
			expect(fill).toMatch(/^#[0-9a-f]{6}$/i);
			const rgb = [1, 3, 5].map((i) =>
				Number.parseInt(fill?.slice(i, i + 2) ?? '', 16),
			);
			// 中心と円の四方で、PNGの塗りがプレビューの円と一致する。
			for (const [dx, dy] of [
				[0, 0],
				[0.6, 0],
				[-0.6, 0],
				[0, 0.6],
				[0, -0.6],
			]) {
				const x = Math.round((cx + radius * dx) * 2);
				const y = Math.round((cy + radius * dy) * 2);
				const offset = (y * info.width + x) * info.channels;
				expect([...data.subarray(offset, offset + 4)]).toEqual([...rgb, 255]);
			}
		},
	);
}

test('円グラフを2カテゴリ→絞り込みで1カテゴリ→2カテゴリへ切り替えられる（#573）', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('csv-editor').goto();
	await page
		.getByRole('textbox')
		.first()
		.fill('カテゴリ,値\n売上,3\n売上,7\nその他,5');
	await page.getByRole('button', { name: 'パースして編集へ' }).click();
	const showPie = async () => {
		await page.getByRole('tab', { name: /グラフ/ }).click();
		await page.getByRole('tabpanel').getByRole('combobox').first().click();
		await page.getByRole('option', { name: '円グラフ', exact: true }).click();
	};
	const svg = page.getByRole('tabpanel').locator('svg[viewBox]:has(text)');
	await showPie();
	await expect(svg.locator('path')).toHaveCount(2);
	await expect(svg).toContainText('売上: 10');
	await expect(svg).toContainText('その他: 5');

	await page.getByRole('tab', { name: /絞込・ソート/ }).click();
	await page.getByRole('button', { name: /条件を追加/ }).click();
	await page.getByPlaceholder('値', { exact: true }).fill('売上');
	await showPie();
	await expect(svg.locator('circle')).toHaveCount(1);
	await expect(svg.locator('path')).toHaveCount(0);
	await expect(svg).toContainText('売上: 10');
	await expect(svg).not.toContainText('その他');

	await page.getByRole('tab', { name: /絞込・ソート/ }).click();
	await page.getByRole('button', { name: /条件をクリア/ }).click();
	await showPie();
	await expect(svg.locator('circle')).toHaveCount(0);
	await expect(svg.locator('path')).toHaveCount(2);
	await expect(svg).toContainText('売上: 10');
	await expect(svg).toContainText('その他: 5');
});

test('booleanのfalse条件とneq条件がテーブルとグラフに反映される（#574）', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('csv-editor').goto();
	await page
		.getByRole('textbox')
		.first()
		.fill(
			'カテゴリ,値,有効\n合計,2,true\n合計,3,false\n合計,5,1\n合計,7,0\n合計,100,\n合計,1000,unknown',
		);
	await page.getByRole('button', { name: 'パースして編集へ' }).click();
	await page.getByRole('tab', { name: /絞込・ソート/ }).click();
	await page.getByRole('button', { name: /条件を追加/ }).click();
	await page.getByRole('tabpanel').getByRole('combobox').nth(1).click();
	await page
		.getByRole('option', { name: '有効 (boolean)', exact: true })
		.click();
	await page.getByPlaceholder('値', { exact: true }).fill('false');

	for (const { operator, values, sum } of [
		{ operator: '等しい', values: ['false', '0'], sum: '10' },
		{ operator: '等しくない', values: ['true', '1'], sum: '7' },
	]) {
		await page.getByRole('tab', { name: /絞込・ソート/ }).click();
		await page.getByRole('tabpanel').getByRole('combobox').nth(2).click();
		await page.getByRole('option', { name: operator, exact: true }).click();
		await page.getByRole('tab', { name: /テーブル/ }).click();
		await expect(page.locator('table tbody tr')).toHaveCount(2);
		const cells = page.locator('table tbody input[type="text"]');
		await expect(cells.nth(2)).toHaveValue(values[0]);
		await expect(cells.nth(5)).toHaveValue(values[1]);
		await page.getByRole('tab', { name: /グラフ/ }).click();
		await page.getByRole('tabpanel').getByRole('combobox').first().click();
		await page.getByRole('option', { name: '円グラフ', exact: true }).click();
		await expect(
			page
				.getByRole('tabpanel')
				.locator('svg')
				.filter({ has: page.locator('text') }),
		).toContainText(`合計: ${sum}`);
	}
});

for (const tabName of ['テキスト', 'テーブル', '絞込・ソート', 'グラフ']) {
	for (const failure of ['破損', '上限超過']) {
		test(`${tabName}でXLSXの${failure}が見え、編集とUndoを保持する（#580）`, async ({
			page,
			createToolPage,
		}) => {
			await createToolPage('csv-editor').goto();
			await page
				.getByRole('textbox')
				.first()
				.fill('商品,数量\nりんご,2\nみかん,3');
			await page.getByRole('button', { name: 'パースして編集へ' }).click();
			await page
				.locator('table tbody input[type="text"]')
				.first()
				.fill('りんご（編集）');
			const tab = page.getByRole('tab', { name: tabName, exact: true });
			await tab.click();

			await page.locator('input[type="file"]').setInputFiles({
				name: '読み込み失敗.xlsx',
				mimeType:
					'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
				buffer:
					failure === '破損'
						? Buffer.from('破損XLSX')
						: Buffer.alloc(20 * 1024 * 1024 + 1),
			});
			const alert = page.getByRole('alert');
			await expect(alert).toBeVisible();
			await expect(alert).toContainText(
				failure === '破損'
					? 'ファイルが破損'
					: 'ファイルサイズが制限（20MB）を超えています',
			);
			await expect(alert).toContainText(
				'読み込みに失敗しました。表示中のデータは読み込み前のもので、編集内容は保持されています。',
			);
			await expect(tab).toHaveAttribute('data-state', 'active');

			await page.getByRole('tab', { name: 'テーブル', exact: true }).click();
			await expect(page.locator('table tbody tr')).toHaveCount(2);
			await expect(
				page.locator('table tbody input[type="text"]').first(),
			).toHaveValue('りんご（編集）');
			await page
				.getByRole('button', { name: '元に戻す (Undo)', exact: true })
				.click();
			await expect(
				page.locator('table tbody input[type="text"]').first(),
			).toHaveValue('りんご');

			// 次の正常な読み込みで、古いエラー表示は解消する。
			await page.locator('input[type="file"]').setInputFiles({
				name: '正常.csv',
				mimeType: 'text/csv',
				buffer: Buffer.from('商品,数量\nぶどう,4'),
			});
			await expect(alert).toHaveCount(0);
			await expect(
				page.locator('table tbody input[type="text"]').first(),
			).toHaveValue('ぶどう');
		});
	}
}

test('データ未読込のXLSXエラーでは旧データの案内を表示しない（#580）', async ({
	page,
	createToolPage,
}) => {
	await createToolPage('csv-editor').goto();
	await page.locator('input[type="file"]').setInputFiles({
		name: '破損.xlsx',
		mimeType:
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		buffer: Buffer.from('破損XLSX'),
	});
	await expect(page.getByRole('alert')).toContainText('ファイルが破損');
	await expect(page.getByRole('alert')).not.toContainText('表示中のデータ');
});

test('スマホ幅でも、グラフの見出しが1行で、保存ボタンが画面に収まる（#972）', async ({
	page,
	createToolPage,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await createToolPage('csv-editor').goto();
	await page.getByRole('textbox').first().fill('カテゴリ,値\n売上,3\nその他,5');
	await page.getByRole('button', { name: 'パースして編集へ' }).click();
	await page.getByRole('tab', { name: /グラフ/ }).click();

	const heading = page.getByText('グラフプレビュー', { exact: true });
	await expect(heading).toBeVisible();
	const lines = await heading.evaluate((el) => {
		const range = document.createRange();
		range.selectNodeContents(el);
		return new Set(
			Array.from(range.getClientRects(), (rect) => Math.round(rect.top)),
		).size;
	});
	expect(lines).toBe(1);

	for (const name of ['SVG ダウンロード', 'PNG ダウンロード']) {
		const box = await page.getByRole('button', { name }).boundingBox();
		if (!box) throw new Error(`${name} が表示されていません`);
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(390);
	}
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(390);
});

/** 無圧縮の最小ZIP（.xlsx）を組み立てる。CRCは読み込み側が検証しないため0。 */
function buildStoredZip(files: { name: string; text: string }[]): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;
	for (const file of files) {
		const name = Buffer.from(file.name, 'utf-8');
		const data = Buffer.from(file.text, 'utf-8');
		const local = Buffer.alloc(30 + name.length);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(name.length, 26);
		name.copy(local, 30);
		const central = Buffer.alloc(46 + name.length);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt32LE(data.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt32LE(offset, 42);
		name.copy(central, 46);
		locals.push(local, data);
		centrals.push(central);
		offset += local.length + data.length;
	}
	const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(files.length, 8);
	eocd.writeUInt16LE(files.length, 10);
	eocd.writeUInt32LE(centralSize, 12);
	eocd.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, ...centrals, eocd]);
}

test('日本語の Excel のふりがな・日付書式・時刻だけのセルを正しく読む（#1103）', async ({
	page,
	createToolPage,
}) => {
	const ns =
		'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
	const xlsx = buildStoredZip([
		{
			name: 'xl/workbook.xml',
			text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="社員" sheetId="1" r:id="rId1"/></sheets></workbook>`,
		},
		{
			name: 'xl/_rels/workbook.xml.rels',
			text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
		},
		{
			name: 'xl/sharedStrings.xml',
			text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst ${ns} count="3" uniqueCount="3"><si><t>氏名</t><rPh sb="0" eb="2"><t>シメイ</t></rPh><phoneticPr fontId="1"/></si><si><t>山田太郎</t><rPh sb="0" eb="2"><t>ヤマダ</t></rPh><rPh sb="2" eb="4"><t>タロウ</t></rPh><phoneticPr fontId="1"/></si><si><r><t>東京</t></r><r><rPr><b/></rPr><t xml:space="preserve">都 港区</t></r><rPh sb="0" eb="3"><t>トウキョウト</t></rPh><phoneticPr fontId="1"/></si></sst>`,
		},
		{
			name: 'xl/styles.xml',
			text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet ${ns}><cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="31"/><xf numFmtId="57"/><xf numFmtId="20"/></cellXfs></styleSheet>`,
		},
		{
			name: 'xl/worksheets/sheet1.xml',
			text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet ${ns}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="inlineStr"><is><t>佐藤</t><rPh sb="0" eb="2"><t>サトウ</t></rPh></is></c></row><row r="2"><c r="A2" s="1"><v>46384</v></c><c r="B2" s="2"><v>46384</v></c><c r="C2" s="3"><v>46384</v></c><c r="D2" s="4"><v>0.375</v></c></row></sheetData></worksheet>`,
		},
	]);

	await createToolPage('csv-editor').goto();
	await page.locator('input[type="file"]').setInputFiles({
		name: '社員.xlsx',
		mimeType:
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		buffer: xlsx,
	});
	await expect(page.getByRole('tab', { name: /テーブル/ })).toHaveAttribute(
		'data-state',
		'active',
	);

	// 1行目は見出し。ふりがな（シメイ・ヤマダタロウ など）が混ざらない
	const header = page.locator('table thead');
	for (const name of ['氏名', '山田太郎', '東京都 港区', '佐藤'])
		await expect(header.getByText(name, { exact: true }).first()).toBeVisible();
	await expect(page.locator('table')).not.toContainText(
		/シメイ|ヤマダ|タロウ|トウキョウト|サトウ/,
	);

	// 書式 14・31（yyyy"年"m"月"d"日"）・57（元号）は同じ形の日付、20（h:mm）は時刻だけ
	const cells = page.locator('table tbody input[type="text"]');
	await expect(cells).toHaveCount(4);
	await expect(cells.nth(0)).toHaveValue('2026-12-28');
	await expect(cells.nth(1)).toHaveValue('2026-12-28');
	await expect(cells.nth(2)).toHaveValue('2026-12-28');
	await expect(cells.nth(3)).toHaveValue('09:00:00');
});

test.describe('保存の文字コードとファイル名（#1105）', () => {
	const SJIS_CSV = path.join(
		process.cwd(),
		'tests',
		'e2e',
		'fixtures',
		'shift_jis.csv',
	);
	const saveEncoding = (page: Page) =>
		page.getByRole('combobox', { name: '保存の文字コード' });

	async function save(page: Page) {
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: /^(CSV|TSV)を保存$/ }).click();
		const download = await downloadPromise;
		return {
			name: download.suggestedFilename(),
			bytes: await readFile(await download.path()),
		};
	}

	test.beforeEach(async ({ createToolPage }) => {
		await createToolPage('csv-editor').goto();
	});

	test('Shift_JIS で読み込んだ CSV は、設定を変えずに保存すると Shift_JIS のままで、名前も引き継ぐ', async ({
		page,
	}) => {
		const original = await readFile(SJIS_CSV);
		await page.locator('input[type="file"]').setInputFiles(SJIS_CSV);
		await expect(saveEncoding(page)).toHaveText('Shift_JIS');

		// 1セル直して保存する
		const cell = page.locator('table tbody input[type="text"]').first();
		const before = await cell.inputValue();
		await cell.fill('佐藤花子');
		await cell.blur();

		const saved = await save(page);
		expect(saved.name).toBe('shift_jis_edited.csv');
		// 先頭のバイトは元のファイルと同じ（UTF-8 の BOM や E5 90 8D ではない）
		expect([...saved.bytes.subarray(0, 4)]).toEqual([
			...original.subarray(0, 4),
		]);
		const text = new TextDecoder('shift-jis', { fatal: true }).decode(
			saved.bytes,
		);
		const originalText = new TextDecoder('shift-jis').decode(original);
		expect(text).toContain('佐藤花子');
		// 直したセルのほかは、元のファイルと同じ内容（改行は CRLF で書き出す）
		expect(text.replace('佐藤花子', before).split('\r\n').slice(0, 6)).toEqual(
			originalText.trimEnd().split('\n'),
		);
	});

	test('最後が改行で終わる CSV を読み込んでも空の行が増えず、変えずに保存すると行の数が同じ（#1131）', async ({
		page,
	}) => {
		await page.locator('input[type="file"]').setInputFiles({
			name: 'trailing.csv',
			mimeType: 'text/csv',
			buffer: Buffer.from('name,price\r\napple,100\r\npear,200\r\n', 'utf-8'),
		});
		await expect(page.getByText('全 2 行中 2 行表示 (2 列)')).toBeVisible();
		await expect(page.locator('table tbody input[type="text"]')).toHaveCount(4);
		const saved = await save(page);
		expect(saved.bytes.toString('utf-8')).toBe(
			'name,price\r\napple,100\r\npear,200',
		);
	});

	test('貼り付けたテキストは、Excel で開ける BOM 付きの UTF-8 で edited.csv に保存する', async ({
		page,
	}) => {
		await page.getByRole('textbox').first().fill('名前,金額\n山田,100');
		await page.getByRole('button', { name: 'パースして編集へ' }).click();
		await expect(saveEncoding(page)).toHaveText('UTF-8（BOM付き・Excel向け）');
		const saved = await save(page);
		expect(saved.name).toBe('edited.csv');
		expect([...saved.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		expect(saved.bytes.subarray(3).toString('utf-8')).toBe(
			'名前,金額\r\n山田,100',
		);
	});

	test('UTF-8 のファイルは BOM のあり・なしを保ち、保存の文字コードは選び直せる', async ({
		page,
	}) => {
		const body = '名前,金額\n山田,100\n';
		await page.locator('input[type="file"]').setInputFiles({
			name: 'sales 2026.csv',
			mimeType: 'text/csv',
			buffer: Buffer.from(body, 'utf-8'),
		});
		await expect(saveEncoding(page)).toHaveText('UTF-8（BOMなし）');
		const noBom = await save(page);
		expect(noBom.name).toBe('sales 2026_edited.csv');
		expect([...noBom.bytes.subarray(0, 3)]).toEqual([0xe5, 0x90, 0x8d]);

		// Shift_JIS を選び直す
		await saveEncoding(page).click();
		await page.getByRole('option', { name: 'Shift_JIS' }).click();
		const sjis = await save(page);
		expect([...sjis.bytes.subarray(0, 4)]).toEqual([0x96, 0xbc, 0x91, 0x4f]);

		// BOM 付きの UTF-8 のファイルを読み込むと、BOM 付きに戻る
		await page.locator('input[type="file"]').setInputFiles({
			name: 'bom.tsv',
			mimeType: 'text/tab-separated-values',
			buffer: Buffer.concat([
				Buffer.from([0xef, 0xbb, 0xbf]),
				Buffer.from('名前\t金額\n山田\t100\n', 'utf-8'),
			]),
		});
		await expect(saveEncoding(page)).toHaveText('UTF-8（BOM付き・Excel向け）');
		const bom = await save(page);
		expect(bom.name).toBe('bom_edited.tsv');
		expect([...bom.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
	});

	test('Shift_JIS で表せない文字があると、保存の前に知らせる。続けたときだけ「?」で保存する', async ({
		page,
	}) => {
		let downloadCount = 0;
		page.on('download', () => downloadCount++);
		await page.locator('input[type="file"]').setInputFiles(SJIS_CSV);
		const cell = page.locator('table tbody input[type="text"]').first();
		await cell.fill('𠮷田😀');
		await cell.blur();

		const saveButton = page.getByRole('button', { name: 'CSVを保存' });
		await saveButton.click();
		const dialog = page.getByRole('dialog');
		await expect(
			dialog.getByRole('heading', {
				name: 'Shift_JISで表せない文字が2個あります',
			}),
		).toBeVisible();
		await expect(dialog.getByRole('listitem').nth(0)).toHaveText(
			'「𠮷」（U+20BB7）2行目',
		);
		await expect(dialog.getByRole('listitem').nth(1)).toHaveText(
			'「😀」（U+1F600）2行目',
		);
		expect(downloadCount).toBe(0);

		// やめると保存せず、フォーカスは保存ボタンへ戻る
		await dialog.getByRole('button', { name: 'キャンセル' }).click();
		await expect(dialog).toBeHidden();
		await expect(saveButton).toBeFocused();
		expect(downloadCount).toBe(0);
		await expect(saveEncoding(page)).toHaveText('Shift_JIS');

		// 続けると「?」に置き換えた Shift_JIS
		await saveButton.click();
		let downloadPromise = page.waitForEvent('download');
		await dialog.getByRole('button', { name: '「?」に置き換えて保存' }).click();
		const lossy = await readFile(await (await downloadPromise).path());
		expect(new TextDecoder('shift-jis').decode(lossy)).toContain('?田?');

		// 「UTF-8（BOM付き）で保存」は文字を保ち、選択も切り替わる
		await saveButton.click();
		downloadPromise = page.waitForEvent('download');
		await dialog
			.getByRole('button', { name: 'UTF-8（BOM付き）で保存' })
			.click();
		const utf8 = await readFile(await (await downloadPromise).path());
		expect([...utf8.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		expect(utf8.toString('utf-8')).toContain('𠮷田😀');
		await expect(saveEncoding(page)).toHaveText('UTF-8（BOM付き・Excel向け）');
	});

	test('Excel（.xlsx）から作る CSV は BOM 付きの UTF-8 で、名前はブックの名前を引き継ぐ', async ({
		page,
	}) => {
		await page.locator('input[type="file"]').setInputFiles({
			name: 'staff-list.xlsx',
			mimeType:
				'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			buffer: buildStoredZip([
				{
					name: 'xl/workbook.xml',
					text: '<workbook><sheets><sheet name="Sheet1" sheetId="1"/></sheets></workbook>',
				},
				{
					name: 'xl/worksheets/sheet1.xml',
					text: '<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>氏名</t></is></c></row><row><c r="A2" t="inlineStr"><is><t>山田</t></is></c></row></sheetData></worksheet>',
				},
			]),
		});
		await expect(saveEncoding(page)).toHaveText('UTF-8（BOM付き・Excel向け）');
		const saved = await save(page);
		expect(saved.name).toBe('staff-list_edited.csv');
		expect([...saved.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		expect(saved.bytes.subarray(3).toString('utf-8')).toBe('氏名\r\n山田');
	});
});

for (const width of [320, 390]) {
	test(`保存の文字コードの欄は、${width}px 幅でも横にはみ出さない（#1105）`, async ({
		page,
		createToolPage,
	}) => {
		await page.setViewportSize({ width, height: 800 });
		await createToolPage('csv-editor').goto();
		await page.getByRole('textbox').first().fill('名前,金額\n山田,100');
		await page.getByRole('button', { name: 'パースして編集へ' }).click();
		// いちばん長い選択肢（BOM付き・Excel向け）が表示されている状態
		const select = page.getByRole('combobox', { name: '保存の文字コード' });
		await expect(select).toHaveText('UTF-8（BOM付き・Excel向け）');
		await expect(
			page.getByText('保存の文字コード', { exact: true }),
		).toBeVisible();
		const box = await select.boundingBox();
		if (!box) throw new Error('保存の文字コードの欄が表示されていません');
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(width);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(width);
	});
}
