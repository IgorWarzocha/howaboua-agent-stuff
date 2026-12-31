// Puts a message in front of a bot, or a bot's answer into the chat it came from.
import {
	PublicBase,
	type SessionId,
	type Static,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	ChatWorker,
	type ChatNews,
	DirectMessage,
	FeedWake,
	FromChat,
	JobTurn,
	type Turn,
	WakeUp,
} from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import { placeOf } from "../place.ts";
import { directMessageText, feedWakeText, news } from "../tool-copy.ts";
import type { Outgoing } from "./state.ts";

type Entry = Static<typeof Turn>["entry"];

/** What a chat is called and where it is. */
export async function describe(session: SessionId, root: RoamContext) {
	const read = async (workspace: WorkspaceId) => {
		const held = await root.get(Workspace, { workspace });
		return until(held.info, () => true, root);
	};
	const { name, parent } = await read(placeOf(session));
	return {
		name: name || "Untitled",
		place: parent ? (await read(parent)).name : "",
		parent,
	};
}

/** What a chat's own agent is called there. Empty: only Pi. */
export const agentIn = async (session: SessionId, root: RoamContext) =>
	(await root.get(ChatWorker, { session })).agent({}, root);

/** Empty when this Roam has no public address. */
export async function linkTo(session: SessionId, root: RoamContext) {
	const { base } = await root.get(PublicBase, {});
	const at = await until(base, () => true, root);
	return at ? `${at.replace(/\/$/, "")}/at/w/${session}` : "";
}

/** `gone`: the session is archived or removed. The others are how the bot took it. */
export function deliver(
	item: Outgoing,
	botName: string,
	target: SessionId,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<"arrived" | "gone" | "busy" | "known"> {
	return runtime.host.root(async (root) => {
		const things = await root.get(Things, {});
		const [state] = await things.archivedOf(
			{ workspaces: [placeOf(target)] },
			root,
		);
		if (!state || state.archived) return "gone";
		const { id: requestId, bot, chat, lines, by, before, older, text } = item;
		if (!item.toBot) {
			const { wake } = item;
			const there = await root.get(ChatWorker, { session: target });
			const arrived = await there.post(
				{ bot, name: botName, text, request: requestId, wake },
				root,
			);
			return arrived ? "arrived" : "busy";
		}
		const home = await root.get(ChatWorker, { session: target });
		const start = async (from: string, said: string, entry: Entry) => {
			const how = await home.turn(
				{ from, text: said, entry, request: requestId },
				root,
			);
			return how === "started" ? "arrived" : how;
		};
		if (item.feed)
			return start("Feed", feedWakeText(item.feed), {
				kind: FeedWake.kind,
				data: item.feed,
			});
		if (item.direct)
			return start(`@${item.direct.fromName}`, directMessageText(item.direct), {
				kind: DirectMessage.kind,
				data: item.direct,
			});
		if (item.job || item.woke)
			return start(
				"Bots",
				text,
				item.job
					? { kind: JobTurn.kind, data: item.job }
					: { kind: WakeUp.kind, data: {} },
			);
		const { name, place } = await describe(chat, root);
		const tagged = by === null ? {} : { by, before };
		const told = news({
			chat,
			name,
			place,
			link: await linkTo(chat, root),
			agent: await agentIn(chat, root).catch(() => ""),
			before,
			older,
			lines,
			...(by === null ? {} : { by }),
		});
		return start(name, told, {
			kind: FromChat.kind,
			data: {
				request: requestId,
				chat,
				name,
				lines,
				...tagged,
			} satisfies ChatNews,
		});
	}, ctx);
}

export function isWorking(
	session: SessionId,
	runtime: ServerRuntime,
	ctx: RoamContext,
) {
	return runtime.host.root(async (root) => {
		const control = await root.get(SessionControl, { session });
		return (await control.answer({}, root)).state === "working";
	}, ctx);
}

export function stop(
	session: SessionId,
	runtime: ServerRuntime,
	ctx: RoamContext,
) {
	return runtime.host.root(async (root) => {
		await (await root.get(SessionControl, { session })).stop({}, root);
	}, ctx);
}
