// Match the Codex prompt audio limit, including the PCM WAV header.
export const MAX_NATIVE_AUDIO_WAV_BYTES = 50 * 1024 * 1024;
export const WAV_HEADER_BYTES = 44;
const PCM_BYTES_PER_SECOND = 48_000;
export const MAX_NATIVE_AUDIO_PCM_BYTES =
	MAX_NATIVE_AUDIO_WAV_BYTES - WAV_HEADER_BYTES;

export function clipDurationSeconds(wavBytes: number) {
	return Math.ceil((wavBytes - WAV_HEADER_BYTES) / PCM_BYTES_PER_SECOND);
}

// Only for recordings produced below. Bound each helper or WebSocket write.
export function* clipPcmChunks(wav: Buffer) {
	const chunkBytes = 10 * PCM_BYTES_PER_SECOND;
	for (let offset = WAV_HEADER_BYTES; offset < wav.length; offset += chunkBytes)
		yield wav.subarray(offset, offset + chunkBytes);
}

export function nativeAudioWav(pcm: Uint8Array): Buffer {
	if (!pcm.length || pcm.length % 2 !== 0)
		throw new Error("Expected complete 16-bit audio samples.");
	if (pcm.length > MAX_NATIVE_AUDIO_PCM_BYTES)
		throw new Error("Audio clip exceeds 50 MiB.");

	const wav = Buffer.alloc(WAV_HEADER_BYTES + pcm.length);
	wav.write("RIFF", 0);
	wav.writeUInt32LE(36 + pcm.length, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(24_000, 24);
	wav.writeUInt32LE(PCM_BYTES_PER_SECOND, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(pcm.length, 40);
	wav.set(pcm, WAV_HEADER_BYTES);
	return wav;
}
