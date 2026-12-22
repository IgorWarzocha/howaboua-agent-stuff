import { randomUUID } from "node:crypto";
import {
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
	type Context,
	type FacetSelf,
	plugin,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type ExpandAt,
	mentionExpander,
} from "@earendil-works/pi-roam/v1/worker/mentions";
import { RecordingMention } from "./recording-mention.ts";
import {
	clipDurationSeconds,
	MAX_NATIVE_AUDIO_PCM_BYTES,
	nativeAudioWav,
} from "./shared/clips/wav.ts";
import { isNativeAudioId, nativeAudioToken } from "./shared/clips/token.ts";
import type { Recording } from "./dictation.ts";
import type { RecordingSubject } from "./recording-mention.ts";

type Source = (id: string) => Buffer | undefined;

/** Shared token only. Howaboua Codex turns the marker in a message into audio. */
export const Recordings = plugin("howaboua.openai-responses").registry<
	Source,
	readonly Source[]
>("recordings", { version: 1 });
const CODEX_KIND = "howaboua.openai-responses.provider";

/** Whether the model gets recordings as sound. */
export function hearsRecordings(kind: string | undefined, model: string) {
	return (
		kind === CODEX_KIND &&
		model.split("/").at(-1)?.toLowerCase() === "gpt-6.3-astra"
	);
}

const DAY_MS = 86_400_000;

/** This session's recordings, in its worker's private folder. */
export function recordingStore(folder: () => string, days: () => number) {
	const dir = () => join(folder(), "live-voice-recordings");
	const path = (id: string) => join(dir(), id + ".wav");
	const expired = (file: string) =>
		Date.now() - statSync(file).mtimeMs > days() * DAY_MS;
	function read(id: string) {
		if (!isNativeAudioId(id)) return undefined;
		try {
			return expired(path(id)) ? undefined : readFileSync(path(id));
		} catch {
			return undefined;
		}
	}
	return {
		read,
		has(id: string) {
			if (!isNativeAudioId(id)) return false;
			try {
				return !expired(path(id));
			} catch {
				return false;
			}
		},
		save(pcm: Buffer) {
			mkdirSync(dir(), { recursive: true, mode: 0o700 });
			for (const name of readdirSync(dir())) {
				const file = join(dir(), name);
				if (expired(file)) rmSync(file, { force: true });
			}
			const id = randomUUID().replaceAll("-", "");
			const wav = nativeAudioWav(pcm);
			writeFileSync(path(id), wav, { mode: 0o600 });
			return { id, seconds: clipDurationSeconds(wav.length) };
		},
	};
}

const UNAVAILABLE = "This recording expired or belongs to another session.";
const DEAF = "Only GPT-6.3 Astra through Howaboua Codex can hear recordings.";

/** Gives a sent recording's marker to the model that can hear it. */
export function recordingExpander(
	self: FacetSelf,
	store: ReturnType<typeof recordingStore>,
	hears: (conversation: ConversationKey, ctx: Context) => Promise<boolean>,
) {
	async function problem(id: string, at: ExpandAt, ctx: Context) {
		if (!store.has(id)) return UNAVAILABLE;
		return (await hears(at.conversation, ctx)) ? undefined : DEAF;
	}
	mentionExpander(self, RecordingMention, {
		ids: ({ id }) => [["recording", id]],
		available: async ({ id }, at, ctx) => ({
			kind: (await problem(id, at, ctx)) ? "unavailable" : "readable",
		}),
		async expand({ id, seconds }, at, _budget, ctx) {
			const reason = await problem(id, at, ctx);
			if (reason) return { kind: "unavailable", reason };
			return {
				kind: "expanded",
				attributes: [["seconds", String(seconds)]],
				content: [{ type: "text", text: nativeAudioToken(id) }],
			};
		},
	});
}

/** Keeps the microphone audio as it is, without transcribing it. */
export function record(
	save: (pcm: Buffer) => RecordingSubject,
	fail: (error: Error) => void,
): Recording<{ text: string; recording?: RecordingSubject }> {
	let chunks: Buffer[] = [];
	let bytes = 0;
	return {
		ready: Promise.resolve(),
		audio(pcm) {
			bytes += pcm.length;
			if (bytes > MAX_NATIVE_AUDIO_PCM_BYTES) {
				chunks = [];
				fail(new Error("Recordings can last up to 18 minutes."));
				return;
			}
			chunks.push(pcm);
		},
		finish: async () => ({
			text: "",
			...(bytes ? { recording: save(Buffer.concat(chunks)) } : {}),
		}),
		async close() {
			chunks = [];
		},
	};
}
