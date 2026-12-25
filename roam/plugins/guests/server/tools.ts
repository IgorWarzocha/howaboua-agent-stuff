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

async function read(visit: Visit, args: Args) {
	const { guest, store, root } = visit;
	if (args["chat"] === undefined) {
		const found = await store.collect({ guest: guest.guest }, root);
		return allNews(
			await Promise.all(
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
			),
		);
	}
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

const TOOLS: Record<string, (visit: Visit, args: Args) => Promise<string>> = {
	roam_read: read,
	roam_say: say,
	roam_chats: chats,
	roam_start: start,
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
