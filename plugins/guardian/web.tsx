import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	PolicyIcon,
	requestForm,
	thingPage,
} from "@earendil-works/pi-roam/v1/web";
import { ShareParts } from "@earendil-works/pi-roam/v1/web/things";
import { ApprovalForm, ApprovalTitle } from "./approval.tsx";
import { ApprovalRequest, GuardianKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { guardianPlugin } from "./plugin.ts";
import { GuardianMake, GuardianSettings } from "./settings.tsx";
import { GuardianShareNote } from "./share.tsx";
import { GuardianActionCatalog } from "./shared/roam-guardian-policy/policy.ts";

export default defineFacet((host, self) => {
	host.serve(GuardianActionCatalog, {
		compose: (table) => table.flatMap(({ value }) => value ?? []),
	});
	thingPage(self, GuardianKind, {
		title: messages.message("kindTitle"),
		icon: PolicyIcon,
		views: [],
		configuration: true,
		make: { component: GuardianMake },
		settings: { component: GuardianSettings },
	});
	requestForm(self, ApprovalRequest, ApprovalForm, {
		title: messages.message("approvalTitle"),
		icon: PolicyIcon,
		description: ApprovalTitle,
	});
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: guardianPlugin.id("share"),
			order: 20,
			component: GuardianShareNote,
		},
		{
			slot: "invite",
			part: guardianPlugin.id("invite"),
			order: 20,
			component: GuardianShareNote,
		},
	]);
	self.contribute(Translations, messages.translations);
});
