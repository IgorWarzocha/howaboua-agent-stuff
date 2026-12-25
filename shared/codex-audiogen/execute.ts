import { Buffer } from "node:buffer";
import type { CodexToolAudioItem } from "./codex-audio/tool-details.ts";
import {
	ensureWavPath,
	extractText,
	formatWavSummary,
	joinPosix,
	sanitizeName,
	saveClipAssets,
	stemPath,
	toAudioItem,
} from "./assets.ts";
import { AUDIOGEN_DISCOVERY, parseAudiogenInput } from "./contract.ts";
import {
	callSoundTool,
	type McpToolResult,
	uploadSoundStateFile,
} from "./rpc.ts";
import type { AudiogenHost, AudiogenRunResult } from "./types.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(
	params: Record<string, unknown>,
	key: string,
): string | undefined {
	const value = params[key];
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string" || !value.trim()) {
		throw new Error(`${key} must be a non-empty string.`);
	}
	return value.trim();
}

function requireString(params: Record<string, unknown>, key: string): string {
	const value = optionalString(params, key);
	if (!value) throw new Error(`${key} is required.`);
	return value;
}

function requireSeconds(params: Record<string, unknown>): number {
	const value = params["seconds"];
	if (
		typeof value !== "number" ||
		!Number.isFinite(value) ||
		value < 0.1 ||
		value > 180
	) {
		throw new Error("seconds must be a number between 0.1 and 180.");
	}
	return Math.round(value * 10) / 10;
}

function requireCaption(
	params: Record<string, unknown>,
): Record<string, unknown> {
	const caption = params["caption"];
	if (
		!isRecord(caption) ||
		typeof caption["description"] !== "string" ||
		!caption["description"].trim()
	) {
		throw new Error("caption.description is required.");
	}
	return caption;
}

function pickGenerationArgs(
	params: Record<string, unknown>,
	allowed: readonly string[],
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const key of allowed) {
		if (params[key] !== undefined) out[key] = params[key];
	}
	return out;
}

function validateSpokenTranscript(
	params: Record<string, unknown>,
	seconds: number,
): void {
	const transcript = params["transcript"];
	if (!Array.isArray(transcript) || transcript.length === 0) return;
	if (params["transcript_mode"] === "description") return;
	for (const entry of transcript) {
		if (!isRecord(entry)) continue;
		const hasStart = typeof entry["start"] === "number";
		const hasEnd = typeof entry["end"] === "number";
		if (entry["throughout"] === true || !hasStart || !hasEnd) {
			throw new Error(
				`Spoken transcript entries must set numeric start and end within 0..${seconds} (never throughout: true, which spans the reference clip and corrupts speech).`,
			);
		}
	}
}

function formatVoicesResult(
	result: McpToolResult,
	params: Record<string, unknown>,
): AudiogenRunResult {
	const rawText = extractText(result);
	if (result.isError) {
		throw new Error(rawText || "Failed listing Sound voices.");
	}
	let parsed: unknown = result.structuredContent;
	if (!parsed && rawText) {
		try {
			parsed = JSON.parse(rawText);
		} catch {
			return { text: rawText, paths: [], audioItems: [] };
		}
	}
	if (!isRecord(parsed) || !Array.isArray(parsed["voices"])) {
		return { text: rawText || "No voices found.", paths: [], audioItems: [] };
	}
	const source =
		typeof parsed["source"] === "string" ? parsed["source"] : "personal";
	const allVoices = parsed["voices"].filter(
		(v): v is { voice_id: string; description?: string } =>
			isRecord(v) && typeof v["voice_id"] === "string",
	);
	const query = optionalString(params, "query")?.toLowerCase();
	const filtered = query
		? allVoices.filter(
				(v) =>
					v.voice_id.toLowerCase().includes(query) ||
					(typeof v.description === "string" &&
						v.description.toLowerCase().includes(query)),
			)
		: allVoices;
	const offsetRaw = params["offset"];
	const offset =
		typeof offsetRaw === "number" &&
		Number.isInteger(offsetRaw) &&
		offsetRaw >= 0
			? offsetRaw
			: 0;
	const limitRaw = params["limit"];
	const defaultLimit = source === "voicecaster" ? 20 : 10;
	const limit =
		typeof limitRaw === "number" && Number.isInteger(limitRaw) && limitRaw >= 1
			? Math.min(limitRaw, 50)
			: defaultLimit;
	const page = filtered.slice(offset, offset + limit);
	const lines = [
		`Source: ${source} (${filtered.length} matching of ${allVoices.length}${query ? ` for "${query}"` : ""})`,
	];
	for (const voice of page) {
		const desc = (voice.description ?? "").replace(/\s+/g, " ").trim();
		const clipped = desc.length > 220 ? `${desc.slice(0, 217)}...` : desc;
		lines.push(`- ${voice.voice_id}: ${clipped}`);
	}
	if (offset + page.length < filtered.length) {
		lines.push(
			`Showing ${offset + 1}-${offset + page.length} of ${filtered.length}. Pass offset: ${offset + page.length} or refine query.`,
		);
	}
	if (typeof parsed["next_after"] === "string" && parsed["next_after"]) {
		lines.push(`Next cursor (after): ${parsed["next_after"]}`);
	}
	return { text: lines.join("\n"), paths: [], audioItems: [] };
}

