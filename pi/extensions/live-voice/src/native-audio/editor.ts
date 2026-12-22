import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { VoiceConfig } from "../types.ts";
import {
	nativeAudioSize,
	readNativeAudio,
	removeNativeAudio,
} from "./storage.ts";
import { nativeAudioClips } from "../voice-core/clips/token.ts";
import { transcribeNativeAudio } from "./transcribe.ts";
import { clipDurationSeconds } from "../voice-core/clips/wav.ts";

export async function manageNativeAudio(
	ctx: ExtensionContext,
	config: VoiceConfig,
	signal: AbortSignal,
) {
	const draft = ctx.ui.getEditorText();
	const clips = nativeAudioClips(draft);
	if (!clips.length) {
		ctx.ui.notify("No audio clips in the draft.", "info");
		return;
	}
	const labels = clips.map(({ id }, index) => {
		const bytes = nativeAudioSize(id, config.nativeAudio.retentionDays);
		const label = `Clip ${index + 1}`;
		if (!bytes) return `${label} · unavailable`;
		const seconds = clipDurationSeconds(bytes);
		return `${label} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
	});
	const selected =
		clips.length === 1
			? 0
			: labels.indexOf(
					(await ctx.ui.select("Audio clips", labels, { signal })) ?? "",
				);
	const clip = clips[selected];
	if (!clip) return;
	const action = await ctx.ui.select(
		labels[selected] ?? "Audio clip",
		["Play", "Remove from draft", "Transcribe with OpenAI"],
		{ signal },
	);
	if (!action || signal.aborted) return;
	let replacement = "";
	if (action !== "Remove from draft") {
		const wav = await readNativeAudio(
			clip.id,
			config.nativeAudio.retentionDays,
		);
		signal.throwIfAborted();
		if (action === "Play") {
			const { playNativeAudio } = await import("./playback.ts");
			await playNativeAudio(wav, signal, config);
			return;
		}
		replacement = await transcribeNativeAudio(ctx, wav, signal);
	}
	if (signal.aborted) return;
	if (ctx.ui.getEditorText() !== draft)
		throw new Error("The draft changed. Select the clip again.");
	const edited =
		draft.slice(0, clip.index) +
		replacement +
		draft.slice(clip.index + clip.token.length);
	ctx.ui.setEditorText(edited);
	if (action === "Remove from draft" && !edited.includes(clip.token))
		await removeNativeAudio(clip.id);
}
