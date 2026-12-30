# システムアーキテクチャ設計書

本ドキュメントは、**CODE:LIFE Tools**（[tools.codelife.cafe](https://tools.codelife.cafe)）のシステム全体像、技術スタック、およびアーキテクチャ設計について記述します。

---

## 1. 設計思想とコア原則

### 1.1 完全クライアントサイド処理 (Zero Server-side Logic for User Data)
本プロジェクトの最優先事項は**「ユーザーデータのプライバシーと安全性」**です。
- すべてのデータ処理（テキスト変換、CSV/JSON整形、画像処理、PDF編集、AI背景削除など）は、利用者のWebブラウザ内で完結します。
- 外部のサーバーに対して処理対象データ（入力されたテキスト、アップロードされた画像やPDF等）を送信するAPIコールや通信は一切行いません。
- これにより、機密性の高い業務データや個人情報であっても、情報漏洩のリスクなしで安心して利用できる設計となっています。
- なお、Cloudflare Pages Functions（`functions/`）によるサーバーサイド処理自体は存在します（完全匿名イベント計測 `functions/api/event.ts`、`X-Robots-Tag` 付与等の `functions/_middleware.ts`、文字起こしモデルの同一オリジンプロキシ `functions/models/transcribe/[[path]].ts`、ONNX Runtime WASMの同一オリジン配信 `functions/vendor/onnx-wasm/[[path]].ts`、計測用ヘルパー `functions/lib/`）。いずれもユーザーの処理対象データ（入力テキスト・画像・音声等）には一切触れず、静的ファイル配信の補助や匿名の集計イベント送信に限定されます。詳細は §6 を参照してください。

### 1.2 オフラインファースト (PWA)
Service Worker を用いることで、ヘッダーの「オフラインモードを有効化」で一括ダウンロードした後は、インターネット接続がない環境（オフライン）でもツールを利用可能です。例外は、モデルが大きいため一括ダウンロードに含めないAI機能です（§4.2）。

---

## 2. 技術スタック

本プロジェクトは以下のモダンな技術スタックを採用しています。

- **静的サイトジェネレーター (SSG):** [Astro](https://astro.build/)
  - 静的HTMLをベースとした高速なページ読み込みと、必要な部分だけReactコンポーネントをハイドレートする「Astro Islands」を採用しています。
- **UIライブラリ:** [React](https://react.dev/) + [shadcn/ui](https://ui.shadcn.com/)
  - UIコンポーネントの構築と状態管理（React Islands）に利用しています。
- **スタイリング:** [Tailwind CSS v4](https://tailwindcss.com/)
  - 新しい CSS-first 設定を採用し、高速で一貫性のあるデザインを構築しています。
- **アイコン:** [Lucide Icons](https://lucide.dev/)
  - ベクターアイコンの表示に利用しています。
- **静的解析 / フォーマッタ:** [Biome](https://biomejs.dev/)
  - 高速なLinter/Formatterとして採用し、コード品質と一貫性を担保しています。
- **E2Eテスト:** [Playwright](https://playwright.dev/)
  - ブラウザ自動操作による全ツールの機能検証を行っています。
- **計測基盤:** Cloudflare Analytics Engine + Cloudflare Web Analytics
  - 個人・入力を一切特定・送信しない完全匿名イベント計測およびパフォーマンス統計に利用しています。
- **ホスティング:** Cloudflare Pages
- **CI/CD:** GitHub Actions

---

## 3. ディレクトリ構成

プロジェクトのディレクトリ構造は以下の通りです。

```
src/
├── components/          # UIコンポーネント
│   ├── ui/              # shadcn/ui コンポーネント（shadcn/ui CLIで生成、手動編集不可）
│   ├── layout/          # 共通レイアウト部品（Header, Footer, Navigation, SafetyBadge等）
│   ├── tool/            # ツール共通レイアウト（ToolLayout, RelatedTools, ToolHero等）
│   ├── tools/           # 汎用的な各ツール固有React UI（テキスト/データ/開発系など）
│   ├── image-* / pdf-*  # 画像・PDF系など機能単位のReact UIコンポーネント群
│   ├── zipcode/         # 郵便番号変換ツールのUIとチャンク取得補助
│   └── common/          # 汎用部品（CopyButton, FileDropzone, ToolCard, JsonLd等）
├── content/tools/       # 各ツールのLPコンテンツ（title/description/useCases/howto/faq等、Markdownフロントマター）
├── layouts/
│   └── BaseLayout.astro # 全ページ共通HTMLレイアウト（SEO, SW登録, 計測タグ）
├── pages/
│   ├── index.astro      # トップページ（Bento Gridによるツール一覧）
│   ├── [tool-name].astro# 各ツールの個別ページ（Astroシェル）
│   ├── offline.astro    # オフライン時のフォールバックページ
│   ├── privacy.astro    # プライバシーポリシー
│   └── about.astro      # このサイトについて
├── lib/
│   ├── tools/           # 各ツールのビジネスロジック、ツールカタログ、関連ツール選定
│   ├── encoding/        # 文字コード判定・改行/エンコード変換
│   ├── validation/      # ファイル検証などの共通検証ロジック
│   ├── webmcp/          # WebMCPディスクリプタ定義・自動生成基盤（development-guide.md §9 参照）
│   └── utils.ts         # 共通ユーティリティ（cn関数など）
├── styles/
│   └── global.css       # Tailwind CSS v4 設定、カラーテーマ、アニメーション定義
└── workers/
    ├── bg-remove.worker.ts        # 重量処理（AI背景削除）のためのWeb Worker
    ├── mermaid-repair.worker.ts   # Mermaidコード修復処理のためのWeb Worker
    ├── qr-reader.worker.ts        # QRコード読み取り処理のためのWeb Worker
    ├── text-diff.worker.ts        # テキスト差分計算のためのWeb Worker
    ├── transcribe-inference.worker.ts # 重量処理（音声文字起こし・Whisper推論）のためのWeb Worker
    ├── upscale.worker.ts          # 重量処理（画像アップスケール・ノイズ除去）のためのWeb Worker
    ├── video-compress.worker.ts   # 動画圧縮・変換処理のためのWeb Worker
    ├── video-thumbnails.worker.ts # 動画サムネイル生成処理のためのWeb Worker
    └── wordcloud.worker.ts        # 形態素解析処理のためのWeb Worker

functions/                  # Cloudflare Pages Functions（ユーザーデータには触れないサーバーサイド処理。§6 参照）
├── api/event.ts            # 完全匿名イベント計測（Cloudflare Analytics Engine）
├── lib/                    # 計測用ヘルパー（known-bots.ts, traffic-type.ts）
├── models/transcribe/[[path]].ts # 文字起こしモデルの同一オリジンプロキシ
├── vendor/onnx-wasm/[[path]].ts  # ONNX Runtime WASMの同一オリジン配信（R2経由）
└── _middleware.ts          # page_view計測、X-Robots-Tag付与等
```

Functions を呼び出す対象は `public/_routes.json` で決めます。このファイルがないと、JS・CSS・画像などの静的ファイルの配信でも毎回 `_middleware.ts` が動き、Cloudflare の無料枠（アカウント全体で1日10万件）を消費します（Issue #1052）。

- `exclude`（Functions を通さない）: HTML 以外の静的ファイル。新しい静的ファイルやディレクトリを `public/` などに加えたら、ここにも加えます。
- 対象に残すもの: すべてのページ（page_view の計測と共有URLの noindex）、旧URL `/tools/*`、`/api/event`、`/models/transcribe/*`、`/vendor/onnx-wasm/*`。
- 入れ忘れ、ページの誤った除外、Cloudflare の規則の上限は `tests/unit/pages-routes.test.ts` がビルド後の `dist/` と照合して検出します。

---

## 4. PWA & Service Worker 構成

オフライン動作を可能にし、かつ高速なキャッシュ制御を行うため、独自のビルド＆デプロイプロセスを構築しています。

### 4.1 キャッシュのライフサイクルとビルドフロー
Service Worker（`sw.js`）はビルド時に自動生成されます。

1. **開発フェーズ (`public/sw.js`):**
   - プレースホルダー（`__HASH__`, `/* __ALL_PAGES__ */`, `/* __ALL_ASSETS__ */`, `/* __KEEP_ASSETS__ */`, `/* __REVISIONS__ */`, `/* __PRECACHE_BYTES__ */`）を含んだ Service Worker テンプレートとして管理されます。
2. **ビルドフェーズ (`npm run build`):**
   - `astro build` 実行後、ポストビルドスクリプト `scripts/generate-sw.mjs` が自動起動します。
   - `dist/` ディレクトリを走査し、全ページ（`/` およびツール個別ページ）と、`dist/_astro/` 配下の全静的アセット（JS, CSS, 画像など）、文字起こしマニフェストに基づく ONNX Runtime の配信パス（`listAllowedRuntimePaths()`）、画像アップスケールの高速モードが使う ONNX Runtime と同梱モデル（Issue #1146）、および郵便番号検索のチャンク（`dist/data/zipcode/NN.json`）のURL一覧を収集します。郵便番号チャンクと同梱モデルはURLが固定のため、内容のハッシュを `REVISIONS` に入れ、ビルドの識別子 `BUILD_ID` にも反映します。
   - URL が変わらないまま中身が変わるファイル（ページの HTML、郵便番号データ、同梱モデル）は、内容のハッシュを `REVISIONS` に入れます。`/_astro/`（ファイル名に内容のハッシュ）と ONNX Runtime（URL に版）は、URL が同じなら中身も同じとして扱います。`/_astro/` のファイルでも、名前の末尾にハッシュがないもの、末尾の8文字が英小文字と区切りだけでハッシュか単語か見分けられないものには、内容のハッシュを入れます（Issue #1118）。
   - 一覧と `REVISIONS` からビルドの識別子 `BUILD_ID` を、対象ファイルの大きさの合計から `PRECACHE_BYTES` を計算します。
   - プレースホルダーを置換し、最終的な `dist/sw.js` を生成します。

### 4.2 キャッシュ更新ポリシー
- サイト本体のキャッシュは `cl-tools-offline-v2` の1つに固定します（Issue #1099）。公開のたびに名前を変えて丸ごと捨てると、オフライン用に保存したファイルが毎回すべて消えるためです。
- 新しいデプロイが行われると `BUILD_ID` が変わります。Service Worker は起動時に、キャッシュの中の状態（`/__sw/precache-state`。前に照合したビルドと、そのときの `REVISIONS`）と比べ、**中身が変わったもの・一覧から消えたもの・一覧にないものだけ**を消します（照合）。変わっていないファイルはそのまま残ります。キャッシュの読み書きは、必ず照合のあとに行います。
- 一括ダウンロードに含めないAI機能は、使ったときに各ツールが保存します。`/bg-remove/` と `/transcribe/` のモデルは transformers.js のキャッシュ、`/image-ocr/` の言語データは `ocr-models-v1` に残ります。`/image-ocr/` のエンジン（`/vendor/ocr/<版>/`）はサイト本体のキャッシュに入るので、一覧 `KEEP_ASSETS` に載せて、照合で消さないようにします。`/upscale/` の最高品質モードは、モデルを保存しないので、オフラインでは使えません（Issue #1146）。
- 前の方式のキャッシュ（`cl-tools-` で始まり `cl-tools-offline-v2` と異なるもの）は、`/_astro/` と ONNX Runtime だけを引き継いでから削除します。OCR言語データ（`ocr-models-v1`）など別用途のキャッシュは削除しません。
- Service Worker のインストール（install）時は最小限のアセット（`MIN_ASSETS`）のみをキャッシュし、全ページ・全静的アセット（`ALL_PAGES` / `ALL_ASSETS`）の完全なプリキャッシュはページ側から `PRECACHE_ALL` メッセージを受信した際に実行されます。取得するのはキャッシュにないものだけで、同時に6件までです。
- 利用者が一括ダウンロードを頼んだことは、キャッシュの中の印（`/__sw/offline-wanted`）に残します。公開のあと、ヘッダーのバッジ（`OfflineBadge`）は、Service Worker が入れ替わったら状態を聞き直し、印があって保存が不完全なら、足りない分だけを自動で取り直します（データセーバーが有効なとき・取り直しに失敗したときは「オフライン保存の更新が必要」と表示し、ボタンで取り直せます）。
- 取り直しが失敗したら、バッジは回数と時刻を `localStorage`（`offline_auto_retry`）に覚え、次の自動の取り直しまで1時間、以後は倍にして最長24時間空けます（Issue #1118）。成功したら消します。ボタンでの取り直しはいつでもできます。判断は `src/lib/offline-badge.ts` の純粋関数にあります。
- ダウンロード中に進み具合の知らせが20秒届かなければ、バッジは番号を付けて状態を聞き直します。Service Worker がブラウザに止められていた場合（完了の知らせは来ません）は、ページの読み込みごとに1回だけ続きを頼み、それも止まったら「オフライン保存の更新が必要」と表示します。
- 復旧するときは `public/sw.js` と `scripts/generate-sw.mjs` を元に戻して公開します。前の方式の sw.js は、自分の名前以外の `cl-tools-*` を消すので、`cl-tools-offline-v2` も消えます。
- 静的アセット（`/_astro/`、`/vendor/onnx-wasm/`、画像・フォント・CSS・JS・JSON・webmanifest等の拡張子）は **Cache First** でキャッシュから即座に応答します。キャッシュになくて配信元へ取りに行くとき、`REVISIONS` にある URL（郵便番号データ）は `cache: 'no-cache'` で確認し直します。
- ページ要求（ブラウザナビゲーションや拡張子のないパス）は **Network First** で処理され、成功したナビゲーションをキャッシュし、オフライン時はキャッシュ、さらに `/offline/` フォールバックページへと順に解決します（その他のリクエストも Network First でキャッシュへフォールバック）。

---

## 5. ビルド・デプロイフロー

本プロジェクトは、ソースコードから静的成果物を生成し、Cloudflare Pages で配信する構成です。ユーザーデータを処理するアプリケーションロジックはすべてビルド済みの静的ファイルとしてブラウザ内で完結します（§1.1・§6 のとおり、匿名計測やモデルプロキシ用の Pages Functions は別途稼働します）。

```mermaid
flowchart TD
    A[ソースコード] --> A1[scripts/copy-onnx-wasm.mjs でONNX/WASMを配置]
    A1 --> A2[scripts/generate-webmcp-manifest.ts でWebMCPディスクリプタを生成]
    A2 --> B[astro build]
    B --> C[dist/ に静的HTML・JS・CSS・画像を出力]
    C --> C1[scripts/prepare-pages-runtime.mjs でONNX runtimeの静的コピーを除外]
    C1 --> D[scripts/generate-og-images.mjs で OGP 画像を生成]
    D --> E[scripts/generate-sw.mjs]
    E --> F[public/sw.js のプレースホルダーを置換]
    F --> G[dist/sw.js を生成]
    G --> G1[scripts/check-pages-assets.mjs で25MiB上限を検査]
    G1 --> H[Cloudflare Pages へデプロイ]
    H --> I[ブラウザが静的アセットとして取得]
```

- `npm run build` は、まず `scripts/copy-onnx-wasm.mjs` がAI推論用ONNX/WASMアセットを配置し、続いて `scripts/generate-webmcp-manifest.ts` が `src/lib/webmcp/registry.ts` の定義から `public/.well-known/webmcp/tools.generated.json` を生成します（development-guide.md §9.3 参照）。
- その後 `astro build` が `dist/` へ静的HTML、Astro が生成した `/_astro/` 配下の JS/CSS/画像、各ページの成果物を出力します。
- 続いて `scripts/prepare-pages-runtime.mjs` が、`dist/` 内のONNX runtime静的コピーをmanifest（サイズ・SHA-256）と照合したうえで削除します（runtimeは同一オリジンのR2配信ルートから提供するため）。
- 続いて `scripts/generate-og-images.mjs` が `src/lib/tools/catalog.ts` のツール情報をもとに OGP 画像を生成します。
- 続いて `scripts/generate-sw.mjs` が `dist/` を走査し、ページURLと `dist/_astro/` 配下の静的アセットURLを収集します。
- `scripts/generate-sw.mjs` は `public/sw.js` をテンプレートとして読み込み、`__HASH__`、`/* __ALL_PAGES__ */`、`/* __ALL_ASSETS__ */`、`/* __KEEP_ASSETS__ */`、`/* __REVISIONS__ */`、`/* __PRECACHE_BYTES__ */` をビルド結果に合わせて置換します。
- 最後に `scripts/check-pages-assets.mjs` が、`dist/` 内のファイルがCloudflare Pagesの1ファイル25MiB上限を超えていないことを検査し、超過があればビルドを失敗させます。
- 置換後の Service Worker は `dist/sw.js` として出力され、Cloudflare Pages では他の静的ファイルと同じく配信対象になります。
- ブラウザ側では `src/layouts/BaseLayout.astro` から Service Worker 登録が行われ、`dist/sw.js` が静的アセット・ページのキャッシュ制御を担当します。

---

## 6. データフローと通信境界

ユーザーが入力・アップロードしたテキスト、CSV/JSON、画像、PDF 等の処理対象データは、React Island、Web Worker、`src/lib/tools/` の純粋関数など、ブラウザ内の実行環境だけで処理します。これらのユーザーデータを外部サーバーへ送信する API 通信は設計上許可しません。

一方で、アプリ本体の表示・オフライン動作・一部ツールの実行に必要な静的ファイル取得は発生します。通信の種類、目的、許可範囲は以下の通りです。

| 通信の種類 | 主なファイル・経路 | 目的 | 許可範囲 |
| --- | --- | --- | --- |
| ページ・UIアセット取得 | Cloudflare Pages から配信される HTML、`/_astro/` 配下の JS/CSS/画像、`dist/sw.js` | アプリ本体の表示、Astro Islands のハイドレーション、PWA のキャッシュ制御 | 許可。静的アセット配信のみ。ユーザー入力データは含めない |
| ツールカタログ参照 | `src/lib/tools/catalog.ts` | トップページ、検索、カテゴリ、関連ツール、OGP 画像生成の単一情報源 | 許可。ビルド成果物またはブラウザ内コードとして参照するだけで、外部送信はしない |
| ツール共通レイアウト表示 | `src/components/tool/ToolLayout.astro` | `SafetyBadge`、パンくず、関連ツール、構造化データ、ツール本文スロットの表示 | 許可。表示制御のみ。処理対象データの送信はしない |
| Service Worker テンプレート・生成物 | `public/sw.js`、`scripts/generate-sw.mjs`、`dist/sw.js` | プリキャッシュ対象の注入、Cache First / Network First、オフラインフォールバック | 許可。同一オリジンの静的ファイル取得・キャッシュに限定 |
| 郵便番号チャンク取得 | `/data/zipcode/*.json` などの静的JSON | 郵便番号検索・変換に必要な辞書データを必要分だけ取得 | 例外的に許可。静的データのダウンロードのみで、検索語や入力内容は送信しない |
| AIモデルファイル取得 | Cloudflare R2 等で配信されるモデル・WASM・関連ファイル | AI背景削除などのブラウザ内推論に必要なモデルを取得 | 例外的に許可。モデルファイル取得のみで、画像などの処理対象データは送信しない |
| 文字起こしモデルプロキシ通信 | `/models/transcribe/*` (Pages Function `functions/models/transcribe/[[path]].ts`) | 音声文字起こし用AIモデル・WASMを同一オリジン経由で取得（CSP `connect-src: 'self'` 遵守） | 例外的に許可。モデル静的ファイル取得のみで、音声データは送信しない |
| 完全匿名イベント計測 | Pages Function (`/api/event`) → Cloudflare Analytics Engine | ツール利用頻度・回遊効果等の実地検証（Cookie・個人特定なし） | 許可。Allowlistプロパティのみ。入力テキストやファイル等の具体的データは一切送信しない |
| Web Analytics (RUM) | Cloudflare Web Analytics ビーコン | ページビュー・パフォーマンス統計の収集 | 許可。ファーストパーティ・Cookieレス・個人特定なしのアクセス解析のみ |
| ユーザー入力データ送信 | 入力テキスト、アップロード画像、PDF、CSV/JSON 等 | なし | 禁止。外部API、トラッキング、個人プロファイリング目的の送信を行わない |

この章では通信の境界を整理し、既存の「安全性・セキュリティ設計」ではユーザーに対する安全性の可視化や検証観点を扱います。

## 7. 安全性・セキュリティ設計

### 7.1 安全性の可視化 (`SafetyBadge`)
完全クライアントサイド処理をユーザーに明示し、安心してデータを入出力してもらうために、すべてのツールの上部には「完全ローカル処理（外部送信なし）」を示す `SafetyBadge` が自動配置されます。

### 7.2 ツールカタログと関連ツール回遊
ツール一覧・検索・個別ページの関連ツールカードは `src/lib/tools/catalog.ts` を単一の情報源として管理します。`ToolLayout.astro` が内部で描画する `RelatedTools.astro`（`src/components/tool/`）は、対象ツールの `src/content/tools/[name].md` フロントマターに書かれた `related` を優先しつつ、指定が無い・不足する場合は `getRelatedTools()` により `catalog.ts` の同カテゴリのツールで最大3件まで補完して表示します。これにより、各ページに手書きの関連リンクを分散させず、回遊導線を一元管理します。

### 7.3 ネットワーク遮断の保証
本アプリは意図的にバックエンドAPIを持たず、静的ファイル配信のみで構成されているため、ブラウザの開発者ツールの「ネットワーク」タブ等で検証しても、ユーザーデータの外部送信が発生しないことが確認できます。

### 7.4 CSP (Content Security Policy) 対策
AIモデル推論などの重量処理を Web Worker 内で実行する際、動的なモジュールインポート（スレッド動的インポートなど）によるCSPエラーを完全に防止するため、Web Worker 内の並列スレッド数制限（`numThreads = 1`）やプロキシ停止（`proxy = false`）を明示的に設定しています。
