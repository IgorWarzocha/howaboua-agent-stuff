// Who may tag which bot: a person every bot whose chat they may write in, an agent the bots of its own project.
import {
	type CallerKey,
	invalid,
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
	const others = bots.flatMap(({ session, name }) =>
		session === chat || !name ? [] : [{ session, name, about: "" }],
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

/** Direct messages use the Pi's bot directory, never chat membership or project access. */
export async function directPeers(
	bots: State["bots"],
	sender: SessionId,
	root: RoamContext,
) {
	const own = bots.find((bot) => bot.session === sender);
	if (!own) throw invalid("args", "Only bots can use direct bot messaging");
	if (!own.may.agents)
		throw invalid("args", "You have 'Talk with other agents' switched off");
	if (!own.name)
		throw invalid(
			"args",
			"Set your name with introduce_yourself before messaging other bots",
		);
	const candidates = bots.filter((bot) => bot.name && bot.may.agents);
	const things = await root.get(Things, {});
	const archived = await things.archivedOf(
		{ workspaces: candidates.map(({ session }) => placeOf(session)) },
		root,
	);
	const live = new Set(
		archived.filter((row) => !row.archived).map((row) => row.workspace),
	);
	if (!live.has(placeOf(sender))) return [];
	return candidates.filter(
		(bot) => bot.session !== sender && live.has(placeOf(bot.session)),
	);
}
