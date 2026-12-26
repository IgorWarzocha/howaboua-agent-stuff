// Just enough PNG to cut a drawing into frames: 8 bits a channel, not interlaced, as image models deliver it.
import { crc32, deflateSync, inflateSync } from "node:zlib";

/** Four bytes a pixel: red, green, blue, opacity. */
export type Pixels = {
	readonly width: number;
	readonly height: number;
	readonly data: Uint8Array;
};
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
/** By colour type. */
const CHANNELS: Record<number, number> = { 2: 3, 6: 4 };
const MOST_PIXELS = 16_000_000;

function paeth(left: number, up: number, corner: number) {
	const guess = left + up - corner;
	const [a, b, c] = [left, up, corner].map((value) => Math.abs(guess - value));
	return a! <= b! && a! <= c! ? left : b! <= c! ? up : corner;
}

export function readPng(bytes: Buffer): Pixels | undefined {
	if (bytes.length < 33 || !bytes.subarray(0, 8).equals(SIGNATURE)) return;
	const width = bytes.readUInt32BE(16);
	const height = bytes.readUInt32BE(20);
	const channels = CHANNELS[bytes[25]!];
	if (bytes[24] !== 8 || !channels || bytes[28] || width * height > MOST_PIXELS)
		return;
	const parts: Buffer[] = [];
	for (let at = 8; at + 12 <= bytes.length;) {
		const length = bytes.readUInt32BE(at);
		if (bytes.toString("latin1", at + 4, at + 8) === "IDAT")
			parts.push(bytes.subarray(at + 8, at + 8 + length));
		at += length + 12;
	}
	const stride = width * channels;
	const packed = inflateSync(Buffer.concat(parts), {
		maxOutputLength: (stride + 1) * height,
	});
	if (packed.length !== (stride + 1) * height) return;
	const raw = new Uint8Array(stride * height);
	for (let y = 0; y < height; y++) {
		const filter = packed[y * (stride + 1)];
		for (let x = 0; x < stride; x++) {
			const at = y * stride + x;
			const left = x < channels ? 0 : raw[at - channels]!;
			const up = y ? raw[at - stride]! : 0;
			const corner = y && x >= channels ? raw[at - stride - channels]! : 0;
			const add =
				filter === 1
					? left
					: filter === 2
						? up
						: filter === 3
							? (left + up) >> 1
							: filter === 4
								? paeth(left, up, corner)
								: 0;
			raw[at] = packed[y * (stride + 1) + 1 + x]! + add;
		}
	}
	if (channels === 4) return { width, height, data: raw };
	const data = new Uint8Array(width * height * 4).fill(255);
	for (let i = 0; i < width * height; i++)
		data.set(raw.subarray(i * 3, i * 3 + 3), i * 4);
	return { width, height, data };
}

function chunk(type: string, body: Buffer) {
	const named = Buffer.concat([Buffer.from(type, "latin1"), body]);
	const ends = Buffer.alloc(8);
	ends.writeUInt32BE(body.length, 0);
	ends.writeUInt32BE(crc32(named), 4);
	return Buffer.concat([ends.subarray(0, 4), named, ends.subarray(4)]);
}

export function writePng({ width, height, data }: Pixels) {
	const head = Buffer.alloc(13);
	head.writeUInt32BE(width, 0);
	head.writeUInt32BE(height, 4);
	head.set([8, 6, 0, 0, 0], 8);
	const stride = width * 4;
	const lines = Buffer.alloc((stride + 1) * height);
	for (let y = 0; y < height; y++)
		lines.set(
			data.subarray(y * stride, (y + 1) * stride),
			y * (stride + 1) + 1,
		);
	return Buffer.concat([
		SIGNATURE,
		chunk("IHDR", head),
		chunk("IDAT", deflateSync(lines, { level: 9 })),
		chunk("IEND", Buffer.alloc(0)),
	]);
}
