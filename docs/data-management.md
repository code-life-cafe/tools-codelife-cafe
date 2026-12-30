# データ管理とモデル配信設計書

本ドキュメントは、**CODE:LIFE Tools** がクライアントサイドで効率的かつ安全に処理を行うために利用している「郵便番号データ」および「AI背景削除モデル」の管理・配信・更新の仕組みについて記述します。

---

## 1. 郵便番号データのローカル管理

「郵便番号→住所変換」ツールでは、サーバーに問い合わせることなく、クライアントサイドだけで高速に住所を検索する仕組みを構築しています。

### 1.1 データの構造とチャンク分割
日本全国の約12万件の郵便番号データをそのままブラウザに読み込ませると初期ロードが極めて重くなるため、郵便番号の**上2桁**（例: `10`〜`99`）をキーとして、データを約100個の小さなJSONファイルに分割（チャンク化）しています。

- **配置先:** `public/data/zipcode/{00..99}.json`
- **各JSONの構造:**
  ```json
  [
    ["1000000", "東京都", "千代田区", ""],
    ["1000001", "東京都", "千代田区", "千代田"],
    ...
  ]
  ```
- **検索の流れ:**
  1. ユーザーが郵便番号「100-0001」を入力。
  2. アプリは上2桁の「10」をキーにして `public/data/zipcode/10.json` のみを非同期でフェッチ（約数十KB）。
  3. フェッチした配列内から「1000001」を検索し、住所を特定。

### 1.2 メタデータ管理と出典
郵便番号データのバージョン（いつのデータか）と件数は、以下のメタデータファイルで一元管理されています。
- **配置先:** `public/data/zipcode/metadata.json`
- **構造:**
  ```json
  {
    "generatedAt": "2026-06-11T13:12:31.994Z",
    "dataVersion": "2026-06",
    "sourceUrl": "https://www.post.japanpost.jp/service/search/zipcode/download/",
    "sourceLabel": "日本郵便 郵便番号データ",
    "recordCount": 124145,
    "chunkCount": 100
  }
  ```
画面上の「○○年○○月時点のデータ」という表記は、この `dataVersion` から動的に取得・描画されます。

### 1.3 データの更新プロセス
日本郵便の月次データ更新に追従するため、手動でのデータ生成スクリプトを用意しています。ビルド時には実行されません。

#### 更新手順
1. **CSVのダウンロード:**
   - 日本郵便の配布サイトから `utf_ken_all.zip` をダウンロードします。
2. **展開と配置:**
   - zipを展開し、`scripts/.cache/utf_ken_all.csv` に配置します（このディレクトリは `.gitignore` 対象です）。
3. **ジェネレーターの実行:**
   ```bash
   node scripts/generate-zipcode-data.ts
   ```
4. **更新後の検証:**
   - `public/data/zipcode/metadata.json` を開き、`generatedAt`、`dataVersion`、`recordCount`、`chunkCount` が最新の生成結果として妥当であることを確認します。
   - `public/data/zipcode/{00..99}.json` が生成されていることを確認し、空ファイルや破損した JSON がないことを確認します。
   - 画面上で代表的な郵便番号（例: `1000001`、`1500001`、`5300001`）を検索し、期待する住所が表示されることを確認します。
   - `git diff public/data/zipcode/` を実行し、想定外の大量削除や JSON 形式の変更が含まれていないことを確認します。
   - 日本郵便データのライセンス・出典表記が、`metadata.json` と画面表示の両方で維持されていることを確認します。
5. **コミット:**
   - `public/data/zipcode/` に生成された差分（各チャンクJSONと `metadata.json`）を Git にコミットします。

---

## 2. AIモデルの配信と推論 (背景削除・画像アップスケールツール)

「背景削除」および「画像アップスケール・ノイズ除去」ツールでは、ブラウザ内でONNXモデルを動かすAI推論技術を採用しています。

