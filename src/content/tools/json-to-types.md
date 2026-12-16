---
title: "JSONから型定義を生成｜TypeScript・Zod・JSON Schema変換ツール"
displayTitle: "JSON→型定義生成（TypeScript・Zod・JSON Schema）"
description: "サンプルJSONを貼り付けるだけで、TypeScriptのinterface、Zodスキーマ、JSON Schemaを生成する無料ツール。配列の要素をまとめて推論し、一部にしかないキーは省略可能、nullや型の混在はユニオンで表します。入力したJSONは外部に送信せず、ブラウザ内で変換します。"
category: "開発ツール"
summary: "APIのレスポンスや設定ファイルのJSONから、TypeScriptの型定義・Zodのスキーマ・JSON Schemaを生成します。入れ子のオブジェクトはキー名から名前を付けた別の型に分け、配列の要素は全件をまとめて1つの型にします。一部の要素にしかないキーは省略可能、null を含む値は null とのユニオンになります。"
useCases:
  - "APIのレスポンス例から、フロントエンドで使うTypeScriptの型を作りたい"
  - "外部から受け取るJSONを実行時に検証するZodスキーマのひな形がほしい"
  - "設定ファイルやWebhookのペイロードのJSON Schemaを用意したい"
  - "手で型を書くときの、キーの書き漏れや省略可能なキーの見落としを防ぎたい"
howto:
  - "「JSON」の欄に、型にしたいJSONを貼り付けます。「サンプルを入れる」で動作を確認できます"
  - "「出力形式」で TypeScript・Zod・JSON Schema のいずれかを選びます"
  - "必要なら「ルートの型名」を変更します（空欄なら Root）"
  - "生成結果を確認し、「コードをコピー」でコピーしてプロジェクトに貼り付けます"
faq:
  - q: "配列の要素の型はどのように決まりますか？"
    a: "配列のすべての要素をまとめて1つの型にします。オブジェクトの場合は全要素のキーを合わせ、一部の要素にしかないキーは省略可能（TypeScriptの ?、Zodの .optional()、JSON Schemaでは required に含めない）にします。数値と文字列のように型が混在する場合はユニオン型になります。空の配列は unknown[] になります。"
  - q: "null の値はどうなりますか？"
    a: "null だけの値は null 型、ほかの型と混在する場合は「string | null」のように null とのユニオンになります（Zodでは .nullable()）。サンプルでたまたま null だった値は null 型になるので、実際の型に合わせて書き換えてください。"
  - q: "型の名前はどう付けられますか？"
    a: "入れ子のオブジェクトは、キー名を PascalCase にした名前の型に分けます（profile → Profile）。配列の要素は、users → User のように単数形に、単数形にできない名前は末尾に Item を付けます。名前が重複した場合は User2 のように番号を付けます。JSON Schema では型を分けず、入れ子のまま出力します。"
  - q: "日付やメールアドレス、整数は判別されますか？"
    a: "判別しません。文字列はすべて string、数値は整数か小数かにかかわらず number として出力します。日付の形式チェックや整数の制約が必要な場合は、生成したコードに追加してください（Zodなら z.string().datetime() や z.number().int() など）。"
  - q: "記号を含むキーや __proto__ のようなキーも扱えますか？"
    a: "扱えます。first-name のように識別子として使えないキーは引用符で囲んで出力します。__proto__ などのキーも1つのプロパティとして出力し、生成したZodのコードではオブジェクトの prototype を変えない書き方にしています。"
  - q: "Zodのどのバージョンで使えますか？"
    a: "z.object・z.array・z.union・z.record(z.string(), …)・.optional()・.nullable() だけを使っているため、Zod 3 と Zod 4 のどちらでも使えます。"
  - q: "入力したJSONは保存・送信されますか？"
    a: "保存も外部への送信もしません。解析と変換はすべてブラウザ内で行います。次回のために保存するのは、出力形式とルートの型名の設定値だけです（ブラウザのlocalStorage）。"
related:
  - "json-formatter"
  - "json-diff"
  - "yaml-json-toml"
updated: 2026-12-16
keywords:
  - "JSON TypeScript 変換"
  - "JSON 型定義 生成"
  - "JSON to TypeScript"
  - "JSON to Zod"
  - "JSON Schema 生成"
---
