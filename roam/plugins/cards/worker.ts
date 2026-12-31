import { agentKind, contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	switchedTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CardsKind } from "./contract.ts";
import { cardsPlugin } from "./plugin.ts";
import { SuggestionSuppressors } from "./shared/roam-attention/attention.ts";
import { CardValidator } from "./shared/roam-cards/cards.ts";
import { PccToolPresentation } from "./shared/roam-pcc/tool-presentation.ts";
import { checkCard } from "./worker/check-card.ts";
import { createDrawTool, DRAW_TOOL } from "./worker/draw-tool.ts";
import { serveSharedCards } from "./worker/shared-state.ts";
import { stateTool } from "./worker/state-tool.ts";
import { DESCRIPTION, STANDING } from "./worker/tool-copy.ts";

export default defineFacet((host, self) => {
	serveSharedCards(host);
	const lastInteractiveEntry = new Map<ConversationKey, number>();
	const drawTool = createDrawTool((conversation, entryId) => {
		lastInteractiveEntry.set(conversation, entryId);
	});
	self.contribute(CardValidator, {
		validate: (code) => checkCard(code),
	});
	self.contribute(SuggestionSuppressors, (conversation, run) => {
		const id = lastInteractiveEntry.get(conversation);
		return id !== undefined && id >= run.first && id <= run.last;
	});
	// A card is full of quotes and dollar signs, which a cell would need escaped.
	contribute(host, cardsPlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			[DRAW_TOOL]: { alias: "cards", exposure: "direct" },
		});
	});
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: cardsPlugin.id("note"),
			sections: [
				section("cards", ({ agent }) =>
					agent.callable.some(({ name }) => name === DRAW_TOOL)
						? STANDING
						: undefined,
				),
			],
		}),
	]);
	switchedTools(self, CardsKind, [drawTool, stateTool], {
		name: agentKind(CardsKind.name),
		description: DESCRIPTION,
	});
});
