import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage, ViewAgendaIcon } from "@earendil-works/pi-roam/v1/web";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { CardsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { CardShown, GuideRead } from "./plugin.ts";
import { CardRenderer } from "./shared/roam-cards/cards.ts";
import { CardEntry } from "./web/card-entry.tsx";
import { FeedCard } from "./web/feed-card.tsx";
import { CardsMake, CardsSettings } from "./web/settings.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	entryRenderer(self, CardShown, CardEntry);
	entryRenderer(self, GuideRead, () => null);
	self.contribute(CardRenderer, {
		render: (props) => <FeedCard {...props} />,
	});
	// switchesPage always renders ManageRow; cards intentionally exposes no agent switch tools.
	thingPage(self, CardsKind, {
		title: messages.message("title"),
		icon: ViewAgendaIcon,
		views: [],
		configuration: true,
		make: { component: CardsMake },
		settings: { component: CardsSettings },
		hiddenLine: messages.message("hidden"),
	});
});
