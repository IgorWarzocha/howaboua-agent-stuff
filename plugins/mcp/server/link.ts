// One server on Pi's side: what it offers, and every request to it. Shared by all who hold the server.
import { randomUUID } from "node:crypto";
import type { Tool } from "@earendil-works/pi-mcp";
import {
	type Context,
	invalid,
	type JsonObject,
	type JsonValue,
	reportError,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	type McpAppNotes,
	type McpServerId,
	type McpSkill,
	type McpStatus,
	type McpTool,
	type Owner,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { mcpPlugin, type RoamFacetHost } from "../plugin.ts";
import { fileLinkOwner } from "../session-files.ts";
import { appOf, readAppPage, toolVisibleTo } from "../shared/apps.ts";
import type { McpConnection } from "../shared/connection.ts";
import { EVENT_START, listEventTypes } from "../shared/events.ts";
import {
	EVENTS_EXTENSION,
	INVALID_PARAMS,
	protocolErrorCode,
	SKILLS_EXTENSION,
} from "../shared/protocol.ts";
import { listSkills } from "../shared/skills.ts";
import { follow } from "../shared/subscriptions.ts";
import { cancelTask, getTask } from "../shared/tasks.ts";
import { callTool, callToolRound } from "../shared/tool-calls.ts";
import { frameFor } from "./app-frames.ts";
import { roundData, taskData } from "./call-data.ts";
import { Connector } from "./connect.ts";
import { EventDelivery } from "./event-delivery.ts";
import { fileSource } from "./file-source.ts";
import { McpLink } from "./link-contract.ts";
import { NOTHING_SAVED, type Saved } from "./link-source.ts";
import { LiveCalls } from "./live-calls.ts";
import { skillEntry, skillFile } from "./skill-files.ts";
import { thingSource } from "./thing-source.ts";

type Note = Static<typeof McpAppNotes>[number];

interface Listing {
	readonly tools: McpTool[];
	readonly inputSchemas: Record<string, JsonValue>;
	readonly outputSchemas: Record<string, JsonValue>;
	readonly instructions: string;
	readonly offers: { skills: boolean; events: boolean };
	readonly skills: Static<typeof McpSkill>[];
}

const NOTHING: Listing = {
	tools: [],
	inputSchemas: {},
	outputSchemas: {},
	instructions: "",
	offers: { skills: false, events: false },
	skills: [],
};

/** What the agent sees of a server's listing. Schemas came as JSON. */
async function listingOf(
	connection: McpConnection,
	tools: readonly Tool[],
): Promise<Listing> {
	const visible = tools.filter((tool) => toolVisibleTo(tool, "model"));
	const skills = await listSkills(connection).catch(() => []);
	return {
		tools: visible.map((tool) => ({
			name: tool.name,
			title: tool.title ?? tool.annotations?.title ?? "",
			description: tool.description ?? "",
			app: appOf(tool) ?? "",
		})),
		inputSchemas: Object.fromEntries(
			visible.map(({ inputSchema, name }) => [name, inputSchema as JsonObject]),
		),
		outputSchemas: Object.fromEntries(
			visible.flatMap(({ name, outputSchema }) =>
				outputSchema ? [[name, outputSchema as JsonObject]] : [],
			),
		),
		instructions: connection.instructions ?? "",
		offers: {
			skills: connection.extension(SKILLS_EXTENSION) !== undefined,
			events: connection.extension(EVENTS_EXTENSION) !== undefined,
		},
		skills: skills.map(({ description, name, uri }) => ({
			uri,
			name,
			description,
		})),
	};
}

const ownerKey = (owner: Owner) => `${owner.session}/${owner.conversation}`;
const signalOf = (ctx: Context) =>
	ctx.abortSignal ? { signal: ctx.abortSignal } : {};

export function serveLink(host: RoamFacetHost): void {
	host.serve(McpLink, ({ server }, self) => {
		const runtime = self.registry(ServerRuntime);
		const owner = fileLinkOwner(server);
		const source = owner
			? fileSource(self, server, owner)
			: thingSource(self, server as McpServerId);
		const status = self.writable<McpStatus>({
			kind: "connecting",
			problem: null,
		});
		const listing = self.writable<Listing>(NOTHING);
		const appNotes = self.writable(0);
		/** What each conversation's apps last said, until its agent reads it. */
		const notes = new Map<string, Map<string, Note>>();
		const liveCalls = new LiveCalls();
		let tools: readonly Tool[] = [];
		/** Taken over once the object is live. */
		let stored: Saved = NOTHING_SAVED;
		let connection: McpConnection | undefined;
		let live: Context | undefined;

		const label = () => stored.label;
		const connected = (): McpConnection => {
			const block = source.blocked();
			if (block) throw block.error();
			if (connection && !connection.closed.aborted) return connection;
			throw invalid("args", `mcp: server ${server} is not connected`, {
				message: messages.message("notConnected"),
			});
		};
		const list = async (at: McpConnection) => {
			tools = await at.listTools();
			listing.set(await listingOf(at, tools));
		};

		const delivery = new EventDelivery({
			server,
			send: async ({ conversation, session }, author, text, requestId, ctx) => {
				await runtime.value.host.root(async (root) => {
					const control = await root.get(SessionControl, { session });
					await control.send(
						{
							conversation,
							text,
							author: { kind: "plugin", plugin: mcpPlugin.name, name: author },
							requestId,
							whenBusy: "steer",
						},
						root,
					);
				}, ctx);
			},
			save: async (subscription, ctx) => {
				await source.saveSubscription(subscription, false, ctx);
			},
			remove: async (id, ctx) => {
				await source.removeSubscription(id, ctx);
			},
		});
		const followEvents = () => {
			if (live)
				delivery.follow(
					listing.value.offers.events ? connection : undefined,
					stored.subscriptions,
					live,
				);
		};

		const connector = new Connector({
			source,
			ask: (params, context) => liveCalls.ask(params, context),
			setStatus: (next) => status.set(next),
			onOpen: async (at, signal) => {
				await list(at);
				connection = at;
				const refresh = () =>
					void list(at).then(followEvents, (error: unknown) => {
						if (!at.closed.aborted && live)
							reportError(`mcp: listing ${server} failed`, error, live);
					});
				for (const what of ["tools", "resources"])
					at.onNotification(`notifications/${what}/list_changed`, refresh);
				let opened = false;
				void follow(
					at,
					{ toolsListChanged: true, resourcesListChanged: true },
					signal,
					() => {
						if (opened) refresh();
						opened = true;
					},
				);
				followEvents();
			},
			onClose: () => {
				connection = undefined;
			},
		});

		self.on(source.saved, ({ value }) => {
			const before = stored;
			stored = value;
			const moved = before.target !== value.target;
			if (moved) {
				tools = [];
				listing.set(NOTHING);
				connector.challenge = {};
			}
			if (
				moved ||
				before.token !== value.token ||
				before.values !== value.values
			)
				connector.restart();
			else followEvents();
		});
		self.on(source.allowed, () => {
			// Ends what is no longer allowed, and tries again what is now.
			if (source.blocked() ? connection : status.value.kind === "failed")
				connector.restart();
		});
		self.onLive(async (context) => {
			live = context;
			try {
				await connector.run(context);
			} finally {
				live = undefined;
			}
		});

		return {
			status: self.derive([status], ([value]) => value),
			tools: self.derive([listing], ([value]) => value.tools),
			inputSchemas: self.derive([listing], ([value]) => value.inputSchemas),
			outputSchemas: self.derive([listing], ([value]) => value.outputSchemas),
			instructions: self.derive([listing], ([value]) => value.instructions),
			offers: self.derive([listing], ([value]) => value.offers),
			skills: self.derive([listing], ([value]) => value.skills),
			appNotes: self.derive([appNotes], ([value]) => value),
			reconnect: async () => {
				connector.restart();
				return null;
			},
			challenge: async () => {
				const { error, resourceMetadataUrl, scope } = connector.challenge;
				return {
					...(resourceMetadataUrl
						? { resourceMetadataUrl: resourceMetadataUrl.href }
						: {}),
					...(scope ? { scope } : {}),
					...(error ? { error } : {}),
				};
			},

			call: async ({ answers, arguments: args, tool }, ctx) => {
				if (!listing.value.tools.some(({ name }) => name === tool))
					throw invalid("args", `mcp: ${label()} has no tool ${tool}`);
				const at = connected();
				return at.stateless
					? roundData(
							await callToolRound(at, tool, args, answers, signalOf(ctx)),
						)
					: liveCalls.start(at, tool, args, ctx.abortSignal);
			},
			answerLive: async ({ call, inputResponses }, ctx) =>
				liveCalls.answer(call, inputResponses, ctx.abortSignal),
			getTask: async ({ taskId }, ctx) => {
				try {
					return taskData(await getTask(connected(), taskId, ctx.abortSignal));
				} catch (error) {
					if (protocolErrorCode(error) !== INVALID_PARAMS) throw error;
					return {
						taskId,
						status: "failed",
						error: "The server no longer knows this task",
						pollIntervalMs: 0,
						inputRequests: {},
					};
				}
			},
			updateTask: async ({ inputResponses, taskId }, ctx) => {
				await connected().request(
					"tasks/update",
					{ taskId, inputResponses },
					signalOf(ctx),
				);
				return null;
			},
			cancelTask: async ({ taskId }) => {
				await cancelTask(connected(), taskId);
				return null;
			},

			listResources: ({ cursor, templates }, ctx) =>
				connected().request(
					templates ? "resources/templates/list" : "resources/list",
					cursor === undefined ? {} : { cursor },
					signalOf(ctx),
				),
			readResource: ({ uri }, ctx) =>
				connected().request("resources/read", { uri }, signalOf(ctx)),

			getSkill: ({ uri }, ctx) =>
				skillEntry(connected(), uri, stored.skills[uri], ctx.abortSignal),
			approveSkill: async ({ uri, version }, ctx) => {
				await source.approveSkill(uri, version, ctx);
				return null;
			},
			readSkillFile: ({ file, uri, version }, ctx) =>
				skillFile(connected(), uri, version, file, ctx.abortSignal),

			listEvents: async (_args, ctx) =>
				(await listEventTypes(connected(), ctx.abortSignal)).map((type) => ({
					name: type.name,
					description: type.description,
					delivery: [...type.delivery],
					inputSchema: type.inputSchema,
					payloadSchema: type.payloadSchema,
				})),
			subscribe: async (
				{ arguments: args, event, label: name, owner },
				ctx,
			) => {
				const offered = await listEventTypes(connected(), ctx.abortSignal);
				const type = offered.find((candidate) => candidate.name === event);
				if (!type) throw invalid("args", `mcp: no event ${event}`);
				if (type.delivery.length === 0)
					throw invalid(
						"args",
						`mcp: ${event} is only delivered to a public web address`,
					);
				const same = stored.subscriptions.find(
					(other) =>
						other.event === event &&
						ownerKey(other.owner) === ownerKey(owner) &&
						JSON.stringify(other.arguments) === JSON.stringify(args),
				);
				if (same) return same.id;
				const id = randomUUID().slice(0, 8);
				await source.saveSubscription(
					{
						id,
						owner,
						label: name,
						event,
						// Checked as JSON on its way here.
						arguments: args as JsonObject,
						cursor: EVENT_START.cursor,
						seen: [],
					},
					true,
					ctx,
				);
				return id;
			},
			unsubscribe: async ({ id, owner }, ctx) => {
				const own = stored.subscriptions.some(
					(subscription) =>
						subscription.id === id &&
						ownerKey(subscription.owner) === ownerKey(owner),
				);
				if (own) await source.removeSubscription(id, ctx);
				return own === true;
			},
			subscriptions: async ({ owner }) =>
				stored.subscriptions
					.filter((one) => ownerKey(one.owner) === ownerKey(owner))
					.map(({ arguments: args, event, id }) => ({
						id,
						event,
						arguments: args,
						active: delivery.active(id),
					})),

			openApp: async ({ uri }, ctx) => {
				if (!tools.some((tool) => appOf(tool) === uri))
					throw invalid("args", "mcp: no tool of the server has this app");
				const page = await readAppPage(connected(), uri, ctx.abortSignal);
				return {
					...frameFor(page),
					html: page.html,
					border: page.prefersBorder !== false,
				};
			},
			callFromApp: async ({ arguments: args, tool }, ctx) => {
				const called = tools.find(({ name }) => name === tool);
				if (!called || !toolVisibleTo(called, "app"))
					throw invalid("args", `mcp: the app can't use the tool ${tool}`);
				const outcome = await callTool(connected(), tool, args, signalOf(ctx));
				if (outcome.kind === "task")
					throw invalid("args", "mcp: apps can't start long-running tasks");
				return outcome.result;
			},
			noteFromApp: async ({ owner, structuredContent, text, tool }) => {
				const key = ownerKey(owner);
				const own = notes.get(key) ?? new Map<string, Note>();
				if (text || structuredContent)
					own.set(tool, {
						tool,
						text,
						...(structuredContent ? { structuredContent } : {}),
					});
				else own.delete(tool);
				notes.set(key, own);
				appNotes.set(appNotes.value + 1);
				return null;
			},
			takeAppNotes: async ({ owner }) => {
				const key = ownerKey(owner);
				const said = [...(notes.get(key)?.values() ?? [])];
				notes.delete(key);
				return said;
			},
		};
	});
}
