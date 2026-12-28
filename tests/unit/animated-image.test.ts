// 単体実行: node --test tests/unit/animated-image.test.ts
//
// 動く画像（APNG・アニメーション WebP）の判定と、書き出しの失敗の文、
// PDF へ埋め込むツールが動く PNG を日本語の文で断ることを検証する（#1117）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import zlib from 'node:zlib';
import {
	animatedPngUnsupportedMessage,
	describeExportFailure,
	detectAnimatedImage,
	isAnimatedPng,
	isAnimatedWebp,
	LARGE_EXPORT_PIXELS,
} from '../../src/lib/tools/animated-image.ts';
import {
	buildImagePdf,
	DEFAULT_IMAGE_TO_PDF_SETTINGS,
} from '../../src/lib/tools/image-to-pdf.ts';
import { mergePdfs } from '../../src/lib/tools/pdf.ts';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(zlib.crc32(body) >>> 0);
	return Buffer.concat([length, body, crc]);
}

/** 1×1 の PNG。animated なら、1コマの APNG（acTL・fcTL つき）にする */
function png(
	options: { animated?: boolean; before?: Buffer[] } = {},
): Uint8Array {
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(1, 0);
	ihdr.writeUInt32BE(1, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // RGBA
	const chunks = [SIGNATURE, chunk('IHDR', ihdr), ...(options.before ?? [])];
	if (options.animated) {
		const actl = Buffer.alloc(8);
		actl.writeUInt32BE(1, 0); // num_frames
		const fctl = Buffer.alloc(26);
		fctl.writeUInt32BE(1, 4); // width
		fctl.writeUInt32BE(1, 8); // height
		fctl.writeUInt16BE(1, 20); // delay_num
		fctl.writeUInt16BE(10, 22); // delay_den
		chunks.push(chunk('acTL', actl), chunk('fcTL', fctl));
	}
	chunks.push(
		chunk('IDAT', zlib.deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
		chunk('IEND', Buffer.alloc(0)),
	);
	return new Uint8Array(Buffer.concat(chunks));
}

/** WebP の先頭（RIFF・WEBP・最初のチャンクの見出しとフラグ） */
function webpHead(firstChunk: string, flags: number): Uint8Array {
	const head = Buffer.alloc(30);
	head.write('RIFF', 0, 'ascii');
	head.writeUInt32LE(22, 4);
	head.write('WEBP', 8, 'ascii');
	head.write(firstChunk, 12, 'ascii');
	head.writeUInt32LE(10, 16);
	head[20] = flags;
	return new Uint8Array(head);
}

const blobOf = (bytes: Uint8Array) =>
	new Blob([bytes as Uint8Array<ArrayBuffer>]);

test('isAnimatedPng: acTL が IDAT より前にあれば動く PNG', () => {
	assert.equal(isAnimatedPng(png({ animated: true })), true);
	assert.equal(isAnimatedPng(png()), false);
	// ほかのチャンク（tEXt）が前にあっても読み飛ばす
	const text = chunk('tEXt', Buffer.from('Comment\0acTL という文字', 'latin1'));
	assert.equal(isAnimatedPng(png({ animated: true, before: [text] })), true);
	// チャンクの中身に acTL という文字があるだけでは、動く PNG にしない
	assert.equal(isAnimatedPng(png({ before: [text] })), false);
});

test('isAnimatedPng: PNG でないもの・途中で切れたものは false（例外にしない）', () => {
	assert.equal(isAnimatedPng(new Uint8Array()), false);
	assert.equal(
		isAnimatedPng(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])),
		false,
	);
	assert.equal(isAnimatedPng(png({ animated: true }).subarray(0, 20)), false);
	// 長さの欄が壊れていても、止まらずに終わる
	const broken = png();
	broken.set([0xff, 0xff, 0xff, 0xff], 8);
	assert.equal(isAnimatedPng(broken), false);
});