### 2.1 推論の構成要素
- **推論エンジン / ライブラリ:**
  - 背景削除: `@huggingface/transformers` (Transformers.js v4)。ORT の runtime は文字起こしと同じ同一オリジンの `/vendor/onnx-wasm/<版>/`（`src/lib/transformers-ort.ts`）
  - 画像アップスケール: `onnxruntime-web` (Real-ESRGAN ONNX)。WASM は同一オリジンの `/vendor/onnx-wasm/<版>/`（Pages Function が既存R2から配信、`src/lib/tools/upscale-ort.ts`）
- **実行環境 (Web Worker):**
  - 背景削除: `src/workers/bg-remove.worker.ts`
  - 画像アップスケール: `src/workers/upscale.worker.ts`
  - 重い推論処理、モデルのダウンロード、タイル分割処理がメインスレッド（UI描画）をブロックし画面がフリーズするの完全防止するため、Web Worker 内に処理を隔離し、OffscreenCanvas 等を活用しています。
- **対応モデル (背景削除):**
  - **高速モード (`fast`):** `onnx-community/modnet-webnn` (FP32版、約25.9MB)
  - **高精度モード (`high`):** `onnx-community/BEN2-ONNX` (FP16版、約219MB)
- **対応モデル (画像アップスケール):**
  - **高速モード (`fast`):** `/models/realesr-general-x4v3.onnx`（`public/models` 同梱、約5MB、同一オリジン配信の静的ファイル）
  - **最高画質モード (`max`):** Real-ESRGAN x4plus（HuggingFace CDN から取得、約67MB、WebGPU 推奨）

### 2.2 モデルの配信プラットフォーム (Cloudflare R2)
> **注意:** §2.2〜§2.5 で説明するカスタムドメイン経由の R2 配信は「背景削除」ツール向けです。同じバケット `codelife-models` は文字起こし（`/transcribe`）でも利用しますが、配信経路は同一オリジンプロキシです（§3 参照）。画像アップスケールのモデルは同一オリジンの静的ファイルおよび HuggingFace CDN を使用し、R2 は ORT の WASM 配信（同一オリジンの `/vendor/onnx-wasm/`）にだけ利用します。

200MBを超える大容量のAIモデルを HuggingFace から都度ダウンロードすると、帯域制限やダウンロードの遅延が発生し、ユーザー体験が著しく低下します。
そのため、本番環境では Cloudflare R2 ストレージから独自にカスタムドメイン経由でモデルを高速配信しています。

- **配信ドメイン:** `https://models.tools.codelife.cafe`
- **バケット名:** `codelife-models`
- **ホスト切り替え制御:**
  - Web Worker 起動時、実行ドメインを判定します。`localhost` 以外の本番ホストであれば自動的に配信元を R2 カスタムドメインに切り替えます。
  - ローカル開発環境（`localhost`）では、自動的に HuggingFace CDN へフォールバックします。
  ```typescript
  if (typeof location !== 'undefined' && location.hostname !== 'localhost') {
      env.remoteHost = 'https://models.tools.codelife.cafe';
  }
  ```

### 2.3 CORS & キャッシュ設定
- **CORS設定:** R2 バケットには `tools.codelife.cafe` および `localhost:4321` からの CORS アクセスを許可するポリシーを設定しています（`scripts/r2-cors.json` で定義）。
- **ブラウザキャッシュ:** ONNXモデルは一度ダウンロードされると、ブラウザの Cache Storage API（`env.useBrowserCache = true`）にキャッシュされ、2回目以降は瞬時に（ミリ秒単位で）モデルロードが完了します。

### 2.4 モデルの更新・メンテナンス

#### モデルの再アップロード
モデルを R2 に新しく追加または更新する場合は、以下のシェルスクリプトを実行します。
```bash
bash scripts/upload-models-to-r2.sh codelife-models
```

