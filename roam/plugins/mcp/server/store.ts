// Each server's saved data. Its sign-in is a Secrets token; what the token opens never comes here.
import {
	arr,
	type Context,
	type JsonValue,
	keyed,
	map,
	method,
	nul,
	obj,
	opt,
	type Schema,
	SessionId,
	type Static,
	str,
	union,
	unknown,
	lit,
	FolderPath,
	bool,
	int,
} from "@earendil-works/pi-roam/v1";
import {
	configFile,
	policyRefusal,
	staleConfig,
	ThingBlocks,
} from "@earendil-works/pi-roam/v1/server";
import {
	McpServerId,
	McpServerKind,
	McpTransport,
	Owner,
} from "../contract.ts";
import { mcpPlugin, type RoamFacetHost } from "../plugin.ts";
import { JudgedWrites, type Writer } from "./judged-writes.ts";
import { McpFile } from "./mcp-json.ts";
import { blockOf } from "./runs.ts";

export const StoredSubscription = obj({
	id: str(),
	owner: Owner,
	/** What the agent knows the server as. */
	label: str(),
	event: str(),
	arguments: map(unknown() as Schema<JsonValue>),
	cursor: union([str(), nul()]),
	seen: arr(str()),
});
export type StoredSubscription = Static<typeof StoredSubscription>;

const Stored = obj({
	transport: union([
		obj({ kind: lit("http"), url: str() }),
		obj({
			kind: lit("stdio"),
			command: str(),
			args: arr(str()),
			folder: opt(FolderPath),
		}),
		nul(),
	]),
	alias: str(),
	/** The sign-in's Secrets token, `""` without one, and earlier ones not removed yet. */
	token: str(),
	retired: arr(str()),
	/** Headers or variables it gets: their names, and their values' Secrets token, `""` for none. */
	values: obj({ names: arr(str()), token: str() }),
	/** The approved version of each skill, by address. */
	skills: map(str()),
	subscriptions: arr(StoredSubscription),
});
type StoredServer = Static<typeof Stored>;

const Servers = mcpPlugin.document("servers", {
	schema: Stored,
	version: 1,
	keyed: true,
	persist: true,
	initial: (): StoredServer => ({
		transport: null,
		alias: "",
		token: "",
		retired: [],
		values: { names: [], token: "" },
		skills: {},
		subscriptions: [],
	}),
	checkpointWhen: () => true,
});

export const McpStore = mcpPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		servers: keyed(Stored),
		/** Servers with subscriptions, which stay connected without anyone looking. */
		subscribed: arr(McpServerId),
		/** Saves a server that is being made. */
		make: method(obj({ server: McpServerId, transport: McpTransport })),
		/**
		 * Another address drops the sign-in and what was approved or subscribed to there. `generation` is the state of
		 * mcp.json the change comes from: it is refused once the file says something newer.
		 */
		setTransport: method(
			obj({
				server: McpServerId,
				transport: McpTransport,
				generation: opt(int({ min: 1 })),
			}),
		),
		/** Opens a server again whose last change never finished. */
		recover: method(obj({ server: McpServerId })),
		setAlias: method(obj({ server: McpServerId, alias: str() })),
		/** False when the server moved from `url` meanwhile. */
		setToken: method(
			obj({ server: McpServerId, token: str({ min: 1 }), url: str() }),
			bool(),
		),
		/** False when the server or its values are no longer the ones given. */
		setValues: method(
			obj({
				server: McpServerId,
				names: arr(str()),
				token: str(),
				before: str(),
				transport: McpTransport,
			}),
			bool(),
		),
		dropToken: method(obj({ server: McpServerId })),
		forgetTokens: method(obj({ server: McpServerId, tokens: arr(str()) })),
		approveSkill: method(
			obj({ server: McpServerId, uri: str(), version: str() }),
		),
		saveSubscription: method(
			obj({
				server: McpServerId,
				subscription: StoredSubscription,
				added: bool(),
			}),
		),
		removeSubscription: method(obj({ server: McpServerId, id: str() })),
		removeSession: method(obj({ session: SessionId })),
		clear: method(obj({ server: McpServerId })),
	},
});

const sameAddress = (
	old: StoredServer["transport"],
	next: Static<typeof McpTransport>,
) => JSON.stringify(old) === JSON.stringify(next);

function retire(draft: StoredServer): void {
	if (draft.token !== "") draft.retired.push(draft.token);
	draft.token = "";
}

function retireValues(draft: StoredServer): void {
	if (draft.values.token) draft.retired.push(draft.values.token);
	draft.values = { names: [], token: "" };
}

