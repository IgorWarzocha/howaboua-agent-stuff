// Puts a bot's question in the Inbox once and brings the answer back to its job.
import { raiseAsServer, Things } from "@earendil-works/pi-roam/v1/server";
import { Question } from "../contract.ts";
import { placeOf } from "../place.ts";
import type { RoamFacetHost } from "../plugin.ts";
import { DECLINED } from "../tool-copy.ts";
import { handleEach, outcomeOf } from "./requests.ts";

export const followQuestions = (host: RoamFacetHost) =>
	handleEach(
		host,
		"questions",
		({ jobs }) =>
			jobs.flatMap((item) =>
				item.state === "waiting" && item.question
					? [{ key: item.question, item }]
					: [],
			),
		async ({ bot, id, title, says, question }, store, root) => {
			// The bot tells its job itself what came of it, so Roam's own notice to it isn't needed.
			const { request } = await raiseAsServer(
				await root.get(Things, {}),
				Question,
				{
					workspace: placeOf(bot),
					input: { job: id, title, question: says },
					why: says,
					by: { kind: "agent", session: bot },
					// The same after a restart, so nobody is asked twice.
					key: question,
				},
				root,
			);
			await store.askedJob({ question, request }, root);
			const outcome = await outcomeOf(request, root);
			const said = outcome?.answers?.at(-1)?.answer as
				| { text: string }
				| undefined;
			if (outcome?.kind === "resolved" && said)
				await store.answerJob({ question, text: said.text }, root);
			else if (outcome?.kind === "declined")
				await store.answerJob({ question, text: DECLINED }, root);
		},
	);
