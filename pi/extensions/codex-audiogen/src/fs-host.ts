import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { getAudiogenAuth, PI_AUDIOGEN_LOGIN_MESSAGE } from "./auth.ts";
import { isAstraAudioModel } from "./shared/codex-audio/inline-audio.ts";
import type { AudiogenHost } from "./shared/types.ts";

const AUDIO_DIRECTORY = ".pi/openai-codex-audio";

async function pathExists(path: string): Promise<boolean> {
	try {
		await stat(path);
		return true;
	} catch (error) {
		if (
			error &&
			typeof error === "object" &&
			"code" in error &&
			error.code === "ENOENT"
		) {
			return false;
		}
		throw error;
	}
}

async function workspaceRoot(cwd: string): Promise<string> {
	let current = resolve(cwd);
	while (true) {
		if (await pathExists(join(current, ".git"))) return current;
		const parent = resolve(current, "..");
		if (parent === current) return resolve(cwd);
		current = parent;
	}
}

function resolveTarget(root: string, cwd: string, path: string): string {
	if (isAbsolute(path)) return path;
	if (path === AUDIO_DIRECTORY || path.startsWith(`${AUDIO_DIRECTORY}/`)) {
		return resolve(root, path);
	}
	return resolve(cwd, path);
}

export async function createPiAudiogenHost(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
): Promise<AudiogenHost> {
	const root = await workspaceRoot(ctx.cwd);
	return {
		defaultOutputDir: AUDIO_DIRECTORY,
		loginMessage: PI_AUDIOGEN_LOGIN_MESSAGE,
		attachAudio: isAstraAudioModel(ctx.model?.id),
		getAuth: () => getAudiogenAuth(pi, ctx),
		async exists(path) {
			return pathExists(resolveTarget(root, ctx.cwd, path));
		},
		async readFile(path, signal) {
			const full = resolveTarget(root, ctx.cwd, path);
			const info = await stat(full);
			if (!info.isFile()) throw new Error(`Not a file: ${path}`);
			return new Uint8Array(await readFile(full, { signal }));
		},
		async writeFile(path, data, signal) {
			const full = resolveTarget(root, ctx.cwd, path);
			await mkdir(dirname(full), { recursive: true });
			await writeFile(full, data, { signal });
			const rel = relative(ctx.cwd, full);
			return rel && !rel.startsWith("..") ? rel : full;
		},
	};
}
