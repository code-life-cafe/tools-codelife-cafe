import { phoneFormatterMcpTool } from '../phone-formatter/phone-formatter.mcp.ts';
import { base64McpTool } from '../tools/base64.mcp.ts';
import { bookmarkletMcpTool } from '../tools/bookmarklet.mcp.ts';
import {
	addBusinessDaysMcpTool,
	countBusinessDaysMcpTool,
} from '../tools/business-days.mcp.ts';
import {
	caseConverterMcpTool,
	slugMcpTool,
} from '../tools/case-converter.mcp.ts';
import { charCountMcpTool } from '../tools/char-count.mcp.ts';
import {
	convertCipherMcpTool,
	crackCaesarMcpTool,
} from '../tools/cipher.mcp.ts';
import { colorMcpTool } from '../tools/color.mcp.ts';
import { cronCheckerMcpTool } from '../tools/cron-checker.mcp.ts';
import { csvEditorMcpTool } from '../tools/csv-editor.mcp.ts';
import { dummyDataMcpTool } from '../tools/dummy-data.mcp.ts';
import { hashMcpTool } from '../tools/hash.mcp.ts';
import { csvToJsonMcpTool, jsonToCsvMcpTool } from '../tools/json-csv.mcp.ts';
import { jsonDiffMcpTool } from '../tools/json-diff.mcp.ts';
import { jsonFormatterMcpTool } from '../tools/json-formatter.mcp.ts';
import { jsonToTypesMcpTool } from '../tools/json-to-types.mcp.ts';
import { jwtDecoderMcpTool } from '../tools/jwt-decoder.mcp.ts';
import { kanaConverterMcpTool } from '../tools/kana-converter.mcp.ts';
import { logTimeAnalyzerMcpTool } from '../tools/log-time-analyzer.mcp.ts';
import { maskingMcpTool } from '../tools/masking.mcp.ts';
import { mermaidMcpTool, mermaidRenderMcpTool } from '../tools/mermaid.mcp.ts';
import { mojibakeMcpTool } from '../tools/mojibake.mcp.ts';
import { qrEncryptMcpTool } from '../tools/qr-encrypt.mcp.ts';
import { qrGeneratorMcpTool } from '../tools/qr-generator.mcp.ts';
import {
	shuffleLinesMcpTool,
	splitIntoGroupsMcpTool,
} from '../tools/random-sort.mcp.ts';
import { sqlFormatterMcpTool } from '../tools/sql-formatter.mcp.ts';
import { textDiffMcpTool } from '../tools/text-diff.mcp.ts';
import { unicodeConverterMcpTool } from '../tools/unicode-converter.mcp.ts';
import { urlEncoderMcpTool } from '../tools/url-encoder.mcp.ts';
import { urlParserMcpTool } from '../tools/url-parser.mcp.ts';
import { uuidMcpTool } from '../tools/uuid.mcp.ts';
import {
	warekiToWesternMcpTool,
	westernToWarekiMcpTool,
} from '../tools/wareki-converter.mcp.ts';
import { xmlFormatterMcpTool } from '../tools/xml-formatter.mcp.ts';
import { yamlJsonTomlMcpTool } from '../tools/yaml-json-toml.mcp.ts';
import { zenkakuHankakuMcpTool } from '../tools/zenkaku-hankaku.mcp.ts';
import { zipcodeMcpTool } from '../tools/zipcode.mcp.ts';
import type { McpToolDefinition } from './define-tool.ts';

/**
 * 単一ソースの `McpToolDefinition` を宣言しているツール一覧。
 * `scripts/generate-webmcp-manifest.ts`（ビルド時のディスクリプタ生成・検証）と
 * 将来のディスクリプタ集約処理はここを起点に走査する。
 *
 * 新規ツールにWebMCP対応を追加する場合、`src/lib/tools/[name].mcp.ts` に
 * `defineMcpTool()` で定義を宣言し、ここに1行追加するだけでよい
 * （inputSchema/outputSchema/validate の手書きは不要）。
 */
// biome-ignore lint/suspicious/noExplicitAny: 各ツールの McpToolDefinition<TParams, TOutput> はツールごとに型引数が異なるため、配列としてまとめる際は unknown 化する
export const mcpToolDefinitions: readonly McpToolDefinition<any, unknown>[] = [
	csvEditorMcpTool,
	unicodeConverterMcpTool,
	textDiffMcpTool,
	mermaidMcpTool,
	mermaidRenderMcpTool,
	yamlJsonTomlMcpTool,
	maskingMcpTool,
	hashMcpTool,
	zenkakuHankakuMcpTool,
	jsonFormatterMcpTool,
	charCountMcpTool,
	base64McpTool,
	urlEncoderMcpTool,
	uuidMcpTool,
	cronCheckerMcpTool,
	jwtDecoderMcpTool,
	qrEncryptMcpTool,
	jsonToCsvMcpTool,
	csvToJsonMcpTool,
	westernToWarekiMcpTool,
	warekiToWesternMcpTool,
	countBusinessDaysMcpTool,
	addBusinessDaysMcpTool,
	kanaConverterMcpTool,
	caseConverterMcpTool,
	slugMcpTool,
	jsonDiffMcpTool,
	jsonToTypesMcpTool,
	xmlFormatterMcpTool,
	sqlFormatterMcpTool,
	colorMcpTool,
	urlParserMcpTool,
	logTimeAnalyzerMcpTool,
	shuffleLinesMcpTool,
	splitIntoGroupsMcpTool,
	bookmarkletMcpTool,
	dummyDataMcpTool,
	mojibakeMcpTool,
	zipcodeMcpTool,
	phoneFormatterMcpTool,
	convertCipherMcpTool,
	crackCaesarMcpTool,
	qrGeneratorMcpTool,
];
