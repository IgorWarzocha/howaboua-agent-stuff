import {
	agentTool,
	arr,
	described,
	obj,
	opt,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationKey,
} from "@earendil-works/pi-roam/v1/harness";
import type { ConversationId, Tx } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CardsKind } from "../contract.ts";
import { MAX_REFS } from "../entities.ts";
import { CardShown, GuideRead } from "../plugin.ts";
import {
	SharedChoice,
	SharedItems,
	SharedNumber,
	validSharedNumber,
} from "../shared-state.ts";
import { checkCard } from "./check-card.ts";
import { bindEntities, entityGuide } from "./entities.ts";
import { asPart, guideFor, type Part } from "./guide.ts";
import { cardData, imageGuide } from "./images.ts";
import { STATE_TOOL } from "./state-tool.ts";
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
const INTERACTIVE_SYNTAX =
	/@ToAssistant\b|\b(?:Form|Input|TextArea|Select|RadioGroup|SegmentedControl|Checkbox|Slider|DatePicker|Button)\s*\(/;

function isInteractiveCard(
	card: string,
	shared?: readonly string[],
	sharedChoice?: SharedChoice,
	sharedNumber?: SharedNumber,
) {
	return (
		Boolean(shared?.length || sharedChoice || sharedNumber) ||
		INTERACTIVE_SYNTAX.test(card)
	);
}

function labelsFor(labels: string[], problems: string[]) {
	const trimmed = labels.map((label) => label.trim());
	if (trimmed.includes("") || new Set(trimmed).size !== trimmed.length)
		problems.push("Use distinct, nonblank checklist items and choice options.");
	return trimmed;
}

export function createDrawTool(
	onInteractive?: (conversation: ConversationKey, entryId: number) => void,
) {
	return defineTool({
		name: DRAW_TOOL,
		scope: "main",
		description: DRAW,
		parameters: obj({
			parts: opt(described(arr(str()), PARTS)),
			card: opt(described(str({ min: 1, max: 60_000 }), CARD)),
			refs: opt(arr(str(), { min: 1, max: MAX_REFS })),
			shared: opt(SharedItems),
			sharedChoice: opt(SharedChoice),
			sharedNumber: opt(SharedNumber),
		}),
		structuredOutputSchema: str(),
		async execute(
			{ card, parts, refs, shared, sharedChoice, sharedNumber },
			api,
			context,
		) {
			if (card !== undefined) {
				const problems = checkCard(card);
				const labels = shared && labelsFor(shared, problems);
				const choice = sharedChoice && {
					label: sharedChoice.label.trim(),
					options: labelsFor(sharedChoice.options, problems),
				};
				const number = sharedNumber && {
					...sharedNumber,
					label: sharedNumber.label.trim(),
				};
				if (choice?.label === "" || number?.label === "")
					problems.push("Give each shared control a nonblank label.");
				if (number && !validSharedNumber(number))
					problems.push(
						"Use min < max and a positive step. Both initial and max must be in range and on steps from min.",
					);
				const shown = problems.length === 0;
				const outcome = await api.commit(async (tx) => {
					if (!shown)
						return {
							read: (await guideRead(tx, api.conversationId)).any,
							entryId: undefined as number | undefined,
						};
					const data = await cardData(tx, api.conversationId, card);
					if (refs)
						data.refs = await bindEntities(tx, api.conversationId, refs);
					if (labels) data.shared = labels;
					if (choice) data.sharedChoice = choice;
					if (number) data.sharedNumber = number;
					const entry = await tx.appendEntry(CardShown, api.conversationId, {
						data,
					});
					return { read: true, entryId: entry.id };
				}, context);
				if (!shown) throw new Error(refused(problems, !outcome.read));
				const entryId = outcome.entryId!;
				if (isInteractiveCard(card, labels, choice, number))
					onInteractive?.(conversationKey(api.conversationId), entryId);
				const hasShared = Boolean(labels?.length || choice || number);
				return answered(
					hasShared
						? `${DRAWN} (entry ${entryId}; call ${STATE_TOOL} to read shared state)`
						: DRAWN,
				);
			}
			if (refs || shared || sharedChoice || sharedNumber)
				throw new Error(
					"Mention chips and shared controls go with card, not parts",
				);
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
				const guide = [guideFor(asked, read)];
				if (asked.includes("Image"))
					guide.push(await imageGuide(tx, api.conversationId));
				if (asked.includes("Entity"))
					guide.push(await entityGuide(tx, api.conversationId));
				await tx.appendEntry(GuideRead, api.conversationId, {
					data: { parts: asked },
				});
				return guide.join("\n");
			}, context);
			return answered(text);
		},
	});
}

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