test('isAnimatedWebp: VP8X のアニメーションのビットを見る', () => {
	assert.equal(isAnimatedWebp(webpHead('VP8X', 0x02)), true);
	assert.equal(isAnimatedWebp(webpHead('VP8X', 0x12)), true);
	// 透過（0x10）だけの拡張形式、ふつうの WebP は動かない
	assert.equal(isAnimatedWebp(webpHead('VP8X', 0x10)), false);
	assert.equal(isAnimatedWebp(webpHead('VP8 ', 0x02)), false);
	assert.equal(isAnimatedWebp(webpHead('VP8L', 0x02)), false);
	assert.equal(isAnimatedWebp(webpHead('VP8X', 0x02).subarray(0, 20)), false);
	assert.equal(isAnimatedWebp(png({ animated: true })), false);
});

test('detectAnimatedImage: ファイルから種類を返す。動かない画像・画像でないものは null', async () => {
	assert.equal(
		await detectAnimatedImage(blobOf(png({ animated: true }))),
		'apng',
	);
	assert.equal(
		await detectAnimatedImage(blobOf(webpHead('VP8X', 0x02))),
		'webp',
	);
	assert.equal(await detectAnimatedImage(blobOf(png())), null);
	assert.equal(await detectAnimatedImage(blobOf(webpHead('VP8L', 0))), null);
	assert.equal(await detectAnimatedImage(new Blob(['画像ではない'])), null);
	assert.equal(await detectAnimatedImage(new Blob([])), null);
	// 大きなチャンクが前にあっても、見出しだけを読んで判定する
	const big = chunk('iCCP', Buffer.alloc(300_000, 7));
	assert.equal(
		await detectAnimatedImage(blobOf(png({ animated: true, before: [big] }))),
		'apng',
	);
});

test('describeExportFailure: 大きな画像は大きさを、そうでなければ形式を原因として伝える', () => {
	const large = describeExportFailure(17000, 17000);
	assert.match(large, /画像が大きすぎる可能性があります（17000×17000px）/);
	assert.doesNotMatch(large, /形式に対応していない/);
	const small = describeExportFailure(4096, 4096);
	assert.equal(4096 * 4096, LARGE_EXPORT_PIXELS);
	assert.match(small, /形式に対応していない可能性があります/);
	assert.match(describeExportFailure(4097, 4096), /大きすぎる/);
});

test('mergePdfs: 動く PNG は、英語のエラーではなく日本語の理由で断る', async () => {
	await assert.rejects(
		mergePdfs([
			{
				kind: 'image',
				name: 'apng.png',
				bytes: png({ animated: true }),
				mime: 'image/png',
			},
		]),
		{ message: animatedPngUnsupportedMessage('apng.png') },
	);
	assert.match(
		animatedPngUnsupportedMessage('apng.png'),
		/動く PNG（APNG）には対応していません/,
	);
	// 動かない PNG は、これまでどおり結合できる
	const merged = await mergePdfs([
		{ kind: 'image', name: 'a.png', bytes: png(), mime: 'image/png' },
	]);
	assert.ok(merged.length > 0);
});

test('mergePdfs: 読めない画像は、ファイル名つきの日本語の文になる', async () => {
	await assert.rejects(
		mergePdfs([
			{
				kind: 'image',
				name: 'broken.png',
				bytes: png().subarray(0, 30),
				mime: 'image/png',
			},
		]),
		{
			message:
				'broken.png: 画像を読み込めませんでした。ファイルが破損している可能性があります。',
		},
	);
});

test('buildImagePdf: 動く PNG は「破損」ではなく、対応していないと伝える', async () => {
	await assert.rejects(
		buildImagePdf(
			[{ name: 'apng.png', bytes: png({ animated: true }), mime: 'image/png' }],
			DEFAULT_IMAGE_TO_PDF_SETTINGS,
		),
		{ message: animatedPngUnsupportedMessage('apng.png') },
	);
});
