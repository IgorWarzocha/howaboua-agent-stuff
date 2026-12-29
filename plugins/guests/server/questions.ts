// Questions from agents that wait in the Inbox, as far as a guest can answer them.
import {
	checkValue,
	Question,
	Request,
	type RequestId,
	RequestInbox,
	type RequestView,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { RoamContext } from "../plugin.ts";
import { NO_CHOICE, NO_QUESTION, NO_QUESTIONS, SETTLED } from "../tool-copy.ts";
import { Refusal } from "./refusal.ts";

const LIMIT = 50;
/** The Bots plugin's, by name: it doesn't have to be there. */
const FROM_BOTS = "howaboua.bots.question";
const NEW_BOT = "howaboua.bots.new-bot";
const YES = "Make it";
const NO = "No thanks";

type Form = { question: string; choices?: readonly string[] | undefined };

/** Undefined for what only a person can decide, such as access. */
function formOf({
	type,
	available,
	input,
	description,
}: RequestView): Form | undefined {
	if (!available) return;
	if (type === Question.name && checkValue(Question.input, input) === undefined)
		return input as unknown as Form;
	if (type === FROM_BOTS) {
		const { title, question } = input as { title: string; question: string };
		return { question: `${title}: ${question}` };
	}
	if (type === NEW_BOT) return { question: description, choices: [YES, NO] };
	return;
}
const waits = ({ canAnswer, youAnswered, expiresAt }: RequestView) =>
	canAnswer && !youAnswered && expiresAt > Date.now();

export async function questions(ctx: RoamContext) {
	const inbox = await ctx.get(RequestInbox, {});
	const { rows } = await inbox.actionablePage({ limit: LIMIT }, ctx);
	const found = rows.flatMap((view) => {
		const form = formOf(view);
		if (!form || !waits(view)) return [];
		const { request, place, why } = view;
		return [
			[
				`${request}${place && ` (${place})`}`,
				form.question,
				...(why && !form.question.includes(why) ? [`Why: ${why}`] : []),
				...(form.choices ? [`Choices: ${form.choices.join(" | ")}`] : []),
			].join("\n"),
		];
	});
	return found.join("\n\n") || NO_QUESTIONS;
}

export async function answer(id: string, text: string, ctx: RoamContext) {
	const request = id as RequestId;
	const held = await ctx.get(Request, { request }).catch(() => undefined);
	const view = await held?.read?.({}, ctx).catch(() => undefined);
	const form = view && formOf(view);
	const responder = held && withTicks(held, "respond");
	if (!form || !waits(view) || !responder) throw new Refusal(NO_QUESTION);
	if (form.choices && !form.choices.includes(text))
		throw new Refusal(NO_CHOICE);
	if (view.type === NEW_BOT)
		await (text === YES
			? responder.answer({ answer: {} }, ctx)
			: responder.decline({}, ctx));
	else await responder.answer({ answer: { text } }, ctx);
	return SETTLED;
}
