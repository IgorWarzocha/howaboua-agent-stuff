// The servers of mcp.json files in a session: its worker says which there are and holds each one's connection here.
import { createHash } from "node:crypto";
import {
	allow,
	constant,
	deny,
	forbidden,
	idOf,
	isLoopback,
	method,
	nul,
	SessionId,
	ThingsList,
	union,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type MachineId,
	ThisDevice,
} from "@earendil-works/pi-roam/v1/environments";
import {
	callerKey,
	givesTo,
	mcpNamespace,
	OneThing,
	SessionAccess,
} from "@earendil-works/pi-roam/v1/server";
import { machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { McpServerKind } from "../contract.ts";
import type { SentValues } from "../sent-values.ts";
import { mcpPlugin, type RoamContext, type RoamFacetHost } from "../plugin.ts";
import {
	fileLink,
	fileLinkOwner,
	McpFileServer,
	McpFileView,
	McpSessionFiles,
	McpSessionStatus,
	SessionStatus,
} from "../session-files.ts";
import { signedFrame } from "./app-frames.ts";
import { type FileLink, McpFilesStore } from "./files-store.ts";
import { sameOrNew } from "./kept-values.ts";
import { McpLink } from "./link-contract.ts";
import { agentCalls, agentSide, appCalls } from "./link-sides.ts";
import { ownWorker } from "./own-worker.ts";
import { McpStore } from "./store.ts";

/** What the session's worker last said. */
const Board = mcpPlugin.local("session-board", {
	version: 1,
	params: { session: SessionId },
	members: {
		status: union([SessionStatus, nul()]),
		put: method(SessionStatus),
	},
});

/** One address can be several accounts, so the name counts. A local address is another server on each machine. */
function serverKey(name: string, url: string, machine: MachineId): string {
	const address = new URL(url);
	const key = `${mcpNamespace(name)}|${address.href}`;
	return isLoopback(address) ? `${key}|${machine}` : key;
}

/** Takes everything kept for a removed session's servers along. */
export async function dropSession(
	session: SessionId,
	ctx: RoamContext,
): Promise<void> {
	const store = await ctx.get(McpFilesStore, {});
	const links = Object.values(store.links.value).filter(
		(link) => link.session === session,
	);
	await store.setLinks({ session, links: {}, keep: [] }, ctx);
	const secrets = await ctx.get(Secrets, {});
	for (const { files: thing, values: token } of links)
		if (token) await secrets.remove({ thing, token }, ctx);
}

export function serveSessionFiles(host: RoamFacetHost): void {
	host.serve(Board, ({ session }, self) => {
		const last = self.writable<SessionStatus | null>(null);
		const holders = host.references(McpSessionFiles);
		return {
			status: self.derive([last, holders], ([status, held]) =>
				held.some(({ params }) => params.session === session) ? status : null,
			),
			put: async (status) => {
				last.set(status);
				return null;
			},
		};
	});

	host.serve(
		McpSessionFiles,
		({ session }, _principal, _admitted, self) => {
			// A session's workspace has the session's id.
			const workspace = session as string as WorkspaceId;
			const agents = { kind: "agent", session } as const;
			const given = givesTo(self, workspace, agents);
			const board = self.get(Board, { session });
			const store = self.get(McpFilesStore, {});
			const servers = self.get(McpStore, {});
			const secrets = self.get(Secrets, {});
			const device = self.get(OneThing, { kind: ThisDevice.name }).thing;
			const { list } = self.get(ThingsList, {
				workspace,
				kind: McpServerKind.name,
				from: "",
			});
			let rows = [] as (typeof list.value)["rows"];
			self.on(list, ({ value }) => {
				({ rows } = value);
			});
			return {
				missing: self.derive([board.status], ([status]) => status === null),
				sync: async ({ files, places }, ctx) => {
					if (files && !given.value[files]?.ticks.includes("read"))
						throw forbidden("mcp: the agents don't use this mcp.json here");
					const made = new Set<string>();
					for (const row of rows) {
						const id = idOf(McpServerKind, row);
						const stored = id && (await servers.servers.get(id, ctx));
						if (!row.hidden && stored?.transport?.kind === "http")
							made.add(
								serverKey(
									stored.alias || row.name,
									stored.transport.url,
									device.value as MachineId,
								),
							);
					}
					const links: Record<string, FileLink> = {};
					const headers: Record<string, SentValues> = {};
					const before = Object.entries(store.links.value).filter(
						([, link]) => link.session === session,
					);
					const placed = places.map((place) => {
						const { folder, machine } = place;
						if (!files || !machineAvailable(agents, given.value[machine]))
							return [];
						return place.servers.map(
							({ headers: sent, name, timeoutMs, url, version }) => {
								const key = url
									? serverKey(name, url, machine)
									: `${mcpNamespace(name)}|${machine}|${folder}`;
								if (made.has(key)) return { name, url, key, link: null };
								const hash = createHash("sha256")
									.update(JSON.stringify([machine, folder, name]))
									.digest("hex")
									.slice(0, 24);
								const link = fileLink({ files, session }, hash);
								headers[link] = sent;
								links[link] = {
									session,
									files,
									machine,
									folder,
									name,
									key,
									url,
									version,
									timeoutMs,
									values: "",
									subscriptions: [],
								};
								return { name, url, key, link };
							},
						);
					});
					for (const [id, link] of Object.entries(links))
						link.values = await sameOrNew(
							secrets,
							link.files,
							headers[id] ?? {},
							store.links.value[id]?.values ?? "",
							ctx,
						);
					await store.setLinks(
						{
							session,
							links,
							keep: places
								.filter(({ known }) => !known)
								.map(({ folder, machine }) => ({ folder, machine })),
						},
						ctx,
					);
					const now = new Set(
						Object.values(store.links.value).map(({ values }) => values),
					);
					for (const [, { files: thing, values: token }] of before)
						if (token && !now.has(token))
							await secrets.remove({ thing, token }, ctx);
					await board.put(
						{
							files,
							places: places.map(({ files: found, folder, machine }, at) => ({
								machine,
								folder,
								files: found,
								servers: placed[at] ?? [],
							})),
						},
						ctx,
					);
					return placed.map((all) =>
						all.map(({ link, name }) => ({ name, link })),
					);
				},
			};
		},
		{ admit: ownWorker },
	);

	host.serve(
		McpSessionStatus,
		({ session }, _principal, _admitted, self) => ({
			status: self.get(Board, { session }).status,
		}),
		{
			admit: ({ session }, principal, self) => {
				if (principal.kind === "worker") {
					return principal.session === session ? OWN_WORKER : NO_ACCESS_WATCH;
				}
				const { answer } = self.get(SessionAccess, {
					session,
					callerKey: callerKey(principal),
				});
				return self.derive([answer], ([given]) =>
					given === null ? NO_ACCESS : allow({}),
				);
			},
		},
	);

	const own = (session: SessionId, link: string) => {
		if (fileLinkOwner(link)?.session !== session)
			throw forbidden("mcp: not a server of this session");
		return { server: link };
	};

	host.serve(
		McpFileServer,
		({ link, session }, _principal, _admitted, self) => {
			const server = self.get(McpLink, own(session, link));
			return { ...agentSide(server), ...agentCalls(server) };
		},
		{ admit: ownWorker },
	);

	host.serve(
		McpFileView,
		({ link, session }, _principal, { apps }, self) => {
			const server = self.get(McpLink, own(session, link));
			const calls = appCalls(server);
			const checked = () => {
				if (!apps) throw forbidden("mcp: apps need Write in the session");
			};
			return {
				status: server.status,
				tools: server.tools,
				openApp: async (args, ctx) => {
					checked();
					const app = await server.openApp(args, ctx);
					return { ...app, url: await signedFrame(app.url, ctx) };
				},
				callFromApp: async (args, ctx) => {
					checked();
					return calls.callFromApp(args, ctx);
				},
				noteFromApp: async (args, ctx) => {
					checked();
					return calls.noteFromApp(args, ctx);
				},
				readResource: async (args, ctx) => {
					checked();
					return server.readResource(args, ctx);
				},
			};
		},
		{
			admit: ({ session }, principal, self) => {
				const { answer } = self.get(SessionAccess, {
					session,
					callerKey: callerKey(principal),
				});
				return self.derive([answer], ([given]) =>
					given === null
						? NO_ACCESS
						: allow({ apps: given.ticks.includes("send") }),
				);
			},
		},
	);
}

const NO_ACCESS = deny("mcp: no access to this session");
const NO_ACCESS_WATCH = constant(NO_ACCESS);
const OWN_WORKER = constant(allow({}));
