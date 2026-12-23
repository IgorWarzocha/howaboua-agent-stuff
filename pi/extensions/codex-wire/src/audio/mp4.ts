// Fragmented M4A can declare only the first fragment's duration. Read box
// boundaries, never iterate or allocate based on a sample count from the file.
function* boxes(bytes: Buffer) {
	for (let offset = 0; offset < bytes.length;) {
		let size = bytes.readUInt32BE(offset);
		const type = bytes.toString("latin1", offset + 4, offset + 8);
		const header = size === 1 ? 16 : 8;
		if (size === 1) size = Number(bytes.readBigUInt64BE(offset + 8));
		else if (!size) size = bytes.length - offset;
		if (size < header || offset + size > bytes.length)
			throw new RangeError("Incomplete MP4 box");
		yield { type, data: bytes.subarray(offset + header, offset + size) };
		offset += size;
	}
}

function child(parent: Buffer, type: string): Buffer {
	for (const box of boxes(parent)) if (box.type === type) return box.data;
	throw new RangeError("Missing MP4 box: " + type);
}

function timeOffset(header: Buffer): number {
	if (header[0] === 0) return 12;
	if (header[0] === 1) return 20;
	throw new RangeError("Unsupported MP4 header version");
}

function descriptor(data: Buffer, offset: number, tag: number): Buffer {
	if (data[offset++] !== tag) throw new RangeError("Missing MPEG descriptor");
	let size = 0;
	for (let i = 0; i < 4; i++) {
		const byte = data.readUInt8(offset++);
		size = size * 128 + (byte & 127);
		if (byte < 128) {
			if (offset + size > data.length) break;
			return data.subarray(offset, offset + size);
		}
	}
	throw new RangeError("Invalid MPEG descriptor length");
}

function aacFrameTiming(table: Buffer) {
	const description = child(table, "stsd");
	if (description.readUInt32BE(4) !== 1) return undefined;
	const audio = child(description.subarray(8), "mp4a");
	const stream = descriptor(child(audio.subarray(28), "esds"), 4, 3);
	const decoder = descriptor(stream, 3, 4);
	const config = descriptor(decoder, 13, 5).readUInt16BE();
	const objectType = config >> 11;
	if (objectType < 1 || objectType > 3) return undefined;
	const rates = [
		96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025,
		8000, 7350,
	];
	const rate = rates[(config >> 7) & 15];
	return rate ? { samples: config & 4 ? 960 : 1024, rate } : undefined;
}

function audioTrack(movie: Buffer) {
	let audio: { id: number; media: Buffer } | undefined;
	for (const track of boxes(movie)) {
		if (track.type !== "trak") continue;
		const media = child(track.data, "mdia");
		if (child(media, "hdlr").toString("latin1", 8, 12) !== "soun") continue;
		if (audio) return undefined;
		const header = child(track.data, "tkhd");
		audio = { id: header.readUInt32BE(timeOffset(header)), media };
	}
	return audio;
}

function measureMp4(bytes: Buffer): number | undefined {
	let track;
	let fragments: number | undefined;
	let needsMedia = false;
	let mediaBytes = 0;
	for (const { type, data } of boxes(bytes)) {
		if (type === "moov") {
			if (track) return undefined;
			track = audioTrack(data);
			if (!track) return undefined;
		} else if (type === "moof") {
			if (!track || needsMedia) return undefined;
			needsMedia = true;
			fragments ??= 0;
			for (const fragment of boxes(data)) {
				if (
					fragment.type !== "traf" ||
					child(fragment.data, "tfhd").readUInt32BE(4) !== track.id
				)
					continue;
				for (const run of boxes(fragment.data))
					if (run.type === "trun") fragments += run.data.readUInt32BE(4);
			}
		} else if (type === "mdat") {
			needsMedia = false;
			mediaBytes += data.length;
		}
	}
	if (!track || needsMedia || !mediaBytes) return undefined;
	const { media } = track;
	if (fragments === undefined) {
		const timing = child(media, "mdhd");
		const offset = timeOffset(timing);
		const rate = timing.readUInt32BE(offset);
		const ticks =
			timing[0] === 1
				? Number(timing.readBigUInt64BE(offset + 4))
				: timing.readUInt32BE(offset + 4);
		return rate && ticks && ticks !== 0xffffffff && Number.isSafeInteger(ticks)
			? ticks / rate
			: undefined;
	}
	const table = child(child(media, "minf"), "stbl");
	const timing = aacFrameTiming(table);
	if (!timing) return undefined;
	for (const { type, data } of boxes(table)) {
		if (type !== "stsz" && type !== "stz2") continue;
		const frames = fragments + data.readUInt32BE(8);
		return frames && frames <= mediaBytes
			? (frames * timing.samples) / timing.rate
			: undefined;
	}
	return undefined;
}

export function probeMp4DurationSeconds(bytes: Buffer): number | undefined {
	try {
		return measureMp4(bytes);
	} catch (error) {
		// Missing or truncated container headers cannot establish a duration.
		if (error instanceof RangeError) return undefined;
		throw error;
	}
}
