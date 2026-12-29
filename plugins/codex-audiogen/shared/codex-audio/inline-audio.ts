export const MAX_PROMPT_AUDIO_INPUT_BYTES = 50 * 1024 * 1024;
export const MAX_PROMPT_AUDIO_BASE64_BYTES =
	Math.ceil(MAX_PROMPT_AUDIO_INPUT_BYTES / 3) * 4;

export type CanonicalAudioMime =
	| "audio/wav"
	| "audio/mpeg"
	| "audio/mp4"
	| "audio/webm"
	| "audio/ogg"
	| "audio/pcm";

export function canonicalAudioMime(
	mime: string,
): CanonicalAudioMime | undefined {
	switch (mime.toLowerCase()) {
		case "audio/wav":
		case "audio/x-wav":
		case "audio/wave":
		case "audio/vnd.wave":
			return "audio/wav";
		case "audio/mpeg":
		case "audio/mp3":
			return "audio/mpeg";
		case "audio/mp4":
		case "audio/m4a":
		case "audio/x-m4a":
			return "audio/mp4";
		case "audio/webm":
			return "audio/webm";
		case "audio/ogg":
			return "audio/ogg";
		case "audio/pcm":
			return "audio/pcm";
		default:
			return undefined;
	}
}

// Buffer.from accepts whitespace, URL-safe characters and nonzero padding bits;
// Codex uses strictly padded standard base64.
export function validAudioBase64(payload: string): boolean {
	if (payload.length % 4 !== 0 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(payload))
		return false;
	if (payload.endsWith("==")) return /[AQgw]==$/.test(payload);
	if (payload.endsWith("=")) return /[AEIMQUYcgkosw048]=$/.test(payload);
	return true;
}

const GPT_63_ASTRA_ID = /^gpt-6\.3-astra(?:$|[-@])/i;

export function isAstraAudioModel(id: string | undefined): boolean {
	const leaf = id?.split("/").at(-1)?.trim();
	return !!leaf && GPT_63_ASTRA_ID.test(leaf);
}
