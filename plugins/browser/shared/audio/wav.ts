export interface WavInfo {
	channels: number;
	sampleRate: number;
	bitsPerSample: number;
	dataOffset: number;
	dataSize: number;
	durationSeconds: number;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
	let out = "";
	for (let i = 0; i < length; i++) {
		out += String.fromCharCode(bytes[offset + i]!);
	}
	return out;
}

/** Parse a standard uncompressed PCM (format 1) RIFF/WAVE buffer. */
export function parseWavHeader(bytes: Uint8Array): WavInfo | undefined {
	if (bytes.byteLength < 44) return undefined;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (readAscii(bytes, 0, 4) !== "RIFF" || readAscii(bytes, 8, 4) !== "WAVE") {
		return undefined;
	}
	let channels: number | undefined;
	let sampleRate: number | undefined;
	let bitsPerSample: number | undefined;
	let dataOffset: number | undefined;
	let dataSize: number | undefined;
	let offset = 12;
	while (offset + 8 <= bytes.byteLength) {
		const id = readAscii(bytes, offset, 4);
		const size = view.getUint32(offset + 4, true);
		const bodyStart = offset + 8;
		const bodyEnd = bodyStart + size;
		if (bodyEnd > bytes.byteLength) break;
		if (id === "fmt " && size >= 16) {
			const audioFormat = view.getUint16(bodyStart, true);
			if (audioFormat !== 1) return undefined;
			channels = view.getUint16(bodyStart + 2, true);
			sampleRate = view.getUint32(bodyStart + 4, true);
			bitsPerSample = view.getUint16(bodyStart + 14, true);
		} else if (id === "data") {
			dataOffset = bodyStart;
			dataSize = size;
			break;
		}
		offset = bodyEnd + (size % 2);
	}
	if (
		!channels ||
		!sampleRate ||
		!bitsPerSample ||
		dataOffset === undefined ||
		dataSize === undefined
	) {
		return undefined;
	}
	const bytesPerSecond = sampleRate * channels * (bitsPerSample / 8);
	if (!bytesPerSecond) return undefined;
	return {
		channels,
		sampleRate,
		bitsPerSample,
		dataOffset,
		dataSize,
		durationSeconds: dataSize / bytesPerSecond,
	};
}

/** Concatenate two matching PCM WAV clips into one canonical 44-byte header WAV. */
export function stitchWavPair(
	baseBytes: Uint8Array,
	extensionBytes: Uint8Array,
): { bytes: Uint8Array; info: WavInfo } {
	const base = parseWavHeader(baseBytes);
	const ext = parseWavHeader(extensionBytes);
	if (!base || !ext) {
		throw new Error("Cannot stitch WAVs: unsupported or invalid PCM header.");
	}
	if (
		base.channels !== ext.channels ||
		base.sampleRate !== ext.sampleRate ||
		base.bitsPerSample !== ext.bitsPerSample
	) {
		throw new Error(
			`Cannot stitch WAVs: format mismatch (${base.channels}ch/${base.sampleRate}Hz/${base.bitsPerSample}b vs ${ext.channels}ch/${ext.sampleRate}Hz/${ext.bitsPerSample}b).`,
		);
	}
	const totalData = base.dataSize + ext.dataSize;
	if (totalData + 36 > 0xffffffff) {
		throw new Error("Cannot stitch WAVs: combined size exceeds RIFF limit.");
	}
	const out = new Uint8Array(44 + totalData);
	const view = new DataView(out.buffer);
	const writeAscii = (at: number, text: string) => {
		for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i);
	};
	const blockAlign = base.channels * (base.bitsPerSample / 8);
	const byteRate = base.sampleRate * blockAlign;
	writeAscii(0, "RIFF");
	view.setUint32(4, 36 + totalData, true);
	writeAscii(8, "WAVE");
	writeAscii(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, base.channels, true);
	view.setUint32(24, base.sampleRate, true);
	view.setUint32(28, byteRate, true);
	view.setUint16(32, blockAlign, true);
	view.setUint16(34, base.bitsPerSample, true);
	writeAscii(36, "data");
	view.setUint32(40, totalData, true);
	out.set(
		baseBytes.subarray(base.dataOffset, base.dataOffset + base.dataSize),
		44,
	);
	out.set(
		extensionBytes.subarray(ext.dataOffset, ext.dataOffset + ext.dataSize),
		44 + base.dataSize,
	);
	return {
		bytes: out,
		info: {
			channels: base.channels,
			sampleRate: base.sampleRate,
			bitsPerSample: base.bitsPerSample,
			dataOffset: 44,
			dataSize: totalData,
			durationSeconds: totalData / byteRate,
		},
	};
}
