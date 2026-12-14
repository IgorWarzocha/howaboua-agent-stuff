export const NATIVE_AUDIO_TOKEN_PATTERN = /\[audio:([0-9a-f]{32})\]/g;

export function isNativeAudioId(id: unknown): id is string {
	return typeof id === "string" && /^[0-9a-f]{32}$/.test(id);
}

export function nativeAudioToken(id: string): string {
	if (!isNativeAudioId(id)) throw new Error("Invalid audio clip ID.");
	return `[audio:${id}]`;
}

export function nativeAudioClips(text: string) {
	return Array.from(
		text.matchAll(new RegExp(NATIVE_AUDIO_TOKEN_PATTERN)),
		(match) => ({
			id: match[1] ?? "",
			token: match[0],
			index: match.index,
		}),
	);
}