export function serveStore(host: RoamFacetHost): void {
	host.serve(McpStore, (_params, self) => {
		const servers = self.document(Servers);
		const file = configFile(self, McpFile);
		const writes = new JudgedWrites(
			self,
			async (server, context) =>
				(await servers.get(server, context))?.transport ?? null,
		);
		const subscribed = self.writable<McpServerId[]>([]);
		const count = async (server: McpServerId, ctx: Context) => {
			const some =
				((await servers.get(server, ctx))?.subscriptions.length ?? 0) > 0;
			if (some === subscribed.value.includes(server)) return;
			subscribed.set(
				some
					? [...subscribed.value, server]
					: subscribed.value.filter((other) => other !== server),
			);
		};
		self.open(
			async (ctx) => {
				// Every document's key is its server's id.
				for await (const key of servers.keys(ctx))
					await count(key as McpServerId, ctx);
			},
			() => {},
		);
		return {
			servers,
			subscribed: self.derive([subscribed], ([value]) => value),
			make: async ({ server, transport }, ctx) => {
				await servers.change(
					server,
					(draft) => {
						draft.transport = transport;
					},
					ctx,
				);
				return null;
			},
			setTransport: async ({ generation, server, transport }, ctx) => {
				const writer: Writer =
					generation === undefined
						? { kind: "caller" }
						: {
								kind: "keeper",
								keeper: mcpPlugin.name,
								file: McpFile.name,
								generation,
							};
				await writes.change(
					server,
					transport,
					writer,
					(check) =>
						self.tx(async (tx) => {
							const draft = await tx.draft(servers, server);
							tx.check(() => {
								if (generation !== undefined && !file.current(generation))
									throw staleConfig(McpFile.name);
								check();
							});
							if (sameAddress(draft.transport, transport)) return;
							retire(draft);
							retireValues(draft);
							draft.skills = {};
							draft.subscriptions = [];
							draft.transport = transport;
						}, ctx),
					ctx,
				);
				await count(server, ctx);
				return null;
			},
			recover: async ({ server }, ctx) => {
				await writes.recover(server, ctx);
				return null;
			},
			setAlias: async ({ alias, server }, ctx) => {
				await servers.change(
					server,
					(draft) => {
						draft.alias = alias;
					},
					ctx,
				);
				return null;
			},
			setToken: async ({ server, token, url }, ctx) => {
				const blocks = await ctx.get(ThingBlocks, {
					thing: server,
					kind: McpServerKind.name,
				});
				return self.tx(async (tx) => {
					const draft = await tx.draft(servers, server);
					if (draft.transport?.kind !== "http" || draft.transport.url !== url)
						return false;
					tx.check(() => {
						const block = blockOf(blocks.judged.value, { kind: "http", url });
						if (block !== undefined)
							throw policyRefusal(McpServerKind.name, block);
					});
					retire(draft);
					draft.token = token;
					return true;
				}, ctx);
			},
			setValues: ({ before, names, server, token, transport }, ctx) =>
				self.tx(async (tx) => {
					const draft = await tx.draft(servers, server);
					if (
						draft.values.token !== before ||
						!sameAddress(draft.transport, transport)
					)
						return false;
					retireValues(draft);
					draft.values = { names, token };
					return true;
				}, ctx),
			dropToken: async ({ server }, ctx) => {
				await servers.change(server, retire, ctx);
				return null;
			},
			forgetTokens: async ({ server, tokens }, ctx) => {
				await servers.change(
					server,
					(draft) => {
						draft.retired = draft.retired.filter(
							(token) => !tokens.includes(token),
						);
					},
					ctx,
				);
				return null;
			},
			approveSkill: async ({ server, uri, version }, ctx) => {
				await servers.change(
					server,
					(draft) => {
						draft.skills[uri] = version;
					},
					ctx,
				);
				return null;
			},
			saveSubscription: async ({ added, server, subscription }, ctx) => {
				await servers.change(
					server,
					(draft) => {
						const at = draft.subscriptions.findIndex(
							({ id }) => id === subscription.id,
						);
						if (at >= 0) draft.subscriptions[at] = subscription;
						// Removed while its last events were on the way: it stays removed.
						else if (added) draft.subscriptions.push(subscription);
					},
					ctx,
				);
				await count(server, ctx);
				return null;
			},
			removeSubscription: async ({ id, server }, ctx) => {
				await servers.change(
					server,
					(draft) => {
						draft.subscriptions = draft.subscriptions.filter(
							(subscription) => subscription.id !== id,
						);
					},
					ctx,
				);
				await count(server, ctx);
				return null;
			},
			removeSession: async ({ session }, ctx) => {
				for await (const server of servers.keys(ctx)) {
					const stored = await servers.get(server, ctx);
					if (
						!stored?.subscriptions.some(
							({ owner }) => owner.session === session,
						)
					)
						continue;
					await servers.change(
						server,
						(draft) => {
							draft.subscriptions = draft.subscriptions.filter(
								({ owner }) => owner.session !== session,
							);
						},
						ctx,
					);
					await count(server as McpServerId, ctx);
				}
				return null;
			},
			clear: async ({ server }, ctx) => {
				await servers.retire(server, ctx);
				await count(server, ctx);
				return null;
			},
		};
	});
}