#### CORS設定の反映
CORSポリシーを変更した場合は、以下の `wrangler` コマンドで設定を適用します。
```bash
wrangler r2 bucket cors set codelife-models --file scripts/r2-cors.json
```

### 2.5 運用・障害対応

#### 配信元の切り替え条件
- **本番環境:** Web Worker の実行ホストが `localhost` 以外の場合は、`src/workers/bg-remove.worker.ts` で `env.remoteHost` を `https://models.tools.codelife.cafe` に設定し、Cloudflare R2 のカスタムドメインからモデル静的ファイルを取得します。
- **ローカル開発環境:** Web Worker の実行ホストが `localhost` の場合は `env.remoteHost` を上書きせず、Transformers.js の標準挙動により HuggingFace CDN からモデル静的ファイルを取得します。これにより、R2 の本番配信設定に依存せず開発・検証できます。
- **プライバシー:** いずれの配信元を利用する場合でも、外部から取得されるのは ONNX モデルなどの静的ファイルのみです。ユーザーが選択した画像は Web Worker 内の推論処理にだけ使用され、推論のために外部サーバーへ送信されません。

#### モデル取得失敗時の確認項目
モデルのダウンロードや初期化に失敗した場合は、以下を順に確認します。

1. **R2 オブジェクト存在:** 対象モデルの ONNX ファイル、設定ファイル、関連アセットが `codelife-models` バケット内の期待パスに存在すること。
2. **CORS 設定:** `scripts/r2-cors.json` の許可オリジンに本番ドメインおよびローカル開発用オリジンが含まれ、R2 バケットへ反映済みであること。
3. **レスポンスヘッダー:** ブラウザ DevTools の Network タブで、モデル取得レスポンスに `Access-Control-Allow-Origin`、適切な `Content-Type`、キャッシュ関連ヘッダーが付与されていること。
4. **ブラウザ Cache Storage:** 古いモデルや失敗レスポンスが Cache Storage に残っていないこと。必要に応じて Application タブから該当キャッシュを削除します。
5. **Service Worker 影響:** PWA の Service Worker が古いキャッシュを返していないこと。更新確認、登録解除、またはキャッシュ削除後に再読み込みして挙動を確認します。

#### モデル更新時の確認手順
モデルを追加・更新した場合は、以下の手順で配信と推論の両方を確認します。

1. `scripts/upload-models-to-r2.sh` でアップロードした後、`https://models.tools.codelife.cafe` 配下の対象 URL をブラウザまたは `curl` で直接開き、HTTP ステータスとレスポンスヘッダーを確認します。
2. 背景削除ツールを開き、**高速モード (`fast`)** と **高精度モード (`high`)** の両方でサンプル画像を処理し、モデルロードと推論が完了することを確認します。
3. ブラウザの Cache Storage と Service Worker のキャッシュをクリアした後、再度背景削除ツールを開き、モデル静的ファイルが再取得されることを Network タブで確認します。

#### 関連ファイル
- `src/workers/bg-remove.worker.ts`: 背景削除用 Web Worker。モデル配信元の切り替え、ブラウザキャッシュ利用、推論処理を管理します。
- `scripts/upload-models-to-r2.sh`: HuggingFace 由来のモデルファイルを Cloudflare R2 バケットへアップロードする運用スクリプトです。
- `scripts/r2-cors.json`: R2 バケットへ適用する CORS ポリシー定義です。

---

## 3. 文字起こしモデルの配信 (/transcribe)

「文字起こし（ローカル）」ツールは、上記2ツールとは**配信方式が異なります**。音声・文字起こし結果を
一切外部に出さないことを不変条件とするため、`/transcribe` では CSP の `connect-src` を `'self'` に
限定しています。クロスオリジンの `models.tools.codelife.cafe` を直接叩く方式はこれと両立しないため、
**同一オリジン `/models/transcribe/**` 経由で R2 をプロキシ**します。

