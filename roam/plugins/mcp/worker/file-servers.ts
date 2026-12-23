// The servers of mcp.json files where this session's conversations work. Pi's server keeps their connections: it is
// told which there are, and what is held here are its objects.
import { createHash } from "node:crypto";
import {
	BACKGROUND_CONTEXT,
	type Context,
	forbidden,
	type NativeWatchable,
	type Reference,
	reportError,
	sleep,
	type SessionId,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	conversationKey,
	type ConversationKey,
	type Location,
} from "@earendil-works/pi-roam/v1/harness";
import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { McpFilesId, McpFilesSwitches } from "../files-kind.ts";
import type { LiveContext } from "../plugin.ts";
import { McpFileServer, type McpSessionFiles } from "../session-files.ts";
import type { PlaceServer, Program } from "./place-config.ts";
import { PlaceFiles } from "./place-files.ts";
import { namePart, type Unnamed } from "./servers.ts";

/** How long the first request waits for servers to connect. Slower ones give their tools to a later one. */
const READY_MS = 1_000;
const ENDING_MS = 2_000;

/** What a call's context carries, for longer than the call. */
const lasting = (context: Context): Context => ({
	abortSignal: undefined,
	telemetry: BACKGROUND_CONTEXT.telemetry,
	value: (key) => context.value(key),
});

export interface FilesInUse {
	readonly thing: McpFilesId;
	readonly switches: McpFilesSwitches;
}

interface Running {
	readonly location: Location;
	server: PlaceServer;
	readonly ref: Reference<typeof McpFileServer>;
	readonly stop: () => void;
}

const keyOf = ({ folder, machine }: Location) => `${machine}\n${folder}`;

export class FileServers {
	#inUse: FilesInUse | undefined;
	#harness: OpenHarness | undefined;
	#session:
		| { id: SessionId; files: Reference<typeof McpSessionFiles> }
		| undefined;
	#ctx: LiveContext | undefined;
	readonly #places = new Map<string, PlaceFiles>();
	readonly #programs = new Map<
		string,
		{ location: Location; program: Program }
	>();
	#running = new Map<string, Running>();
	readonly #listeners = new Set<() => void>();
	/** One pass at a time, and one more after it when something changed meanwhile. */
	#pass: Promise<void> | undefined;
	#again = false;
	#reread = false;
	readonly #first = Promise.withResolvers<void>();
	#harnessContext: Context | undefined;

