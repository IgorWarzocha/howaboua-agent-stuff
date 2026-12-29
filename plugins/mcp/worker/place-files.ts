// Reads the mcp.json files where a conversation works, and again when they change.
import {
	BACKGROUND_CONTEXT,
	type Context,
	reportError,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { McpFilesSwitches } from "../files-kind.ts";
import type { Place } from "../session-files.ts";
import {
	EMPTY,
	type FileContents,
	placeServers,
	type PlaceServer,
	readFile,
} from "./place-config.ts";

const MACHINE_FILE = "~/.config/pi/mcp.json";
const PROJECT_FILE = [".pi", "mcp.json"];
const MAX_BYTES = 256 * 1024;
const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 30_000;

type Found = Place["files"][number];

export interface PlaceRead {
	readonly files: Found[];
	readonly servers: readonly PlaceServer[];
}
const NOTHING: PlaceRead = { files: [], servers: [] };

interface PlaceHost {
	/** The files have to be read again. */
	readonly changed: () => void;
	readonly inHarness: (context: Context) => Context;
}

export class PlaceFiles {
	readonly location: Location;
	read: PlaceRead = NOTHING;
	readonly #host: PlaceHost;
	/** Whether the machine was there at the last look. */
	found = false;
	readonly #scope: ReturnType<typeof withCancel>;
	#work: Promise<void> = Promise.resolve();
	#watched: { env: string; stop: () => Promise<unknown> } | undefined;
	/** Waits for a machine that isn't there: nothing says when it is. */
	#retry: ReturnType<typeof setTimeout> | undefined;
	#pause = FIRST_RETRY_MS;

	constructor(location: Location, own: Context, host: PlaceHost) {
		this.location = location;
		this.#scope = withCancel(own);
		this.#host = host;
	}

	/** Reads again. Resolves once that is done. */
	look(harness: OpenHarness, switches: McpFilesSwitches): Promise<void> {
		const { context } = this.#scope;
		this.#work = this.#work
			.then(() => this.#look(harness, switches, context))
			.catch((error: unknown) => {
				if (context.abortSignal?.aborted) return;
				reportError("mcp: reading mcp.json failed", error, context);
				this.#later();
			});
		return this.#work;
	}

	async close(): Promise<void> {
		this.#scope.cancel();
		clearTimeout(this.#retry);
		await this.#work;
		await this.#watched?.stop();
	}

	#later(): void {
		clearTimeout(this.#retry);
		this.#retry = setTimeout(this.#host.changed, this.#pause);
		this.#pause = Math.min(MAX_RETRY_MS, this.#pause * 2);
	}

	async #look(
		harness: OpenHarness,
		switches: McpFilesSwitches,
		context: Context,
	): Promise<void> {
		context.abortSignal?.throwIfAborted();
		clearTimeout(this.#retry);
		const env = await harness.env(this.location, this.#host.inHarness(context));
		this.found = env !== undefined;
		if (!env) {
			this.read = NOTHING;
			this.#later();
			return;
		}
		this.#pause = FIRST_RETRY_MS;
		const machinePath = await env.absolutePath(MACHINE_FILE, context);
		const projectPath = await env.joinPath(
			[this.location.folder, ...PROJECT_FILE],
			context,
		);
		// Watched before they are read, so no change falls between the two.
		if (this.#watched?.env !== env.id) {
			await this.#watched?.stop();
			this.#watched = undefined;
			const watching = await env.watch(
				[machinePath, projectPath].flatMap((path) =>
					path.ok ? [{ path: path.value }] : [],
				),
				(change) => {
					if (change.kind === "failed") this.#watched = undefined;
					this.#host.changed();
				},
				context,
			);
			if (watching.ok)
				this.#watched = {
					env: env.id,
					stop: () => watching.value.stop(BACKGROUND_CONTEXT),
				};
		}
		const files: Found[] = [];
		const from = async (
			source: Found["source"],
			path: string | undefined,
			on: boolean,
			machine?: readonly PlaceServer[],
		): Promise<FileContents> => {
			const text =
				path === undefined ? undefined : await read(env, path, on, context);
			if (path === undefined || text === undefined) return EMPTY;
			const contents =
				typeof text === "string"
					? readFile(text, machine)
					: { ...EMPTY, problems: text.problems };
			files.push({
				source,
				path,
				off: !on,
				problems: contents.problems.map((problem) => ({ ...problem })),
			});
			return contents;
		};
		const machine = await from(
			"machine",
			machinePath.ok ? machinePath.value : undefined,
			switches.machineFile,
		);
		const project = await from(
			"project",
			projectPath.ok ? projectPath.value : undefined,
			switches.projectFile,
			machine.servers,
		);
		this.read = { files, servers: placeServers(machine, project) };
	}
}

/** A file's text; undefined when it isn't there. One that is switched off is only looked for. */
async function read(
	env: ExecutionEnv,
	path: string,
	on: boolean,
	context: Context,
): Promise<
	string | { problems: { server: null; reason: string }[] } | undefined
> {
	const failed = (reason: string) => ({ problems: [{ server: null, reason }] });
	const info = await env.fileInfo(path, context);
	if (!info.ok)
		return info.error.code === "not_found" || !on
			? undefined
			: failed(info.error.message);
	if (info.value.kind === "directory")
		return on ? failed("a folder, not a file") : undefined;
	if (!on) return { problems: [] };
	if (info.value.size > MAX_BYTES) return failed("larger than 256 KiB");
	const text = await env.readTextFile(path, context);
	return text.ok ? text.value : failed(text.error.message);
}
