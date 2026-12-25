# 開発ガイドライン & ツール作成手順

本ドキュメントは、**CODE:LIFE Tools** におけるツールの開発プロセス、命名規約、およびコーディング標準を定義する開発者向けのガイドラインです。

---

## 1. 開発の基本原則

新規ツールを開発、あるいは既存ツールを改修する際は、以下の原則を厳守してください。

1. **完全クライアントサイド処理の維持**
   - サーバーに対するAPIコール、データ送信、外部通信は一切行ってはなりません（静的アセットのフェッチを除く）。
   - サードパーティ製ライブラリを導入する場合は、内部で外部通信を発生させないことを必ず確認してください。
2. **日本語ファースト**
   - UI上の文言、ボタン、プレースホルダー、プレビューテキスト、およびエラーメッセージはすべて日本語で記述します。
3. **ロジックとUIの完全分離**
   - ビジネスロジック（データのパース、計算、変換等）は React コンポーネントから切り離し、TypeScriptの純粋関数として実装します。これにより、単体テストを容易にします。

---

## 2. 新規ツールのファイル構成

各ツールは、基本的に以下の **4ファイル**（重量処理がある場合は Web Worker を加えた **5ファイル**）で完結するように設計します。画像・PDFなどUIが大きいツールは、`src/components/[feature]/` のように機能別ディレクトリへ分割できます。

```
src/
├── lib/tools/[name].ts          # 1. 純粋関数のロジック (TypeScript)
├── components/tools/[Name].tsx  # 2. React Island (UI & 状態管理)
├── content/tools/[name].md      # 3. LPコンテンツ (title/description/useCases/howto/faq等のフロントマター)
└── pages/[name].astro           # 4. Astro ページシェル (content collection を取得し ToolLayout に渡すだけ)
(オプション)
└── workers/[name].worker.ts     # 5. 重量級処理用の Web Worker
```

### 2.1 命名規約
- **ファイル名 (ページ・ロジック):** `kebab-case` （例: `json-formatter.ts`, `json-formatter.astro`）
- **ファイル名 (Reactコンポーネント):** `PascalCase` （例: `JsonFormatter.tsx`）
- **コンポーネント関数名:** `PascalCase` （例: `export function JsonFormatter()`）
- **関数名・変数名:** `camelCase` （例: `formatJson()`, `inputText`）
- **定数名:** `UPPER_SNAKE_CASE` （例: `MAX_INPUT_LENGTH`）

---

## 3. 各レイヤーの実装方法

### 3.1 ロジック層 (`src/lib/tools/[name].ts`)
ビジネスロジックは、DOMやReactに依存しない純粋関数（Pure Function）として実装します。

```typescript
// 例: src/lib/tools/char-count.ts
export interface CharCountResult {
	characters: number;
	lines: number;
	bytes: number;
}

export function countCharacters(text: string): CharCountResult {
	return {
		characters: text.length,
		lines: text.split('\n').length,
		bytes: new TextEncoder().encode(text).length,
	};
}
```

### 3.2 UIコンポーネント層 (`src/components/tools/[Name].tsx`)
Reactを用いてUIとインタラクション（状態管理）を構築します。UIコンポーネントは `@/lib/tools/...` から純粋関数をインポートして呼び出します。
shadcn/ui コンポーネント（`@/components/ui/...`）や Lucide アイコンを利用してください。

```tsx
// 例: src/components/tools/CharCount.tsx
import { useState } from 'react';
import { countCharacters } from '@/lib/tools/char-count';
import { Textarea } from '@/components/ui/textarea';

export default function CharCount() {
	const [text, setText] = useState('');
	const result = countCharacters(text);

	return (
		<div className="space-y-4">
			<Textarea 
				value={text} 
				onChange={(e) => setText(e.target.value)} 
				placeholder="ここにテキストを入力してください..." 
			/>
			<div className="grid grid-cols-3 gap-4">
				<div className="p-4 border rounded">文字数: {result.characters}</div>
				<div className="p-4 border rounded">行数: {result.lines}</div>
				<div className="p-4 border rounded">バイト数: {result.bytes}</div>
			</div>
		</div>
	);
}
```

### 3.3 コンテンツ層 (`src/content/tools/[name].md`) とページシェル層 (`src/pages/[name].astro`)
タイトル・説明文・ユースケース・使い方・FAQ・関連ツール等のLP向けコンテンツは、Astro Content Collections（`src/content.config.ts` の `tools` コレクション）のフロントマターとして `src/content/tools/[name].md` に記述します。本文（Markdown本体）は使用せず、フロントマターのみで完結させます。

