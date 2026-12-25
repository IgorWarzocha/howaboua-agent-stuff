// Who may tag which bot: a person every bot whose chat they may write in, an agent the bots of its own project.
import {
	type CallerKey,
	type PersonId,
	type SessionId,
	until,
} from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import type { Bot } from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import { describe } from "./deliver.ts";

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
