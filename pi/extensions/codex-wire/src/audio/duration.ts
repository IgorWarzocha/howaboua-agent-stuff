import type { CanonicalAudioMime, InlinePcmAudioFormat } from "../audio.js";
import { probeMp4DurationSeconds } from "./mp4.js";
import { probeWebmDurationSeconds } from "./webm.js";

export interface AudioDuration {
	durationSeconds: number;
	// Available WAV frames suffice for the 25 ms tool check, but only a
	// probed duration can reduce hydration and tool admission budgets.
	source: "probed" | "recovered" | "available";
}

export function probeAudio(
	bytes: Uint8Array,
	mimeType: CanonicalAudioMime,
	format?: InlinePcmAudioFormat,
): AudioDuration | undefined {
	const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (mimeType === "audio/wav") return wavDuration(data);
	let durationSeconds: number | undefined;
	switch (mimeType) {
		case "audio/pcm":
			if (format && data.length % 2 === 0)
				durationSeconds = data.length / (2 * format.sample_rate);
			break;
		case "audio/mp4":
			durationSeconds = probeMp4DurationSeconds(data);
			break;
		case "audio/webm":
			durationSeconds = probeWebmDurationSeconds(data);
			break;
		case "audio/ogg":
			durationSeconds = probeOggDurationSeconds(data);
			break;
		case "audio/mpeg":
			durationSeconds = probeMp3DurationSeconds(data);
			break;
	}
	return durationSeconds === undefined
		? undefined
		: { durationSeconds, source: "probed" };
}

export function probeAudioDurationSeconds(
	bytes: Uint8Array,
	mimeType: CanonicalAudioMime,
	format?: InlinePcmAudioFormat,
): number | undefined {
	return probeAudio(bytes, mimeType, format)?.durationSeconds;
}

export function probeWavDurationSeconds(bytes: Uint8Array): number | undefined {
	return probeAudioDurationSeconds(bytes, "audio/wav");
}

function wavFormat(data: Buffer) {
	if (data.length < 16) return undefined;
	let encoding = data.readUInt16LE();
	if (encoding === 0xfffe) {
		if (data.toString("hex", 26, 40) !== "000000001000800000aa00389b71")
			return undefined;
		encoding = data.readUInt16LE(24);
	}
	if (encoding !== 1 && encoding !== 3) return undefined;
	const rate = data.readUInt32LE(4);
	const stride = data.readUInt16LE(12);
	if (!rate || !stride) return undefined;
	const bits = data.readUInt16LE(14);
	const consistent =
		(encoding !== 3 || bits === 32 || bits === 64) &&
		data.readUInt16LE(2) * Math.ceil(bits / 8) === stride &&
		data.readUInt32LE(8) === rate * stride;
	return {
		rate,
		stride,
		consistent,
		pcm16: data.length === 16 && encoding === 1 && bits === 16,
	};
}

function wavDuration(bytes: Buffer): AudioDuration | undefined {
	if (
		bytes.toString("latin1", 0, 4) !== "RIFF" ||
		bytes.toString("latin1", 8, 12) !== "WAVE"
	)
		return undefined;
	const riffSize = bytes.readUInt32LE(4);
	let format;
	for (let offset = 12; offset + 8 <= bytes.length;) {
		const type = bytes.toString("latin1", offset, offset + 4);
		const size = bytes.readUInt32LE(offset + 4);
		offset += 8;
		const data = bytes.subarray(offset, offset + size);
		if (type === "fmt ") {
			format = wavFormat(data);
			if (!format) return undefined;
		} else if (type === "data" && format) {
			const { rate, stride, consistent, pcm16 } = format;
			const durationSeconds = Math.floor(data.length / stride) / rate;
			let source: AudioDuration["source"] = "available";
			if (consistent && data.length && data.length % stride === 0) {
				const streamed = size === 0xffffffff && riffSize === 0xffffffff;
				const complete = size === data.length && offset + size <= riffSize + 8;
				if (streamed || complete) source = "probed";
				// Some PCM16 writers omit the WAVE tag from the RIFF length.
				else if (
					pcm16 &&
					offset === 44 &&
					size === data.length &&
					riffSize === bytes.length - 12
				)
					source = "recovered";
			}
			return { durationSeconds, source };
		}
		offset += size + (size % 2);
	}
	return undefined;
}