	attach(
		id: SessionId,
		files: Reference<typeof McpSessionFiles>,
		ctx: LiveContext,
	): void {
		this.#session = { id, files };
		this.#ctx = ctx;
		this.refresh();
	}
	/** The mcp.json that applies, undefined for none. */
	use(inUse: FilesInUse | undefined): void {
		if (JSON.stringify(inUse) === JSON.stringify(this.#inUse)) return;
		this.#inUse = inUse;
		this.refresh();
	}
	open(harness: OpenHarness | undefined): void {
		this.#harness = harness;
	}
	get harness(): OpenHarness | undefined {
		return this.#harness;
	}

	/** Follows where the conversations work. */
	at(locations: Readonly<Record<ConversationKey, Location>>): void {
		const wanted = new Map(
			Object.values(locations).map((location) => [keyOf(location), location]),
		);
		for (const [key, place] of this.#places)
			if (!wanted.has(key)) {
				this.#places.delete(key);
				void place.close();
			}
		const ctx = this.#ctx;
		if (ctx)
			for (const [key, location] of wanted)
				if (!this.#places.has(key))
					this.#places.set(
						key,
						new PlaceFiles(location, ctx, {
							changed: () => this.refresh(),
							inHarness: (context) => this.inHarness(context),
						}),
					);
		this.refresh();
	}

	/** Reads the files again and takes over what they say. */
	refresh(): void {
		this.#reread = true;
		this.resync();
	}
	/** Tells Pi's server again. */
	resync(): void {
		if (this.#pass) {
			this.#again = true;
			return;
		}
		const ctx = this.#ctx;
		if (!ctx) return;
		this.#pass = this.#sync(ctx)
			.catch((error: unknown) => {
				if (!ctx.abortSignal?.aborted)
					reportError("mcp: taking over mcp.json failed", error, ctx);
			})
			.finally(() => {
				this.#pass = undefined;
				if (!this.#again) return;
				this.#again = false;
				this.resync();
			});
	}

	async #sync(ctx: LiveContext): Promise<void> {
		const harness = this.#harness;
		const session = this.#session;
		const inUse = this.#inUse;
		if (!harness || !session) return;
		if (!inUse) {
			// Also what a session that is ending looks like, whose servers stay saved.
			await sleep(ENDING_MS, ctx);
			if (this.#inUse) {
				this.#again = true;
				return;
			}
		}
		if (this.#reread && inUse) {
			this.#reread = false;
			await Promise.all(
				[...this.#places.values()].map((place) =>
					place.look(harness, inUse.switches),
				),
			);
		}
		const places = inUse ? [...this.#places.values()] : [];
		const placed = await session.files.sync(
			{
				files: inUse?.thing ?? null,
				places: places.map(({ found, location, read }) => ({
					...location,
					known: found,
					files: read.files,
					servers: read.servers.map(
						({ headers, name, program, timeoutMs, url }) => ({
							headers,
							name,
							url,
							timeoutMs,
							version: program
								? createHash("sha256")
										.update(JSON.stringify(program))
										.digest("hex")
								: "",
						}),
					),
				})),
			},
			ctx,
		);
		const wanted = new Map<
			string,
			{ location: Location; server: PlaceServer }
		>();
		for (const [at, { location, read }] of places.entries())
			for (const { link, name } of placed[at] ?? []) {
				const server = read.servers.find((one) => one.name === name);
				if (link && server) wanted.set(link, { location, server });
			}
		for (const [link, running] of this.#running)
			if (!wanted.has(link)) {
				this.#running.delete(link);
				this.#programs.delete(link);
				running.stop();
			}
		for (const [link, { location, server }] of wanted) {
			// Known before the connection asks for it.
			if (server.program)
				this.#programs.set(link, { location, program: server.program });
			const running = this.#running.get(link);
			if (running) {
				running.server = server;
				continue;
			}
			const ref = await ctx.get(McpFileServer, { session: session.id, link });
			this.#running.set(link, {
				location,
				server,
				ref,
				stop: () => ref.release(),
			});
		}
		this.#first.resolve();
		for (const listener of [...this.#listeners]) listener();
	}

	onChange(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	programOf(link: string) {
		return this.#programs.get(link);
	}

	/** One for each name. The place of a conversation decides which it gets. */
	servers(): Unnamed[] {
		const named = new Map<string, [string, Running]>();
		for (const [link, running] of this.#running) {
			const plain = namePart(running.server.name);
			if (!named.has(plain)) named.set(plain, [link, running]);
		}
		return [...named.values()].map(([link, running]) =>
			this.#server(link, running),
		);
	}

	#server(link: string, { ref, server }: Running): Unnamed {
		const session = this.#session;
		if (!session) throw new Error("mcp: the session isn't ready yet");
		return {
			ref: { session: session.id, link },
			name: server.name,
			use: ref,
			follow: [],
			live: () => {
				if (this.#running.get(link)?.ref === ref) return Promise.resolve(ref);
				throw forbidden(`mcp: mcp.json no longer has ${server.name}`);
			},
			here: (conversation, context) =>
				this.#here(server.name, conversation, context),
		};
	}

	async #here(
		name: string,
		conversation: ConversationId,
		context: Context,
	): Promise<Unnamed> {
		const location = await this.#harness?.location(
			conversationKey(conversation),
			context,
		);
		const at = location && keyOf(location);
		for (const [link, running] of this.#running)
			if (
				keyOf(running.location) === at &&
				namePart(running.server.name) === namePart(name)
			)
				return this.#server(link, running);
		throw forbidden(
			`mcp: the mcp.json files where you work${location ? ` (${location.folder})` : ""} have no ${name}`,
		);
	}

	/**
	 * `context` as the harness calls with it: machines reached over SSH answer nothing else. Until the harness first
	 * asked for this session's tools there is none.
	 */
	inHarness(context: Context): Context {
		const { abortSignal } = context;
		if (!this.#harnessContext) return context;
		return abortSignal
			? withAbortSignal(abortSignal, this.#harnessContext)
			: this.#harnessContext;
	}

	/** Resolves once the files are read and their servers connected, failed, or had their moment. */
	async ready(context: Context): Promise<void> {
		if (!this.#harnessContext) {
			this.#harnessContext = lasting(context);
			if ([...this.#places.values()].some(({ found }) => !found))
				this.refresh();
		}
		const signal = AbortSignal.timeout(READY_MS);
		const bounded = withAbortSignal(
			context.abortSignal
				? AbortSignal.any([context.abortSignal, signal])
				: signal,
			context,
		);
		const late = new Promise<void>((resolve) => {
			signal.addEventListener("abort", () => resolve(), { once: true });
		});
		await Promise.race([this.#first.promise, late]);
		await Promise.all(
			[...this.#running.values()].map(({ ref }) =>
				until(
					ref.status as NativeWatchable<{ kind: string }>,
					({ kind }) => kind !== "connecting",
					bounded,
				).catch(() => undefined),
			),
		);
		context.abortSignal?.throwIfAborted();
	}

	async close(): Promise<void> {
		this.#ctx = undefined;
		this.#harness = undefined;
		await Promise.all([...this.#places.values()].map((place) => place.close()));
		this.#places.clear();
		for (const { stop } of this.#running.values()) stop();
		this.#running = new Map();
	}
}