```md
---
# 例: src/content/tools/char-count.md
title: "文字数カウント"
description: "文字数・バイト数・行数をリアルタイムでカウントします。"
category: "テキスト解析"
summary: "テキストの文字数やバイト数をローカル環境で瞬時に計算します。"
useCases:
  - "SNSの投稿文字数制限を確認したい"
howto:
  - "入力欄にテキストをペーストまたは入力すると、リアルタイムで解析結果が表示されます。"
faq:
  - q: "バイト数はどの文字コードで計算されますか？"
    a: "UTF-8とShift-JISの両方を切り替えて確認できます。"
related:
  - "zenkaku-hankaku"
  - "text-diff"
updated: 2026-06-28
---
```

`src/pages/[name].astro` では、この Content Collection エントリを `getEntry()` で取得し、`ToolLayout` にそのまま渡します。SEO用のJSON-LD、メタデータ、`SafetyBadge`（安全表示）、パンくず、使い方・FAQ・関連ツールの表示は、フロントマターの内容をもとに `ToolLayout` が統一的にレイアウトします（`BaseLayout` も `ToolLayout` が内部でラップするため、ページ側で個別に読み込む必要はありません）。

Reactコンポーネントを配置する際は、ハイドレーションを行うために **`client:load`** ディレクティブを付与します。関連ツールは `src/content/tools/[name].md` の `related`（優先）と `src/lib/tools/catalog.ts` の `getRelatedTools()`（同カテゴリ補完）、および `ToolLayout.astro` で自動表示するため、各ページに手書きの「関連ツール」リンクを追加しないでください。

早見表など、ツール固有の静的な参考資料をページに載せる場合は、`ToolLayout` の `reference` スロット（`<section slot="reference">`）で渡します。関連ツールの直後に表示されます（例: `src/pages/mojibake.astro`）。表のデータは `src/lib/tools/` に置き、載せた例が実際にそのとおり動くことをテストで確かめます。

```astro
---
// 例: src/pages/char-count.astro
import { getEntry } from 'astro:content';
import ToolLayout from '../components/tool/ToolLayout.astro';
import CharCount from '../components/tools/CharCount.tsx';

const toolEntry = await getEntry('tools', 'char-count');
if (!toolEntry) {
  throw new Error('Tool entry not found: char-count');
}
---

<ToolLayout tool={toolEntry}>
  <CharCount client:load />
</ToolLayout>
```

---

### 3.4 新規ツール追加チェックリスト

新規ツールを追加する際は、実装完了前に以下を確認してください。

- [ ] `src/lib/tools/[name].ts` に、DOM や React に依存しない純粋関数としてロジックを実装する。
- [ ] `src/components/tools/[Name].tsx`、または UI の規模に応じた機能別ディレクトリに React UI を実装する。
- [ ] `src/content/tools/[name].md` に `title`、`description`、`category`、`summary`、`useCases`、`howto`、`faq`、`related`、`updated`（任意で `keywords`）をフロントマターとして登録する（`src/content.config.ts` のスキーマ参照）。
- [ ] `src/pages/[name].astro` を作成し、`getEntry('tools', '[name]')` で取得したエントリを `<ToolLayout tool={entry}>` に渡す。React コンポーネントには `client:load` を付与する。
- [ ] `src/lib/tools/catalog.ts` に `id`、`title`、`description`、`href`、`categories`（配列。1ツールが複数カテゴリに属す場合は複数指定）、`icon`、`categoryColor`、`keywords`、`related` を登録する。
- [ ] UI文言、エラーメッセージ、プレースホルダーが日本語であることを確認する。
- [ ] 外部API、トラッキング、ユーザーデータ送信がないことを確認する。
- [ ] 関連ツールは各ページに手書きせず、コンテンツの `related` と `catalog.ts`・`ToolLayout.astro` に集約する。
- [ ] `npm run lint` を実行し、必要に応じて `npm run build` と `npm test` も実行する。

## 4. デザインシステム & スタイリング

### 4.1 Tailwind CSS v4 の採用
本プロジェクトは **Tailwind CSS v4** を採用しています。スタイリングは `src/styles/global.css` に集約された CSS トークンを利用して構築します。

- **カラー変数:** `var(--primary)`, `var(--accent)`, `var(--safety)`, `var(--background)` などの CSS 変数を使用します。
- **ダークモード:** `.dark` クラスが `html` 要素に付与されることで切り替わります（状態は `localStorage` に保存）。
- **フォントファミリー:**
  - UI文字: `Inter`, `Noto Sans JP`
  - コード/等幅: `JetBrains Mono`

