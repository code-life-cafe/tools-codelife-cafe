# models

`/upscale`（画像アップスケール）が実行時に読み込む超解像モデル。

- `realesr-general-x4v3.onnx` — Real-ESRGAN general x4 v3（SRVGGNetCompact, ~5MB）
  - 由来: [xinntao/Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) の公式チェックポイントを ONNX 変換したもの
  - ライセンス: BSD-3-Clause（Copyright (c) 2021, Xintao Wang）。原文は同じディレクトリの `LICENSE-Real-ESRGAN.txt`（上流の `LICENSE` を変更せず収録）
  - SHA-256: `ee28b94a5d06ff32c4920370417e094d1dc7aae4e568e2502afb3371377e41fd`

Service Worker のプリキャッシュ対象からは除外している（generate-sw.mjs）。
