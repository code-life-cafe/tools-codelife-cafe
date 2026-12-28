import Encoding from 'encoding-japanese';
import {
	encodeText,
	findUnrepresentableChars,
	type UnrepresentableReport,
} from './encode.ts';
import { countLines } from './lineEndings.ts';
import type {
	ConversionOptions,
	ConversionResult,
	EncodingType,
} from './types';

/** BOM を外して、元の文字コードから文字列へ読む。 */
export function decodeSource(
	buffer: ArrayBuffer,
	sourceEncoding: EncodingType,
): string {
	let sourceBytes = new Uint8Array(buffer);

	// Strip BOM if present
	if (
		sourceBytes.length >= 3 &&
		sourceBytes[0] === 0xef &&
		sourceBytes[1] === 0xbb &&
		sourceBytes[2] === 0xbf
	) {
		sourceBytes = sourceBytes.slice(3);
	} else if (
		sourceBytes.length >= 2 &&
		((sourceBytes[0] === 0xff && sourceBytes[1] === 0xfe) ||
			(sourceBytes[0] === 0xfe && sourceBytes[1] === 0xff))
	) {
		sourceBytes = sourceBytes.slice(2);
	}

	// encoding-japanese convert to UNICODE returns array of code points. Convert to string.
	return Encoding.codeToString(
		Encoding.convert(sourceBytes, {
			to: 'UNICODE',
			from: sourceEncoding,
			type: 'array',
		}),
	);
}

/**
 * 変換すると「?」になる文字（出力の文字コードで表せない文字）を、保存の前に探す。
 */
export function inspectConversion(
	buffer: ArrayBuffer,
	sourceEncoding: EncodingType,
	options: ConversionOptions,
): UnrepresentableReport {
	return findUnrepresentableChars(
		decodeSource(buffer, sourceEncoding),
		options.outputEncoding,
	);
}

/** 出力のファイル名。.tsv と .txt は拡張子を保ち、ほかは .csv にする。 */
export function convertedFileName(originalFilename: string): string {
	const extIndex = originalFilename.lastIndexOf('.');
	const baseName =
		extIndex !== -1
			? originalFilename.substring(0, extIndex)
			: originalFilename;
	const ext = extIndex !== -1 ? originalFilename.substring(extIndex) : '';
	return `${baseName}_converted${/^\.(tsv|txt)$/i.test(ext) ? ext : '.csv'}`;
}

export function convertEncoding(
	buffer: ArrayBuffer,
	sourceEncoding: EncodingType,
	options: ConversionOptions,
	originalFilename: string,
): ConversionResult {
	// 1. Decode source buffer -> UNICODE (JS string)
	const decodedString = decodeSource(buffer, sourceEncoding);

	// 2. Normalize line endings
	let normalizedString = decodedString;
	if (options.lineEnding === 'CRLF') {
		normalizedString = decodedString.replace(/\r\n|\r|\n/g, '\r\n');
	} else if (options.lineEnding === 'LF') {
		normalizedString = decodedString.replace(/\r\n|\r|\n/g, '\n');
	} else if (options.lineEnding === 'CR') {
		normalizedString = decodedString.replace(/\r\n|\r|\n/g, '\r');
	}

	const lineCount = countLines(normalizedString);

	// 3. Convert string -> output encoding byte array
	const outputBytesArray = encodeText(normalizedString, options.outputEncoding);

	// 4. Add BOM if necessary and create final Uint8Array
	let finalBytes: Uint8Array;

	if (options.addBom) {
		let bom: Uint8Array;
		if (options.outputEncoding === 'UTF8') {
			bom = new Uint8Array([0xef, 0xbb, 0xbf]);
		} else if (options.outputEncoding === 'UTF16LE') {
			bom = new Uint8Array([0xff, 0xfe]);
		} else if (options.outputEncoding === 'UTF16BE') {
			bom = new Uint8Array([0xfe, 0xff]);
		} else {
			bom = new Uint8Array(0);
		}

		if (bom.length > 0) {
			finalBytes = new Uint8Array(bom.length + outputBytesArray.length);
			finalBytes.set(bom);
			finalBytes.set(outputBytesArray, bom.length);
		} else {
			finalBytes = new Uint8Array(outputBytesArray);
		}
	} else {
		finalBytes = new Uint8Array(outputBytesArray);
	}

	// 5. Create Blob
	const blob = new Blob([finalBytes.buffer as ArrayBuffer], {
		type:
			options.outputEncoding === 'UTF8'
				? 'text/csv; charset=utf-8'
				: 'text/csv',
	});

	const fileName = convertedFileName(originalFilename);

	return {
		blob,
		fileName,
		originalEncoding: sourceEncoding,
		outputEncoding: options.outputEncoding,
		lineCount,
		fileSize: blob.size,
	};
}
