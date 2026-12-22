import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	PlugConnectIcon,
	requestForm,
	thingPage,
} from "@earendil-works/pi-roam/v1/web";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { McpServerKind } from "./contract.ts";
import { AppNote, AppShown } from "./entries.ts";
import { messages } from "./messages.ts";
import { QuestionRequest, SkillRequest } from "./requests.ts";
import { AppEntry } from "./web/app-entry.tsx";
import { ServerMake } from "./web/make.tsx";
import { QuestionDescription, QuestionForm } from "./web/question-form.tsx";
import { ServerSettings, ServerStatus } from "./web/settings.tsx";
import { SkillDescription, SkillForm } from "./web/skill-form.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, McpServerKind, {
		title: messages.message("kindTitle"),
		icon: PlugConnectIcon,
		views: [],
		configuration: true,
		make: { component: ServerMake },
		settings: { component: ServerSettings },
		status: { component: ServerStatus },
	});
	requestForm(self, QuestionRequest, QuestionForm, {
		title: messages.message("inputTitle"),
		icon: PlugConnectIcon,
		description: QuestionDescription,
	});
	requestForm(self, SkillRequest, SkillForm, {
		title: messages.message("skillTitle"),
		icon: PlugConnectIcon,
		description: SkillDescription,
	});
	entryRenderer(self, AppShown, AppEntry);
	// For the agent alone: the person made these changes in the app themselves.
	entryRenderer(self, AppNote, () => null);
	self.contribute(Translations, messages.translations);
});
