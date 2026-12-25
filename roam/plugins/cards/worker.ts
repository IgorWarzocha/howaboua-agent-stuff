import { agentKind, contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	switchedTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CardsKind } from "./contract.ts";
import { cardsPlugin } from "./plugin.ts";
import { PccToolPresentation } from "./shared/tool-presentation.ts";
import { DRAW_TOOL, drawTool } from "./worker/draw-tool.ts";
import { DESCRIPTION, STANDING } from "./worker/tool-copy.ts";

export default defineFacet((host, self) => {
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
	switchedTools(self, CardsKind, [drawTool], {
		name: agentKind(CardsKind.name),
		description: DESCRIPTION,
	});
});
