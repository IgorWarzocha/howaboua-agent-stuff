import {
	agentTool,
	arr,
	described,
	obj,
	opt,
	str,
} from "@earendil-works/pi-roam/v1";
import type { ConversationId, Tx } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CardsKind } from "../contract.ts";
import { CardShown, GuideRead } from "../plugin.ts";
import { checkCard } from "./check-card.ts";
import { asPart, guideFor, type Part } from "./guide.ts";
import {
	CARD,
	DRAW,
	DRAWN,
	PARTS,
	refused,
	unknownParts,
} from "./tool-copy.ts";

export const DRAW_TOOL = agentTool(CardsKind.name, "draw");
const PAGE = 32;

export const drawTool = defineTool({
	name: DRAW_TOOL,
	description: DRAW,
	parameters: obj({
		parts: opt(described(arr(str()), PARTS)),
		card: opt(described(str({ min: 1, max: 60_000 }), CARD)),
	}),
	structuredOutputSchema: str(),
	async execute({ card, parts }, api, context) {
		if (card !== undefined) {
			const problems = checkCard(card);
			const shown = problems.length === 0;
			const read = await api.commit(async (tx) => {
				if (shown)
					await tx.appendEntry(CardShown, api.conversationId, {
						data: { card },
					});
				return shown || (await guideRead(tx, api.conversationId)).any;
			}, context);
			if (!shown) throw new Error(refused(problems, !read));
			return answered(DRAWN);
		}
		if (!parts) throw new Error("parts or card required");
		const asked: Part[] = [];
		const unknown: string[] = [];
		for (const name of parts) {
			const part = asPart(name);
			if (part) asked.push(part);
			else if (part === undefined) unknown.push(name);
		}
		if (unknown.length) throw new Error(unknownParts(unknown));
		const text = await api.commit(async (tx) => {
			const read = await guideRead(tx, api.conversationId);
			await tx.appendEntry(GuideRead, api.conversationId, {
				data: { parts: asked },
			});
			return guideFor(asked, read);
		}, context);
		return answered(text || "You have these already, further up");
	},
});

/** What the guide told the agent since its context last started over. */
async function guideRead(tx: Tx, conversationId: ConversationId) {
	const parts = new Set<string>();
	let any = false;
	let page = await tx.scanEntries({ conversationId }, PAGE);
	for (;;) {
		for (const entry of page.items) {
			if (GuideRead.is(entry)) {
				any = true;
				for (const part of entry.data.parts) parts.add(part);
			}
			if (entry.head) return { any, parts };
		}
		if (!page.next) return { any, parts };
		page = await tx.scanEntries({ conversationId }, PAGE, page.next);
	}
}