### 4.2 UIコンポーネントの追加
新しいUIコンポーネントが必要な場合は、以下のコマンドを用いて `shadcn/ui` からインストールします。
```bash
npx shadcn@latest add [component-name]
```
インストールされた `src/components/ui/` 配下のファイルは Biome により自動フォーマットされます。**これらの自動生成ファイルを直接手動編集することは避けてください。**

---

## 5. アクセシビリティ方針

ツールのUIは、キーボード操作、スクリーンリーダー、色覚特性の違いに配慮し、主要な操作と結果を誰でも理解できるように実装します。

1. **入力欄のラベル**
   - テキスト入力、テキストエリア、セレクト、ファイル選択などの入力欄には、視覚的なラベルを配置するか、画面上に表示しない場合でも `aria-label` や `aria-labelledby` によるスクリーンリーダー向けのラベルを用意します。
2. **状態メッセージの伝達**
   - エラー、警告、処理完了メッセージは色だけに依存せず、内容が分かるテキストでも伝えます。アイコンや背景色は補助的な表現として扱います。
3. **キーボード操作の保証**
   - ボタン、リンク、ファイル選択、コピー操作などの主要な操作は、Tabキーでフォーカスでき、EnterキーまたはSpaceキーで実行できるようにします。
4. **ARIA属性の適切な利用**
   - 動的に変化する結果表示、処理中・完了・失敗などの状態表示、入力エラーの説明には、必要に応じて `aria-live`、`aria-describedby`、`aria-invalid` を使用します。
5. **アイコンのみのボタン**
   - アイコンのみで意味を表すボタンには、操作内容が分かる `aria-label` を必ず設定します。
6. **コントラストの維持**
   - Tailwind CSS やカスタムCSSで色を指定する場合は、コントラストを損なわないよう `src/styles/global.css` のデザイントークンを優先して利用します。
7. **E2Eでの導線検証**
   - Playwright E2Eでは、主要な入力、実行、コピーの導線がキーボードおよび通常操作で利用できることを検証対象に含めます。

---

## 6. 静的解析とコーディング標準

プロジェクトのコード品質を保つため、**Biome** を採用しています。
- **インデント:** タブ（Tab）を使用。
- **型チェック:** TypeScript `strict` モードを有効化。`.ts`/`.tsx` からのインポート時はエイリアス `@/` を使用できます（例: `import { cn } from '@/lib/utils'`）。ただし `.astro` ページは慣例としてコンポーネントを相対パスでインポートします（例: `import ToolLayout from '../components/tool/ToolLayout.astro'`）。
- **Linter & Formatter コマンド:**
  ```bash
  npm run lint       # チェックのみ
  npm run lint:fix   # 自動フォーマットと自動修正の適用
  ```

### 6.1 Biome と astro check の責務分担
`biome.json` の `files.includes` は `**/*.astro` と `**/*.css` を明示的に除外しています。役割分担は以下の通りです。

- **Biome**（`npm run lint` / `npm run lint:fix`）: `.ts` / `.tsx`（`src/`、`tests/` 配下）の Lint と Formatter を担当します。`.astro` ファイルの構文・テンプレート部分は解析対象外です。
- **`astro check`**: `.astro` ファイルの型チェック・診断（Props の型不整合、未使用の import、テンプレートバインディングの誤り等）を担当します。`.astro` 内の `<script>` に書かれた TypeScript も含めてチェックします。
- **`npm run check`** は `astro check && biome check src/ tests/` を実行するため、`.astro` を含む全ファイルの品質を両者で分担して担保します。`npm run lint` 単体では `.astro` の診断は行われない点に注意してください。

---

## 7. テスト方針 (Playwright E2E)

すべてのツールは、変更適用後に E2E テストを通じて動作検証を行う必要があります。

### 7.1 カスタムフィクスチャの利用
テストは必ず `tests/e2e/fixtures/base.ts` で定義されている `test` フィクスチャを利用して記述します。これにより、不要なアセットのロードや広告・トラッキングスクリプトを自動的にブロックした状態でテストが実行されます。

