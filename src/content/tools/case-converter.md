---
title: "ケース変換ツール｜キャメルケース・スネークケース・ケバブケース・slug生成"
displayTitle: "ケース変換・slug生成"
description: "文字列をcamelCase・PascalCase・snake_case・CONSTANT_CASE・kebab-caseなど10形式へ一括変換し、URL用のslugも生成できる無料ツール。複数行をまとめて変換でき、入力したテキストは外部に送信せずブラウザ内で処理します。"
category: "開発ツール"
summary: "変数名・関数名・見出しなどの文字列を単語に分け、camelCase（キャメルケース）・PascalCase・snake_case（スネークケース）・CONSTANT_CASE・kebab-case（ケバブケース）・Train-Case・dot.case・Title Case・小文字・大文字の10形式へ同時に変換します。URLやファイル名に使えるslugも生成でき、複数行は1行ずつ変換します。"
useCases:
  - "DBの列名（snake_case）を、JavaScriptのプロパティ名（camelCase）にまとめて直したい"
  - "クラス名やコンポーネント名（PascalCase）から、ファイル名やCSSクラス名（kebab-case）を作りたい"
  - "設定項目の名前から、環境変数名（CONSTANT_CASE）を作りたい"
  - "記事タイトルから、URLに使うslugを作りたい"
  - "表記がばらばらな名前の一覧を、同じ形式にそろえたい"
howto:
  - "入力テキスト欄に、変換したい文字列を入力または貼り付けます。複数ある場合は1行に1つずつ入力します"
  - "10形式の変換結果が同時に表示されます。使いたい形式の「コピー」ボタンでコピーします"
  - "slugを作る場合は、区切り文字（ハイフン・アンダースコア）と、日本語など英数字以外の文字を取り除くかを選びます"
  - "選んだslugの設定は次回のために保存されます（入力したテキストは保存しません）"
faq:
  - q: "単語はどのように分けられますか？"
    a: "空白・アンダースコア・ハイフン・ドット・スラッシュなどの記号と、小文字から大文字に変わる境目で分けます（userName → user / Name）。大文字が続いたあとに小文字が来る場合は、最後の大文字の前で分けます（XMLHttpRequest → XML / Http / Request）。数字の前後では分けません（user2name は1語）。"
  - q: "HTTPやIDなどの略語はどうなりますか？"
    a: "略語も1つの単語として扱い、形式に合わせて大文字・小文字をそろえます。たとえば getHTTPResponse は、camelCaseでは getHttpResponse、snake_caseでは get_http_response になります。略語を大文字のまま残す書き方（getHTTPResponse）にしたい場合は、結果を手で直してください。"
  - q: "日本語を含む文字列は変換できますか？"
    a: "できます。日本語の部分はそのまま残し、区切りと英字の大文字・小文字だけを変えます（ユーザー name → ユーザー_name）。日本語をローマ字にする変換はしません。slugでは「日本語など英数字以外の文字を取り除く」を選ぶと、英数字だけのslugになります。"
  - q: "slugはどのような決まりで作られますか？"
    a: "全角英数字を半角にし、アクセント付きの文字を基本の文字に直し（café → cafe）、小文字にして、文字・数字以外の連続を区切り文字1つにまとめます。先頭と末尾の区切り文字は取り除きます。"
  - q: "キャメルケースとパスカルケースの違いは何ですか？"
    a: "最初の単語の先頭が小文字か大文字かの違いです。camelCase は userName、PascalCase は UserName です。PascalCase は「アッパーキャメルケース」とも呼ばれます。"
  - q: "入力したテキストは保存・送信されますか？"
    a: "保存も外部への送信もしません。変換はすべてブラウザ内で行います。次回のために保存するのは、slugの区切り文字などの設定値だけです（ブラウザのlocalStorage）。"
related:
  - "kana-converter"
  - "zenkaku-hankaku"
  - "url-encoder"
updated: 2026-12-10
keywords:
  - "ケース変換"
  - "キャメルケース 変換"
  - "スネークケース 変換"
  - "ケバブケース"
  - "パスカルケース"
  - "slug 生成"
  - "camelCase snake_case 変換"
---
