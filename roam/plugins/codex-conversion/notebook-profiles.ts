import { createHash } from "node:crypto";
import { type Context, Workspace } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type {
	ToolExecutionApi,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { NotebookShelf, type Operation } from "./notebook-named-contract.ts";

type Caller = Pick<ToolExecutionApi, "env" | "conversationId">;
export type NotebookHost = {
	runtime: WorkerRuntime;
	harness: () => OpenHarness | undefined;
};
export async function notebookProject(
	{ runtime, harness }: NotebookHost,
	api: Caller,
	context: Context,
	worktree: boolean,
) {
	const open = harness();
	const env = api.env;
	if (!open || open.closing || !env)
		throw new Error("Notebook storage requires a conversation environment");
	const location = await open.location(
		conversationKey(api.conversationId),
		context,
	);
	if (
		!location ||
		location.folder !== env.cwd ||
		(await open.env(location, context))?.id !== env.id
	)
		throw new Error("Notebook environment changed");
	let root = env.cwd;
	if (worktree) {
		let stdout = "";
		const result = await env.exec(
			[
				"env",
				"-u",
				"GIT_DIR",
				"-u",
				"GIT_WORK_TREE",
				"-u",
				"GIT_COMMON_DIR",
				"git",
				"-C",
				env.cwd,
				"rev-parse",
				"--show-toplevel",
			],
			{
				cwd: env.cwd,
				timeout: 10,
				onOutput: (chunk, _ctx, info) => {
					if (info.stream === "stdout")
						stdout += chunk.slice(0, Math.max(0, 16385 - stdout.length));
				},
			},
			context,
		);
		if (!result.ok)
			throw new Error(
				"Cannot resolve notebook worktree: " + result.error.message,
			);
		root = stdout.replace(/\r?\n$/, "");
		if (result.value.exitCode !== 0 || !root || stdout.length > 16384)
			throw new Error("Named notebooks require a Git worktree");
	}
	const project = createHash("sha256").update(root).digest("hex");
	const machine = location.machine;
	const session = await runtime.host.get(
		Workspace,
		{ workspace: runtime.session },
		context,
	);
	const workspace = session.info.value.parent;
	session.release();
	if (!workspace) throw new Error("No containing notebook workspace");
	return {
		key: JSON.stringify([
			runtime.session,
			api.conversationId,
			workspace,
			machine,
			project,
		]),
		async request(operation: Operation, ctx: Context) {
			if (open.closing || harness() !== open)
				throw new Error("Notebook environment closed");
			const ref = await runtime.host.get(
				NotebookShelf,
				{ machine, session: runtime.session },
				ctx,
			);
			try {
				return await ref.request({ workspace, project, operation }, ctx);
			} finally {
				ref.release();
			}
		},
	};
}

type Kind = "profile" | "candidate";
export function notebookProfiles(
	runtime: WorkerRuntime,
	harness: NotebookHost["harness"],
) {
	async function request(operation: Operation, api: Caller, ctx: Context) {
		return (
			await notebookProject({ runtime, harness }, api, ctx, false)
		).request(operation, ctx);
	}
	return {
		async read(kind: Kind, name: string, api: Caller, ctx: Context) {
			return (await request({ action: "read", kind, name }, api, ctx)).snapshot;
		},
		async write(
			kind: Kind,
			name: string,
			snapshot: string,
			api: Caller,
			ctx: Context,
		) {
			await request({ action: "write", kind, name, snapshot }, api, ctx);
		},
		async list(kind: Kind, api: Caller, ctx: Context) {
			return (await request({ action: "list", kind }, api, ctx)).names ?? [];
		},
	};
}
