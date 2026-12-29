// Who may tag which bot: a person every bot whose chat they may write in, an agent the bots of its own project.
import {
	type CallerKey,
	type PersonId,
	type SessionId,
	until,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	SessionAccess,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import type { Bot } from "../contract.ts";
import { placeOf } from "../place.ts";
import type { RoamContext } from "../plugin.ts";
import { describe } from "./deliver.ts";
import type { State } from "./state.ts";

export const keyOf = (person: PersonId): CallerKey =>
	callerKey({ kind: "person", person } as Parameters<typeof callerKey>[0]);

export const mayWrite = (answer: { ticks: readonly string[] } | null) =>
	!!answer?.ticks.includes("send");

export async function personMay(
	person: PersonId,
	session: SessionId,
	root: RoamContext,
) {
	const access = await root.get(SessionAccess, {
		session,
		callerKey: keyOf(person),
	});
	return mayWrite(await until(access.answer, () => true, root));
}

export async function reachable(
	bots: readonly Bot[],
	chat: SessionId,
	known: ReadonlySet<SessionId>,
	root: RoamContext,
) {
	const others = bots.flatMap(({ session, name, about }) =>
		session === chat || !name ? [] : [{ session, name, about }],
	);
	if (!others.length) return [];
	const { parent } = await describe(chat, root);
	const found = await Promise.all(
		others.map(
			async ({ session }) =>
				// Somebody brought it into this chat before.
				known.has(session) ||
				(await describe(session, root).catch(() => undefined))?.parent ===
					parent,
		),
	);
	return others.filter((_, index) => found[index]);
}

/**
 * Live, non-archived, named peer bots reachable from `sender` via same parent
 * workspace/project or an active (`on: true`) shared/cross-chat follow.
 */
export async function reachablePeers(
	state: State,
	sender: SessionId,
	root: RoamContext,
): Promise<State["bots"]> {
	const candidates = state.bots.filter(
		(bot) => bot.session !== sender && bot.name !== "",
	);
	if (!candidates.length) return [];
	const things = await root.get(Things, {});
	const archived = await things.archivedOf(
		{ workspaces: candidates.map(({ session }) => placeOf(session)) },
		root,
	);
	const live = new Set(
		archived.filter((row) => !row.archived).map((row) => row.workspace),
	);
	const alive = candidates.filter((bot) => live.has(placeOf(bot.session)));
	if (!alive.length) return [];

	const senderFollows = new Set<SessionId>();
	const followsSender = new Set<SessionId>();
	for (const row of state.follows) {
		if (!row.on) continue;
		if (row.bot === sender) senderFollows.add(row.chat);
		if (row.chat === sender) followsSender.add(row.bot);
	}
	const senderParent =
		(await describe(sender, root).catch(() => undefined))?.parent ?? null;

	const checks = await Promise.all(
		alive.map(async (bot) => {
			if (followsSender.has(bot.session) || senderFollows.has(bot.session))
				return true;
			if (
				state.follows.some(
					(row) =>
						row.on && row.bot === bot.session && senderFollows.has(row.chat),
				)
			)
				return true;
			if (senderParent === null) return false;
			return (
				(await describe(bot.session, root).catch(() => undefined))?.parent ===
				senderParent
			);
		}),
	);
	return alive.filter((_, index) => checks[index]);
}
