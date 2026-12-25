import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { cardsPlugin } from "./plugin.ts";

export const SWITCHES = ["draw"] as const;
export const CardsKind = cardsPlugin.thing(
	"tools",
	toolSwitches(SWITCHES, "Cards"),
);
