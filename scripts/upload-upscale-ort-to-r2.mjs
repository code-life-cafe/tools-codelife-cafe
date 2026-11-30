import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import {
	UPSCALE_ORT_FILES,
	UPSCALE_ORT_VERSION,
} from '../src/lib/tools/upscale-ort.ts';

// /upscale 用 onnxruntime-web（トップレベル）の wasm を既存R2へ置く（#751）。
// scripts/upload-onnx-runtime-to-r2.mjs（文字起こし用）と同じ方式: 既定は dry run。
// インストール済みWranglerとその既存認証を使う。バケット作成・権限/設定変更・削除はしない。
//   node scripts/upload-upscale-ort-to-r2.mjs            # 照合のみ（R2へ書かない）
//   WRANGLER_JS=... node scripts/upload-upscale-ort-to-r2.mjs --upload   # 追加して読み戻し照合
//   WRANGLER_JS=... node scripts/upload-upscale-ort-to-r2.mjs --verify   # 読み戻し照合のみ
const upload = process.argv.includes('--upload');
const verify = process.argv.includes('--verify');
const ortRoot = resolve('node_modules', 'onnxruntime-web');
const { version } = JSON.parse(
	await readFile(join(ortRoot, 'package.json'), 'utf8'),
);
if (version !== UPSCALE_ORT_VERSION)
	throw new Error(
		`Runtime version mismatch: installed=${version} manifest=${UPSCALE_ORT_VERSION}`,
	);
const files = await Promise.all(
	UPSCALE_ORT_FILES.map(async (file) => {
		const localPath = join(ortRoot, 'dist', file.path);
		const data = await readFile(localPath);
		if (
			data.length !== file.bytes ||
			createHash('sha256').update(data).digest('hex') !== file.sha256
		)
			throw new Error(`Runtime hash mismatch: ${file.path}`);
		return {
			...file,
			localPath,
			key: `codelife-models/onnx-wasm/${UPSCALE_ORT_VERSION}/${file.sha256}/${file.path}`,
		};
	}),
);
for (const file of files) console.log(`${file.key} (${file.bytes} bytes)`);
if (upload || verify) {
	if (!process.env.WRANGLER_JS)
		throw new Error('Set WRANGLER_JS to the existing Wrangler bin/wrangler.js');
	if (upload)
		for (const file of files) {
			const result = spawnSync(
				process.execPath,
				[
					resolve(process.env.WRANGLER_JS),
					'r2',
					'object',
					'put',
					file.key,
					'--remote',
					'--file',
					file.localPath,
					'--content-type',
					'application/wasm',
					'--cache-control',
					'public, max-age=31536000, immutable, no-transform',
				],
				{ stdio: 'inherit' },
			);
			if (result.error || result.status !== 0)
				throw new Error(`Wrangler upload failed: ${file.path}`, {
					cause: result.error,
				});
		}
	const tempRoot = resolve(tmpdir());
	const temp = await mkdtemp(join(tempRoot, 'upscale-ort-r2-verify-'));
	try {
		for (const file of files) {
			const target = join(temp, file.path);
			const result = spawnSync(
				process.execPath,
				[
					resolve(process.env.WRANGLER_JS),
					'r2',
					'object',
					'get',
					file.key,
					'--remote',
					'--file',
					target,
				],
				{ stdio: 'inherit' },
			);
			if (result.error || result.status !== 0)
				throw new Error(`Wrangler readback failed: ${file.path}`, {
					cause: result.error,
				});
			const bytes = await readFile(target);
			if (
				bytes.length !== file.bytes ||
				createHash('sha256').update(bytes).digest('hex') !== file.sha256
			)
				throw new Error(`R2 readback mismatch: ${file.path}`);
			console.log(`Verified R2 bytes and SHA-256: ${file.path}`);
		}
	} finally {
		if (!resolve(temp).startsWith(tempRoot + sep))
			throw new Error('Unsafe temporary cleanup path');
		await rm(temp, { recursive: true, force: true });
	}
} else
	console.log(
		'Dry run: verified all bytes; no R2 writes. Use --upload after checking the target prefix and authorization.',
	);