CSP の内容は `src/lib/transcribe/csp.ts` が正本で、ページの meta と `public/_headers` の両方で配ります。`_headers` では
共通の CSP を解除してから設定します。重ねると、共通側の `default-src 'self'` が blob の音声（デコード前の長さの確認に使う）を
止めるためです（#1145）。共通の CSP の制限を増やすときは、文字起こし用にも同じ制限を足します（unit が、緩いのは blob の音声だけであることを確かめます）。
推論 Worker のファイル（`/_astro/transcribe-inference.worker-*`）にも、同じ CSP を `_headers` で配ります。Worker にはページではなく、Worker のファイル自身の応答の CSP が効くためです。応答は端末に最長1年残るので、CSP を変えるときは Worker のファイル名も変えます。

### 3.1 配信パスの規約（revision を含める）

モデルと ONNX Runtime WASM の配信 URL には、**内容を一意に決める識別子をパスへ含めます**。

```
/models/transcribe/<model>/<revision>/config.json
/models/transcribe/<model>/<revision>/onnx/<file>.onnx
/vendor/onnx-wasm/<onnxruntime-web のバージョン>/<file>
```

例:

```
/models/transcribe/whisper-tiny/ff4177021cc41f7db950912b73ea4fdf7d01d8e7/config.json
```

R2 のオブジェクトキーも同じ構造です（`transcribe/<model>/<revision>/...`）。

**なぜそうするか**: これらは `Cache-Control: public, max-age=31536000, immutable` で配信します。
固定 URL の内容を差し替える運用にすると、ブラウザ・CDN・Service Worker に残った旧成果物が
最大1年間使われ続けます。パスに revision を含めておけば、モデルを更新しても URL が変わるため
その事故が原理的に起きません。**固定 URL のまま中身を差し替えないでください。**

**圧縮（Issue #1086）**: ONNX Runtime（`/vendor/onnx-wasm/`）の応答には `no-transform` を付けません。
付けると Cloudflare が応答を圧縮せず、14〜28MB の WASM がそのまま届きます。圧縮は Cloudflare の配信側が
行います（br・gzip）。圧縮された応答では `Content-Length` が外れ、`ETag` が `W/"…"` に変わるため、
Pages Function は `If-None-Match` を、`W/` の有無を区別しない比較で照合します。
runtime の取得に、`Content-Length` を前提にした処理を足さないでください。
R2 のオブジェクトに付けている `Cache-Control`（配置スクリプトが `no-transform` 付きで書く）は、
配信には使いません。runtime の Function は、ヘッダーをコードで組み立てます。

**`/_astro/` のキャッシュ（Issue #1086）**: 名前に内容のハッシュが入る `/_astro/` のファイルも、
ブラウザには同じ `immutable` で配ります（`public/_headers`）。ただし、Cloudflare のエッジ（独自ドメインの
ゾーンのキャッシュ）には `CDN-Cache-Control: no-store` で保存させません。Pages は `_headers` を、
ファイルの中身でない応答（406・308・405）にも付けます。エッジがそれを長く持つと、ほかの利用者にも
同じ応答が返り、Pages の公開でも設定を戻しても消えません。外すときの注意は `public/_headers` のコメントにあります。

transformers.js の `pipeline()` へ渡すモデル識別子も同じ `<model>/<revision>` です
（`isValidHfModelId` の正規表現はスラッシュ1個までを許可するため、この形が通ります）。
暗黙のパス変換には依存せず、すべてマニフェストから導出しています。

### 3.2 マニフェスト（正本）

配信対象・コミットハッシュ・SHA-256・dtype は `src/lib/transcribe/model-manifest.ts` が正本です。
このファイルは自動生成であり、手で編集しません。

```bash
npm run transcribe:manifest   # HuggingFace を参照してマニフェストを再生成（手動実行）
```

マニフェストに列挙されていないファイルは、Pages Function 側でも 404 になります
（暗黙のパス解決・HuggingFace へのフォールバックを禁止するため）。