```typescript
// 例: tests/e2e/char-count.spec.ts
import { expect, test } from './fixtures/base';

test('文字数カウントツールが正しく動作すること', async ({ page, createToolPage }) => {
	const toolPage = createToolPage('char-count');
	await toolPage.goto();

	// 共通ヘルパーを用いた検証
	await toolPage.expectSafetyBadge();
	await toolPage.expectTitle('文字数カウント');

	// インタラクションテスト
	await page.fill('textarea', 'Hello World');
	await expect(page.locator('text=文字数: 11')).toBeVisible();
});
```
E2Eテストは本番ビルドの成果物に対して実行されます。`playwright.config.ts` の `webServer` 設定によりプレビューサーバー（`npm run preview:ci`、port 4321）が自動起動され（手動で起動済みのサーバーがある場合は `reuseExistingServer: true` により再利用されます）、事前に必要なのは本番ビルドのみです：
```bash
npm run build
npm test
```

### 7.2 実行時間の閾値とシャーディング方針

CIの `E2E Tests` ワークフロー（`.github/workflows/e2e.yml`）における Playwright 本体の
実行時間が **8分を超えた場合、シャーディング導入検討の明示的なトリガー**とする。
測定方法、導入時の分割数（2〜4分割）、blobレポーター統合手順などの詳細は
[docs/specs/2026-08-13-e2e-sharding-threshold.md](./specs/2026-08-13-e2e-sharding-threshold.md)
を参照してください。閾値に到達するまでは、シャーディング自体は導入しません。

---

## 8. 単体テスト方針 (Unit Testing)

ビジネスロジック（`src/lib/tools/` 配下）等の単体テストは `tests/unit/` 配下に作成します。

1. **テストランナーとアサーションライブラリ**
   - Node.js 組み込みの `node:test` および `node:assert/strict` を使用します。
   - `vitest` や `jest` などの未宣言の外部テストフレームワークはインポートしないでください。
2. **TypeScript ファイルのインポート**
   - Node 22 の Native TypeScript 実行（型ストリッピング）に対応するため、テストファイルおよび被テストモジュール内のローカルインポートパスには必ず `.ts` 拡張子を明記してください（例: `import { getRelatedTools } from '../../src/lib/tools/catalog.ts';`）。
3. **単体テストの実行コマンド**
   ```bash
   npm run test:unit
   ```

---

## 9. WebMCP対応（AIエージェント向けツール公開）

ツールをAIエージェント（Claude / Notion AI 等のMCPクライアント）から直接呼び出せるようにするための基盤です。人間向けUI（`src/components/tools/[Name].tsx`）は一切変更せず、追加のツール定義ファイルのみで対応します。

### 9.1 単一ソースの定義（手書きディスクリプタは書かない）

MCPディスクリプタ（JSON Schema の `inputSchema`/`outputSchema`・入力検証・実行関数）は、`src/lib/tools/[name].mcp.ts` に宣言する**単一ソースの定義**から自動生成されます。JSON Schema や `isObject`/`requireString` 等の検証コードを個別のツールで手書きすることはありません。

```typescript
// 例: src/lib/tools/hash.mcp.ts（参照実装）
import { defineMcpTool } from '../webmcp/define-tool.ts';
import { hashText } from './hash.ts';

export const hashMcpTool = defineMcpTool({
	toolId: 'hash', // catalog.ts の id と一致させる（人間向けUIとの接続点）
	name: 'generate_hash', // MCPツール名
	description: 'Calculate MD5 / SHA-256 / SHA-512 hash of text. / 文字列のハッシュ値を計算する。',
	params: {
		text: { type: 'string', description: 'Text to hash / ハッシュ化する文字列' },
		algorithm: {
			type: 'string',
			enum: ['md5', 'sha-256', 'sha-512'],
			description: 'Hash algorithm to use',
		},
	},
	returns: {
		hash: { type: 'string', description: 'Hex-encoded hash value' },
	},
	annotations: { readOnlyHint: true },
	async handler(input) {
		// 既存の src/lib/tools/[name].ts の純粋関数をそのまま呼び出す
		const res = await hashText(input.text, ['sha256']);
		return { hash: res.sha256 ?? '' };
	},
});
```

`params` の各フィールドは `type`（`string`/`number`/`integer`/`boolean`）・`description`・`required`（省略時 true）・`enum`・`default`・`maxLength`（`string` のみ。Unicodeコードポイント数）・`minimum`/`maximum`（`number`/`integer` のみ）だけを宣言します。これらから `src/lib/webmcp/descriptor-generator.ts` の `generateWebMcpDescriptor()` が `inputSchema`・`outputSchema`・`validate` 関数を自動生成します。

### 9.2 新規ツールへのWebMCP追加手順（定数コスト）

