import type { ToolIconName } from './tool-icons';

export type ToolCategory =
	| 'テキスト変換'
	| 'テキスト解析'
	| '開発ツール'
	| '生成ツール'
	| 'ユーティリティ'
	| 'エンコード/デコード'
	| 'データ処理'
	| 'AI'
	| '画像'
	| 'PDF';

export type ToolLlmsFullInfo = {
	useCase: string;
	inputs: string;
	outputs: string;
	options?: string;
};

export type ToolCatalogItem = {
	id: string;
	title: string;
	// サイドメニュー用の短い表示名（省略時は title の末尾の括弧書きを除いたもの）。
	// ページの題名・検索・JSON-LD には使わない。
	navTitle?: string;
	description: string;
	href: string;
	icon: ToolIconName;
	categories: readonly ToolCategory[];
	categoryColor: string;
	span?: 2;
	keywords: readonly string[];
	published?: boolean;
	// 関連ツールのidを優先順で指定（回遊カードで使用）。
	// 省略時・件数不足時は getRelatedTools が同カテゴリ（categories の重なり）で自動補完する。
	related?: readonly string[];
	llmsFull?: ToolLlmsFullInfo;
};

export type PurposeTool = {
	id: string;
	name: string;
	href: string;
};

export type PurposeCategory = {
	// タイトル変更時も時系列比較が壊れないよう計測(top_block_click)に用いる安定ID
	id: string;
	title: string;
	icon: ToolIconName;
	tools: readonly PurposeTool[];
};