async function handleVoiceLookup(
	params: Record<string, unknown>,
	host: AudiogenHost,
	signal: AbortSignal | undefined,
): Promise<AudiogenRunResult> {
	const voiceId = requireString(params, "voice_id");
	const includePreview = params["include_preview"] === true;
	const outputPath = optionalString(params, "output_path");
	const auth = await host.getAuth();
	const result = await callSoundTool(
		"sound.get_voice",
		{ voice_id: voiceId, include_preview: includePreview },
		{ auth, loginMessage: host.loginMessage, fetch: host.fetch, signal },
	);
	const rawText = extractText(result);
	if (result.isError) {
		throw new Error(rawText || "Failed fetching voice.");
	}
	const lines: string[] = [];
	if (rawText) lines.push(rawText);
	const paths: string[] = [];
	const audioItems: CodexToolAudioItem[] = [];
	const audioBlock = result.content.find(
		(item) => item.type === "audio" && typeof item.data === "string",
	);
	if (audioBlock?.data) {
		const bytes = Uint8Array.from(Buffer.from(audioBlock.data, "base64"));
		const shortId = sanitizeName(voiceId, "voice");
		const target = outputPath
			? ensureWavPath(outputPath)
			: joinPosix(host.defaultOutputDir, `preview_${shortId}.wav`);
		const saved = await host.writeFile(target, bytes, signal);
		paths.push(saved);
		const info = formatWavSummary(bytes);
		lines.push(`Preview WAV: ${saved} (${info.summary})`);
		if (host.attachAudio) {
			const item = toAudioItem(bytes, saved, info.durationSeconds);
			if (item) audioItems.push(item);
		}
	}
	return {
		text: lines.join("\n") || `Voice: ${voiceId}`,
		paths,
		voiceId,
		audioItems,
	};
}

