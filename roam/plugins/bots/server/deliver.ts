// Puts a message in front of a bot, or a bot's answer into the chat it came from.
import {
	PublicBase,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { BotPost, type ChatNews, FromChat } from "../contract.ts";
import { botsPlugin, type RoamContext } from "../plugin.ts";
import { placeOf } from "../place.ts";
import { news } from "../tool-copy.ts";
import type { Outgoing } from "./state.ts";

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

/** Empty when this Roam has no public address. */
export async function linkTo(session: SessionId, root: RoamContext) {
	const { base } = await root.get(PublicBase, {});
	const at = await until(base, () => true, root);
	return at ? `${at.replace(/\/$/, "")}/at/w/${session}` : "";
}

/** False when the session is archived or gone. */
export function deliver(
	item: Outgoing,
	botName: string,
	target: SessionId,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<boolean> {
	return runtime.host.root(async (root) => {
		const things = await root.get(Things, {});
		const [state] = await things.archivedOf(
			{ workspaces: [placeOf(target)] },
			root,
		);
		if (!state || state.archived) return false;
		const control = await root.get(SessionControl, { session: target });
		const { id: requestId, bot, chat, lines, by, before, older, text } = item;
		if (!item.toBot) {
			await control.send(
				{
					text,
					author: { kind: "agent", session: bot, name: botName },
					entry: { kind: BotPost.kind, data: { bot, text } },
					requestId,
					// Into the work under way, so the agent there can still use it.
					whenBusy: "steer",
				},
				root,
			);
			return true;
		}
		const { name, place } = await describe(chat, root);
		const tagged = by === null ? {} : { by, before };
		await control.send(
			{
				text: news({
					chat,
					name,
					place,
					link: await linkTo(chat, root),
					before,
					older,
					lines,
					...(by === null ? {} : { by }),
				}),
				author: { kind: "plugin", plugin: botsPlugin.name, name },
				entry: {
					kind: FromChat.kind,
					data: {
						request: requestId,
						chat,
						name,
						lines,
						...tagged,
					} satisfies ChatNews,
				},
				requestId,
				whenBusy: "followUp",
			},
			root,
		);
		return true;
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