### 3.3 dtype の選定（実測ベース）

transformers.js / ONNX Runtime Web の組み合わせによって、動作する dtype が変わります。
採用値は whisper-tiny で全 dtype を総当たりして決定したもので、根拠は
`scripts/generate-transcribe-manifest.mjs` の冒頭コメントに表として残しています。

| デバイス | dtype | 配信量（tiny / base / small） |
|---|---|---|
| WebGPU | `q8` | 39MB / 73MB / 238MB |
| WASM | `bnb4` | 90MB / 133MB / 274MB |

**ライブラリを更新した場合は、この表を取り直してから dtype を変更してください。**

### 3.4 ローカル開発

モデル実体（数百MB）と ONNX Runtime の WASM はリポジトリに含めず、`.gitignore` 対象です。

```bash
npm run transcribe:models              # public/models/transcribe/ へ tiny を取得（SHA-256 検証つき）
npm run transcribe:models -- --model all --device all
npm run transcribe:wasm                # public/vendor/onnx-wasm/ へ WASM を配置（npm run build が自動実行）
```

`copy-onnx-wasm.mjs` は、`@huggingface/transformers` が解決している `onnxruntime-web` の
バージョン・SHA-256 がマニフェストと一致しない場合に `exit 1` します
（JS 側と WASM 側の版ずれをビルド時に検出するため）。

### 3.5 R2 配置 (Phase A2)

```bash
node scripts/fetch-transcribe-models.mjs --model all --device all
node scripts/upload-transcribe-models-to-r2.mjs codelife-models --dry-run
node scripts/upload-transcribe-models-to-r2.mjs codelife-models
```

- オブジェクトキーは `transcribe/<model>/<revision>/<path>`（既存の `/bg-remove` 用オブジェクトと分離）。
- ブラウザへの配信は `functions/models/transcribe/[[path]].ts`（R2 バインディング `TRANSCRIBE_MODELS`）が担当します。
- 必要権限: Cloudflare アカウントの **Workers R2 Storage: Edit**（`wrangler login` 済みであること）。
- アップロード前にマニフェストの SHA-256 を再検証します。同じキーへの上書きなので、途中で中断しても再実行すれば続きから揃います。
- **モデルを更新するときは新しい revision のキーへ置き、旧キーは実配信確認後に削除します。**
  同じキーの内容を差し替えると、`immutable` で配った旧成果物が最大1年キャッシュに残ります。

> **WSL から実行する場合の注意**: Windows 側にグローバルインストールした wrangler を WSL から呼ぶと、
> `workerd` のネイティブバイナリがプラットフォーム不一致で起動できません
> （`@cloudflare/workerd-windows-64` is present but this platform needs ...-linux-64）。
> Windows 側（PowerShell / Git Bash）で実行するか、WSL 側に Linux 版を入れて
> `WRANGLER_BIN=./node_modules/.bin/wrangler` を指定してください。

デプロイ後は、実配信を検証してからリリースします。

```bash
npm run transcribe:verify                       # 本番に対して実行
npm run transcribe:verify -- --base <URL>       # 任意の環境
npm run transcribe:verify -- --full             # 全ファイルの SHA-256 まで照合
```

検証内容:

1. 全モデルファイルと ONNX Runtime WASM を HEAD し、`200` / `Content-Length` / `Content-Type` /
   `Cache-Control`（`immutable`）を確認する
2. スモークテストで実際に使う tiny の WebGPU / WASM 成果物と WASM ランタイムは、
   配信レスポンスを取得して **SHA-256 をマニフェストと照合**する
3. `--full` で全ファイルの SHA-256 を照合する（転送量に注意）
4. ONNX Runtime（文字起こし・背景削除の版と、画像アップスケールの版）は、
   圧縮されて届くこと（`Content-Encoding`）も確認する（Issue #1086）