1. `src/lib/tools/[name].mcp.ts` に `defineMcpTool()` で定義を宣言する（`params`/`returns`/`handler` のみ）。
2. `src/lib/webmcp/registry.ts` の配列に1行追加する（ビルド時のディスクリプタ生成・妥当性検証の対象になる）。
3. 対象ページのReactコンポーネント（`src/components/tools/[Name].tsx`）で、生成したディスクリプタを登録する。

   ```tsx
   import { generateWebMcpDescriptor } from '@/lib/webmcp/descriptor-generator';
   import { provideToolsFromFactory } from '@/lib/webmcp';
   import { myMcpTool } from '@/lib/tools/[name].mcp';

   useEffect(() => {
   	return provideToolsFromFactory([generateWebMcpDescriptor(myMcpTool)]);
   }, []);
   ```

新規1ツールを追加する場合でも、`inputSchema`/`outputSchema`/`validate` の個別実装（ディスクリプタ側の手書き実装）は不要です。

エージェントからの入力は画面より大きく・病的になり得るため、文字列を受け取る・返すツールは `src/lib/webmcp/text-tool.ts` の共通ヘルパーを使います: 入力上限 `MCP_MAX_TEXT_LENGTH`（10万文字）、結果の上限 `limitOutput()`（JSONのUTF-8で1MiB。超えたら部分結果を返さずエラー）、入力を含むエラー文の切り詰め `shortenError()`、説明文末尾の「ブラウザ内で完結」定型 `describeLocalTool()`。上限付近の入力で処理時間と結果の大きさをunitで確かめてください。

### 9.3 ビルド時のディスクリプタ生成・検証

`scripts/generate-webmcp-manifest.ts` が `src/lib/webmcp/registry.ts` に登録された全定義からディスクリプタを生成し、JSON Schemaとして妥当かを検証したうえで `public/.well-known/webmcp/tools.generated.json` に書き出します（`npm run build` に組み込み済み）。単体で実行する場合:

```bash
npm run webmcp:generate
```

生成物はビルド成果物として `dist/.well-known/webmcp/tools.generated.json` に配信され、リポジトリにもコミットします（`public/data/zipcode/` と同様の方針）。

### 9.4 ランタイムの登録経路（変更なし）

ブラウザ側での実際の登録（`document.modelContext.registerTool()` / 旧仕様の `navigator.modelContext.provideContext()` フォールバック）は `src/lib/webmcp.ts` の `provideToolsFromFactory()` が担い、本節の変更による影響はありません。

`provideToolsFromFactory()` で登録したツールは、実行のたびに匿名の `tool_run`（`source:'api'`、`tool` はページのslug）を1回送ります（Issue #923）。入力・出力・エラー文・関数名は送りません。ツールごとの計測コードは不要で、追加もしないでください（詳細と許可範囲は [analytics.md](analytics.md)）。E2Eで通信を検査するときは、計測ビーコンの本文が `Blob` で届く点に注意します（`String(blob)` では中身を読めないため、`blob.text()` で読んでから入力の目印が無いことを確かめる）。

### 9.5 移行中の旧パターン（新規実装では使わない）

`tax` / `unix-time` / `site`（サイト共通）は、9.1 の `defineMcpTool()` 方式が導入される前に `src/lib/webmcp/tool-factory.ts` の `createWebMcpTool()` と `src/lib/webmcp/validation.ts` の `isObject`/`requireString` 等の手書き検証関数で実装されており、`registry.ts`（9.3 のビルド時生成対象）を経由せず各コンポーネント（例: `src/components/tools/tax/TaxCalcPage.tsx`、`src/components/tools/UnixTime.tsx`）から直接登録しています。これはレガシー実装であり、新規ツールでは使わず 9.1〜9.3 の `defineMcpTool()` 方式のみを使用してください。既存3ツールも順次 `defineMcpTool()` へ移行予定です。

## 10. ツール設定の保持（前回設定・設定共有URL）

- ツールの「前回設定」や「設定共有URL」は `src/lib/hooks/useToolSettings.ts` を使って実装すること。
- localStorage / URLに保存してよいのは、インデント、形式、税率、リサイズ値、トグル状態などの設定値だけ。入力本文、ファイル内容、画像データ、個人情報を保存してはいけない。
- 共有URL対応を追加したツールでは、`src/lib/hooks/useSharedUrlOpenTracking.ts` に `useToolAnalytics(...).trackSharedUrlOpen` を渡して来訪を計測すること。
- 共有ボタンは `src/components/common/ShareSettingsButton.tsx` を使う（文言とコピー失敗時の表示を含む）。
- 表示幅を広げるツールは `src/lib/hooks/useToolLayoutWidth.ts` を使う（Mermaid は未移行）。
