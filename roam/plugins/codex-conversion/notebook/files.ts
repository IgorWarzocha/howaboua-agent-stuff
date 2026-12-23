import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import {
	MAX_NOTEBOOK_BYTES,
	NOTEBOOK_DATA_FILE,
	NOTEBOOK_FILE,
} from "../shared/notebook-file.ts";

type Env = Pick<
	ExecutionEnv,
	"cwd" | "joinPath" | "readTextFile" | "writeFile" | "createDir"
>;

async function read(env: Env, file: string, ctx: Context) {
	const path = await env.joinPath([env.cwd, file], ctx);
	if (!path.ok) throw new Error(path.error.message);
	const text = await env.readTextFile(path.value, ctx);
	if (text.ok) return text.value;
	if (text.error.code === "not_found") return undefined;
	throw new Error("Could not read " + file + ": " + text.error.message);
}

async function write(env: Env, file: string, text: string, ctx: Context) {
	const path = await env.joinPath([env.cwd, file], ctx);
	const folder = await env.joinPath([env.cwd, ".pi"], ctx);
	if (!path.ok) throw new Error(path.error.message);
	if (!folder.ok) throw new Error(folder.error.message);
	const made = await env.createDir(folder.value, { recursive: true }, ctx);
	if (!made.ok) throw new Error(made.error.message);
	const written = await env.writeFile(path.value, text, ctx);
	if (!written.ok)
		throw new Error("Could not write " + file + ": " + written.error.message);
}

export async function readNotebook(env: Env, ctx: Context): Promise<string> {
	const text = (await read(env, NOTEBOOK_FILE, ctx)) ?? "";
	if (text.length > MAX_NOTEBOOK_BYTES)
		throw new Error(NOTEBOOK_FILE + " is too large. Keep it under 512 KB.");
	return text;
}

export const writeNotebook = (env: Env, text: string, ctx: Context) =>
	write(env, NOTEBOOK_FILE, text, ctx);

/** Each stored value as JSON text, the way the cell store keeps it. */
export type NotebookData = Readonly<Record<string, string>>;

export async function readNotebookData(
	env: Env,
	ctx: Context,
): Promise<NotebookData> {
	const text = await read(env, NOTEBOOK_DATA_FILE, ctx);
	if (!text?.trim()) return {};
	const saved: unknown = JSON.parse(text);
	if (!saved || typeof saved !== "object" || Array.isArray(saved))
		throw new Error(NOTEBOOK_DATA_FILE + " must hold a JSON object");
	return Object.fromEntries(
		Object.entries(saved).map(([key, value]) => [key, JSON.stringify(value)]),
	);
}

/** Writes only what this chat changed, so two chats don’t undo each other. */
export async function saveNotebookData(
	env: Env,
	before: NotebookData,
	after: NotebookData,
	ctx: Context,
) {
	const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])];
	const keys = changed.filter((key) => before[key] !== after[key]);
	if (!keys.length) return;
	const merged: Record<string, string> = {
		...(await readNotebookData(env, ctx)),
	};
	for (const key of keys) {
		const value = after[key];
		if (value === undefined) delete merged[key];
		else merged[key] = value;
	}
	const values = Object.fromEntries(
		Object.entries(merged)
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([key, value]) => [key, JSON.parse(value) as unknown]),
	);
	await write(
		env,
		NOTEBOOK_DATA_FILE,
		JSON.stringify(values, null, 2) + "\n",
		ctx,
	);
}
