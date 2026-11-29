// @ts-check

import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { runtimeAssetsPlugin } from './scripts/lib/onnx-runtime-assets.mjs';
import { createSitemapLastmodResolver } from './scripts/lib/sitemap-lastmod.mjs';
import { upscaleOrtAssetsPlugin } from './scripts/lib/upscale-ort-assets.mjs';
import { toCanonicalUrl } from './src/lib/seo/url.ts';

const runtimePlugin = await runtimeAssetsPlugin(process.cwd());
const upscaleOrtPlugin = await upscaleOrtAssetsPlugin(process.cwd());
// ページごとの内容の最終コミット日時（git 履歴が無い環境では undefined → lastmod を出さない）
const resolveLastmod = createSitemapLastmodResolver(process.cwd());

// https://astro.build/config
export default defineConfig({
	site: 'https://tools.codelife.cafe',
	integrations: [
		react(),
		sitemap({
			filter: (page) => {
				const pathname = new URL(page).pathname;
				return !pathname.startsWith('/tools/') && pathname !== '/offline/';
			},
			// changefreq・priority はGoogleが使わないため出さない。lastmod はビルド時刻ではなく
			// ページの内容の最終更新日時にする（Issue #750）
			serialize: (item) => {
				item.url = toCanonicalUrl(item.url);
				const lastmod = resolveLastmod(new URL(item.url).pathname);
				if (lastmod) item.lastmod = lastmod;
				return item;
			},
		}),
	],
	vite: {
		plugins: [tailwindcss(), runtimePlugin, upscaleOrtPlugin],
		// @jsquash/avif のマルチスレッド版 worker（avif_enc_mt.worker）は code-splitting を
		// 伴うため、既定の iife worker 形式ではビルドできない。既存 worker（bg-remove /
		// regex）はいずれも { type: 'module' } のため、ES 形式へ統一しても整合する。
		worker: {
			format: 'es',
			plugins: () => [runtimePlugin, upscaleOrtPlugin],
		},
	},
});