`Content-Length` の一致だけでは、同じサイズの破損ファイルや誤った内容を検出できません。
`immutable` で1年配るため、誤配信は長期間残ります。だから最低限 tiny は中身まで確認します。

> 今後の改善案: R2 オブジェクトへマニフェストの SHA-256 をカスタムメタデータとして保存し、
> HEAD だけで内容まで照合できるようにする（転送量ゼロで完全性を確認できる）。

### 3.6 関連ファイル
- `src/lib/transcribe/model-manifest.ts`: 配信対象の正本（自動生成）。
- `scripts/generate-transcribe-manifest.mjs`: マニフェスト生成。dtype 選定の実測表もここ。
- `scripts/fetch-transcribe-models.mjs` / `scripts/copy-onnx-wasm.mjs`: ローカル取得・版ずれ検出。
- `functions/models/transcribe/[[path]].ts`: 同一オリジン配信の Pages Function。
- `src/workers/transcribe-inference.worker.ts`: 推論 Worker（`allowRemoteModels = false`、`wasmPaths` 固定）。

---

## 4. 画像OCRの資産配信 (/image-ocr)

画像文字起こし（`/image-ocr`）の文字認識エンジンと言語データは、**リポジトリにコミットした固定ファイル**を同一オリジンの静的アセットとして配信する。R2・Pages Functions・プロキシは使わない。CDN（jsDelivr 等）へのフォールバックはない。

### 4.1 配置と版

| パス | 内容 | 版 |
| --- | --- | --- |
| `/vendor/ocr/7.0.0/worker.min.js` | Tesseract.js の Worker | tesseract.js 7.0.0（Apache-2.0） |
| `/vendor/ocr/7.0.0/core/tesseract-core-{relaxedsimd-,simd-,}lstm.wasm.js` | LSTM専用core（WASM埋め込み）。実行環境のSIMD対応で1つだけ取得される | tesseract.js-core 7.0.0（Apache-2.0） |
| `/models/ocr/<revision>/{jpn,eng}.traineddata` | 言語データ（fast・整数化） | tessdata_fast コミット `87416418657359cb625c412a48b6e1d6d41c29bd`（Apache-2.0） |
| 各ディレクトリの `LICENSE-*.txt` | 配布元ライセンス原文 | 同上 |

- 正本は `src/lib/ocr/assets.ts`（パス・bytes・SHA-256・取得元・npm tarball の integrity）。内容を変えるときは**パス（版/revision）も変える**。固定URLの内容を差し替えない。
- `node scripts/prepare-ocr-assets.mjs` が公式配布元（npm レジストリ・tessdata_fast の固定コミット）から取得し、SHA-256 で検証してから書き出す。`--check` は配置済みファイルの検証のみ（接続しない）。取得物はコミットして配信する（CI/Deploy は取得処理を持たない）。
- 最大ファイルは `eng.traineddata`（4.1 MB）。初回の転送は日本語＋英語で約10.1 MiB（無圧縮の実バイト）。Pages の 25 MiB/ファイル制限内。
- Service Worker の precache（`scripts/generate-sw.mjs`）は `/vendor/ocr/` と `/models/ocr/` を全ページ一括キャッシュの対象にしない。ページを開くだけではエンジンも言語データも取得しない（`文字を読み取る` を押したときに取得）。
- `public/_headers` にこれらのパスの `Cache-Control: immutable` は設定していない（現行設定のまま）。

### 4.2 言語データの専用CacheStorage（オフライン再認識）

既存のService Workerは `.traineddata` を保存しない。そのため `src/lib/ocr/model-cache.ts` が、言語データ（静的モデル）だけを専用の CacheStorage（`ocr-models-v1`）へ保存する。

