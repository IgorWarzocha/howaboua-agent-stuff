import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { CardsKind, SWITCHES } from "./contract.ts";
import { cardsPlugin } from "./plugin.ts";
import { serveFrames } from "./server/frames.ts";
import { CardValidator } from "./shared/roam-cards/cards.ts";
import { checkCard } from "./worker/check-card.ts";

const Switches = cardsPlugin.thingValue(
	CardsKind,
	"switches",
	switchesValue(SWITCHES),
);

export default defineFacet((host, self) => {
	serveToolSwitches(host, CardsKind, SWITCHES, Switches);
	serveFrames(host);
	self.contribute(CardValidator, {
		validate: (code) => checkCard(code),
	});
});
