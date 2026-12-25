import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, ViewAgendaIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { CardsKind, SWITCHES } from "./contract.ts";
import { messages } from "./messages.ts";
import { CardShown, GuideRead } from "./plugin.ts";
import { CardEntry } from "./web/card-entry.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	entryRenderer(self, CardShown, CardEntry);
	entryRenderer(self, GuideRead, () => null);
	switchesPage(self, CardsKind, {
		makeRow: CheckRow,
		title: messages.message("title"),
		icon: ViewAgendaIcon,
		switches: SWITCHES,
		note: messages.message("note"),
		hiddenLine: messages.message("hidden"),
		labels: { draw: { label: messages.message("draw") } },
	});
});