- 取得先はマニフェストの固定URL（同一オリジン）のみ。`credentials: 'omit'`。
- 取得したバイト列は、**サイズと SHA-256 をマニフェストと照合してから**使用・保存する。不一致なら使わず保存もしない。キャッシュ内の破損データは削除して取得し直す。
- 現行マニフェストに無い古い revision のキャッシュは削除する。
- キャッシュが使えない（無効・容量不足など）場合も、オンラインなら認識は成功する。そのときは日本語で「保存できなかった」旨を表示する。
- 保存するのは言語データだけ。**画像・ファイル名・認識結果は一切保存しない**（ユーザー入力の保存ではない）。エンジン独自のIndexedDBキャッシュは使わない（`cacheMethod: 'none'`）。
- Service Worker（`public/sw.js`）が削除するのは、サイト本体用のキャッシュの中の古いファイルと、前の方式のキャッシュ（`cl-tools-` で始まり現行の `CACHE_NAME` と異なるもの）だけである。エンジン（`/vendor/ocr/<版>/`）はサイト本体用のキャッシュに入るが、現行の版は `KEEP_ASSETS` に載っているので削除しない（Issue #1146）。`ocr-models-v1` などの別用途のキャッシュも削除しないため、サイト更新後も保存済みの言語データでオフライン再認識できる。ブラウザが容量不足などで削除した場合は、次回の読み取り時に再取得して再検証する。

### 4.3 エンジンの接続（`src/lib/ocr/client.ts`）

- 公式の `createWorker` は使わない。7.0.0 では言語データを `{code,data}` で渡すと `initialize` が言語名に `l.data` を連結して失敗する（実測）。また `createWorker` は初期化完了まで Worker を返さず、キャンセル・タイムアウト時に終了できない。
- 固定した `worker.min.js` を直接 Worker として起動し、公式Workerのメッセージ（`load` / `loadLanguage` / `initialize` / `recognize`）だけを送る。`loadLanguage` に検証済みデータ、`initialize` に言語名の文字列を渡す。
- 認識1回ごとに Worker を作り、成功・失敗・キャンセル・タイムアウト（認識開始から120秒）・画面離脱のすべてで `terminate` する。terminate後は応答が来ないため、自前の Promise を必ず確定させ、以後のメッセージは無視する。
- Worker の `message` プロトコルは tesseract.js 7.0.0 の内部形式に依存する。SHA-256 で固定した版でのみ動作を確認している。版を上げるときは `tests/unit/ocr-client.test.ts` と `tests/e2e/image-ocr.spec.ts`（実Worker）で再確認する。

---

## 5. 電子印鑑の字形データ (/denshi-inkan)

電子印鑑（`/denshi-inkan`）の文字は、OFL 1.1 の3フォント（Zen Antique・Yuji Syuku・Shippori Antique）の輪郭を JSON に変換したものを、同一オリジンの静的ファイルとして配信する。実行時のフォント解析ライブラリは使わない。

- **配置先**: `public/data/hanko/<書体>-{basic,extra}.<中身のハッシュ>.json`。ライセンス原文は同じ場所の `OFL-<書体>.txt`。
- **一覧の正本**: `src/lib/tools/denshi-inkan-font-files.ts`（自動生成。手で変えない）。
- **分け方**: `basic` は JIS 第1水準と、人名でよく使う字。`extra` は残り（第2水準と、2書体以上にある漢字）。字ごとに細かく分けると、入力した氏名の字が通信の URL から推測できるため、書体ごとにまとめて読む。`extra` は、`basic` にない字が入ったときだけ読む。
- **形式**: `{ license, unitsPerEm, glyphs: { "字": [字の幅, "SVG の path"] } }`。座標は 1em = 2000、y は下向き、ベースラインが 0。元の座標の2倍なので、丸めで形が変わらない。
- **オフライン**: 一括保存には `basic` だけを含める。`extra` は、使ったときに保存されていれば公開のあとも残す（`KEEP_ASSETS`）。
- **更新**: `scripts/generate-hanko-fonts.mjs` の版と integrity を変えて実行し、出力をコミットする。`--check` を付けると、今のファイルが同じ手順で作れるかだけを確かめる。