export const toolCatalog: readonly ToolCatalogItem[] = [
	{
		id: 'video-compress',
		title: '動画圧縮・リサイズ',
		description:
			'動画を端末内で圧縮。品質・目標容量・解像度指定、トリミング、MP4保存。',
		href: '/video-compress/',
		icon: 'Shrink',
		categories: ['ユーティリティ'],
		categoryColor: 'border-l-primary',
		keywords: ['動画', '圧縮', 'MP4', 'リサイズ', 'トリミング'],
		related: ['image-compress', 'transcribe'],
		llmsFull: {
			useCase: '動画の完全ローカル圧縮・リサイズ・トリミング',
			inputs:
				'MP4/MOV/WebM/MKV動画（256MiB以下、ブラウザーのコーデック対応に依存）',
			outputs: 'MP4（H.264/AAC、128MiB以下）',
			options: '品質、目標容量（推定）、長辺、開始・終了秒、音声削除',
		},
	},
	{
		id: 'zenkaku-hankaku',
		title: '全角↔半角変換',
		description:
			'全角・半角を相互変換。カナ・英字・数字・記号を選択。スペースは記号と連動します。',
		href: '/zenkaku-hankaku/',
		icon: 'ArrowLeftRight',
		categories: ['テキスト変換'],
		categoryColor: 'border-l-primary',
		span: 2,
		keywords: ['全角', '半角', 'カタカナ'],
		related: ['char-count', 'unicode-converter'],
		llmsFull: {
			useCase: 'カタカナ・英数字・記号の全角と半角を相互変換',
			inputs: 'text（変換対象文字列）',
			outputs: '変換後の文字列',
			options:
				'カナ・英字・数字・記号の4項目を選択。スペースは記号と連動。英数字を半角・カナを全角などの用途設定',
		},
	},
	{
		id: 'kana-converter',
		title: 'かな変換（ひらがな⇔カタカナ・ローマ字）',
		description:
			'ひらがな⇔カタカナを相互変換。かな→ローマ字（ヘボン式・訓令式）、ローマ字→かなにも対応。',
		href: '/kana-converter/',
		icon: 'Languages',
		categories: ['テキスト変換'],
		categoryColor: 'border-l-primary',
		keywords: [
			'ひらがな',
			'カタカナ',
			'ローマ字',
			'ヘボン式',
			'訓令式',
			'かな変換',
			'フリガナ',
			'romaji',
		],
		related: ['zenkaku-hankaku', 'char-count', 'unicode-converter'],
		llmsFull: {
			useCase:
				'ひらがな⇔カタカナの相互変換、かな→ローマ字（ヘボン式・訓令式）、ローマ字→ひらがな・カタカナの変換',
			inputs: 'text（変換対象文字列）, 変換の種類（5種類）',
			outputs: '変換後の文字列（漢字・変換できない文字はそのまま）',
			options:
				'ローマ字の方式（ヘボン式・訓令式）、長音「ー」の書き方（ハイフン・母音を重ねる・長音符号）、大文字出力、半角カタカナの変換',
		},
	},
	{
		id: 'char-count',
		title: '文字数カウント',
		description:
			'文字数・バイト数・行数をリアルタイムカウント。Shift-JIS対応。',
		href: '/char-count/',
		icon: 'Calculator',
		categories: ['テキスト解析'],
		categoryColor: 'border-l-accent',
		keywords: [
			'文字数',
			'バイト数',
			'行数',
			'Shift-JIS',
			'文字カウント',
			'文字数カウンター',
			'もじすう',
		],
		related: ['text-diff', 'zenkaku-hankaku'],
		llmsFull: {
			useCase:
				'入力テキストの文字数、バイト数、行数、原稿用紙換算枚数をリアルタイム計測',
			inputs: 'text（解析対象文字列）',
			outputs: '{ charCount: number, byteCount: number, lineCount: number }',
			options: '文字エンコーディング（UTF-8, Shift-JIS）選択',
		},
	},
	{
		id: 'json-formatter',
		title: 'JSON整形',
		description: 'JSONの整形・圧縮・構文チェック。インデント幅も選べます。',
		href: '/json-formatter/',
		icon: 'Braces',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: ['JSON', 'フォーマット', 'バリデーション'],
		related: ['yaml-json-toml', 'json-csv', 'csv-editor'],
		llmsFull: {
			useCase: 'JSON文字列の構文チェック、整形（Pretty Print）、minify（圧縮）',
			inputs: 'jsonString（JSON文字列）',
			outputs: '整形または圧縮されたJSON文字列、エラー詳細',
			options: 'インデントスペース数（2, 4, タブ）切替',
		},
	},
	{
		id: 'json-diff',
		title: 'JSON diff（構造比較）',
		description:
			'2つのJSONを構造で比較し、追加・削除・変更をJSONパス付きで表示。キー順の違いは無視。',
		href: '/json-diff/',
		icon: 'FileDiff',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'JSON',
			'diff',
			'差分',
			'比較',
			'JSON比較',
			'JSON差分',
			'compare',
		],
		related: ['json-formatter', 'text-diff', 'yaml-json-toml'],
		llmsFull: {
			useCase:
				'2つのJSONをキー・値・配列要素の単位で構造比較し、追加・削除・変更を一覧表示',
			inputs: '変更前のJSON文字列、変更後のJSON文字列（各100万文字まで）',
			outputs:
				'差分の一覧（JSONパス、種類: 追加/削除/変更、変更前後の値と型）と件数',
			options: '配列の並び順の違いを無視する',
		},
	},
	{
		id: 'json-to-types',
		title: 'JSON→型定義生成（TypeScript・Zod・JSON Schema）',
		description:
			'サンプルJSONからTypeScriptの型・Zodスキーマ・JSON Schemaを生成。省略可能なキーやnullも推論。',
		href: '/json-to-types/',
		icon: 'FileCode',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'JSON',
			'TypeScript',
			'型定義',
			'interface',
			'Zod',
			'JSON Schema',
			'スキーマ',
			'型生成',
		],
		related: ['json-formatter', 'json-diff', 'yaml-json-toml'],
		llmsFull: {
			useCase:
				'サンプルJSONから値の形を推論し、TypeScriptの型定義・Zodスキーマ・JSON Schema（draft 2020-12）を生成',
			inputs: 'JSON文字列（100万文字・ネスト200段まで）',
			outputs:
				'選んだ形式のコード（TypeScriptのinterface・type、Zodのスキーマ定数とz.inferの型、JSON Schema）',
			options:
				'出力形式（TypeScript / Zod / JSON Schema）、ルートの型名（既定 Root）',
		},
	},
	{
		id: 'jwt-decoder',
		title: 'JWTデコーダー',
		description:
			'JWTのヘッダー・ペイロードをブラウザ内でデコード。署名検証なしで内容確認に使えます。',
		href: '/jwt-decoder/',
		icon: 'Ticket',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: ['JWT', 'JSON Web Token', 'デコード', '認証', 'トークン'],
		related: ['base64', 'url-encoder'],
		llmsFull: {
			useCase:
				'JSON Web Token (JWT) のHeaderおよびPayloadをブラウザ内でBase64URLデコードし表示',
			inputs: 'tokenString（JWTトークン文字列）',
			outputs: '{ header: object, payload: object, isExpired: boolean }',
		},
	},
	{
		id: 'text-diff',
		title: 'テキスト差分比較',
		description:
			'2つのテキストの違いをハイライト表示。行単位・文字単位の切替対応。',
		href: '/text-diff/',
		icon: 'FileDiff',
		categories: ['テキスト解析'],
		categoryColor: 'border-l-accent',
		span: 2,
		keywords: ['diff', '比較', '差分'],
		related: ['char-count', 'json-formatter'],
		llmsFull: {
			useCase:
				'2つのテキスト（比較元・比較先）の差分を計算し視覚的にハイライト表示',
			inputs: 'originalText（比較元）, modifiedText（比較先）',
			outputs: '差分ハイライト結果',
			options: '比較単位（行単位、文字単位）の切替',
		},
	},
	{
		id: 'qr-generator',
		title: 'QRコード生成',
		description:
			'URLやテキストからQRコードを即座に生成。サイズ・色のカスタマイズ可能。',
		href: '/qr-generator/',
		icon: 'QrCode',
		categories: ['生成ツール'],
		categoryColor: 'border-l-chart-3',
		keywords: ['QR', 'コード'],
		related: ['qr-reader', 'dummy-data', 'url-encoder'],
		llmsFull: {
			useCase: '入力されたURLやテキストからQRコード画像を生成しダウンロード',
			inputs: 'text（URLまたは文字列）',
			outputs: 'PNG/SVG形式のQRコード画像',
			options: '画像サイズ、前景色/背景色、誤り訂正レベル指定',
		},
	},
	{
		id: 'denshi-inkan',
		title: '電子印鑑 作成',
		description:
			'名前や社名から、丸印・角印・日付印の画像を作成。背景が透明なPNG・SVGで保存。',
		href: '/denshi-inkan/',
		icon: 'Stamp',
		categories: ['生成ツール'],
		categoryColor: 'border-l-chart-3',
		keywords: [
			'電子印鑑',
			'印鑑',
			'はんこ',
			'ハンコ',
			'判子',
			'印影',
			'認印',
			'丸印',
			'角印',
			'社印',
			'日付印',
			'データ印',
		],
		related: ['image-to-pdf', 'qr-generator', 'wareki-converter'],
		llmsFull: {
			useCase:
				'氏名・社名から、丸印（認印）・角印（社印）・日付印の画像をブラウザ内で作成（電子署名のような本人確認・改ざん検知の効力はない）',
			inputs:
				'丸印は氏名（1行6文字、2行まで）、角印は社名（改行なしなら自動で配置）、日付印は上段・日付・下段',
			outputs: '背景が透明なPNG（200〜1600px）、SVG（文字は輪郭）',
			options:
				'書体（太明朝・楷書・ゴシック）、色、枠の太さ、文字の大きさ、角印の縦書き・横書きと末尾の「印」「之印」、日付の書き方（西暦・和暦）',
		},
	},
	{
		id: 'qr-reader',
		title: 'QRコード読み取り',
		description:
			'パソコンの画像・スクショの貼り付けやカメラからQRコードを読み取り。URL・Wi-Fiも判定。',
		href: '/qr-reader/',
		icon: 'ScanLine',
		categories: ['ユーティリティ'],
		categoryColor: 'border-l-chart-2',
		keywords: [
			'QR',
			'コード',
			'読み取り',
			'スキャン',
			'カメラ',
			'パソコン',
			'画像',
			'スクショ',
			'スクリーンショット',
		],
		related: ['qr-generator', 'qr-restore', 'url-encoder'],
		llmsFull: {
			useCase:
				'カメラ映像または画像ファイルからQRコードを読み取り、内容を一覧表示',
			inputs:
				'カメラ映像、または画像（PNG/JPG/WEBP/GIF。ファイル選択・ドラッグ＆ドロップ・貼り付け）',
			outputs:
				'読み取ったテキスト一覧（URL/Wi-Fi/連絡先/テキスト判定付き）、CSVエクスポート',
			options: '自動保存のON/OFF、CSVエクスポート',
		},
	},
	{
		id: 'qr-restore',
		title: 'QRコード復元',
		description:
			'汚れ・かすれ・不鮮明で読めないQRコード画像を、13通りの補正を自動で試して読み取り。',
		href: '/qr-restore/',
		icon: 'ScanSearch',
		categories: ['ユーティリティ', '画像'],
		categoryColor: 'border-l-chart-2',
		keywords: ['QR', '復元', '読み取れない', '汚れ', 'かすれ', '補正'],
		related: ['qr-reader', 'qr-generator', 'image-ocr'],
		llmsFull: {
			useCase:
				'通常の読み取りで失敗するQRコード画像に、コントラスト補正・二値化・ノイズ除去などの前処理を順に試して読み取る',
			inputs: '画像ファイル1枚（PNG/JPEG/WebP、20MB以下）',
			outputs:
				'読み取ったテキスト、成功した補正手法、補正後の画像、試した手法の一覧',
			options: 'なし（13通りの補正を自動で順に試す）',
		},
	},
	{
		id: 'qr-encrypt',
		title: '暗号化QR生成・復号',
		description:
			'テキストをパスフレーズでAES-256-GCM暗号化しQRコード化。QR読み取り＋パスフレーズで復号も可能。',
		href: '/qr-encrypt/',
		icon: 'Lock',
		categories: ['生成ツール', 'ユーティリティ'],
		categoryColor: 'border-l-chart-3',
		keywords: [
			'QR',
			'暗号化',
			'AES',
			'AES-256',
			'パスフレーズ',
			'2FA',
			'リカバリコード',
		],
		related: ['qr-generator', 'qr-reader', 'cipher'],
		llmsFull: {
			useCase:
				'テキストをパスフレーズでAES-256-GCM暗号化してQRコード化、またはQRを読み取ってパスフレーズで復号',
			inputs:
				'平文テキストとパスフレーズ（暗号化）、またはQR画像/カメラ映像とパスフレーズ（復号）',
			outputs: '暗号化QRコード画像（PNG/SVG）、または復号された平文テキスト',
			options: '暗号化⇔復号のタブ切替',
		},
	},
	{
		id: 'wareki-converter',
		title: '和暦↔西暦変換',
		description: '弘化〜令和の和暦と西暦を相互変換。干支・年齢も同時表示。',
		href: '/wareki-converter/',
		icon: 'CalendarDays',
		categories: ['ユーティリティ'],
		categoryColor: 'border-l-chart-2',
		keywords: ['和暦', '西暦', '元号', '年齢'],
		related: ['tax', 'cipher'],
		llmsFull: {
			useCase: '和暦（弘化〜令和）と西暦の相互変換および年齢・干支計算',
			inputs: 'year（年数値または和暦表記）',
			outputs:
				'{ westernYear: number, japaneseYear: string, eto: string, age: number }',
		},
	},
	{
		id: 'case-converter',
		title: 'ケース変換・slug生成',
		description:
			'camelCase・snake_case・kebab-caseなど10形式へ一括変換。URL用のslugも生成できます。',
		href: '/case-converter/',
		icon: 'Type',
		categories: ['開発ツール', 'テキスト変換'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'ケース変換',
			'キャメルケース',
			'スネークケース',
			'ケバブケース',
			'パスカルケース',
			'camelCase',
			'snake_case',
			'kebab-case',
			'slug',
			'命名規則',
			'大文字',
			'小文字',
		],
		related: ['kana-converter', 'zenkaku-hankaku', 'url-encoder'],
		llmsFull: {
			useCase:
				'文字列のケース変換（camelCase・PascalCase・snake_case・CONSTANT_CASE・kebab-case・Train-Case・dot.case・Title Case・小文字・大文字）とURL用slugの生成',
			inputs: 'text（変換対象文字列。複数行は1行ずつ変換）',
			outputs: '10形式それぞれの変換結果と、slug',
			options:
				'slugの区切り文字（ハイフン・アンダースコア）、ASCII以外の文字を取り除くかどうか',
		},
	},
	{
		id: 'business-days',
		title: '営業日計算（祝日対応）',
		description:
			'土日・日本の祝日を除いた営業日数と、N営業日後の日付を計算。年末年始や独自の休業日も設定可能。',
		href: '/business-days/',
		icon: 'CalendarDays',
		categories: ['ユーティリティ'],
		categoryColor: 'border-l-chart-2',
		keywords: [
			'営業日',
			'営業日数',
			'祝日',
			'振替休日',
			'納期',
			'期日',
			'日数計算',
		],
		related: ['wareki-converter', 'unix-time', 'tax'],
		llmsFull: {
			useCase:
				'2つの日付の間の営業日数の計算、N営業日後（前）の日付の計算（日本の祝日・振替休日・定休日・独自の休業日を除外）',
			inputs:
				'開始日と終了日、または起算日と営業日数（-5000〜5000）。対応範囲は2007年〜2099年',
			outputs: '営業日数、または日付（曜日付き）と、除外した祝日・休業日の一覧',
			options:
				'定休日の曜日、祝日を休みにする、年末年始（12月29日〜1月3日）を休みにする、開始日を数える、独自の休業日',
		},
	},
	{
		id: 'url-encoder',
		title: 'URLエンコード/デコード',
		description:
			'日本語を含むURLやクエリを安全に双方向変換。コンポーネント/フルURLモード対応。',
		href: '/url-encoder/',
		icon: 'Link',
		categories: ['エンコード/デコード'],
		categoryColor: 'border-l-primary',
		keywords: ['URL', 'encodeURI', 'decodeURI', 'パーセントエンコード'],
		related: ['base64', 'unicode-converter'],
		llmsFull: {
			useCase: '文字列のパーセントエンコード（URLエンコード）およびデコード',
			inputs: 'text（対象文字列）, mode（encode | decode）',
			outputs: '変換後文字列',
			options: 'encodeURI component / full URI モード切替',
		},
	},
	{
		id: 'base64',
		title: 'Base64エンコード/デコード',
		navTitle: 'Base64変換',
		description:
			'テキスト・ファイルのBase64エンコード/デコードをブラウザ内で実行。',
		href: '/base64/',
		icon: 'Binary',
		categories: ['ユーティリティ'],
		categoryColor: 'border-l-chart-2',
		keywords: ['Base64', 'エンコード', 'デコード'],
		related: ['url-encoder', 'image-base64', 'cipher', 'bookmarklet'],
		llmsFull: {
			useCase: 'テキストやバイナリファイルのBase64エンコードおよびデコード',
			inputs: 'content（テキストまたはファイル）, mode（encode | decode）',
			outputs: 'Base64文字列またはデコード結果データ',
		},
	},
	{
		id: 'regex-tester',
		title: '正規表現テスター',
		description:
			'正規表現のリアルタイムテスト・マッチ確認・置換。よく使うパターン集付き。',
		href: '/regex-tester/',
		icon: 'Regex',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: ['正規表現', 'regex', '置換'],
		related: ['sql-formatter', 'json-formatter'],
		llmsFull: {
			useCase:
				'JavaScript正規表現のマッチングテスト、キャプチャグループ検証、文字列置換',
			inputs: 'pattern（正規表現）, flags（フラグ）, text（対象文字列）',
			outputs: 'マッチ結果一覧、グループ抽出値、置換後文字列',
		},
	},
	{
		id: 'sql-formatter',
		title: 'SQL整形・フォーマッター',
		navTitle: 'SQL整形',
		description:
			'SQLの整形・圧縮をブラウザ内で実行。MySQL/PostgreSQL等の方言対応。',
		href: '/sql-formatter/',
		icon: 'Database',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: ['SQL', 'MySQL', 'PostgreSQL'],
		related: ['json-formatter', 'regex-tester'],
		llmsFull: {
			useCase: 'SQLクエリの自動インデント整形および1行圧縮（minify）',
			inputs: 'sqlText（SQLクエリ文字列）',
			outputs: '整形済みSQL文字列',
			options: 'SQL方言（Standard, MySQL, PostgreSQL）指定',
		},
	},
	{
		id: 'dummy-data',
		title: 'ダミーデータ生成',
		description:
			'日本語の氏名・住所・電話番号等のダミーデータを一括生成。JSON/CSVなど出力。',
		href: '/dummy-data/',
		icon: 'Dices',
		categories: ['生成ツール'],
		categoryColor: 'border-l-chart-3',
		keywords: ['テストデータ', 'JSON', 'CSV'],
		related: ['csv-editor', 'json-csv'],
		llmsFull: {
			useCase:
				'テスト開発用の日本語ダミー情報（名前、住所、メール、電話番号等）の一括生成',
			inputs: 'count（件数）, fields（取得フィールド一覧）',
			outputs: 'JSONまたはCSV形式のテストデータセット',
		},
	},
	{
		id: 'masking',
		title: '個人情報マスキング',
		description:
			'メール・電話番号・カード番号等の個人情報を自動検出してマスキング。',
		href: '/masking/',
		icon: 'Shield',
		categories: ['データ処理'],
		categoryColor: 'border-l-chart-4',
		keywords: ['個人情報', 'マスキング', 'メール', '電話番号'],
		related: ['image-mosaic', 'dummy-data'],
		llmsFull: {
			useCase:
				'テキスト中の個人情報（メール、電話番号、クレジットカード番号、マイナンバー等）を自動検出・伏字化',
			inputs: 'text（対象文章）',
			outputs: 'マスキング済み文章',
			options: '対象項目の選択、伏字文字（*や[MASK]）の変更',
		},
	},
	{
		id: 'ai-spreadsheet-prompt',
		title: 'AI表データプロンプト生成',
		description:
			'CSV・TSV・Excel貼り付けデータを、AIに渡しやすい分析プロンプトへ変換。',
		href: '/ai-spreadsheet-prompt/',
		icon: 'Bot',
		categories: ['データ処理'],
		categoryColor: 'border-l-chart-4',
		span: 2,
		keywords: [
			'AI',
			'CSV',
			'TSV',
			'Excel',
			'プロンプト',
			'エクセル',
			'スプレッドシート',
		],
		related: ['csv-editor', 'json-csv', 'csv-fixer'],
		llmsFull: {
			useCase:
				'CSV、TSV、Excel貼り付け表データからAIチャット向けの分析・要約・変換プロンプトを生成',
			inputs: 'tableText（CSV/TSV/Excel貼り付けデータ）, task（依頼内容）',
			outputs: 'Markdown表と出力条件を含むAI向けプロンプト',
			options: '入力形式の自動判定、依頼内容、最大行数、自由指示',
		},
	},
	{
		id: 'csv-editor',
		title: 'CSVビューア/エディタ',
		description:
			'CSV/TSV/Excel(.xlsx)をブラウザ上で表示・編集・フィルタ・ソート・グラフ化。',
		href: '/csv-editor/',
		icon: 'Table',
		categories: ['データ処理'],
		categoryColor: 'border-l-chart-4',
		span: 2,
		keywords: [
			'CSV',
			'TSV',
			'Excel',
			'xlsx',
			'フィルタ',
			'ソート',
			'グラフ',
			'表',
			'編集',
			'エクセル',
		],
		related: ['csv-fixer', 'json-csv', 'phone-formatter'],
		llmsFull: {
			useCase:
				'CSV/TSV/Excel(.xlsx)ファイルのテーブル閲覧、複数条件フィルタ、マルチカラムソート、SVGグラフ化、行列編集・エクスポート',
			inputs: 'file（.csv/.tsv/.xlsxファイル）または直接入力データ',
			outputs: '編集済みCSV/TSVファイル、JSON、SVG/PNGグラフ画像',
		},
	},
	{
		id: 'unicode-converter',
		title: 'ユニコード変換',
		description:
			'テキストとユニコードエスケープシーケンス（\\uXXXX）を相互変換。',
		href: '/unicode-converter/',
		icon: 'Hash',
		categories: ['テキスト変換'],
		categoryColor: 'border-l-primary',
		keywords: ['Unicode', 'ユニコード', '\\uXXXX'],
		related: ['zenkaku-hankaku', 'url-encoder'],
		llmsFull: {
			useCase: '文字列とUnicodeエスケープシーケンス（\\uXXXX）の相互変換',
			inputs: 'text（対象文字列）, mode（encode | decode）',
			outputs: '変換後文字列',
		},
	},
	{
		id: 'csv-fixer',
		title: 'CSV文字化け修復',
		description:
			'CSVのShift_JIS文字化けをブラウザで即座に修復。自動検出・BOM付与対応。',
		href: '/csv-fixer/',
		icon: 'Wrench',
		categories: ['データ処理'],
		categoryColor: 'border-l-chart-4',
		keywords: ['CSV', '文字化け', 'Shift_JIS', 'BOM', 'エクセル'],
		related: ['csv-editor', 'json-csv', 'mojibake'],
		llmsFull: {
			useCase:
				'Excel等で文字化けしたShift_JIS CSVの文字コードをUTF-8に変換・修復',
			inputs: 'file（文字化けCSVファイル）',
			outputs: '修復済みBOM付きUTF-8 CSVファイル',
		},
	},
	{
		id: 'mojibake',
		title: '文字化け変換・解読',
		description:
			'「縺薙ｓ縺ｫ縺｡縺ｯ」のような文字化けを貼り付けて元の文に変換・復元。文章をわざと文字化けさせる変換と、原因の早見表つき。',
		href: '/mojibake/',
		icon: 'Languages',
		categories: ['テキスト変換'],
		categoryColor: 'border-l-primary',
		keywords: [
			'文字化け',
			'文字化け 変換',
			'文字化け 解読',
			'文字化け 復元',
			'文字化け 作成',
			'文字コード',
			'Shift_JIS',
			'UTF-8',
			'EUC-JP',
			'mojibake',
		],
		related: ['csv-fixer', 'unicode-converter', 'url-encoder'],
		llmsFull: {
			useCase:
				'文字コードの取り違えで文字化けしたテキスト（UTF-8をShift_JISやWindows-1252として読んだもの等）を貼り付けて、元の文の候補を復元。逆に、ふつうの文章を7通りの取り違えで文字化けさせ、元に戻せるかを確認。文字化けの見た目・原因・復元可否の早見表つき',
			inputs:
				'文字化けしたテキスト（20,000文字以内）、または文字化けさせたい文章（5,000文字以内）',
			outputs:
				'復元した文の候補（日本語らしい順、最大5件）と、何を何として読み違えたかの説明、復元できなかった箇所の数。文字化けを作る場合は、取り違え方ごとの表示と、元に戻せるかの判定',
		},
	},
	{
		id: 'phone-formatter',
		title: '電話番号変換（ハイフン・国際表記）',
		description:
			'日本の電話番号をE.164・国際表記・国内表記に即変換。CSV一括変換対応。',
		href: '/phone-formatter/',
		icon: 'Phone',
		categories: ['データ処理'],
		categoryColor: 'border-l-chart-4',
		keywords: [
			'電話番号',
			'E.164',
			'CSV',
			'ハイフン',
			'国際表記',
			'電話番号フォーマッタ',
		],
		related: ['zipcode', 'masking', 'csv-editor'],
		llmsFull: {
			useCase:
				'日本の電話番号文字列を正規化し、ハイフン区切り表記や国際表記（+81）に変換',
			inputs: 'phoneNumbers（単一文字列またはCSVファイル）',
			outputs: 'フォーマット済み電話番号一覧',
		},
	},
	{
		id: 'cipher',
		title: '暗号化・難読化',
		description:
			'英字・かなのシーザー暗号（対応表・復号候補つき）、ROT13・反転・モールス信号（欧文・和文）、五十音座標、文字↔数字をブラウザ内で変換。遊び・学習向け。',
		href: '/cipher/',
		icon: 'KeyRound',
		categories: ['ユーティリティ'],
		categoryColor: 'border-l-chart-2',
		keywords: [
			'暗号',
			'難読化',
			'ROT13',
			'モールス信号',
			'シーザー暗号',
			'解読',
			'対応表',
			'五十音表',
			'ポケベル',
			'A1Z26',
		],
		related: ['base64', 'wareki-converter'],
		llmsFull: {
			useCase:
				'遊び・学習向けのシーザー暗号（シフトに連動する対応表と全シフトの復号候補）・ROT13による簡易難読化、文字列反転、モールス信号（欧文・和文かな、morse は欧文が既定）、五十音表の座標（2桁の数字、濁点04・半濁点05）、文字↔数字（A=1〜Z=26、あ=1〜ん=46）の変換と復号。秘密情報の保護には使えない',
			inputs:
				'text（文字列）, algorithm（caesar | rot13 | reverse | morse | kana-grid | number）, mode（encode | decode）, shift（caesarのみ）, charset（numberのみ: latin | kana）',
			outputs: '変換後テキスト',
		},
	},
	{
		id: 'json-csv',
		title: 'JSON ↔ CSV 変換',
		description:
			'JSONとCSVを相互変換。ネスト展開・型推論・Excel文字化け対策のBOM付きUTF-8出力に対応。',
		href: '/json-csv/',
		icon: 'Repeat',
		categories: ['データ処理'],
		categoryColor: 'border-l-chart-4',
		keywords: ['JSON', 'CSV', '変換', 'BOM', 'Excel', 'フラット化', 'エクセル'],
		related: ['csv-editor', 'json-formatter', 'yaml-json-toml'],
		llmsFull: {
			useCase: 'JSONオブジェクト配列とCSVテーブルデータの双方向相互変換',
			inputs: 'data（JSON文字列またはCSVデータ）, mode（json2csv | csv2json）',
			outputs: '変換後データ文字列',
			options: 'BOM付与、ヘッダー行有無、区切り文字指定',
		},
	},
	{
		id: 'xml-formatter',
		title: 'XML整形・XML⇔JSON変換',
		navTitle: 'XML整形・JSON変換',
		description:
			'XMLを見やすく整形・圧縮。XML→JSON、JSON→XMLの変換と構文エラーの位置表示に対応。',
		href: '/xml-formatter/',
		icon: 'FileCode',
		categories: ['開発ツール', 'データ処理'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'XML',
			'整形',
			'フォーマット',
			'圧縮',
			'XML JSON 変換',
			'構文チェック',
			'pretty print',
		],
		related: ['json-formatter', 'yaml-json-toml', 'json-csv'],
		llmsFull: {
			useCase:
				'XMLの整形（インデント）・圧縮、XML→JSON変換、JSON→XML変換、XMLの構文（整形式）チェック',
			inputs: 'XML文字列、またはJSON文字列（200万文字まで）',
			outputs:
				'整形または圧縮したXML、JSON（属性は@名前、文字は#text）、エラー時は行・文字位置付きのメッセージ',
			options: '変換の種類（4種類）、インデント（スペース2・4、タブ）',
		},
	},
	{
		id: 'yaml-json-toml',
		title: 'YAML ⇔ JSON ⇔ TOML 変換',
		navTitle: 'YAML・JSON・TOML変換',
		description:
			'YAML・JSON・TOMLを相互変換。構文エラーは行・列付きの日本語で表示。インデント幅・キーソートにも対応。',
		href: '/yaml-json-toml/',
		icon: 'Shuffle',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'YAML',
			'JSON',
			'TOML',
			'変換',
			'Kubernetes',
			'GitHub Actions',
			'Cargo.toml',
		],
		related: ['json-formatter', 'json-csv'],
		llmsFull: {
			useCase:
				'YAML・JSON・TOML間の相互変換、および同一形式内での整形（インデント調整・キーソート）',
			inputs: 'text（YAML/JSON/TOML文字列）, from/to（変換元・変換先の形式）',
			outputs:
				'変換後の文字列、構文エラー時は行・列付きの日本語エラーメッセージ',
			options: 'インデント幅（2, 4, コンパクト）、キーソートのON/OFF',
		},
	},
	{
		id: 'bookmarklet',
		title: 'ブックマークレット変換（JS ⇔ Bookmarklet）',
		description:
			'JavaScript ⇔ ブックマークレット（javascript: URL）を双方向変換。IIFEラップ・minify・外部スクリプト挿入に対応。',
		href: '/bookmarklet/',
		icon: 'Bookmark',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'ブックマークレット',
			'bookmarklet',
			'javascript:',
			'IIFE',
			'minify',
		],
		related: ['base64', 'hash', 'url-encoder'],
		llmsFull: {
			useCase:
				'JavaScriptコードとブックマークレット（javascript: URL）の双方向変換。IIFEラップ・minify・外部スクリプト挿入オプション付き',
			inputs:
				'code（JavaScriptまたはbookmarklet文字列）, direction（auto | encode | decode）',
			outputs: 'bookmarklet（javascript: URL）またはJavaScriptコード',
			options: 'IIFEラップON/OFF、MinifyON/OFF、外部スクリプトURL（任意）',
		},
	},
	{
		id: 'hash',
		title: 'ハッシュ値計算',
		description:
			'MD5・SHA-256等のハッシュ値をテキスト・ファイルから計算。ファイルの改ざん・破損チェックに。',
		href: '/hash/',
		icon: 'Fingerprint',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'ハッシュ',
			'MD5',
			'SHA-256',
			'チェックサム',
			'CRC32',
			'改ざん',
			'bcrypt',
			'SHA-1',
			'SHA-512',
			'HMAC',
		],
		related: ['color', 'jwt-decoder', 'sql-formatter'],
		llmsFull: {
			useCase: '文字列のMD5/SHA-256/SHA-512ハッシュ値をブラウザ内で計算',
			inputs: 'text（文字列）, algorithm（md5 | sha-256 | sha-512）',
			outputs: '{ hash: string }',
			options: 'algorithm でハッシュアルゴリズム切替',
		},
	},
	{
		id: 'bg-remove',
		title: '背景削除',
		description:
			'AIがブラウザ内で画像の背景を自動削除。画像はアップロードされません。',
		href: '/bg-remove/',
		icon: 'ImageMinus',
		categories: ['AI', '画像'],
		categoryColor: 'border-l-chart-5',
		keywords: [
			'背景削除',
			'透過',
			'AI',
			'画像',
			'アップロード不要',
			'背景透明',
			'背景を消す',
		],
		related: [
			'upscale',
			'image-mosaic',
			'image-text',
			'image-compress',
			'image-convert',
		],
		llmsFull: {
			useCase:
				'WebWorker上のAIモデル（MODNet・BEN2）を用いて画像の被写体を切り抜き背景を透過処理',
			inputs: 'imageFile（画像ファイル）',
			outputs: '背景が透過されたPNG画像',
		},
	},
	{
		id: 'upscale',
		title: '画像アップスケール',
		description: 'ブラウザ内AIで高解像度化・ノイズ除去。データは外部送信なし。',
		href: '/upscale/',
		icon: 'Sparkles',
		categories: ['AI', '画像'],
		categoryColor: 'border-l-chart-5',
		keywords: [
			'アップスケール',
			'高解像度化',
			'高画質化',
			'ノイズ除去',
			'超解像',
			'解像度',
			'Real-ESRGAN',
			'画像',
			'2x',
			'4x',
			'アップロード不要',
			'拡大',
		],
		related: ['bg-remove', 'image-compress', 'image-convert'],
		llmsFull: {
			useCase:
				'WebWorker上のAIモデル（Real-ESRGAN）でブラウザ内アップスケール（2x/4x）・ノイズ除去',
			inputs: 'imageFile（画像ファイル）',
			outputs: '高解像度化された画像（PNG / WebP）',
		},
	},
	{
		id: 'transcribe',
		title: '文字起こし（ローカル）',
		description:
			'会議録音や動画をブラウザ内AIで文字起こし。音声はこの端末から出ません。',
		href: '/transcribe/',
		icon: 'AudioLines',
		categories: ['AI'],
		categoryColor: 'border-l-chart-5',
		span: 2,
		keywords: [
			'文字起こし',
			'書き起こし',
			'音声認識',
			'議事録',
			'字幕',
			'SRT',
			'VTT',
			'Whisper',
			'mp3',
			'm4a',
			'アップロード不要',
		],
		related: ['bg-remove', 'upscale', 'char-count'],
		llmsFull: {
			useCase:
				'WebWorker上のAIモデル（Whisper ONNX）でブラウザ内文字起こし。音声・テキストを外部送信しない',
			inputs: 'audioFile（mp3 / wav / m4a / mp4、15分以内）',
			outputs: 'タイムスタンプ付きテキスト（TXT / SRT / VTT）',
			options:
				'モデルサイズ（tiny / base / small）、言語（日本語固定 / 自動判定）',
		},
	},
	{
		id: 'image-mosaic',
		title: '画像モザイク・ぼかし',
		description:
			'四角形/円形のモザイク・ぼかしと絵文字・任意画像スタンプで安全にマスキング。画像はアップロードされません。',
		href: '/image-mosaic/',
		icon: 'SquareDashed',
		categories: ['画像'],
		categoryColor: 'border-l-chart-5',
		keywords: [
			'モザイク',
			'ぼかし',
			'画像',
			'マスキング',
			'スクリーンショット',
			'ピクセル化',
			'円形',
			'絵文字スタンプ',
			'画像スタンプ',
		],
		related: ['image-text', 'image-metadata', 'image-compress'],
		llmsFull: {
			useCase: '画像上の指定領域に対するモザイク・ぼかし処理およびスタンプ付与',
			inputs: 'imageFile（画像ファイル）, maskRegions（マスク範囲リスト）',
			outputs: '編集済み画像ファイル',
		},
	},
	{
		id: 'image-text',
		title: '画像文字入れ',
		description:
			'画像への文字入れ・注釈をブラウザで。縁取り・背景ボックス・ドラッグ配置に対応。',
		href: '/image-text/',
		icon: 'Type',
		categories: ['画像'],
		categoryColor: 'border-l-chart-5',
		keywords: [
			'テキスト',
			'文字入れ',
			'画像',
			'注釈',
			'キャプション',
			'画像テキスト挿入',
		],
		related: ['image-mosaic', 'image-edit', 'image-compress'],
		llmsFull: {
			useCase: '画像上に任意のフォント・色・縁取りでテキストや注釈を追加合成',
			inputs: 'imageFile（画像ファイル）, textLayers（テキストレイヤー情報）',
			outputs: '合成済み画像ファイル',
		},
	},
	{
		id: 'image-compress',
		title: '画像圧縮・リサイズ',
		description:
			'一括圧縮・目標サイズ指定・WebP変換に対応。画像はアップロードされません。',
		href: '/image-compress/',
		icon: 'Shrink',
		categories: ['画像'],
		categoryColor: 'border-l-chart-5',
		keywords: [
			'画像圧縮',
			'リサイズ',
			'WebP変換',
			'容量',
			'一括',
			'目標サイズ',
			'JPEG',
			'PNG',
			'縮小',
		],
		related: [
			'upscale',
			'image-convert',
			'exif',
			'bg-remove',
			'image-mosaic',
			'image-text',
			'image-merge',
			'favicon',
			'ogp',
		],
		llmsFull: {
			useCase: '画像ファイルの品質調整圧縮、解像度リサイズ、WebP変換',
			inputs:
				'imageFiles（画像ファイル群）, quality（品質）, maxWidth（最大幅）',
			outputs: '圧縮・リサイズ済み画像ファイル群',
		},
	},
	{
		id: 'image-metadata',
		title: '画像メタデータ削除',
		description:
			'複数画像のExif・GPS位置情報などを一括削除。画像はアップロードされません。',
		href: '/image-metadata/',
		icon: 'Eraser',
		categories: ['画像'],
		categoryColor: 'border-l-chart-5',
		keywords: [
			'Exif',
			'メタデータ',
			'GPS',
			'位置情報',
			'画像',
			'プライバシー',
			'アップロード不要',
		],
		related: ['exif', 'image-compress', 'image-mosaic'],
		llmsFull: {
			useCase:
				'画像ファイルからExifタグやGPS位置情報などの個人情報・メタデータを除去',
			inputs: 'imageFile（画像ファイル）',
			outputs: 'メタデータ削除済み画像ファイル',
		},
	},
	{
		id: 'image-edit',
		title: '画像トリミング・回転・反転',
		description:
			'画像のアスペクト比指定クロップ・任意角度回転・反転をブラウザ内で実行。PNG/JPEG/WebP書き出し・背景色合成・EXIF向き反映・最大30枚まで一括ZIP出力に対応。画像はアップロードされません。',
		href: '/image-edit/',
		icon: 'RotateCw',
		categories: ['画像'],
		categoryColor: 'border-l-chart-5',
		keywords: [
			'画像編集',
			'クロップ',
			'回転',
			'反転',
			'一括処理',
			'ZIP',
			'画像トリミング',
			'切り抜き',
			'画像',
		],
		related: ['image-compress', 'image-convert', 'image-merge'],
		llmsFull: {
			useCase:
				'画像のアスペクト比指定クロップ、任意角度回転、水平/垂直反転、一括処理',
			inputs:
				'imageFiles（画像ファイル群）, cropAspectRatio（切り抜き比率）, rotation（角度）, flip（反転設定）',
			outputs: '加工済み画像ファイルまたはZIPファイル',
		},
	},
	{
		id: 'image-merge',
		title: '画像連結・結合',
		description: '複数画像を縦・横・グリッドで結合。データは外部送信なし',
		href: '/image-merge/',
		icon: 'LayoutGrid',
		categories: ['画像'],
		categoryColor: 'border-l-chart-5',
		span: 2,
		keywords: [
			'画像結合',
			'画像連結',
			'画像 縦 横',
			'画像 グリッド',
			'コンタクトシート',
			'画像 並べる',
			'1枚にまとめる',
			'スクショ 連結',
		],
		related: ['image-edit', 'image-compress', 'image-convert'],
		llmsFull: {
			useCase:
				'複数の画像を縦・横・グリッド（コンタクトシート）に結合し1枚の画像として出力。余白・背景色・並び替え・セルサイズ方針を指定可能',
			inputs:
				'imageFiles（画像ファイル群）, mode（vertical | horizontal | grid）, columns（グリッド列数）, gap（余白）, padding（外周）, background（背景色）',
			outputs: '結合済み画像ファイル（PNG / JPEG / WebP）',
			options:
				'結合モード、列数、余白、外周、背景色（透過可）、セルサイズ方針（原寸・大きい画像にそろえる・小さい画像にそろえる・統一セル・切り抜いてそろえる）、揃え、出力形式・品質',
		},
	},
	{
		id: 'image-convert',
		title: '画像形式変換',
		description: 'HEIC・WebP・AVIFをJPEG等へ変換。データは外部送信なし。',
		href: '/image-convert/',
		icon: 'Image',
		categories: ['画像'],
		categoryColor: 'border-l-chart-5',
		keywords: [
			'画像形式変換',
			'HEIC',
			'JPEG変換',
			'WebP',
			'AVIF',
			'iPhone',
			'HEIC JPEG 変換',
			'一括',
			'ZIP',
		],
		related: ['image-compress', 'image-edit', 'image-base64', 'image-merge'],
		llmsFull: {
			useCase:
				'iPhoneのHEIC形式やWebP/AVIF画像を汎用的なJPEG/PNG形式に相互変換',
			inputs:
				'imageFiles（画像ファイル群）, targetFormat（jpeg | png | webp | avif）',
			outputs: '変換済み画像ファイル群',
		},
	},
	{
		id: 'zipcode',
		title: '郵便番号↔住所変換',
		description:
			'郵便番号から住所を検索・一括変換。CSV出力対応。データは外部送信なし。',
		href: '/zipcode/',
		icon: 'MapPin',
		categories: ['データ処理'],
		categoryColor: 'border-l-chart-4',
		keywords: [
			'郵便番号',
			'住所',
			'変換',
			'一括変換',
			'Excel',
			'CSV',
			'オフライン',
		],
		related: ['phone-formatter', 'csv-editor', 'dummy-data'],
		llmsFull: {
			useCase:
				'7桁の郵便番号から都道府県・市区町村・町域住所の相互検索および一括リスト変換',
			inputs: 'zipcode（郵便番号文字列）またはCSVファイル',
			outputs: '{ address: string, pref: string, city: string, town: string }',
		},
	},
	{
		id: 'pdf-merge',
		title: 'PDF結合',
		description: '複数PDF・画像を1つに。データは外部送信なし。',
		href: '/pdf-merge/',
		icon: 'FileStack',
		categories: ['PDF'],
		categoryColor: 'border-l-destructive',
		keywords: [
			'PDF結合',
			'PDFまとめる',
			'マージ',
			'画像をPDFに',
			'アップロードしない',
			'安全',
			'合体',
			'くっつける',
			'つなげる',
		],
		related: ['pdf-split', 'image-convert', 'image-compress'],
		llmsFull: {
			useCase: '複数のPDFファイルや画像ファイルを任意の順序で1つのPDFに統合',
			inputs: 'files（PDF/画像ファイル群）',
			outputs: '結合済み単一PDFファイル',
		},
	},
	{
		id: 'pdf-split',
		title: 'PDF分割・ページ抽出',
		description: '範囲指定で分割・抽出。データは外部送信なし。',
		href: '/pdf-split/',
		icon: 'Scissors',
		categories: ['PDF'],
		categoryColor: 'border-l-destructive',
		keywords: [
			'PDF分割',
			'ページ抽出',
			'一枚ずつ',
			'範囲指定',
			'ZIP',
			'アップロードしない',
			'安全',
		],
		related: ['pdf-merge', 'image-edit'],
		llmsFull: {
			useCase:
				'単一のPDFファイルから指定したページ範囲を別個のPDFとして切り出し分割抽出',
			inputs: 'pdfFile（PDFファイル）, pages（抽出ページ指定）',
			outputs: '分割済みPDFファイル群（ZIPまとめ可）',
		},
	},
	{
		id: 'pdf-rotate',
		title: 'PDF回転',
		description:
			'PDFのページを90度単位で回転して保存。全ページ・指定ページに対応。外部送信なし。',
		href: '/pdf-rotate/',
		icon: 'RotateCw',
		categories: ['PDF'],
		categoryColor: 'border-l-destructive',
		keywords: [
			'PDF回転',
			'向き',
			'横向き',
			'逆さま',
			'90度',
			'保存',
			'アップロードしない',
		],
		related: ['pdf-split', 'pdf-merge', 'pdf-compress'],
		llmsFull: {
			useCase:
				'PDFの全ページまたは指定ページを右90°・180°・左90°に回転して保存し直す（ページの回転情報のみ変更し、内容・順番は変えない）',
			inputs:
				'pdfFile（PDF、100MBまで。暗号化PDFは非対応）, pages（全ページ または「1,3-5」形式の指定）',
			outputs: '回転済みPDF（{元のファイル名}_rotated.pdf）',
			options: 'angle（右に90° | 180° | 左に90°）',
		},
	},
	{
		id: 'image-to-pdf',
		title: '画像→PDF変換',
		description:
			'JPG・PNG・WebPを並べ替えて1つのPDFに。A4などの用紙サイズ・余白を指定。外部送信なし。',
		href: '/image-to-pdf/',
		icon: 'FileImage',
		categories: ['PDF', '画像'],
		categoryColor: 'border-l-destructive',
		keywords: [
			'画像をPDFに',
			'JPG PDF 変換',
			'PNG PDF 変換',
			'写真をPDFに',
			'A4',
			'まとめる',
			'アップロードしない',
		],
		related: ['pdf-merge', 'image-compress', 'pdf-to-image'],
		llmsFull: {
			useCase:
				'複数の画像（JPEG/PNG/WebP）を並べ替えて、1枚1ページの1つのPDFにする（JPEGは再圧縮せずに埋め込み、PNGは可逆圧縮。写真のEXIF回転情報を反映）',
			inputs:
				'imageFiles（JPEG/PNG/WebP、最大30枚・1枚50MB・合計300MB。HEICは非対応）',
			outputs: 'PDF（1枚なら{元のファイル名}.pdf、複数なら images.pdf）',
			options:
				'pageSize（画像に合わせる | A4 | A3 | B5（JIS） | レター）, orientation（自動 | 縦 | 横）, margin（なし | 10mm | 20mm）',
		},
	},
	{
		id: 'pdf-compress',
		title: 'PDF圧縮',
		description:
			'文字を保ったまま最適化。スキャンPDFは画像化圧縮も選択可。外部送信なし。',
		href: '/pdf-compress/',
		icon: 'Shrink',
		categories: ['PDF'],
		categoryColor: 'border-l-destructive',
		keywords: [
			'PDF圧縮',
			'PDF軽量化',
			'容量を小さく',
			'スキャン',
			'アップロードしない',
			'安全',
		],
		related: ['pdf-to-image', 'pdf-merge', 'pdf-split'],
		llmsFull: {
			useCase:
				'PDFのファイルサイズをブラウザ内で削減（標準は文字・リンクを保持した構造最適化、スキャン向けに明示選択の画像化圧縮）',
			inputs:
				'pdfFile（PDF、50MiB・100ページ以下。暗号化・電子署名・フォーム付きは非対応）',
			outputs:
				'圧縮済みPDF（元より小さくならない場合は元ファイルを保持し、その旨を表示）',
			options:
				'mode（標準 | 画像化）, 画像化時のみ dpi（72 | 96 | 144）と JPEG品質（50 | 70 | 85 | 92%）',
		},
	},
	{
		id: 'pdf-to-image',
		title: 'PDF→JPG/PNG変換',
		description: 'PDFのページを画像に。範囲・解像度を指定。外部送信なし。',
		href: '/pdf-to-image/',
		icon: 'Image',
		categories: ['PDF', '画像'],
		categoryColor: 'border-l-destructive',
		keywords: [
			'PDF JPG',
			'PDF PNG',
			'PDF 画像化',
			'PDF 画像 変換',
			'アップロードしない',
			'安全',
		],
		related: ['pdf-compress', 'pdf-split', 'image-compress'],
		llmsFull: {
			useCase:
				'PDFの指定ページを見たままの向き・縦横でJPG/PNG画像に変換（埋め込み画像の抽出ではない）',
			inputs:
				'pdfFile（PDF、50MiB・100ページ以下。暗号化は非対応）, pages（例: 1-3,5）',
			outputs:
				'ページごとの画像ファイル（連番ファイル名、個別保存。JPGは白背景・PNGは透過背景）',
			options:
				'format（jpeg | png）, dpi（72 | 96 | 144、1ページ16メガピクセルまで）, JPEG品質（50 | 70 | 85 | 92%）',
		},
	},
	{
		id: 'pdf-to-text',
		title: 'PDFテキスト抽出',
		description: 'PDFの文字データを取り出してコピー・TXT保存。外部送信なし。',
		href: '/pdf-to-text/',
		icon: 'FileText',
		categories: ['PDF', 'テキスト解析'],
		categoryColor: 'border-l-destructive',
		keywords: [
			'PDF テキスト抽出',
			'PDF 文字抽出',
			'PDF テキスト 変換',
			'PDF TXT',
			'アップロードしない',
			'安全',
		],
		related: ['pdf-split', 'pdf-to-image', 'char-count'],
		llmsFull: {
			useCase:
				'PDFの文字データ（テキストレイヤー）をページ指定で取り出し、確認・編集してコピーまたはTXT保存（OCRはしない）',
			inputs:
				'pdfFile（PDF、50MiB・100ページ以下。暗号化・電子署名・フォーム付きは非対応）, pages（例: 1-3,5）',
			outputs:
				'編集できるテキスト（コピー／UTF-8・BOMなし・LFのTXT保存。文字を取得できなかったページを警告。全ページ空なら保存不可）',
			options:
				'改行の扱い（PDFの順序のまま | 横書きの行を整える）, ページ区切りの見出し（ON | OFF）, 抽出テキスト100万文字相当（UTF-16コード単位）・TXT 8MiBまで',
		},
	},
	{
		id: 'image-ocr',
		title: '画像文字起こし（OCR）',
		description:
			'画像の日本語・英語の文字を読み取ってコピー・TXT保存。外部送信なし。',
		href: '/image-ocr/',
		icon: 'ScanText',
		categories: ['画像', 'テキスト解析'],
		categoryColor: 'border-l-chart-5',
		keywords: [
			'画像 文字起こし',
			'画像 OCR',
			'画像 テキスト 抽出',
			'スクリーンショット 文字',
			'アップロードしない',
			'安全',
			'文字認識',
		],
		related: ['pdf-to-image', 'pdf-to-text', 'image-edit', 'char-count'],
		llmsFull: {
			useCase:
				'スクリーンショットや印刷物の画像（日本語・英語の横書き活字）から文字を読み取り、確認・編集してコピーまたはTXT保存',
			inputs:
				'imageFile（PNG・JPEG・WebPの静止画1枚、20MiB・1辺8192px・1,200万画素以下。アニメーションは非対応）',
			outputs:
				'編集できる認識結果（コピー／UTF-8・BOMなし・LFのTXT保存。読み取れない場合はコピー・保存不可。誤認識を含む可能性あり）',
			options:
				'言語（日本語＋英語 | 英語のみ）。手書き・縦書き・段組み・表構造は非保証。認識開始から120秒で停止、出力10万文字相当（UTF-16コード単位）まで',
		},
	},
	{
		id: 'tax',
		title: '消費税・税込計算',
		description:
			'税込⇔税抜を即時計算。軽減税率・過去税率（3%/5%/8%）・端数処理に対応。',
		href: '/tax/',
		icon: 'Receipt',
		categories: ['ユーティリティ'],
		categoryColor: 'border-l-chart-2',
		keywords: ['消費税', '税込', '税抜', '軽減税率', '端数処理', '計算'],
		related: ['wareki-converter', 'char-count'],
		llmsFull: {
			useCase: '税込⇔税抜の相互変換、複数税率・端数処理対応',
			inputs:
				'amount（number）, taxRate（3 | 5 | 8 | 10 | 8_reduced | 1_reduced）, mode（tax_included | tax_excluded）',
			outputs: '{ result: number, taxAmount: number }',
			options: 'rounding（floor | ceil | round, デフォルト floor）',
		},
	},
	{
		id: 'color',
		title: 'カラーコード変換',
		description:
			'HEX・RGB・HSL・CMYKを相互変換。カラーピッカー連動・ワンクリックコピー対応。',
		href: '/color/',
		icon: 'Palette',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'カラーコード',
			'HEX',
			'RGB',
			'HSL',
			'CMYK',
			'色',
			'変換',
			'color',
			'カラー',
		],
		related: ['hash', 'markdown', 'favicon'],
		llmsFull: {
			useCase: 'Webカラー表現（HEX, RGB, HSL, CMYK）の相互計算変換',
			inputs: 'colorValue（色表現文字列）',
			outputs: '{ hex: string, rgb: string, hsl: string, cmyk: string }',
		},
	},
	{
		id: 'markdown',
		title: 'Markdownプレビュー',
		description:
			'GFM対応のリアルタイムプレビュー。HTMLコピー・ダウンロード可。データは外部送信なし。',
		href: '/markdown/',
		icon: 'FileText',
		categories: ['テキスト変換'],
		categoryColor: 'border-l-primary',
		keywords: ['Markdown', 'マークダウン', 'プレビュー', 'GFM', 'HTML'],
		related: ['json-csv', 'color', 'wordcloud'],
		llmsFull: {
			useCase:
				'GitHub Flavored Markdown (GFM) のリアルタイムHTMLレンダリングとHTML出力',
			inputs: 'markdownText（Markdown文字列）',
			outputs: 'HTML文字列およびプレビュー表示',
		},
	},
	{
		id: 'wordcloud',
		title: 'ワードクラウド生成',
		description:
			'日本語テキストを形態素解析しワードクラウド化。データは外部送信なし。',
		href: '/wordcloud/',
		icon: 'Cloud',
		categories: ['テキスト解析'],
		categoryColor: 'border-l-accent',
		keywords: [
			'ワードクラウド',
			'テキストマイニング',
			'形態素解析',
			'頻出語',
			'アンケート',
			'自由記述',
		],
		related: ['markdown', 'char-count', 'text-diff'],
		llmsFull: {
			useCase:
				'日本語テキストを形態素解析し、頻出キーワードのワードクラウド可視化および頻度表CSV出力',
			inputs: 'text（解析対象文字列またはファイル）',
			outputs: 'ワードクラウド描画（PNG/SVG）および頻度表（CSV）',
		},
	},
	{
		id: 'ogp',
		title: 'OGP画像ジェネレーター',
		navTitle: 'OGP画像生成',
		description: 'SNSシェアカードをブラウザで生成。データは外部送信なし',
		href: '/ogp/',
		icon: 'ImagePlus',
		categories: ['生成ツール'],
		categoryColor: 'border-l-chart-3',
		keywords: [
			'OGP',
			'OGP画像',
			'og:image',
			'SNS',
			'シェアカード',
			'アイキャッチ',
			'ジェネレーター',
			'Open Graph',
		],
		related: ['favicon', 'image-compress', 'image-text'],
		llmsFull: {
			useCase:
				'SNSシェア用アイキャッチ画像（OGP画像）をブラウザ内で作成・カスタマイズ生成',
			inputs: 'title（タイトル）, category（カテゴリ）, theme（テーマ）',
			outputs: 'PNG形式のOGP画像',
		},
	},
	{
		id: 'favicon',
		title: 'ファビコン作成',
		description: '画像から favicon 一式を生成。データは外部送信なし。',
		href: '/favicon/',
		icon: 'Bookmark',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'ファビコン',
			'ファビコン生成',
			'favicon',
			'ico',
			'site.webmanifest',
			'アップロード不要',
			'apple-touch-icon',
			'PWAアイコン',
		],
		related: ['color', 'image-compress', 'image-text'],
		llmsFull: {
			useCase:
				'単一のロゴ画像からWebサイト用favicon一式（.ico, 192x192, 512x512, apple-touch-icon）を生成',
			inputs: 'imageFile（ロゴ画像ファイル）',
			outputs: 'faviconアイコンセット（ZIPアーカイブ）',
		},
	},
	{
		id: 'image-base64',
		title: '画像Base64変換',
		description: '画像をBase64/Data URIへ相互変換。データは外部送信なし。',
		href: '/image-base64/',
		icon: 'FileCode',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'Base64',
			'Data URI',
			'画像変換',
			'img',
			'CSS',
			'base64',
			'データURI',
			'インライン画像',
		],
		related: ['base64', 'image-convert'],
		llmsFull: {
			useCase: '画像ファイルとBase64/Data URI形式文字列の相互変換',
			inputs: 'file（画像ファイル）または Base64文字列',
			outputs: 'Base64文字列または画像ファイル',
		},
	},
	{
		id: 'unix-time',
		title: 'UNIXタイムスタンプ⇔日時変換',
		navTitle: 'UNIXタイムスタンプ変換',
		description:
			'秒〜ナノ秒・Slack TSを自動判定してリアルタイム変換。ISO 8601・RFC 3339・和暦・Discord形式も同時出力。',
		href: '/unix-time/',
		icon: 'Timer',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'UNIXタイムスタンプ',
			'UNIX時間',
			'エポック秒',
			'epoch',
			'日時変換',
			'Slack TS',
			'Discordタイムスタンプ',
			'和暦',
			'ISO 8601',
			'RFC 3339',
		],
		related: ['wareki-converter', 'jwt-decoder', 'hash'],
		llmsFull: {
			useCase:
				'UNIXタイムスタンプ（秒/ミリ秒/マイクロ秒/ナノ秒/Slack TS）と日時文字列の相互変換、ISO 8601・RFC 3339・和暦・Discordタグの同時出力',
			inputs:
				'value（タイムスタンプ数値または日時文字列）, format（unix-s | unix-ms | unix-us | unix-ns | slack-ts、省略時は自動判定）, timeZone（IANAタイムゾーン）',
			outputs:
				'{ isoUtc: string, isoLocal: string, rfc3339: string, wareki: string, unixSeconds: string, unixMilliseconds: string, discord: object, relative: string }',
			options:
				'タイムゾーン選択、複数候補からの形式切替、一括変換（複数行貼り付け）',
		},
	},
	{
		id: 'exif',
		title: 'EXIF確認・削除',
		description:
			'写真の位置情報・撮影情報を1枚ずつ確認して削除。データは外部送信なし',
		href: '/exif/',
		icon: 'ScanSearch',
		categories: ['画像'],
		categoryColor: 'border-l-chart-5',
		keywords: [
			'EXIF',
			'エグジフ',
			'位置情報',
			'GPS',
			'削除',
			'メタデータ',
			'写真',
			'プライバシー',
		],
		related: ['image-compress', 'image-convert', 'image-mosaic', 'bg-remove'],
		llmsFull: {
			useCase:
				'写真画像に含まれるEXIFメタデータおよびGPS位置情報の参照・一括除去',
			inputs: 'file（写真画像ファイル）',
			outputs: 'EXIF情報一覧およびメタデータ除去済み画像ファイル',
		},
	},
	{
		id: 'uuid',
		title: 'UUID / ULID 生成ツール',
		navTitle: 'UUID / ULID生成',
		description:
			'UUID v4・UUID v7・ULID・nanoidを一括生成。表示形式変換、種類判定、時刻抽出にも対応。',
		href: '/uuid/',
		icon: 'IdCard',
		categories: ['生成ツール'],
		categoryColor: 'border-l-chart-3',
		keywords: [
			'UUID',
			'ULID',
			'nanoid',
			'UUID v4',
			'UUID v7',
			'ID生成',
			'一括生成',
		],
		related: ['hash', 'dummy-data', 'jwt-decoder'],
		llmsFull: {
			useCase:
				'UUID v4 / v7、ULID、nanoidの一括生成、表示形式変換、種類判定、埋め込み時刻の抽出',
			inputs:
				'kind（uuid-v4 | uuid-v7 | ulid | nanoid）, count（生成件数 1-1000）、または判定対象のID文字列',
			outputs:
				'生成されたID一覧、または { kind: string, timestamp?: string } の判定結果',
			options: 'UUIDの大文字小文字・ハイフン有無の表示切替',
		},
	},
	{
		id: 'password-generator',
		title: 'パスワード生成・強度チェック',
		description:
			'安全な乱数でランダムなパスワードを生成。文字種・長さ・紛らわしい文字の除外を選べ、強度の目安も確認できる。',
		href: '/password-generator/',
		icon: 'KeyRound',
		categories: ['生成ツール'],
		categoryColor: 'border-l-chart-3',
		keywords: [
			'パスワード',
			'パスワード生成',
			'ランダム',
			'パスワード強度',
			'password',
			'ジェネレーター',
		],
		related: ['hash', 'uuid', 'qr-encrypt'],
		llmsFull: {
			useCase:
				'安全な乱数（crypto.getRandomValues）によるランダムなパスワードの生成と、パスワードの強度の目安の確認',
			inputs:
				'length（4-128）, count（1-20）, 使う文字種（英大文字・英小文字・数字・記号）、または強度を確認するパスワード',
			outputs:
				'生成されたパスワード一覧と設定のエントロピー（ビット）、または強度の段階・推定エントロピー・警告',
			options:
				'紛らわしい文字（0 O o 1 l I |）の除外、各文字種を1文字以上含める',
		},
	},
	{
		id: 'cron-checker',
		title: 'cron式チェッカー',
		description:
			'cron式を日本語解説・次回実行10件（JST/UTC）で確認。日本語→cron式の逆引き生成、危険パターンの警告にも対応。',
		href: '/cron-checker/',
		icon: 'CalendarClock',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		span: 2,
		keywords: [
			'cron',
			'crontab',
			'次回実行日時',
			'GitHub Actions',
			'AWS EventBridge',
			'スケジュール',
			'情シス',
		],
		related: ['unix-time', 'regex-tester', 'jwt-decoder'],
		llmsFull: {
			useCase:
				'cron式（標準5フィールド/秒付き6フィールド）の解析、日本語解説生成、次回実行日時10件表示、日本語からのcron式逆引き生成、危険パターンのリンター警告、crontab/GitHub Actions/AWS EventBridge形式への変換',
			inputs:
				'cronExpression（cron式文字列）または日本語の実行タイミング指定文',
			outputs:
				'{ description: string, nextRunTimes: Date[], lintIssues: object[], generatedExpr: string }',
			options: 'タイムゾーン選択（JST/UTC/任意IANA TZ）、出力フォーマット選択',
		},
	},
	{
		id: 'url-parser',
		title: 'URLパラメータ解析・編集',
		description:
			'URLをプロトコル・ホスト・パス・クエリ・ハッシュに分解し、パラメータを編集してURLを再生成。日本語・重複キーにも対応。',
		href: '/url-parser/',
		icon: 'Link',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'URL解析',
			'クエリパラメータ',
			'パラメータ編集',
			'URLパーサー',
			'クエリ文字列',
			'UTMパラメータ',
		],
		related: ['url-encoder', 'qr-generator', 'jwt-decoder'],
		llmsFull: {
			useCase:
				'http/httpsのURLを分解して表示し、クエリパラメータの追加・編集・削除を行って元のパスとハッシュを保ったURLを再生成',
			inputs: 'url（http/httpsの絶対URL）',
			outputs:
				'プロトコル・ホスト・パス・ハッシュ、クエリパラメータの一覧、編集後のURL',
			options: 'パラメータ行の追加・編集・削除',
		},
	},
	{
		id: 'random-sort',
		title: 'ランダム並び替え・グループ分け',
		description:
			'改行区切りのリストをランダムに並び替え、指定数のグループへ均等に振り分け。順番決めやチーム分けに。',
		href: '/random-sort/',
		icon: 'Shuffle',
		categories: ['ユーティリティ'],
		categoryColor: 'border-l-chart-2',
		keywords: [
			'ランダム',
			'並び替え',
			'並べ替え',
			'ランダム並べ替え',
			'シャッフル',
			'グループ分け',
			'チーム分け',
			'順番決め',
			'席順',
			'抽選',
			'くじ引き',
		],
		related: ['dummy-data', 'char-count', 'text-diff'],
		llmsFull: {
			useCase:
				'1行1項目のリストを暗号論的乱数でシャッフルし、必要に応じて人数差が最大1となるグループに分割',
			inputs:
				'text（改行区切りの項目。最大10,000項目・1MiB）, groupCount（1〜項目数）',
			outputs: '並べ替え後のリスト、またはグループごとの項目一覧',
			options: 'グループ数、結果のコピー・テキスト保存',
		},
	},
	{
		id: 'log-time-analyzer',
		title: 'ログ時間差分析',
		description:
			'ログ各行の先頭の時刻から行間の時間差を計算し、間隔の大きい箇所と順序逆転を表示。CSV保存にも対応。',
		href: '/log-time-analyzer/',
		icon: 'CalendarClock',
		categories: ['開発ツール'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'ログ',
			'時間差',
			'タイムスタンプ',
			'ログ解析',
			'ISO 8601',
			'UNIX時間',
			'間隔',
		],
		related: ['unix-time', 'cron-checker', 'regex-tester'],
		llmsFull: {
			useCase:
				'ログ各行の先頭にあるタイムスタンプ（ISO 8601・UNIX秒・UNIXミリ秒）から、解析可能な前の行との時間差と順序逆転を算出',
			inputs:
				'log（改行区切りのログ。最大10,000行・1MiB）, format（iso | unix-s | unix-ms）',
			outputs:
				'間隔の大きい上位10件、順序逆転の一覧、解析できない行の行番号、全間隔のCSV',
			options: '時刻形式の選択、CSV保存',
		},
	},
	{
		id: 'drip-coffee-guide',
		title: 'ドリップコーヒー抽出ガイド',
		description:
			'V60・カリタなどドリップの注湯タイマー付きガイドと抽出記録。プリセット5種＋マイレシピ対応。',
		href: '/drip-coffee-guide/',
		icon: 'Coffee',
		categories: ['ユーティリティ'],
		categoryColor: 'border-l-chart-2',
		keywords: [
			'コーヒー',
			'ドリップ',
			'V60',
			'カリタ',
			'抽出',
			'レシピ',
			'タイマー',
			'4:6メソッド',
		],
		// このツールのページは関連ツールカードを表示しない（ToolLayout の hideRelatedTools）ため、
		// related は他ツールの補完候補としては使われるが、自ページの表示には影響しない。
		related: [],
		llmsFull: {
			useCase:
				'ドリップ（透過式）コーヒーのレシピ選択・注湯タイマー付きガイド・抽出記録の管理。豆量に応じた注湯量の自動スケーリング、レシオ・EYの自動計算',
			inputs: 'レシピ選択、実際の豆量(g)、抽出記録（豆名・湯温・時間・TDS等）',
			outputs: '注湯ステップごとのタイマーガイド、保存された抽出記録一覧',
			options:
				'プリセット5種（4:6メソッド／Hoffmann 1-Cup／ベーシック3投／THE NEO BREW（V60 NEO）／Switch 新ハイブリッド）またはマイレシピ',
		},
	},
	{
		id: 'mermaid',
		title: 'Mermaidプレビュー・修復',
		description:
			'Mermaid図のリアルタイムプレビュー＆エラー自動修復。全角記号やAI出力の構文エラーを補正し、SVG/PNG保存。',
		href: '/mermaid/',
		icon: 'Network',
		categories: ['開発ツール', 'テキスト変換'],
		categoryColor: 'border-l-chart-1',
		keywords: [
			'Mermaid',
			'マーメイド',
			'フローチャート',
			'シーケンス図',
			'ER図',
			'クラス図',
			'プレビュー',
			'構文エラー修復',
		],
		related: ['json-formatter', 'text-diff'],
		llmsFull: {
			useCase:
				'ChatGPTやClaude等が生成したMermaidコードのエラー（全角記号・Markdownフェンス・未クォート記号）を自動修復し、ブラウザ上でリアルタイムプレビューおよびSVG/PNG画像として出力',
			inputs: 'mermaidCode（MermaidダイアグラムコードまたはAI生成テキスト）',
			outputs: 'プレビューSVG、修復後コード、修復ログ一覧、SVG/PNGダウンロード',
			options: '自動修復トグル、テーマ選択（標準/モノクロ/ダーク/フォレスト）',
		},
	},
];

