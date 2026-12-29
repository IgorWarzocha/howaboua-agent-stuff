import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	DataObjectIcon,
	KeyIcon,
	PlugConnectIcon,
	requestForm,
	thingPage,
} from "@earendil-works/pi-roam/v1/web";
import { ShareParts } from "@earendil-works/pi-roam/v1/web/things";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { McpServerKind } from "./contract.ts";
import { AppNote, AppShown } from "./entries.ts";
import { McpFilesKind } from "./files-kind.ts";
import { messages } from "./messages.ts";
import { mcpPlugin } from "./plugin.ts";
import {
	FileSignInRequest,
	QuestionRequest,
	SignInRequest,
	SkillRequest,
	ValuesRequest,
} from "./requests.ts";
import { AppEntry } from "./web/app-entry.tsx";
import {
	FileSignInDescription,
	FileSignInRequestForm,
} from "./web/file-sign-in-form.tsx";
import { FilesMake } from "./web/files-make.tsx";
import { FilesSettings } from "./web/files-settings.tsx";
import { ServerMake } from "./web/make.tsx";
import { QuestionDescription, QuestionForm } from "./web/question-form.tsx";
import { ServerSettings, ServerStatus } from "./web/settings.tsx";
import { McpShareNote } from "./web/share-note.tsx";
import { SignInDescription, SignInRequestForm } from "./web/sign-in-form.tsx";
import { SkillDescription, SkillForm } from "./web/skill-form.tsx";
import { ValuesDescription, ValuesRequestForm } from "./web/values-form.tsx";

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
	thingPage(self, McpFilesKind, {
		title: messages.message("filesTitle"),
		icon: DataObjectIcon,
		views: [],
		configuration: true,
		make: { component: FilesMake },
		settings: { component: FilesSettings },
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
	requestForm(self, SignInRequest, SignInRequestForm, {
		title: messages.message("signInAction"),
		icon: KeyIcon,
		description: SignInDescription,
		keepDraft: true,
	});
	requestForm(self, FileSignInRequest, FileSignInRequestForm, {
		title: messages.message("signInAction"),
		icon: KeyIcon,
		description: FileSignInDescription,
		keepDraft: true,
	});
	requestForm(self, ValuesRequest, ValuesRequestForm, {
		title: messages.message("valuesRequestTitle"),
		icon: KeyIcon,
		description: ValuesDescription,
		keepDraft: true,
	});
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: mcpPlugin.id("share"),
			order: 24,
			component: McpShareNote,
		},
		{
			slot: "invite",
			part: mcpPlugin.id("invite"),
			order: 24,
			component: McpShareNote,
		},
	]);
	entryRenderer(self, AppShown, AppEntry);
	// For the agent alone: the person made these changes in the app themselves.
	entryRenderer(self, AppNote, () => null);
	self.contribute(Translations, messages.translations);
});
