import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { ViewImageContent } from "./output.ts";

const PNG_SIG_HI = 0x89504e47;
const PNG_SIG_LO = 0x0d0a1a0a;
const PNG_IHDR = 0x49484452;
const PNG_PLTE = 0x504c5445;
const PNG_IDAT = 0x49444154;
const PNG_IEND = 0x49454e44;
const PNG_ACTL = 0x6163544c;

const RIFF_FOURCC = 0x52494646;
const WEBP_FOURCC = 0x57454250;
const VP8_FOURCC = 0x56503820;
const VP8L_FOURCC = 0x5650384c;
const VP8X_FOURCC = 0x56503858;
const ANIM_FOURCC = 0x414e494d;
const ANMF_FOURCC = 0x414e4d46;

function isAsciiLetter(byte: number): boolean {
	return (byte >= 65 && byte <= 90) || (byte >= 97 && byte <= 122);
}

function isValidPngBitDepth(colorType: number, bitDepth: number): boolean {
	switch (colorType) {
		case 0:
			return (
				bitDepth === 1 ||
				bitDepth === 2 ||
				bitDepth === 4 ||
				bitDepth === 8 ||
				bitDepth === 16
			);
		case 2:
		case 4:
		case 6:
			return bitDepth === 8 || bitDepth === 16;
		case 3:
			return (
				bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8
			);
		default:
			return false;
	}
}

function isValidPng(buf: Buffer): boolean {
	if (
		buf.length < 45 ||
		buf.readUInt32BE(0) !== PNG_SIG_HI ||
		buf.readUInt32BE(4) !== PNG_SIG_LO
	) {
		return false;
	}
	if (buf.readUInt32BE(8) !== 13 || buf.readUInt32BE(12) !== PNG_IHDR) {
		return false;
	}
	const width = buf.readUInt32BE(16);
	const height = buf.readUInt32BE(20);
	if (
		width === 0 ||
		height === 0 ||
		width > 0x7fffffff ||
		height > 0x7fffffff
	) {
		return false;
	}
	const bitDepth = buf[24]!;
	const colorType = buf[25]!;
	const compression = buf[26]!;
	const filter = buf[27]!;
	const interlace = buf[28]!;
	if (
		!isValidPngBitDepth(colorType, bitDepth) ||
		compression !== 0 ||
		filter !== 0 ||
		(interlace !== 0 && interlace !== 1)
	) {
		return false;
	}

	let sawIdat = false;
	let sawPlte = false;
	let offset = 8 + 12 + 13;
	while (offset + 12 <= buf.length) {
		const chunkLen = buf.readUInt32BE(offset);
		if (chunkLen > 0x7fffffff || offset + 12 + chunkLen > buf.length) {
			return false;
		}
		if (
			!isAsciiLetter(buf[offset + 4]!) ||
			!isAsciiLetter(buf[offset + 5]!) ||
			!isAsciiLetter(buf[offset + 6]!) ||
			!isAsciiLetter(buf[offset + 7]!)
		) {
			return false;
		}
		const type = buf.readUInt32BE(offset + 4);
		if (type === PNG_ACTL) return false;
		if (type === PNG_PLTE) sawPlte = true;
		else if (type === PNG_IDAT && chunkLen > 0) sawIdat = true;
		else if (type === PNG_IEND) {
			return (
				chunkLen === 0 &&
				offset + 12 === buf.length &&
				sawIdat &&
				(colorType !== 3 || sawPlte)
			);
		}
		offset += 12 + chunkLen;
	}
	return false;
}

function isValidJpeg(buf: Buffer): boolean {
	if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return false;
	let offset = 2;
	let sawSof = false;
	while (offset + 1 < buf.length) {
		if (buf[offset] !== 0xff) return false;
		while (offset < buf.length && buf[offset] === 0xff) offset += 1;
		if (offset >= buf.length) return false;
		const marker = buf[offset]!;
		offset += 1;
		if (marker === 0x00 || marker === 0xd8 || marker === 0xd9) return false;
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
		if (offset + 2 > buf.length) return false;
		const segLen = buf.readUInt16BE(offset);
		if (segLen < 2 || offset + segLen > buf.length) return false;

		if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
			if (segLen < 8) return false;
			const precision = buf[offset + 2]!;
			const height = buf.readUInt16BE(offset + 3);
			const width = buf.readUInt16BE(offset + 5);
			const components = buf[offset + 7]!;
			if (
				precision !== 8 ||
				width === 0 ||
				height === 0 ||
				(components !== 1 && components !== 3 && components !== 4) ||
				segLen !== 8 + components * 3
			) {
				return false;
			}
			sawSof = true;
		} else if (
			marker >= 0xc3 &&
			marker <= 0xcf &&
			marker !== 0xc4 &&
			marker !== 0xc8 &&
			marker !== 0xcc
		) {
			// Unusual SOF variants fall back to the Rust decoder.
			return false;
		} else if (marker === 0xda) {
			if (!sawSof || segLen < 6) return false;
			const scanStart = offset + segLen;
			return (
				scanStart < buf.length - 2 &&
				buf[buf.length - 2] === 0xff &&
				buf[buf.length - 1] === 0xd9
			);
		}
		offset += segLen;
	}
	return false;
}

