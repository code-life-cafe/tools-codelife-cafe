import { expect, test } from './fixtures/base';

// 検索で使われている言葉に合わせた題名・見出し・FAQ（Issue #1156）
const PAGES = [
	{
		slug: 'random-sort',
		title: 'ランダム並び替えツール｜順番決め・グループ分け・チーム分け',
		h1: 'ランダム並び替え・グループ分け',
		faq: 'グループ分けやチーム分けはどのように行われますか？',
	},
	{
		slug: 'phone-formatter',
		title: '電話番号変換ツール｜ハイフン付け・国際表記（+81）を一括変換',
		h1: '電話番号変換（ハイフン・国際表記）',
		faq: '電話番号を国際表記にするにはどうすればよいですか？',
	},
	{
		slug: 'uuid',
		title: 'UUID・ULID生成ツール｜v4・v7・nanoidの一括生成と種類の判定',
		h1: 'UUID / ULID 生成ツール',
		faq: 'UUIDにはどのような種類がありますか？',
	},
	{
		slug: 'tax',
		title: '消費税計算ツール｜8%と10%の混在・税込税抜・内税の逆算に対応',
		h1: '消費税・税込計算',
		faq: '税込金額から消費税（内税）を逆算するには？',
	},
	{
		slug: 'pdf-rotate',
		title: 'PDF回転・保存ツール｜1ページだけ・全ページの向きを直す（無料）',
		h1: 'PDF回転',
		faq: 'PDFを回転しても保存されないのはなぜですか？',
	},
	{
		slug: 'image-metadata',
		title:
			'画像メタデータ削除ツール｜Exif・位置情報を一括削除（PNG・JPEG対応）',
		h1: '画像メタデータ削除',
		faq: 'PNGのメタデータも削除できますか？',
	},
	{
		slug: 'favicon',
		title: 'ファビコン作成ツール｜画像からfavicon.ico・PNG一式を無料で生成',
		h1: 'ファビコン作成',
		faq: '作成したファビコンはどのように設置しますか？',
	},
	{
		slug: 'image-text',
		title: '画像文字入れツール｜写真に文字や注釈を追加（縁取り・背景対応）',
		h1: '画像文字入れ',
		faq: '文字のフォントは選べますか？',
	},
	{
		slug: 'image-edit',
		title: '画像トリミング・回転・反転ツール｜比率を指定して一括で切り抜き',
		h1: '画像トリミング・回転・反転',
		faq: '複数の画像をまとめてトリミングできますか？',
	},
	{
		slug: 'image-convert',
		title: '画像形式変換ツール｜WebP・HEIC・AVIFをJPG・PNGに一括変換',
		h1: '画像形式変換',
		faq: 'WebPをJPGやPNGに変換するには？',
	},
] as const;

test.describe('検索流入が少ないツールの題名・説明・FAQ（#1156）', () => {
	for (const { slug, title, h1, faq } of PAGES) {
		test(`/${slug}/`, async ({ page, createToolPage }) => {
			const toolPage = createToolPage(slug);
			await toolPage.goto();

			await expect(page).toHaveTitle(`${title} | CODE:LIFE Tools`);
			await expect(page.getByRole('heading', { level: 1 })).toHaveText(h1);

			const description = await page
				.locator('meta[name="description"]')
				.getAttribute('content');
			const length = description?.length ?? 0;
			expect(length).toBeGreaterThanOrEqual(80);
			expect(length).toBeLessThanOrEqual(120);

			// FAQ はページの表示と JSON-LD の両方に出る
			await expect(page.getByText(faq, { exact: true })).toBeVisible();
			const jsonLd = await page
				.locator('script[type="application/ld+json"]')
				.first()
				.textContent();
			const graph: { '@type': string; mainEntity?: { name: string }[] }[] =
				JSON.parse(jsonLd ?? '{}')['@graph'];
			const faqPage = graph.find((node) => node['@type'] === 'FAQPage');
			expect(faqPage?.mainEntity?.map((q) => q.name)).toContain(faq);
		});
	}
});
