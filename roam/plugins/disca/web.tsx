import {
	contribute,
	defineFacet,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	KeyIcon,
	requestForm,
	SmartToyIcon,
	thingPage,
} from "@earendil-works/pi-roam/v1/web";
import { ShareParts } from "@earendil-works/pi-roam/v1/web/things";
import { ConnectRequest, DiscaKind } from "./contract.ts";
import { DISCA_ACTION_CATALOG } from "./guardian-policy.ts";
import { messages, settingsMessages } from "./messages.ts";
import { discaPlugin } from "./plugin.ts";
import { GuardianActionCatalog } from "./shared/roam-guardian-policy/policy.ts";
import { ConnectDescription, ConnectForm } from "./ui/connect-form.tsx";
import { ResidentProfile } from "./shared/roam-resident/profile.ts";
import { ProfileLink } from "./ui/profile-link.tsx";
import { DiscaSettings } from "./ui/settings.tsx";
import { DiscaShareNote } from "./ui/share-note.tsx";

export default defineFacet((host, self) => {
	self.contribute(ResidentProfile, ProfileLink);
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
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: discaPlugin.id("share"),
			order: 20,
			component: DiscaShareNote,
		},
		{
			slot: "invite",
			part: discaPlugin.id("share-invite"),
			order: 20,
			component: DiscaShareNote,
		},
	]);
	self.contribute(GuardianActionCatalog, DISCA_ACTION_CATALOG);
	self.contribute(Translations, messages.translations);
	// One object contributes to a registry once.
	contribute(host, discaPlugin.id("settings-texts"), (part) => {
		part.contribute(Translations, settingsMessages.translations);
	});
});