function isValidVp8Payload(
	buf: Buffer,
	dataOffset: number,
	chunkSize: number,
): boolean {
	if (chunkSize < 10 || dataOffset + 10 > buf.length) return false;
	if ((buf[dataOffset]! & 1) !== 0) return false;
	if (
		buf[dataOffset + 3] !== 0x9d ||
		buf[dataOffset + 4] !== 0x01 ||
		buf[dataOffset + 5] !== 0x2a
	) {
		return false;
	}
	const width = buf.readUInt16LE(dataOffset + 6) & 0x3fff;
	const height = buf.readUInt16LE(dataOffset + 8) & 0x3fff;
	return width > 0 && height > 0;
}

function isValidVp8lPayload(
	buf: Buffer,
	dataOffset: number,
	chunkSize: number,
): boolean {
	if (chunkSize < 5 || dataOffset + 5 > buf.length) return false;
	if (buf[dataOffset] !== 0x2f) return false;
	const b0 = buf[dataOffset + 1]!;
	const b1 = buf[dataOffset + 2]!;
	const b2 = buf[dataOffset + 3]!;
	const b3 = buf[dataOffset + 4]!;
	const width = 1 + (b0 | ((b1 & 0x3f) << 8));
	const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
	return width > 0 && height > 0;
}

function isValidWebp(buf: Buffer): boolean {
	if (
		buf.length < 20 ||
		buf.readUInt32BE(0) !== RIFF_FOURCC ||
		buf.readUInt32BE(8) !== WEBP_FOURCC
	) {
		return false;
	}
	const riffSize = buf.readUInt32LE(4);
	if (riffSize < 12 || riffSize + 8 !== buf.length) return false;

	const firstFourcc = buf.readUInt32BE(12);
	const firstSize = buf.readUInt32LE(16);
	const firstEnd = 20 + firstSize + (firstSize & 1);
	if (20 + firstSize > buf.length || firstEnd > buf.length) return false;

	if (firstFourcc === VP8_FOURCC) {
		return firstEnd === buf.length && isValidVp8Payload(buf, 20, firstSize);
	}
	if (firstFourcc === VP8L_FOURCC) {
		return firstEnd === buf.length && isValidVp8lPayload(buf, 20, firstSize);
	}
	if (
		firstFourcc !== VP8X_FOURCC ||
		firstSize !== 10 ||
		firstEnd > buf.length
	) {
		return false;
	}

	const flags = buf[20]!;
	// Reject animated WebP or reserved flag bits so the Rust helper handles them.
	if ((flags & 0x02) !== 0 || (flags & 0xc1) !== 0) return false;
	const canvasWidth = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16));
	const canvasHeight = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16));
	if (canvasWidth * canvasHeight > 0xffffffff) return false;

	let sawImageChunk = false;
	let offset = firstEnd;
	while (offset < buf.length) {
		if (offset + 8 > buf.length) return false;
		const fourcc = buf.readUInt32BE(offset);
		const size = buf.readUInt32LE(offset + 4);
		const dataOffset = offset + 8;
		const end = dataOffset + size + (size & 1);
		if (dataOffset + size > buf.length || end > buf.length) return false;
		if (fourcc === ANIM_FOURCC || fourcc === ANMF_FOURCC) return false;
		if (fourcc === VP8_FOURCC) {
			if (!isValidVp8Payload(buf, dataOffset, size)) return false;
			sawImageChunk = true;
		} else if (fourcc === VP8L_FOURCC) {
			if (!isValidVp8lPayload(buf, dataOffset, size)) return false;
			sawImageChunk = true;
		}
		offset = end;
	}
	return sawImageChunk && offset === buf.length;
}

function detectFastPathImageMime(
	buf: Buffer,
): "image/png" | "image/jpeg" | "image/webp" | undefined {
	if (buf.length < 4) return undefined;
	const b0 = buf[0]!;
	const b1 = buf[1]!;
	if (b0 === 0x89 && b1 === 0x50) {
		return isValidPng(buf) ? "image/png" : undefined;
	}
	if (b0 === 0xff && b1 === 0xd8) {
		return isValidJpeg(buf) ? "image/jpeg" : undefined;
	}
	if (b0 === 0x52 && b1 === 0x49) {
		return isValidWebp(buf) ? "image/webp" : undefined;
	}
	return undefined;
}

/**
 * In-process fast path for valid PNG, JPEG, and WebP images in `original`
 * detail mode. Returns `undefined` for missing/non-file paths, other formats
 * (e.g. GIF), animated images, or anything structurally unusual so the caller
 * falls back cleanly to the Rust `view_image` helper.
 */
export async function tryLoadFastPathViewImageContent(
	imagePath: string,
	cwd: string,
	signal: AbortSignal | undefined,
): Promise<ViewImageContent | undefined> {
	if (signal?.aborted) {
		throw new Error("Operation aborted");
	}
	if (!imagePath) return undefined;
	const absPath = resolve(cwd, imagePath);
	let info;
	try {
		info = await stat(absPath);
	} catch {
		return undefined;
	}
	if (!info.isFile() || info.size === 0) return undefined;

	let buf: Buffer;
	try {
		buf = await readFile(absPath, signal ? { signal } : undefined);
	} catch (error) {
		if (signal?.aborted) {
			throw new Error("Operation aborted");
		}
		if (
			error instanceof Error &&
			(error.name === "AbortError" ||
				(error as NodeJS.ErrnoException).code === "ABORT_ERR")
		) {
			throw new Error("Operation aborted");
		}
		return undefined;
	}

	const mimeType = detectFastPathImageMime(buf);
	if (!mimeType) return undefined;
	return {
		type: "image",
		data: buf.toString("base64"),
		mimeType,
		detail: "original",
	};
}
