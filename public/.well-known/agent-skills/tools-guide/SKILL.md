---
name: tools-codelife-cafe-guide
description: Guide for using tools.codelife.cafe, a collection of privacy-first Japanese business web tools. Use when you need browser-based text conversion, encoding, image processing, PDF utilities, or data formatting where input data must never leave the client.
---

# tools.codelife.cafe Usage Guide

tools.codelife.cafe は日本語業務に特化したWebツール集です。すべてのツールが完全クライアントサイドで動作し、入力データをサーバーへ送信しません。

All tools on this site run entirely in the browser (client-side). Input data is never sent to a server, which makes the tools safe for confidential business data.

## Discovering tools

- Machine-readable tool index (title, URL, description): https://tools.codelife.cafe/llms.txt
- Detailed tool reference (use cases, inputs, outputs, options): https://tools.codelife.cafe/llms-full.txt
- Human-readable catalog: https://tools.codelife.cafe/

## Using tools programmatically

On the homepage (https://tools.codelife.cafe/), the site registers WebMCP tools via the Model Context API on page load:

- `list_tools` — returns the full catalog of available tools (id, title, description, url, category, webMcpSupported, webMcpToolNames).
- `search_tools` — searches the catalog by keyword (Japanese or English), including WebMCP tool names; input: `{ "query": "..." }`. Results have the same fields.

Many individual tool pages register additional WebMCP tools for direct execution (for example, `generate_hash` on /hash/, `convert_cipher` on /cipher/, `generate_qr_code` on /qr-generator/). Open the tool's `url` and call the names listed in `webMcpToolNames`. The same names are listed as `[WebMCP: …]` in llms.txt. WebMCP tools are page-scoped: they are available only while that page is open.

Calling a WebMCP tool sends one anonymous usage event to this site: the page name and the site's standard anonymous fields (a random per-tab session ID, a random per-call ID, a timestamp, the call type `api`, and whether the browser reports automation via `navigator.webdriver`). The input, the output, error messages, and the tool name are never sent.

## Notes for agents

- Pages are static HTML and can be fetched directly; each tool page describes its purpose in Japanese.
- Tool state can often be shared via a `?settings=` URL parameter; such URLs are marked `noindex`.
- There is no server-side API: processing happens in the browser, so executing a tool requires a browser context (or use the WebMCP tools above).
