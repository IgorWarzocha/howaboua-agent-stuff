import { randomBytes } from "node:crypto";
import { constants, lstatSync, readFileSync, renameSync } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { DEFAULT_NATIVE_AUDIO_SECTION } from "../config/defaults.ts";
import {
	isNativeAudioId,
	nativeAudioToken,
} from "../voice-core/clips/token.ts";
import {
	MAX_NATIVE_AUDIO_WAV_BYTES,
	WAV_HEADER_BYTES,
} from "../voice-core/clips/wav.ts";

const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW;

function directory() {
	return join(getAgentDir(), "native-audio");
}

function existingDirectory() {
	const dir = directory();
	const stat = lstatSync(dir, { throwIfNoEntry: false });
	if (!stat) return undefined;
	if (!stat.isDirectory()) throw new Error("Invalid audio clip directory.");
	return dir;
}

function cutoff(retentionDays: number) {
	if (!Number.isSafeInteger(retentionDays) || retentionDays < 1)
		throw new Error("Invalid audio retention period.");
	return Date.now() - retentionDays * 86_400_000;
}

function checkedClip(id: string, retentionDays: number) {
	if (!isNativeAudioId(id)) return undefined;
	const dir = existingDirectory();
	if (!dir) return undefined;
	const saved = join(dir, `${id}.wav`);
	const submitted = lstatSync(saved, { throwIfNoEntry: false });
	const path = submitted ? saved : join(dir, `${id}.draft.wav`);
	const stat = submitted ?? lstatSync(path, { throwIfNoEntry: false });
	if (
		!stat?.isFile() ||
		stat.nlink !== 1 ||
		stat.size <= WAV_HEADER_BYTES ||
		stat.size > MAX_NATIVE_AUDIO_WAV_BYTES
	)
		return undefined;
	if (stat.mtimeMs <= cutoff(submitted ? retentionDays : 1)) return undefined;
	return { path, bytes: stat.size, submitted: Boolean(submitted) };
}

export function nativeAudioSize(id: string, retentionDays: number) {
	try {
		return checkedClip(id, retentionDays)?.bytes;
	} catch {
		return undefined;
	}
}

export async function saveNativeAudio(wav: Uint8Array) {
	if (wav.length <= WAV_HEADER_BYTES || wav.length > MAX_NATIVE_AUDIO_WAV_BYTES)
		throw new Error("Expected a non-empty WAV clip up to 50 MiB.");
	const id = randomBytes(16).toString("hex");
	const dir = directory();
	await mkdir(dir, { recursive: true, mode: 0o700 });
	if (!existingDirectory())
		throw new Error("Audio clip directory unavailable.");
	const path = join(dir, `${id}.draft.wav`);
	const file = await open(path, "wx", 0o600);
	try {
		try {
			await file.writeFile(wav);
		} finally {
			await file.close();
		}
	} catch (error) {
		await rm(path, { force: true });
		throw error;
	}
	return { id, token: nativeAudioToken(id) };
}

export async function readNativeAudio(
	id: string,
	retentionDays = DEFAULT_NATIVE_AUDIO_SECTION.retentionDays,
): Promise<Buffer> {
	const clip = checkedClip(id, retentionDays);
	if (!clip) throw new Error("Audio clip unavailable or expired.");
	return readFile(clip.path, { flag: readFlags });
}

// The provider resolves replay synchronously via the Pi event bus.
export function readNativeAudioSync(
	id: string,
	retentionDays = DEFAULT_NATIVE_AUDIO_SECTION.retentionDays,
): Buffer | undefined {
	try {
		const clip = checkedClip(id, retentionDays);
		return clip ? readFileSync(clip.path, { flag: readFlags }) : undefined;
	} catch {
		return undefined;
	}
}

// A recalled message can put a submitted clip back into the editor. Removing
// that copy must never delete audio still referenced by the session.
export function retainNativeAudio(id: string): void {
	const clip = checkedClip(id, 1);
	if (clip && !clip.submitted)
		renameSync(clip.path, join(directory(), `${id}.wav`));
}

export async function removeNativeAudio(id: string): Promise<void> {
	if (!isNativeAudioId(id)) throw new Error("Invalid audio clip ID.");
	const dir = existingDirectory();
	if (dir) await rm(join(dir, `${id}.draft.wav`), { force: true });
}

export async function cleanupNativeAudio(retentionDays: number): Promise<void> {
	const before = cutoff(retentionDays);
	const abandoned = cutoff(1);
	const dir = existingDirectory();
	if (!dir) return;
	for (const name of await readdir(dir)) {
		if (!/^[0-9a-f]{32}(?:\.draft)?\.wav$/.test(name)) continue;
		const expiresBefore = name.endsWith(".draft.wav") ? abandoned : before;
		const path = join(dir, name);
		try {
			const stat = await lstat(path);
			if (stat.isFile() && stat.mtimeMs <= expiresBefore)
				await rm(path, { force: true });
		} catch (error) {
			if (
				!(error instanceof Error && "code" in error && error.code === "ENOENT")
			)
				throw error;
		}
	}
}
