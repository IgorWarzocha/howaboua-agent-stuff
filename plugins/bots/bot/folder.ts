// When the bot's folder changed without Roam, so work done elsewhere counts too. The server asks, never the agent.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { HarnessTool } from "@earendil-works/pi-roam/v1/worker/harness";

type Env = NonNullable<
	Parameters<NonNullable<HarnessTool["execute"]>>[1]["env"]
>;

const TIMEOUT_S = 20;
/** Folders in the folder that are looked into. */
const FOLDERS = 40;

/** `times`: when something changed, in ms. `known`: how far back they say anything. */
export async function folderUse(env: Env, context: Context) {
	const { times, older } =
		(await gitTimes(env, context)) ?? (await fileTimes(env, context));
	const known = [...times, ...older].reduce(
		(first, at) => Math.min(first, at),
		Date.now(),
	);
	return { times: times.map(Math.round), known: Math.round(known) };
}

/**
 * Git keeps when a checkout changed: commits, pulls, switched branches. A worktree has its own list, so what a bot does
 * in one of its own isn't in here.
 */
async function gitTimes(env: Env, context: Context) {
	let out = "";
	const ran = await env.exec(
		["git", "log", "-g", "--date=unix", "--format=%gd %ct", "HEAD"],
		{
			timeout: TIMEOUT_S,
			onOutput: (text) => {
				out += text;
			},
		},
		context,
	);
	if (!ran.ok || ran.value.exitCode !== 0) return;
	const found = [...out.matchAll(/@\{(\d+)\} (\d+)/g)];
	return {
		times: found.map(([, at]) => Number(at) * 1000),
		older: found.map(([, , commit]) => Number(commit) * 1000),
	};
}

/** Any other folder only has the dates of what is in it, looked at one level deep. */
async function fileTimes(env: Env, context: Context) {
	const list = async (path: string) => {
		const found = await env.listDir(path, context);
		return found.ok
			? found.value.filter(({ name }) => !name.startsWith("."))
			: [];
	};
	const here = await list(env.cwd);
	const inside = await Promise.all(
		here
			.filter(({ kind }) => kind === "directory")
			.slice(0, FOLDERS)
			.map(({ path }) => list(path)),
	);
	return {
		times: [...here, ...inside.flat()].map(({ mtimeMs }) => mtimeMs),
		older: [],
	};
}
