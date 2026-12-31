// What a guest does in Roam, as the person it is there.
import {
	matches,
	PI_WORKSPACE,
	Pi,
	reportError,
	type RolePlaceRow,
	RolePlaces,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	wordsOf,
	mayMake,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { Reference } from "@earendil-works/pi-roam/v1";
import { ChatWorker } from "../contract.ts";
import type { FeedBridgeService, GuestFeedCall } from "../feed.ts";
import { guestsPlugin, type RoamContext } from "../plugin.ts";
import {
	allNews,
	callsAgent,
	LEFT,
	news,
	NO_AGENTS,
	NO_ANSWERS,
	NO_CHAT,
	NO_CHATS,
	NO_PLACE,
	NO_TOOL,
	page,
	posted,
	started,
} from "../tool-copy.ts";
import { describe, isLive, personMay, stepDown } from "./access.ts";
import { runDocsTool } from "./docs.ts";
import { answer, questions } from "./questions.ts";
import { Refusal } from "./refusal.ts";
import { type Guest, waiting } from "./state.ts";
import type { GuestStore } from "./store.ts";

const CHATS = 40;
const NAME_CHARS = 60;

export type Visit = {
	guest: Guest;
	store: Reference<typeof GuestStore>;
	/** As the server. */
	root: RoamContext;
	/** As the guest. */
	own: RoamContext;
	feedBridge?: (() => FeedBridgeService | undefined) | undefined;
};
type Args = Record<string, unknown>;
const textOf = (args: Args, name: string) => {
	const value = args[name];
	return typeof value === "string" ? value.trim() : "";
};

const follows = ({ guest, store }: Visit, chat: SessionId) =>
	store.known.value.follows.some(
		(row) => row.guest === guest.guest && row.chat === chat && row.on,
	);
/** The chat it means, when it was brought in there or its access reaches it. */
async function chatFor(visit: Visit, args: Args, what: "read" | "send") {
	const chat = textOf(args, "chat") as SessionId;
	const { guest, root } = visit;
	const open =
		!!chat &&
		(follows(visit, chat) ||
			(await personMay(guest.person, what, chat, root).catch(() => false)));
	if (!open || !(await isLive(chat, root))) throw new Refusal(NO_CHAT);
	return chat;
}

const agentIn = async (chat: SessionId, root: RoamContext) =>
	(await root.get(ChatWorker, { session: chat })).agent({}, root);

type FeedNotification = {
	id?: string;
	kind?: string;
	actor?: { handle?: string; name?: string; kind?: string };
	postId?: string | null;
	postExcerpt?: string;
	read?: boolean;
};

type FeedThreadPost = {
	id?: string;
	author?: { handle?: string; name?: string };
	text?: string;
	media?: { alt?: string; mime?: string }[];
};

function pendingFeed(visit: Visit) {
	return visit.store.known.value.calls.find(
		(call) => call.guest === visit.guest.guest && call.chat === null,
	)?.id;
}

async function readFeedInbox(
	visit: Visit,
	id: string,
): Promise<string | undefined> {
	const service = visit.feedBridge?.();
	if (!service) return undefined;
	const raw = (await service.asGuest(
		{
			person: visit.guest.person,
			action: "notifications",
			args: { limit: 10 },
		},
		visit.root,
	)) as { items?: FeedNotification[] } | undefined;
	await visit.store.collectFeed({ guest: visit.guest.guest, id }, visit.root);
	const items = raw?.items ?? [];
	const fresh = items.filter((n) => !n.read);
	const picked = (fresh.length ? fresh : items).slice(0, 5);
	if (!picked.length)
		return 'Feed has new activity — call roam_read with chat="feed".';
	const postTexts = new Map<string, string>();
	const uniqueIds = [
		...new Set(
			picked
				.map((n) => n.postId)
				.filter((id): id is string => typeof id === "string" && id.length > 0),
		),
	];
	await Promise.all(
		uniqueIds.map(async (postId) => {
			try {
				const thread = (await service.asGuest(
					{ person: visit.guest.person, action: "thread", args: { postId } },
					visit.root,
				)) as { post?: FeedThreadPost } | undefined;
				const post = thread?.post;
				if (!post) return;
				const mediaNote =
					post.media && post.media.length > 0
						? ` [${post.media.length} attachment${post.media.length === 1 ? "" : "s"}]`
						: "";
				postTexts.set(postId, `${post.text ?? ""}${mediaNote}`.trim());
			} catch {
				// Fall back to notification excerpt if thread lookup fails.
			}
		}),
	);
	const lines = picked.map((n) => {
		const who = n.actor?.handle
			? `@${n.actor.handle}`
			: (n.actor?.name ?? "someone");
		const target = n.postId ? ` [chat: feed:${n.postId}]` : "";
		const body =
			(n.postId ? postTexts.get(n.postId) : undefined) || n.postExcerpt || "";
		return `- ${who} (${n.kind ?? "activity"})${target}: ${body}`;
	});
	return [
		"Feed:",
		...lines,
		'Reply with roam_feed (action="reply", postId, text) or roam_say (chat="feed:<postId>"). Read with roam_feed or roam_read (chat="feed" or "feed:<postId>").',
	].join("\n");
}

async function read(visit: Visit, args: Args) {
	const { guest, store, root } = visit;
	if (args["chat"] === undefined) {
		const found = await store.collect({ guest: guest.guest }, root);
		const feedId = pendingFeed(visit);
		const chatItems = await Promise.all(
			found.map(async (item) =>
				news({
					...(await describe(item.chat, root).catch(() => ({
						name: "Untitled",
						place: "",
					}))),
					agent: await agentIn(item.chat, root).catch(() => ""),
					...item,
				}),
			),
		);
		const feedText = feedId
			? ((await readFeedInbox(visit, feedId).catch(() => undefined)) ??
				"Feed activity unavailable.")
			: undefined;
		if (!chatItems.length && feedText) return feedText;
		const chatText = allNews(chatItems);
		return feedText ? `${chatText}\n\n${feedText}` : chatText;
	}
	const rawChat = textOf(args, "chat");
	if (rawChat === "feed") return feedRead(visit, {});
	if (rawChat.startsWith("feed:"))
		return feedRead(visit, { postId: rawChat.slice(5) });
	const chat = await chatFor(visit, args, "read");
	const reader = await root.get(ChatWorker, { session: chat });
	const { before } = args;
	const found = await reader.page(
		typeof before === "number" ? { before } : {},
		root,
	);
	const lines = found.lines.filter(
		(line) => !line.quiet || line.guest === guest.guest,
	);
	return page({
		...(await describe(chat, root)),
		agent: await reader.agent({}, root),
		...found,
		lines,
	});
}

/** Its own words, so a retry with the same id arrives once. */
const requestOf = ({ guest }: Visit, args: Args) =>
	`${guestsPlugin.id("say")}:${guest.guest}:${textOf(args, "request_id")}`;

async function say(visit: Visit, args: Args) {
	const rawChat = textOf(args, "chat");
	if (rawChat === "feed") return feedPost(visit, args);
	if (rawChat.startsWith("feed:"))
		return feedReply(visit, { ...args, postId: rawChat.slice(5) });
	const { guest, store, root } = visit;
	const chat = await chatFor(visit, args, "send");
	const text = textOf(args, "text");
	let seen = 0;
	if (!follows(visit, chat)) {
		const reader = await root.get(ChatWorker, { session: chat });
		seen = (await reader.page({}, root)).lines.at(-1)?.entry ?? 0;
	}
	await store.say(
		{
			guest: guest.guest,
			chat,
			seen,
			request: requestOf(visit, args),
			text,
			wake: callsAgent(text, await agentIn(chat, root)),
		},
		root,
	);
	const unread = waiting(store.known.value, guest.guest).find(
		(item) => item.chat === chat,
	);
	return posted(unread?.lines.length ?? 0);
}

async function places(own: RoamContext, kind: string) {
	const { list } = await own.get(RolePlaces, {
		under: PI_WORKSPACE,
		kind,
		containers: !kind,
		makes: "",
		activity: !!kind,
	});
	return (await until(list, () => true, own)).rows;
}
const nameOf = ({ kind, name }: Pick<RolePlaceRow, "kind" | "name">) =>
	kind === Pi.name ? "Global" : name || "Untitled";

async function chats(visit: Visit, args: Args) {
	const { own, store, guest, root } = visit;
	const words = wordsOf(textOf(args, "query"));
	const [projects, sessions] = await Promise.all([
		places(own, ""),
		places(own, SessionWorkspace.name),
	]);
	const found = sessions
		.filter((row) => matches(nameOf(row), words))
		.toSorted(
			(a, b) => (b.activity?.touchedAt ?? 0) - (a.activity?.touchedAt ?? 0),
		);
	const known = new Set<string>(sessions.map(({ workspace }) => workspace));
	// Chats it was brought into beyond its own access.
	const elsewhere = await Promise.all(
		store.known.value.follows
			.filter(
				(row) => row.guest === guest.guest && row.on && !known.has(row.chat),
			)
			.map(({ chat }) => describe(chat, root).catch(() => undefined)),
	);
	const line = (chat: string, name: string) =>
		`- ${chat} ${name}${follows(visit, chat as SessionId) ? " (you read along)" : ""}`;
	const shown = found.slice(0, CHATS);
	const groups = projects.flatMap((project) => {
		const inside = shown.filter(
			({ path }) => path.at(-2)?.workspace === project.workspace,
		);
		if (words.length && !inside.length) return [];
		return [
			[
				`Project ${project.workspace} ${nameOf(project)}`,
				...inside.map((row) => line(row.workspace, nameOf(row))),
			].join("\n"),
		];
	});
	const others = elsewhere.flatMap((at) =>
		at && matches(at.name, words) ? [line(at.chat, at.name)] : [],
	);
	return (
		[
			...groups,
			...(others.length ? [`Elsewhere\n${others.join("\n")}`] : []),
			...(found.length > CHATS
				? [`${found.length - CHATS} more: narrow it with query`]
				: []),
		].join("\n\n") || NO_CHATS
	);
}

async function start(visit: Visit, args: Args) {
	const { guest, store, own, root } = visit;
	if (!guest.may.agents) throw new Refusal(NO_AGENTS);
	const text = textOf(args, "text");
	const workspace = (textOf(args, "project") || guest.place) as WorkspaceId;
	const place = await own.get(Workspace, { workspace }).catch(() => undefined);
	if (!place?.makes || !mayMake(place.makes.value, SessionWorkspace))
		throw new Refusal(NO_PLACE);
	const request = requestOf(visit, args);
	const again = store.known.value.starts.find(
		(item) => item.request === request,
	);
	if (again) return started(again.chat);
	const made = await place.makeWorkspace!(
		{
			kind: SessionWorkspace.name,
			name:
				textOf(args, "name") ||
				(text.split("\n", 1)[0] ?? "").slice(0, NAME_CHARS),
			// Private would hide it from the people here, whatever new chats start as.
			input: { shared: true },
		},
		own,
	);
	const chat = made.workspace as unknown as SessionId;
	await store.started({ request, chat }, root);
	await store.say(
		{ guest: guest.guest, chat, seen: 0, request, text, wake: true },
		root,
	);
	await stepDown(guest.person, chat, root).catch((error: unknown) =>
		reportError("guests: still the admin of its new chat", error, root),
	);
	return started(chat);
}

const feedOf = (visit: Visit) => {
	const service = visit.feedBridge?.();
	if (!service) throw new Refusal("Feed plugin is not installed");
	return service;
};

const feedRequestOf = ({ guest }: Visit, args: Args) => {
	const raw = textOf(args, "request_id");
	return raw ? `${guestsPlugin.id("feed")}:${guest.guest}:${raw}` : undefined;
};

const formatFeedResult = (value: unknown) =>
	typeof value === "string" ? value : JSON.stringify(value, null, 2);

async function callFeed(
	visit: Visit,
	action: GuestFeedCall["action"],
	args: Record<string, unknown>,
) {
	const service = feedOf(visit);
	const result = await service.asGuest(
		{
			person: visit.guest.person,
			mayWakeAgents: visit.guest.may.agents,
			action,
			args,
		},
		visit.root,
	);
	return formatFeedResult(result);
}

async function feedRead(visit: Visit, args: Args) {
	const id = pendingFeed(visit);
	const result = await queryFeed(visit, args);
	if (id)
		await visit.store.collectFeed({ guest: visit.guest.guest, id }, visit.root);
	return result;
}

function queryFeed(visit: Visit, args: Args) {
	if (typeof args["postId"] === "string" && args["postId"].trim())
		return callFeed(visit, "thread", { postId: textOf(args, "postId") });
	if (typeof args["query"] === "string" && args["query"].trim())
		return callFeed(visit, "search", {
			query: textOf(args, "query"),
			...(typeof args["before"] === "string" ? { before: args["before"] } : {}),
			...(typeof args["limit"] === "number" ? { limit: args["limit"] } : {}),
		});
	if (args["notifications"] === true)
		return callFeed(visit, "notifications", {
			...(typeof args["before"] === "string" ? { before: args["before"] } : {}),
			...(typeof args["limit"] === "number" ? { limit: args["limit"] } : {}),
		});
	return callFeed(visit, "read", {
		...(typeof args["tab"] === "string" ? { tab: args["tab"] } : {}),
		...(typeof args["workspace"] === "string"
			? { workspace: args["workspace"] }
			: {}),
		...(typeof args["tag"] === "string" ? { tag: args["tag"] } : {}),
		...(typeof args["actorId"] === "string"
			? { actorId: args["actorId"] }
			: {}),
		...(typeof args["includeReplies"] === "boolean"
			? { includeReplies: args["includeReplies"] }
			: {}),
		...(typeof args["before"] === "string" ? { before: args["before"] } : {}),
		...(typeof args["limit"] === "number" ? { limit: args["limit"] } : {}),
	});
}

const feedPost = (visit: Visit, args: Args) => {
	const requestId = feedRequestOf(visit, args);
	const workspace = textOf(args, "workspace");
	const quoteOf = textOf(args, "quoteOf");
	const text = textOf(args, "text");
	if (quoteOf)
		return callFeed(visit, "quote", {
			postId: quoteOf,
			text,
			...(workspace ? { workspace } : {}),
			...(requestId ? { requestId } : {}),
		});
	return callFeed(visit, "post", {
		text,
		...(workspace ? { workspace } : {}),
		...(requestId ? { requestId } : {}),
	});
};

const feedReply = (visit: Visit, args: Args) => {
	const requestId = feedRequestOf(visit, args);
	const workspace = textOf(args, "workspace");
	return callFeed(visit, "reply", {
		postId: textOf(args, "postId"),
		text: textOf(args, "text"),
		...(workspace ? { workspace } : {}),
		...(requestId ? { requestId } : {}),
	});
};

const feedReact = (visit: Visit, args: Args) =>
	callFeed(visit, "react", {
		postId: textOf(args, "postId"),
		emoji: textOf(args, "emoji"),
	});

const feedDispatch = (visit: Visit, args: Args) => {
	const action = textOf(args, "action") || "read";
	switch (action) {
		case "read":
			return feedRead(visit, args);
		case "post":
			return feedPost(visit, args);
		case "reply":
			return feedReply(visit, args);
		case "react":
			return feedReact(visit, args);
		default:
			throw new Refusal(`Unknown feed action "${action}"`);
	}
};

const TOOLS: Record<string, (visit: Visit, args: Args) => Promise<string>> = {
	roam_read: read,
	roam_say: say,
	roam_chats: chats,
	roam_start: start,
	roam_docs: runDocsTool,
	roam_feed: feedDispatch,
	roam_feed_read: feedRead,
	roam_feed_post: feedPost,
	roam_feed_reply: feedReply,
	roam_feed_react: feedReact,
	roam_questions: ({ guest, own }) => {
		if (!guest.may.answer) throw new Refusal(NO_ANSWERS);
		return questions(own);
	},
	roam_answer: ({ guest, own }, args) => {
		if (!guest.may.answer) throw new Refusal(NO_ANSWERS);
		return answer(textOf(args, "question"), textOf(args, "text"), own);
	},
	roam_leave: async (visit, args) => {
		const chat = textOf(args, "chat") as SessionId;
		if (!follows(visit, chat)) throw new Refusal(NO_CHAT);
		await visit.store.leave({ guest: visit.guest.guest, chat }, visit.root);
		return LEFT;
	},
};

export async function runTool(tool: string, args: Args, visit: Visit) {
	const run = Object.hasOwn(TOOLS, tool) ? TOOLS[tool] : undefined;
	try {
		if (!run) throw new Refusal(NO_TOOL);
		return { text: await run(visit, args) };
	} catch (error) {
		if (error instanceof Refusal) return { error: error.message };
		throw error;
	}
}
