import { profileRow } from "@earendil-works/pi-roam/v1/web/preferences";
import { PersonPhoto, PictureRow } from "./picture-web.tsx";
import { PersonPicture } from "./shared/roam-person-picture/picture.ts";
import { AppBack } from "./app-back.tsx";
import {
	collectedByKey,
	defineFacet,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	Components,
	componentOf,
	interfaceHeading,
	LayersIcon,
	pageHold,
} from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { PageContextMenu } from "./context-menu.tsx";
import { ContextMenuActions, tweaks } from "./contract.ts";
import { QuoteTarget } from "./conversation.ts";
import { messages } from "./messages.ts";
import { PluginSettings } from "./shared/roam-settings-group/group.ts";

export default defineFacet((host, self) => {
	self.contribute(Components, [componentOf(PersonPicture, PersonPhoto)]);
	profileRow(self, {
		slot: "profile",
		part: tweaks.id("picture"),
		component: PictureRow,
	});
	host.serve(ContextMenuActions, {
		compose(table, { report }) {
			const actions = collectedByKey(table, (action) => action.id, report);
			return Array.from(actions.values(), ({ value }) => value).sort(
				(a, b) => a.order - b.order || a.id.localeCompare(b.id),
			);
		},
	});
	self.contribute(Translations, messages.translations);
	interfaceHeading(self, PluginSettings, {
		title: messages.message("pluginSettings"),
		icon: LayersIcon,
	});
	composerPart(self, {
		part: tweaks.id("quote-selection"),
		slot: "below",
		component: QuoteTarget,
	});
	pageHold(self, AppBack);
	pageHold(self, PageContextMenu);
});
