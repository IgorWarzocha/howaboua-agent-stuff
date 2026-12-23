// The servers an agent has, under the names it knows them by.
import { createHash } from "node:crypto";
import {
	type Context,
	forbidden,
	type NativeWatchable,
	type SessionId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";
import {
	getThingWith,
	type HeldThing,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type agentMethods,
	type agentState,
	type McpServerId,
	McpServerKind,
} from "../contract.ts";
import { McpFileServer } from "../session-files.ts";

export type Held = HeldThing<typeof McpServerKind>;
const useOf = (held: Held) => withTicks(held.ref, "use");
export type Use = Pick<
	NonNullable<ReturnType<typeof useOf>>,
	keyof typeof agentState | keyof typeof agentMethods
>;

/** How to find a server again, also after a restart: one somebody made, or one of an mcp.json file. */
export type ServerRef =
	| { readonly thing: McpServerId }
	| { readonly session: SessionId; readonly link: string };

export const refKey = (ref: ServerRef): string =>
	"thing" in ref ? ref.thing : ref.link;

export interface HeldServer {
	readonly ref: ServerRef;
	readonly name: string;
	/** The server's part of its tools' names, unique among those held. */
	readonly part: string;
	readonly use: Use;
	/** What its names and tools depend on. */
	readonly follow: readonly NativeWatchable<unknown>[];
	/** The server to call now. Throws once the agent no longer has it. */
	readonly live: (context: Context) => Promise<Use>;
	/** The one of this name where a conversation works. */
	readonly here: (
		conversation: ConversationId,
		context: Context,
	) => Promise<HeldServer>;
}

/** A server of an mcp.json file, before it has its name. */
export type Unnamed = Omit<HeldServer, "part" | "here"> & {
	readonly here: (
		conversation: ConversationId,
		context: Context,
	) => Promise<Unnamed>;
};

const MAX_PART = 30;

export function namePart(name: string): string {
	const part = name
		.replace(/[^A-Za-z0-9]+/g, "_")
		.replace(/^_|_$/g, "")
		.slice(0, MAX_PART)
		.replace(/_$/, "");
	return part === "" ? "server" : part;
}

function hashed(plain: string, id: string, taken: Set<string>): string {
	const hash = createHash("sha256").update(id).digest("hex");
	let length = 6;
	while (taken.has(`${plain}_${hash.slice(0, length)}`)) length += 2;
	const part = `${plain}_${hash.slice(0, length)}`;
	taken.add(part);
	return part;
}

/**
 * Of servers whose names give the same part the nearest somebody made keeps it, before any of a file. The others get a
 * hash that stays theirs.
 */
export function serversOf(
	things: readonly Held[],
	files: readonly Unnamed[],
): HeldServer[] {
	const using = things.flatMap((held) => {
		const use = held.granted.has("use") ? useOf(held) : undefined;
		return use
			? [{ held, use, plain: namePart(use.alias.value || held.ref.name.value) }]
			: [];
	});
	const nearest = new Map(using.map(({ held, plain }) => [plain, held.thing]));
	const taken = new Set(nearest.keys());
	const made = using.map(({ held, plain, use }): HeldServer => {
		const server: HeldServer = {
			ref: { thing: held.thing },
			name: held.ref.name.value,
			part:
				nearest.get(plain) === held.thing
					? plain
					: hashed(plain, held.thing, taken),
			use,
			follow: [held.ref.name, use.alias],
			live: async (context) => {
				if (held.ref.state.value.kind === "loading")
					await until(
						held.ref.state,
						({ kind }) => kind !== "loading",
						context,
					).catch(() => context.abortSignal?.throwIfAborted());
				const now =
					held.ref.state.value.kind === "live" ? useOf(held) : undefined;
				if (now) return now;
				throw forbidden(`mcp: ${plain} is no longer available here`);
			},
			here: () => Promise.resolve(server),
		};
		return server;
	});
	const free = files.filter(({ name }) => !taken.has(namePart(name)));
	for (const { name } of free) taken.add(namePart(name));
	return [
		...made,
		...files.map((file): HeldServer => {
			const plain = namePart(file.name);
			const part = free.includes(file)
				? plain
				: hashed(plain, `file:${plain}`, taken);
			return named(file, part);
		}),
	];
}

const named = (file: Unnamed, part: string): HeldServer => ({
	...file,
	part,
	here: async (conversation, context) =>
		named(await file.here(conversation, context), part),
});

/** Runs `work` on a server found again, for work that outlives the turn that started it. */
export function withServer<T>(
	ref: ServerRef,
	context: Context,
	work: (use: Use) => Promise<T>,
): Promise<T> {
	return chord(
		async (ctx) =>
			work(
				"thing" in ref
					? await getThingWith(McpServerKind, ref.thing, "use", ctx)
					: await ctx.get(McpFileServer, ref),
			),
		context,
	);
}