function probeOggDurationSeconds(bytes: Buffer): number | undefined {
	if (bytes.length < 36 || bytes.toString("latin1", 0, 4) !== "OggS")
		return undefined;
	const start = 27 + bytes.readUInt8(26);
	let rate: number;
	if (bytes.toString("latin1", start, start + 8) === "OpusHead") rate = 48000;
	else if (
		start + 16 <= bytes.length &&
		bytes[start] === 1 &&
		bytes.toString("latin1", start + 1, start + 7) === "vorbis"
	)
		rate = bytes.readUInt32LE(start + 12);
	else return undefined;
	// Granules count samples in the original logical stream. Do not use a
	// partial page or another stream's end marker.
	const end = bytes.lastIndexOf("OggS");
	if (
		!rate ||
		end <= 0 ||
		end + 27 > bytes.length ||
		bytes[end + 4] !== 0 ||
		bytes.readUInt32LE(end + 14) !== bytes.readUInt32LE(14)
	)
		return undefined;
	const segments = bytes.readUInt8(end + 26);
	let pageEnd = end + 27 + segments;
	for (let i = end + 27; i < end + 27 + segments; i++) pageEnd += bytes[i] ?? 0;
	if (pageEnd !== bytes.length) return undefined;
	const granule = Number(bytes.readBigInt64LE(end + 6));
	return granule > 0 && Number.isSafeInteger(granule)
		? granule / rate
		: undefined;
}

const MPEG1_LAYER3_BITRATES = [
	0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
];
const MPEG2_LAYER3_BITRATES = [
	0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160,
];

function layer3Frame(bytes: Buffer, pos: number) {
	const header = bytes.readUInt32BE(pos);
	if (header >>> 21 !== 0x7ff || ((header >> 17) & 3) !== 1) return undefined;
	const version = (header >> 19) & 3;
	if (version === 1) return undefined;
	const mpeg1 = version === 3;
	const baseRate = [44100, 48000, 32000][(header >> 10) & 3];
	const kbps = (mpeg1 ? MPEG1_LAYER3_BITRATES : MPEG2_LAYER3_BITRATES)[
		(header >> 12) & 15
	];
	if (!baseRate || !kbps) return undefined;
	const rate = baseRate / (mpeg1 ? 1 : version === 2 ? 2 : 4);
	const samples = mpeg1 ? 1152 : 576;
	const padding = (header >> 9) & 1;
	const size = Math.floor((samples * kbps * 125) / rate) + padding;
	if (pos + size > bytes.length) return undefined;
	return { rate, samples, size };
}

function probeMp3DurationSeconds(bytes: Buffer): number | undefined {
	let pos = 0;
	if (bytes.length >= 10 && bytes.toString("latin1", 0, 3) === "ID3") {
		let size = 0;
		for (let i = 6; i < 10; i++)
			size = (size << 7) | (bytes.readUInt8(i) & 127);
		pos = 10 + size;
	}
	const limit = Math.min(bytes.length - 4, pos + 4096);
	while (pos <= limit && !layer3Frame(bytes, pos)) pos++;
	if (pos > limit) return undefined;
	let frames = 0;
	let rate = 0;
	let samples = 0;
	// Piped VBR recordings can have no Xing header. Count complete frames;
	// extrapolating from the first bitrate can miss most of a clip.
	while (pos + 4 <= bytes.length) {
		if (
			bytes.length - pos === 128 &&
			bytes.toString("latin1", pos, pos + 3) === "TAG"
		)
			break;
		const frame = layer3Frame(bytes, pos);
		if (!frame || (rate && rate !== frame.rate)) return undefined;
		if (!frames) {
			const mono = bytes.readUInt8(pos + 3) >> 6 === 3;
			const sideInfo =
				frame.samples === 1152 ? (mono ? 17 : 32) : mono ? 9 : 17;
			const xing = pos + 4 + sideInfo;
			const tag = bytes.toString("latin1", xing, xing + 4);
			if (
				(tag === "Xing" || tag === "Info") &&
				xing + 12 <= pos + frame.size &&
				bytes.readUInt32BE(xing + 4) & 1
			) {
				const declared = bytes.readUInt32BE(xing + 8);
				if (declared) return (declared * frame.samples) / frame.rate;
			}
		}
		frames++;
		rate = frame.rate;
		samples += frame.samples;
		pos += frame.size;
	}
	return frames ? samples / rate : undefined;
}