export const purposeCategories = [
	{
		id: 'data-format',
		title: 'データ整形で使う',
		icon: 'Table',
		tools: [
			{ id: 'json-formatter', name: 'JSON整形', href: '/json-formatter/' },
			{ id: 'csv-editor', name: 'CSVエディター', href: '/csv-editor/' },
			{ id: 'sql-formatter', name: 'SQL整形', href: '/sql-formatter/' },
		],
	},
	{
		id: 'image-processing',
		title: '画像加工で使う',
		icon: 'Image',
		tools: [
			{
				id: 'image-compress',
				name: '画像圧縮・リサイズ',
				href: '/image-compress/',
			},
			{ id: 'image-edit', name: '画像トリミング編集', href: '/image-edit/' },
			{ id: 'bg-remove', name: '背景透過・削除', href: '/bg-remove/' },
		],
	},
	{
		id: 'japanese-input',
		title: '日本語入力の困りごと',
		icon: 'Languages',
		tools: [
			{
				id: 'zenkaku-hankaku',
				name: '全角半角変換',
				href: '/zenkaku-hankaku/',
			},
			{
				id: 'wareki-converter',
				name: '和暦西暦変換',
				href: '/wareki-converter/',
			},
			{ id: 'zipcode', name: '郵便番号検索', href: '/zipcode/' },
		],
	},
	{
		id: 'pdf',
		title: 'PDFを扱う',
		icon: 'FileText',
		tools: [
			{ id: 'pdf-merge', name: 'PDF結合', href: '/pdf-merge/' },
			{ id: 'pdf-split', name: 'PDF分割', href: '/pdf-split/' },
		],
	},
] as const satisfies readonly PurposeCategory[];
// カテゴリーサマリーのチップ色（categoryColor の border-l-* と対になる bg/text クラス）
// Tailwind の静的解析に拾わせるため、クラス名は literal で保持する
// カテゴリチップの配色。文字色は bg-*/10 をカード背景に重ねた色に対して
// WCAG AA（4.5:1）以上になる濃さにする。chart-* トークンはグラフでも使うため変えず、
// 足りない色だけ文字色を個別に濃くする（ダークは足りない AI・PDF だけ明るくする）。#747
// tests/unit/badge-contrast.test.ts で検証する。
const categoryChipColor: Record<ToolCategory, string> = {
	テキスト変換: 'bg-primary/10 text-primary',
	テキスト解析: 'bg-accent/10 text-[#0F766E] dark:text-accent',
	開発ツール: 'bg-chart-1/10 text-chart-1',
	生成ツール: 'bg-chart-3/10 text-[#047857] dark:text-chart-3',
	ユーティリティ: 'bg-chart-2/10 text-[#0F766E] dark:text-chart-2',
	'エンコード/デコード': 'bg-primary/10 text-primary',
	データ処理: 'bg-chart-4/10 text-[#92400E] dark:text-chart-4',
	AI: 'bg-chart-5/10 text-[#B91C1C] dark:text-[#F87171]',
	画像: 'bg-chart-2/10 text-[#0F766E] dark:text-chart-2',
	PDF: 'bg-destructive/10 text-[#B91C1C] dark:text-[#F87171]',
};

