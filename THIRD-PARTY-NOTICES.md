# サードパーティ ライセンス表記

本プロジェクト（[MIT ライセンス](LICENSE)）は、一部の機能で以下のサードパーティ製ライブラリ・モデルを利用しています。
いずれも該当ツールを開いて必要になった時だけ動的にロードされ、本体バンドルへは静的に取り込まれません。

## libheif-js

- **用途**: HEIC（HEVC in HEIF）画像のデコード。`/image-convert` に HEIC を投入した時のみロードされます。
- **バージョン**: 1.23.7
- **ライセンス**: LGPL-3.0
- **リポジトリ**: https://github.com/catdad-experiments/libheif-js
- **上流**: https://github.com/strukturag/libheif

libheif-js は LGPL-3.0 で配布される独立したライブラリであり、別チャンクとして動的に読み込まれます
（実行時にライブラリへ動的リンクされ、利用者は同ライブラリを差し替え可能です）。本プロジェクト本体の
MIT ライセンスは影響を受けません。LGPL-3.0 の全文は上記リポジトリおよび `node_modules/libheif-js/LICENSE`
を参照してください。

## @jsquash/avif

- **用途**: AVIF 画像のエンコード。`/image-convert` で出力形式に AVIF を選択した時のみロードされます。
- **バージョン**: 2.1.1
- **ライセンス**: Apache-2.0
- **リポジトリ**: https://github.com/jamsinclair/jSquash
- **推移的依存**: `wasm-feature-detect`（1.8.0, Apache-2.0）

## @mermaid-js/plugin-math（MathJax を同梱）

- **用途**: Mermaid の図の中の数式（`$$…$$`）の組版。`/mermaid/` で数式のある図を描いた時のみロードされます。
- **バージョン**: 13.0.0（固定）
- **ライセンス**: MIT。同梱の MathJax 4.1.3 と MathJax TeX フォント 4.1.3 は Apache-2.0（Copyright (c) 2017-2026 The MathJax Consortium）
- **リポジトリ**: https://github.com/mermaid-js/mermaid 、https://github.com/mathjax/MathJax-src 、https://github.com/mathjax/MathJax-fonts

## bcryptjs

- **用途**: bcrypt ハッシュの生成・照合。`/hash/` の「bcrypt ハッシュの生成・照合」欄を使った時のみロードされます。
- **バージョン**: 3.0.3
- **ライセンス**: BSD-3-Clause
- **リポジトリ**: https://github.com/dcodeIO/bcrypt.js
- **著作権表示**: Copyright (c) 2012 Nevins Bartolomeo / Copyright (c) 2012 Shane Girish / Copyright (c) 2025 Daniel Wirtz

BSD-3-Clause の条件と免責文の全文は、上記リポジトリおよび `node_modules/bcryptjs/LICENSE` を参照してください。

## Whisper ONNX モデル（`/transcribe`）

`/transcribe`（ローカル文字起こし）は、以下の ONNX 変換済み Whisper モデルを実行時に取得します。
バンドルには含まれず、`/models/transcribe/` 経由（Cloudflare R2）で配信されます。
配信対象ファイル・コミットハッシュ・SHA-256 は `src/lib/transcribe/model-manifest.ts` が正本です。

- **用途**: ブラウザ内（Web Worker）での音声認識。音声・文字起こし結果は外部送信されません。
- **ライセンス**: MIT
- **上流**: OpenAI Whisper（https://github.com/openai/whisper, MIT）
- **配布元**:
  - https://huggingface.co/onnx-community/whisper-tiny （revision `ff4177021cc41f7db950912b73ea4fdf7d01d8e7`）
  - https://huggingface.co/onnx-community/whisper-base （revision `1846881b6b3a3024392c1eea3ad983695bc23925`）
  - https://huggingface.co/onnx-community/whisper-small （revision `36050c46d777d46dc4b5f43f6d90574fc38f8732`）

## Real-ESRGAN ONNX モデル（`/upscale`）

`/upscale`（画像アップスケール）は、以下の ONNX 変換済み Real-ESRGAN モデルを実行時に取得します。バンドルには含まれません。

