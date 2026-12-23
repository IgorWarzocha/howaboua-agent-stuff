import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	PolicyIcon,
	requestForm,
	thingPage,
} from "@earendil-works/pi-roam/v1/web";
import { ApprovalForm, ApprovalTitle } from "./approval.tsx";
import { ApprovalRequest, GuardianKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { GuardianSettings } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, GuardianKind, {
		title: messages.message("kindTitle"),
		icon: PolicyIcon,
		views: [],
		configuration: true,
		settings: { component: GuardianSettings },
	});
	requestForm(self, ApprovalRequest, ApprovalForm, {
		title: messages.message("approvalTitle"),
		icon: PolicyIcon,
		description: ApprovalTitle,
	});
	self.contribute(Translations, messages.translations);
});
