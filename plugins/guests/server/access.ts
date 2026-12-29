// What a guest may open and who may call it. Roam's own roles decide: each guest is a person there.
import {
	type CallerKey,
	Group,
	type GroupId,
	PI_WORKSPACE,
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

/** The guest is a person of this Roam. */
export async function enroll(guest: ThingId, name: string, root: RoamContext) {
	const people = await root.get(People, {});
	const [row] = await people.syncPluginPeople(
		{ source: rosterOf(guest), members: [{ subject: guest, name }] },
		root,
	);
	if (!row) throw new Error("Roam made no person for this guest");
	return row.person;
}
/**
 * The access of an editor where it lives. A group of its own holds it: a person with a role would stand in every @ list
 * a second time, as somebody who can't be called. Without the group all of that access is gone.
 */
export async function admit(
	person: PersonId,
	name: string,
	place: WorkspaceId,
	root: RoamContext,
) {
	const at = await root.get(Workspace, { workspace: place });
	if (!at.makeGroup || !at.setRole)
		throw new Error("Can't give a guest access here");
	const group = await at.makeGroup({ name }, root);
	try {
		const held = await root.get(Group, { group });
		await held.addMember?.({ person }, root);
		await at.setRole({ party: { kind: "group", group }, role: "editor" }, root);
	} catch (error) {
		await shutOut(group, root);
		throw error;
	}
	return group;
}
/** Roam makes whoever starts a chat its admin. A guest has its group's access there, like everywhere else. */
export async function stepDown(
	person: PersonId,
	chat: SessionId,
	root: RoamContext,
) {
	const at = await root.get(Workspace, { workspace: placeOf(chat) });
	await at.unsetRole?.({ party: { kind: "person", person } }, root);
}
export async function rename(
	{ guest, group }: Pick<Guest, "guest" | "group">,
	name: string,
	root: RoamContext,
) {
	await enroll(guest, name, root);
	const held = await root.get(Group, { group }).catch(() => undefined);
	await held?.renameGroup?.({ name }, root);
}
/** Works from the top, also for a place that is archived. One that was deleted took the group along. */
export async function shutOut(group: GroupId, root: RoamContext) {
	const held = await root.get(Group, { group }).catch(() => undefined);
	if (!held) return;
	const top = await root.get(Workspace, { workspace: PI_WORKSPACE });
	await top.removeGroup?.({ group }, root);
}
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
export async function isLive(session: SessionId, root: RoamContext) {
	const things = await root.get(Things, {});
	const [state] = await things.archivedOf(
		{ workspaces: [placeOf(session)] },
		root,
	);
	return !!state && !state.archived;
}
