import {
	contribute,
	defineFacet,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	SmartToyIcon,
	KeyIcon,
	requestForm,
	thingPage,
} from "@earendil-works/pi-roam/v1/web";
import { ConnectRequest, DiscaKind } from "./contract.ts";
import { messages, settingsMessages } from "./messages.ts";
import { discaPlugin } from "./plugin.ts";
import { ConnectDescription, ConnectForm } from "./ui/connect-form.tsx";
import { DiscaSettings } from "./ui/settings.tsx";

export default defineFacet((host, self) => {
	thingPage(self, DiscaKind, {
		title: messages.message("kindTitle"),
		icon: SmartToyIcon,
		views: [],
		configuration: true,
		settings: { component: DiscaSettings },
	});
	requestForm(self, ConnectRequest, ConnectForm, {
		title: messages.message("requestTitle"),
		icon: KeyIcon,
		description: ConnectDescription,
		keepDraft: true,
	});
	self.contribute(Translations, messages.translations);
	// One object contributes to a registry once.
	contribute(host, discaPlugin.id("settings-texts"), (part) => {
		part.contribute(Translations, settingsMessages.translations);
	});
});
