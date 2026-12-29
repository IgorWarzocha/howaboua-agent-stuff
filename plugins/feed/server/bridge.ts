// FeedBridge adapter for cross-plugin publish, asGuest, and digest calls.
import {
	invalid,
	type Static,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { Actor, TimelineTab } from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import type {
	ExternalPublishInput,
	FeedBridgeService,
	FeedDigest,
	GuestFeedCall,
} from "../registries.ts";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import {
	canActorReadWorkspace,
	canPersonWriteSession,
	type FeedCaller,
} from "./access.ts";
import { isReservedMentionGroupHandle } from "../mention-groups.ts";
import { toHandle } from "./parse.ts";
import type { FeedService, StoreEnv } from "./types.ts";

export function createFeedBridge(
	service: FeedService,
	loadExternalActors: StoreEnv["loadExternalActors"],
	runtime: ServerRuntime,
): FeedBridgeService {
	return {
		async mentionableBots(person, workspace, ctx) {
			const rc = ctx as RoamContext;
			const result = [];
			for (const bot of await loadExternalActors(rc, true)) {
				if (bot.kind !== "bot" || !bot.session || !bot.acceptsAgentMentions)
					continue;
				const handle = toHandle(bot.handle, "bot");
				if (
					isReservedMentionGroupHandle(handle) ||
					!(await canPersonWriteSession(person, bot.session, runtime, rc)) ||
					!(await canActorReadWorkspace(bot, workspace, runtime, rc))
				)
					continue;
				result.push({ id: bot.id, name: bot.name, handle });
			}
			return result;
		},
		publish: async (input: ExternalPublishInput, ctx) => {
			const rc = ctx as RoamContext;
			const created = await service.compose(
				{ kind: "server" },
				{
					id: input.authorId,
					kind: input.authorKind,
					handle:
						input.authorHandle ?? toHandle(input.authorName, input.authorKind),
					name: input.authorName,
					about: input.authorAbout ?? "",
					face: input.authorFace ?? "",
					...(input.sourceSession ? { session: input.sourceSession } : {}),
					...(input.workspace ? { workspace: input.workspace } : {}),
				},
				{
					text: input.text,
					...(input.requiredBotId
						? { mentionedActorIds: [input.requiredBotId], skipUnfurl: true }
						: {}),
					workspace: input.workspace ?? null,
					replyTo: input.replyTo ?? null,
					quoteOf: input.quoteOf ?? null,
					...(input.media ? { media: [...input.media] } : {}),
					card: input.card ?? null,
					poll: input.poll ?? null,
					...(input.links ? { links: [...input.links] } : {}),
					requestId: input.requestId,
				},
				{
					sourceSession: input.sourceSession ?? null,
					...(input.requiredBotId
						? { requiredBotId: input.requiredBotId }
						: {}),
					sourceEntry: input.sourceEntry ?? null,
				},
				rc,
			);
			return { id: created.id };
		},
		asGuest: async (input: GuestFeedCall, ctx) => {
			const rc = ctx as RoamContext;
			const person = input.person;
			const { actors } = await service.actors(null, "", { kind: "guest" }, rc);
			const guest = actors.find(
				(a) => a.kind === "guest" && a.person === person,
			);
			if (!guest) {
				throw invalid("args", "Guest actor is not registered on Feed");
			}
			const caller: FeedCaller = {
				kind: "person",
				person,
				name: guest.name,
			};
			const viewerId = guest.id;
			const a = input.args;
			switch (input.action) {
				case "read":
					return service.timeline(
						caller,
						viewerId,
						{
							tab: (a["tab"] as Static<typeof TimelineTab>) ?? "all",
							...(a["workspace"]
								? { workspace: a["workspace"] as WorkspaceId }
								: {}),
							...(typeof a["tag"] === "string" ? { tag: a["tag"] } : {}),
							...(typeof a["actorId"] === "string"
								? { actorId: a["actorId"] }
								: {}),
							...(typeof a["includeReplies"] === "boolean"
								? { includeReplies: a["includeReplies"] }
								: {}),
							...(typeof a["before"] === "string"
								? { before: a["before"] }
								: {}),
							...(typeof a["limit"] === "number" ? { limit: a["limit"] } : {}),
						},
						rc,
					);
				case "thread":
					return service.thread(
						caller,
						viewerId,
						String(a["postId"] ?? ""),
						rc,
					);
				case "search":
					return service.search(
						caller,
						viewerId,
						{
							query: String(a["query"] ?? ""),
							...(typeof a["before"] === "string"
								? { before: a["before"] }
								: {}),
							...(typeof a["limit"] === "number" ? { limit: a["limit"] } : {}),
						},
						rc,
					);
				case "post":
				case "reply":
				case "quote":
					return service.compose(
						caller,
						guest,
						{
							text: String(a["text"] ?? ""),
							replyTo:
								input.action === "reply"
									? String(a["postId"] ?? a["replyTo"] ?? "")
									: null,
							quoteOf:
								input.action === "quote"
									? String(a["postId"] ?? a["quoteOf"] ?? "")
									: null,
							...(a["workspace"]
								? { workspace: a["workspace"] as WorkspaceId }
								: {}),
							...(typeof a["requestId"] === "string"
								? { requestId: a["requestId"] }
								: {}),
						},
						{ mayWakeAgents: input.mayWakeAgents === true },
						rc,
					);
				case "repost":
					return service.repost(caller, guest, String(a["postId"] ?? ""), rc);
				case "react":
					return service.toggleReact(
						caller,
						guest,
						String(a["postId"] ?? ""),
						String(a["emoji"] ?? "❤️"),
						rc,
					);
				case "follow":
					return service.toggleFollow(
						caller,
						guest,
						String(a["actorId"] ?? ""),
						rc,
					);
				case "actors":
					return service.actors(
						caller,
						viewerId,
						{
							...(typeof a["kind"] === "string"
								? { kind: a["kind"] as Actor["kind"] }
								: {}),
							...(typeof a["query"] === "string" ? { query: a["query"] } : {}),
						},
						rc,
					);
				case "notifications":
					return service.notifications(
						viewerId,
						{
							...(typeof a["before"] === "string"
								? { before: a["before"] }
								: {}),
							...(typeof a["limit"] === "number" ? { limit: a["limit"] } : {}),
						},
						rc,
					);
				case "votePoll":
					return service.votePoll(
						caller,
						viewerId,
						String(a["postId"] ?? ""),
						Array.isArray(a["optionIds"]) ? a["optionIds"].map(String) : [],
						rc,
					);
			}
		},
		digest: async (
			actorId: string,
			sinceMs: number,
			ctx,
		): Promise<FeedDigest> => {
			const rc = ctx as RoamContext;
			// Only current provider identities can receive a digest. Historical post
			// authors may still be listed after their session or account has gone.
			const recipient = (await loadExternalActors(rc, true)).find(
				(actor) => actor.id === actorId,
			);
			let caller: FeedCaller;
			if (recipient?.kind === "bot" && recipient.session) {
				caller = { kind: "session", session: recipient.session };
			} else if (recipient?.kind === "guest" && recipient.person) {
				caller = {
					kind: "person",
					person: recipient.person,
					name: recipient.name,
				};
			} else {
				throw invalid("args", "Feed digest recipient is unavailable");
			}
			const [m, tl] = await Promise.all([
				service.mentions(caller, actorId, { sinceMs, limit: 10 }, rc),
				service.timeline(caller, actorId, { tab: "all", limit: 10 }, rc),
			]);
			return {
				sinceMs,
				latestAt: tl.latestAt,
				unreadMentions: m.posts.length,
				posts: tl.posts,
			};
		},
	};
}
