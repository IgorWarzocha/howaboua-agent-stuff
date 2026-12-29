import { createHash } from "node:crypto";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { MAX_PROMPT_AUDIO_INPUT_BYTES } from "./shared/roam-recordings/recordings.ts";
import type { AudiogenAuth, AudiogenHost } from "./shared/types.ts";

const MAX_CACHED_CLIPS = 8;
const MAX_CACHED_BYTES = MAX_PROMPT_AUDIO_INPUT_BYTES;

/** Bounded in-memory LRU cache exposing `@`-mentioned AudioKind WAV bytes via `Recordings`. */
export function audioRecordingCache() {
	const entries = new Map<string, Buffer>();
	let totalBytes = 0;

	function evictOldest() {
		const oldest = entries.entries().next();
		if (oldest.done) return false;
		const [key, buf] = oldest.value;
		entries.delete(key);
		totalBytes -= buf.byteLength;
		return true;
	}

	return {
		put(wav: Buffer): string {
			const id = createHash("sha256").update(wav).digest("hex").slice(0, 32);
			const existing = entries.get(id);
			if (existing) {
				entries.delete(id);
				entries.set(id, existing);
				return id;
			}
			if (wav.byteLength > MAX_CACHED_BYTES) return id;
			while (
				entries.size >= MAX_CACHED_CLIPS ||
				totalBytes + wav.byteLength > MAX_CACHED_BYTES
			) {
				if (!evictOldest()) break;
			}
			entries.set(id, wav);
			totalBytes += wav.byteLength;
			return id;
		},
		read(id: string): Buffer | undefined {
			const hit = entries.get(id);
			if (!hit) return undefined;
			entries.delete(id);
			entries.set(id, hit);
			return hit;
		},
	};
}

function unwrap<T, E>(
	result: { ok: true; value: T } | { ok: false; error: E },
): T {
	if (!result.ok) throw result.error;
	return result.value;
}

export const VIRTUAL_AUDIO_DIR = "/virtual-audiogen";

export type CapturedAudio = {
	readonly wav?: { readonly path: string; readonly bytes: Uint8Array };
	readonly dat?: { readonly path: string; readonly bytes: Uint8Array };
};

/**
 * Virtual in-memory `AudiogenHost` so `runAudiogen` works in machine-less sessions
 * without touching disk. Falls back to `env` only when reading explicit local paths.
 */
export function createVirtualAudioHost(options: {
	readonly loginMessage: string;
	readonly attachAudio: boolean;
	readonly getAuth: () => Promise<AudiogenAuth>;
	readonly env: ExecutionEnv | undefined;
	readonly context: Context;
	readonly seed?: Readonly<Record<string, Uint8Array>>;
}) {
	const files = new Map<string, Uint8Array>(Object.entries(options.seed ?? {}));
	const writtenWavs: { path: string; bytes: Uint8Array }[] = [];
	let writtenDat: { path: string; bytes: Uint8Array } | undefined;

	const host: AudiogenHost = {
		defaultOutputDir: VIRTUAL_AUDIO_DIR,
		loginMessage: options.loginMessage,
		attachAudio: options.attachAudio,
		getAuth: options.getAuth,
		async exists(path) {
			if (files.has(path)) return true;
			if (!options.env) return false;
			return unwrap(await options.env.exists(path, options.context));
		},
		async readFile(path) {
			const mem = files.get(path);
			if (mem) return mem;
			if (!options.env) {
				throw new Error(
					`Local file "${path}" requires an execution environment. Pass source_audio_id to extend a session Audio Thing instead.`,
				);
			}
			const abs = unwrap(await options.env.absolutePath(path, options.context));
			const canon = unwrap(
				await options.env.canonicalPath(abs, options.context),
			);
			const info = unwrap(await options.env.fileInfo(canon, options.context));
			if (info.kind !== "file") throw new Error(`Not a file: ${path}`);
			return unwrap(await options.env.readBinaryFile(canon, options.context));
		},
		async writeFile(path, data) {
			files.set(path, data);
			const lower = path.toLowerCase();
			if (lower.endsWith(".wav")) writtenWavs.push({ path, bytes: data });
			else if (lower.endsWith(".dat")) writtenDat = { path, bytes: data };
			return path;
		},
	};

	function captured(): CapturedAudio {
		// On extend, saveClipAssets writes the extension WAV first and stitched `_full.wav` second.
		const primaryWav =
			writtenWavs.findLast((item) =>
				item.path.toLowerCase().endsWith("_full.wav"),
			) ?? writtenWavs.at(-1);
		return {
			...(primaryWav ? { wav: primaryWav } : {}),
			...(writtenDat ? { dat: writtenDat } : {}),
		};
	}

	return { host, captured };
}