- **用途**: ブラウザ内（Web Worker）での画像の超解像。画像は外部送信されません。
- **高速（`realesr-general-x4v3.onnx`）**: [xinntao/Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) の公式チェックポイントを ONNX 変換したもの。同一オリジン（`/models/`）から配信します。BSD-3-Clause（Copyright (c) 2021, Xintao Wang）。
- **原文の配布**: 配信ディレクトリ（`/models/`）の `LICENSE-Real-ESRGAN.txt` に、上流のライセンス原文を変更せず収録しています。SHA-256 は `public/models/README.md` を参照してください。
- **最高品質（`real-esrgan-x4plus-128.onnx`）**: 利用者のブラウザが https://huggingface.co/bukuroo/RealESRGAN-ONNX （revision `a1f365e2ef85ca5d4c66325e76bc7e26374c9642`）から直接取得します。自サイトからは配信しません。上流のプロジェクトは同じ xinntao/Real-ESRGAN で、上流のライセンスは BSD-3-Clause です。revision は `src/lib/tools/upscale-core.ts` の `MAX_MODEL_REVISION` が正本です。

## 背景削除の ONNX モデル（`/bg-remove`）

`/bg-remove`（背景削除）は、以下の ONNX 変換済みモデルを実行時に取得します。バンドルには含まれず、Cloudflare R2（`models.tools.codelife.cafe`）経由で配信されます。モデルの指定は `src/workers/bg-remove.worker.ts` が正本です。

- **用途**: ブラウザ内（Web Worker）での被写体の切り抜き。画像は外部送信されません。
- **高速（MODNet）**: https://huggingface.co/onnx-community/modnet-webnn 。上流のプロジェクトは [ZHKKKe/MODNet](https://github.com/ZHKKKe/MODNet) で、上流のライセンスは Apache-2.0 です。
- **高精度（BEN2）**: https://huggingface.co/onnx-community/BEN2-ONNX 。上流のプロジェクトは [PramaLLC/BEN2](https://github.com/PramaLLC/BEN2) で、上流のライセンスは MIT（Copyright (c) 2025 Prama LLC）です。

## ONNX Runtime Web（自サイト配信分）

外部 CDN への通信をしないため、ONNX Runtime Web の WASM を `/vendor/onnx-wasm/<版>/` として
自サイトから配信します（`scripts/copy-onnx-wasm.mjs` が `@huggingface/transformers` の解決する
`onnxruntime-web` から配置し、画像アップスケール用はトップレベルの `onnxruntime-web` の WASM を配置します）。

- **用途**: Transformers.js の推論バックエンド（`/transcribe`・`/bg-remove`）と、画像アップスケール（`/upscale`）の推論エンジン。
- **バージョン**: `src/lib/transcribe/model-manifest.ts` の `RUNTIME_ARTIFACT.onnxRuntimeVersion`、および `src/lib/tools/upscale-ort.ts` の `UPSCALE_ORT_VERSION` を参照
- **ライセンス**: MIT
- **リポジトリ**: https://github.com/microsoft/onnxruntime

---

その他の依存パッケージのライセンスは `package.json` および各パッケージの `node_modules/<pkg>/LICENSE`
を参照してください。

## PDF.js と同梱フォント・コーデック

