// What a guest may open and who may call it. Roam's own roles decide: each guest is a person there.
import {
	type CallerKey,
	type PersonId,
	Pi,
	type SessionId,
	type ThingId,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	People,
	SessionAccess,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import type { Callable } from "../contract.ts";
import { placeOf } from "../place.ts";
import { guestsPlugin, type RoamContext } from "../plugin.ts";
import type { Guest, State } from "./state.ts";

export const keyOf = (person: PersonId): CallerKey =>
	callerKey({ kind: "person", person } as Parameters<typeof callerKey>[0]);

export async function personMay(
	person: PersonId,
	what: "read" | "send",
	session: SessionId,
	root: RoamContext,
) {
	const { answer } = await root.get(SessionAccess, {
		session,
		callerKey: keyOf(person),
	});
	const now = await until(answer, () => true, root);
	return !!now?.ticks.includes(what);
}

/** Whether a person may bring this guest into chats. */
export async function mayCall(
	person: PersonId,
	{ guest, place }: Pick<Guest, "guest" | "place">,
	root: RoamContext,
) {
	const things = await root.get(Things, {});
	const answer = await things.answerOf(
		{ workspace: place, thing: guest, callerKey: keyOf(person) },
		root,
	);
	return !!answer?.ticks.includes("call");
}

/** Those an agent in this chat may tag: guests that may write there or were brought in before. */
export async function reachable(
	{ guests, follows }: State,
	chat: SessionId,
	root: RoamContext,
): Promise<Callable[]> {
	const found = await Promise.all(
		guests.map(
			async ({ guest, person, may }) =>
				may.agents &&
				(follows.some((row) => row.guest === guest && row.chat === chat) ||
					(await personMay(person, "send", chat, root))),
		),
	);
	return guests.flatMap(({ guest, name, about }, index) =>
		found[index] ? [{ guest, name, about }] : [],
	);
}

/** The guest as a person of this Roam, with the access of an editor where it was made. Renames it too. */
export async function enroll(
	guest: ThingId,
	name: string,
	place: WorkspaceId,
	root: RoamContext,
) {
	const people = await root.get(People, {});
	const [row] = await people.syncPluginPeople(
		{ source: rosterOf(guest), members: [{ subject: guest, name }] },
		root,
	);
	if (!row) throw new Error("Roam made no person for this guest");
	return { person: row.person, place };
}
export async function admit(
	{ person, place }: Pick<Guest, "person" | "place">,
	root: RoamContext,
) {
	const at = await root.get(Workspace, { workspace: place });
	if (!at.setRole) throw new Error("Can't give a guest access here");
	await at.setRole({ party: { kind: "person", person }, role: "editor" }, root);
}
/** Its person goes, and every access with it. */
export async function dismiss(guest: ThingId, root: RoamContext) {
	const people = await root.get(People, {});
	await people.syncPluginPeople({ source: rosterOf(guest), members: [] }, root);
}
const rosterOf = (guest: ThingId) => ({
	plugin: guestsPlugin.name,
	provider: "guests",
	scope: guest,
});

/** What a chat is called and where it is. */
export async function describe(session: SessionId, root: RoamContext) {
	const read = async (workspace: WorkspaceId) => {
		const held = await root.get(Workspace, { workspace });
		return until(held.info, () => true, root);
	};
	const { name, parent } = await read(placeOf(session));
	const above = parent ? await read(parent) : undefined;
	return {
		chat: session,
		name: name || "Untitled",
		place: above && above.kind !== Pi.name ? above.name : "",
	};
}

/** False when the chat is archived or gone. */
export const isLive = (session: SessionId, root: RoamContext) =>
	isOpen(placeOf(session), root);
export async function isOpen(workspace: WorkspaceId, root: RoamContext) {
	const things = await root.get(Things, {});
	const [state] = await things.archivedOf({ workspaces: [workspace] }, root);
	return !!state && !state.archived;
}
