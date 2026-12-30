import { readFileSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';
import {
	UPSCALE_ORT_FILES,
	UPSCALE_ORT_WASM_BASE,
} from '../../../src/lib/tools/upscale-ort.ts';

/** アップスケール用 runtime の配信パス → node_modules の実体（自前のサーバーで配るテスト用） */
export const UPSCALE_ORT_SOURCES = new Map(
	UPSCALE_ORT_FILES.map((file) => [
		`${UPSCALE_ORT_WASM_BASE}${file.path}`,
		`node_modules/onnxruntime-web/dist/${file.path}`,
	]),
);

/**
 * 本番では /vendor/onnx-wasm/<版>/ を Pages Function が既存R2から配る（#751）。
 * astro preview は Functions を動かさないため、R2に置いたものと同じ実体（バイト数・SHA-256は
 * unit test と build 時に照合済み）を node_modules から返す。許可リスト外は本番と同じく404。
 */
export async function serveUpscaleOrtFromNodeModules(context: BrowserContext) {
	await context.route(`**${UPSCALE_ORT_WASM_BASE}*`, (route) => {
		const name = new URL(route.request().url()).pathname.slice(
			UPSCALE_ORT_WASM_BASE.length,
		);
		const file = UPSCALE_ORT_FILES.find((f) => f.path === name);
		if (!file) return route.fulfill({ status: 404 });
		return route.fulfill({
			status: 200,
			contentType: 'application/wasm',
			body: readFileSync(`node_modules/onnxruntime-web/dist/${file.path}`),
		});
	});
}