- **用途**: PDF圧縮のプレビュー・画像化、PDF→JPG/PNGのページ描画、PDFテキスト抽出（/pdf-to-text）。Worker・CMap・フォント・WASMは同一オリジンから配信します。
- **バージョン**: pdfjs-dist 6.5.438（固定）。
- **本体**: Mozilla Foundation、Apache-2.0。
- **同梱素材**: Foxit/PDFiumフォント、Liberationフォント、OpenJPEG、JBIG2、QCMS等は、それぞれの同梱ライセンス条件によります。本体のApache-2.0と同一とは扱いません。
- **原文の配布**: `public/vendor/pdfjs-dist/6.5.438/NOTICE.txt` に、パッケージ本体・cmaps・iccs・standard_fonts・wasmの全LICENSEファイルを変更せず連結して収録しています。
- **参照**: [PDF.jsリポジトリ](https://github.com/mozilla/pdf.js)、[配布するライセンス原文](https://tools.codelife.cafe/vendor/pdfjs-dist/6.5.438/NOTICE.txt)。

## Tesseract.js・tesseract.js-core・tessdata_fast（画像文字起こし）

- **用途**: 画像文字起こし（`/image-ocr`）の文字認識。Worker・core（WASM）・言語データは同一オリジンから配信し、CDNは使いません。
- **Tesseract.js（`worker.min.js`）**: 7.0.0（固定）。Apache-2.0。
- **tesseract.js-core（LSTM専用の3経路）**: 7.0.0（固定）。Apache-2.0。
- **言語データ**: [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) の `jpn.traineddata`・`eng.traineddata`（コミット `87416418657359cb625c412a48b6e1d6d41c29bd`）。Apache-2.0。
- **取得と検証**: `node scripts/prepare-ocr-assets.mjs` が公式配布元（npmレジストリ・tessdata_fastの固定コミット）から取得し、`src/lib/ocr/assets.ts` のSHA-256で検証します。
- **原文の配布**: 配信ディレクトリ（`/vendor/ocr/7.0.0/`、`/models/ocr/<revision>/`）の `LICENSE-*.txt` に、各配布元のライセンス原文を変更せず収録しています。Workerの付属 `worker.min.js.LICENSE.txt` と、同ディレクトリの `licenses/` に第三者のライセンス・クレジット原文21件を同梱しています。取得元・固定revision・サイズ・SHA-256は `src/lib/ocr/licenses.ts` を参照してください。
- **参照**: [Tesseract.jsリポジトリ](https://github.com/naptha/tesseract.js)、[tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast)。

- **同梱依存の調査**: Workerのsource mapとtesseract.js 7.0.0のlockfileから、base64-js、bmp-js、buffer、idb-keyval、ieee754、is-url、regenerator-runtime、wasm-feature-detect、zlibjsを確認。coreの固定source commit `acffef2b66eb44a31df297e11d905f4b39001068` のビルド定義とサブモジュールから、giflib、Leptonica、libjpeg、libpng、libtiff、libwebp、openlibm、Tesseract、zlib、Emscripten 4.0.15の原文を収録しました。本体のApache-2.0と全依存のライセンスを同一視しません。配布するWorker/coreの実行コード自体は変更していません。
- This software is based in part on the work of the Independent JPEG Group.

## 電子印鑑の書体（Zen Antique・Yuji Syuku・Shippori Antique）

- **用途**: 電子印鑑（`/denshi-inkan`）の文字の形。同一オリジンの `/data/hanko/` から配信し、CDNは使いません。
- **ライセンス**: 3書体とも SIL Open Font License 1.1。予約フォント名の宣言はありません。
  - Zen Antique — Copyright 2021 The Zen Antique Project Authors (https://github.com/googlefonts/zen-antique)
  - Yuji Syuku — Copyright 2021 The Yuji Project Authors (https://github.com/Kinutafontfactory/Yuji)
  - Shippori Antique — Copyright 2020 The Shippori Antique Project Authors (https://github.com/fontdasu/ShipporiAntique)
- **変更点**: 収録する字を選び、輪郭をJSON形式に変換しました（字の形は変えていません）。変換後の `/data/hanko/*.json` も SIL Open Font License 1.1 で配布し、本プロジェクトの MIT ライセンスの対象にはなりません。
- **取得と変換**: `node scripts/generate-hanko-fonts.mjs` が、npmレジストリの `@fontsource/zen-antique` 5.3.2・`@fontsource/yuji-syuku` 5.3.2・`@fontsource/shippori-antique` 5.3.1 から取得し、integrity を検証して変換します。
- **原文の配布**: 配信ディレクトリ（`/data/hanko/`）の `OFL-*.txt` に、各フォントのライセンス原文を収録しています。

## 郵便番号データ（日本郵便）

- **用途**: 郵便番号→住所変換（`/zipcode`）の住所データ。上2桁ごとのJSONに変換し、同一オリジンの `/data/zipcode/` から配信します。
- **出典**: [日本郵便 郵便番号データ](https://www.post.japanpost.jp/service/search/zipcode/download/)。データの時点は `public/data/zipcode/metadata.json` を参照してください。本プロジェクトの MIT ライセンスの対象にはなりません。
