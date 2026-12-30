---
title: "ファビコン作成ツール｜画像からfavicon.ico・PNG一式を無料で生成"
displayTitle: "ファビコン作成"
description: "画像1枚からファビコンを作成できる無料ツール。favicon.ico、各サイズのPNG、スマホのホーム画面用アイコン、貼り付け用のHTMLをまとめて生成します。画像はサーバーに送信しません。"
category: "開発ツール"
summary: "画像1枚から、Webサイトのファビコンを作成します。favicon.ico（16・32・48px）、各サイズのPNG、apple-touch-icon、PWA用のアイコンとsite.webmanifestを一括で生成し、ZIPでダウンロードできます。"
useCases:
  - "自作WebサイトやWebアプリケーションのファビコン（アイコン）を素早く用意したい"
  - "既存の企業ロゴやイラストからマルチサイズ内包の favicon.ico やスマホ用アイコンを出力したい"
  - "PWA（Progressive Web App）に必要な webmanifest と192px/512pxアイコンをまとめて一括作成したい"
howto:
  - "元となるロゴやアイコン画像（正方形・512px以上推奨）をアップロードします"
  - "正方形でない画像の収め方（余白をつける・中央をクロップ）と、背景の透過や背景色を設定します"
  - "プレビューを確認し、「favicon.zip をダウンロード」をクリックします。全サイズのアイコンと site.webmanifest が入っています"
faq:
  - q: "作成したファビコンはどのように設置しますか？"
    a: "ZIPを展開し、中のファイルをサイトの一番上の階層（ルート）に置きます。次に、画面に表示されるHTMLをコピーして、各ページの<head>内に貼り付けます。変わらないときは、ブラウザのキャッシュが残っていることがあります。"
  - q: "元画像の推奨サイズやフォーマットはありますか？"
    a: "512×512px以上の正方形画像（PNG/JPEG/WebP/SVG）を推奨します。高解像度の原本を使うことで縮小時も綺麗に生成されます。"
  - q: "どのようなファイルとコードが出力されますか？"
    a: "favicon.ico（16/32/48px内包）、apple-touch-icon.png（180px）、Android用アイコン（192/512px）、site.webmanifest および HTML記述用 `<link>` タグが出力されます。"
  - q: "PWA対応に必要な manifest.json や各種サイズのアイコン一式もまとめて生成されますか？"
    a: "はい。.ico ファイルに加え、192x192, 512x512, apple-touch-icon などの主要サイズセットをZIPで一括出力します。"
related:
  - "image-compress"
  - "color"
  - "ogp"
updated: 2026-12-30
keywords:
  - "ファビコン 作成"
  - "ファビコン 生成"
  - "favicon.ico"
  - "apple-touch-icon"
  - "site.webmanifest"
---