export async function runAudiogen(
	rawInput: unknown,
	host: AudiogenHost,
	signal?: AbortSignal,
): Promise<AudiogenRunResult> {
	const parsed = parseAudiogenInput(rawInput);
	if (parsed.kind === "discover") {
		return { text: AUDIOGEN_DISCOVERY, paths: [], audioItems: [] };
	}
	const { action, params } = parsed;
	if (action === "voice") {
		return handleVoiceLookup(params, host, signal);
	}
	const auth = await host.getAuth();
	const rpcOpts = {
		auth,
		loginMessage: host.loginMessage,
		fetch: host.fetch,
		signal,
	};

	switch (action) {
		case "generate": {
			const caption = requireCaption(params);
			const seconds = requireSeconds(params);
			validateSpokenTranscript(params, seconds);
			const outputPath = optionalString(params, "output_path");
			const args = {
				caption,
				seconds,
				...pickGenerationArgs(params, [
					"sections",
					"transcript",
					"transcript_mode",
					"seed",
					"sampling",
					"caption_only_speech",
					"retry_task_id",
				]),
			};
			const res = await callSoundTool("sound.generate_audio", args, rpcOpts);
			return saveClipAssets(res, host, { outputPath, signal });
		}
		case "extend": {
			const caption = requireCaption(params);
			const seconds = requireSeconds(params);
			validateSpokenTranscript(params, seconds);
			const voiceId = optionalString(params, "voice_id");
			const sourceStatePath = optionalString(params, "source_state_path");
			if (Boolean(voiceId) === Boolean(sourceStatePath)) {
				throw new Error(
					"extend requires exactly one of voice_id or source_state_path.",
				);
			}
			const outputPath = optionalString(params, "output_path");
			let appendToWav = optionalString(params, "append_to_wav");
			const args: Record<string, unknown> = {
				caption,
				seconds,
				...pickGenerationArgs(params, [
					"sections",
					"transcript",
					"transcript_mode",
					"seed",
					"sampling",
					"retry_task_id",
				]),
			};
			if (voiceId) {
				args["voice_id"] = voiceId;
			} else if (sourceStatePath) {
				const datBytes = await host.readFile(sourceStatePath, signal);
				const fileName = sanitizeName(sourceStatePath, "source.dat");
				args["source_state"] = await uploadSoundStateFile(
					fileName,
					datBytes,
					rpcOpts,
				);
				if (!appendToWav && sourceStatePath.toLowerCase().endsWith(".dat")) {
					const siblingWav = `${stemPath(sourceStatePath)}.wav`;
					if (await host.exists(siblingWav, signal)) {
						appendToWav = siblingWav;
					}
				}
			}
			const res = await callSoundTool("sound.extend_audio", args, rpcOpts);
			return saveClipAssets(res, host, {
				outputPath,
				baseWavPath: appendToWav,
				signal,
			});
		}
		case "result": {
			const taskId = requireString(params, "task_id");
			const outputPath = optionalString(params, "output_path");
			const res = await callSoundTool(
				"sound.get_audio_result",
				{ task_id: taskId },
				rpcOpts,
			);
			return saveClipAssets(res, host, { outputPath, signal });
		}
		case "list": {
			const args = pickGenerationArgs(params, ["limit", "after"]);
			const res = await callSoundTool("sound.list_generations", args, rpcOpts);
			const rawText = extractText(res);
			if (res.isError) {
				throw new Error(rawText || "Failed listing generations.");
			}
			const sc = res.structuredContent;
			if (sc && Array.isArray(sc["generations"])) {
				const gens = sc["generations"].filter(isRecord);
				if (gens.length === 0) {
					return { text: "No saved Sound clips.", paths: [], audioItems: [] };
				}
				const lines = gens.map((g) => {
					const id = typeof g["task_id"] === "string" ? g["task_id"] : "?";
					const at =
						typeof g["created_at"] === "string"
							? g["created_at"].slice(0, 16)
							: "";
					const prev =
						typeof g["prompt_preview"] === "string"
							? g["prompt_preview"].replace(/\s+/g, " ").trim()
							: "";
					return `- ${id} (${at}): ${prev}`;
				});
				if (typeof sc["next_cursor"] === "string" && sc["next_cursor"]) {
					lines.push(`Next cursor (after): ${sc["next_cursor"]}`);
				}
				return { text: lines.join("\n"), paths: [], audioItems: [] };
			}
			return {
				text: rawText || "No saved Sound clips.",
				paths: [],
				audioItems: [],
			};
		}
		case "voices": {
			const source = optionalString(params, "source") ?? "personal";
			const args: Record<string, unknown> = { source };
			if (source === "personal") {
				if (params["limit"] !== undefined) args["limit"] = params["limit"];
				if (params["after"] !== undefined) args["after"] = params["after"];
			}
			const res = await callSoundTool("sound.list_voices", args, rpcOpts);
			return formatVoicesResult(res, params);
		}
		case "create_voice": {
			const description = requireString(params, "description");
			const scriptHint = requireString(params, "script_hint");
			const res = await callSoundTool(
				"sound.create_voice",
				{ description, script_hint: scriptHint },
				rpcOpts,
			);
			const rawText = extractText(res);
			if (res.isError) {
				throw new Error(rawText || "Failed creating voice.");
			}
			const voiceId = rawText.match(/\b(voice_[A-Za-z0-9_-]+)\b/)?.[1];
			return {
				text: rawText || "Voice created.",
				paths: [],
				...(voiceId ? { voiceId } : {}),
				audioItems: [],
			};
		}
	}
}