// カテゴリID（URLクエリ `?category=<id>` で使用。#109 のパンくずリンク先にもなる）
const categoryIds: Record<ToolCategory, string> = {
	テキスト変換: 'text-conversion',
	テキスト解析: 'text-analysis',
	開発ツール: 'development',
	生成ツール: 'generator',
	ユーティリティ: 'utility',
	'エンコード/デコード': 'encoding',
	データ処理: 'data-processing',
	AI: 'ai',
	画像: 'image',
	PDF: 'pdf',
};

// カテゴリタブの表示順は toolCatalog 内での初出順に従う（1ツールが複数カテゴリを持つ場合は
// categories 配列の記述順で初出するため、「AI」→「画像」の順を維持するには
// 各ツールの categories を ['AI', '画像'] の順で記述すること）。
export const toolCategories = [
	...new Set(toolCatalog.flatMap((t) => t.categories)),
].map((name) => ({
	id: categoryIds[name],
	name,
	color: categoryChipColor[name],
}));

export function getCategoryId(category: ToolCategory): string {
	return categoryIds[category];
}

export const toolSlugs = toolCatalog.map((tool) => tool.id);

/**
 * 指定ツールの関連ツールを取得する（回遊カード用）。
 *
 * 1. `related` に指定された id を優先順に解決（自分自身・存在しない id・重複は除外）
 * 2. `limit` に満たなければ同カテゴリ（categories が1つでも重なる）の他ツールで補完（既出・自分は除外）
 * 3. それでも 0 件なら空配列を返す（呼び出し側はセクションを描画しない）
 */
export function getRelatedTools(toolId: string, limit = 3): ToolCatalogItem[] {
	const self = toolCatalog.find((t) => t.id === toolId);
	if (!self) return [];

	const byId = new Map(toolCatalog.map((t) => [t.id, t]));
	const result: ToolCatalogItem[] = [];
	const seen = new Set<string>([toolId]);

	const push = (tool: ToolCatalogItem | undefined) => {
		if (!tool || seen.has(tool.id) || result.length >= limit) return;
		seen.add(tool.id);
		result.push(tool);
	};

	// 1. related を優先順に追加
	for (const id of self.related ?? []) {
		push(byId.get(id));
	}

	// 2. 不足分を同カテゴリ（1つでも重なるもの）で補完（カタログ順）
	if (result.length < limit) {
		for (const tool of toolCatalog) {
			if (tool.categories.some((c) => self.categories.includes(c))) push(tool);
			if (result.length >= limit) break;
		}
	}

	return result;
}
