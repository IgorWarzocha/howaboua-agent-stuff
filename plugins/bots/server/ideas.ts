// A bot suggests another one. Somebody says yes in the Inbox and it is there, next to the one that had the idea.
import { type PersonId, sessionOf } from "@earendil-works/pi-roam/v1";
import {
	makeThing,
	makeWorkspace,
	raiseAsServer,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BotKind, ChatWorker, type Idea, NewBot, Told } from "../contract.ts";
import { placeOf } from "../place.ts";
import type { RoamContext, RoamFacetHost } from "../plugin.ts";
import { ideaNo, ideaYes } from "../tool-copy.ts";
import { describe } from "./deliver.ts";
import { handleEach, outcomeOf, type Store } from "./requests.ts";
import { isTaken } from "./state.ts";

async function make(
	{ id, bot, name, about, why, home }: Idea,
	person: PersonId,
	store: Store,
	root: RoamContext,
) {
	const things = await root.get(Things, {});
	const by = { kind: "person", person } as const;
	let session = home;
	// A name taken meanwhile: the two find another one together.
	const handle = isTaken(store.known.value, name, home ?? undefined)
		? ""
		: name;
	if (!session) {
		const { parent } = await describe(bot, root);
		// What works for the one that had the idea works for this one too.
		const suggested = await root.get(ChatWorker, { session: bot });
		const model = await suggested.model({}, root);
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: parent ?? (await things.pi({}, root)),
				name,
				input: model ? { model } : {},
				by,
			},
			root,
		);
		session = sessionOf(workspace);
		await store.homeOf({ id, home: session }, root);
	}
	await makeThing(
		things,
		BotKind,
		{
			workspace: placeOf(session),
			name,
			input: { handle, about, idea: why },
			by,
			key: id,
		},
		root,
	);
}

export const followIdeas = (host: RoamFacetHost) =>
	handleEach(
		host,
		"ideas",
		({ ideas }) => ideas.map((item) => ({ key: item.id, item })),
		async (idea, store, root) => {
			const { id, bot, name, about, why } = idea;
			const { request } = await raiseAsServer(
				await root.get(Things, {}),
				NewBot,
				{
					workspace: placeOf(bot),
					input: { name, about },
					why,
					by: { kind: "agent", session: bot },
					key: id,
				},
				root,
			);
			const outcome = await outcomeOf(request, root);
			if (!outcome) return;
			const person = outcome.answers?.at(-1)?.person as PersonId | undefined;
			const yes = outcome.kind === "resolved" && person;
			if (yes) await make(idea, person, store, root);
			await store.forgetIdea({ id }, root);
			if (!yes && outcome.kind !== "declined") return;
			const home = await root.get(ChatWorker, { session: bot });
			await home.tell(
				{
					from: "Bots",
					text: yes ? ideaYes(name) : ideaNo(name),
					entry: {
						kind: Told.kind,
						data: { line: yes ? "made" : "declined", name },
					},
					request: `${id}:told`,
				},
				root,
			);
		},
	);
