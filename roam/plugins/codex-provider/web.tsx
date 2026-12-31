// Web facet of howaboua.openai-responses (Howaboua Codex).

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BoltIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { preferenceView } from "@earendil-works/pi-roam/v1/web/preferences";
import { ShareParts } from "@earendil-works/pi-roam/v1/web/things";
import {
	composerPart,
	SessionParts,
} from "@earendil-works/pi-roam/v1/web/transcript";
import {
	CustomRoutesKind,
	FastModeKind,
	OpenAIResponsesKind,
} from "./contract.ts";
import { dashboardPane } from "./dashboard.tsx";
import { logPane } from "./diagnostics/web.tsx";
import { messages } from "./messages.ts";
import { persistent } from "./persistent/contract.ts";
import { openaiResponsesPlugin } from "./plugin.ts";
import { CodexUsageLine } from "./quota/footer.tsx";
import { UsageLine } from "./quota/preference.ts";
import { UsageLinePreference } from "./quota/web.tsx";
import { AccountSettings } from "./settings/account.tsx";
import { fastCommand } from "./settings/fast-command.tsx";
import { FastMake, FastSettings } from "./settings/fast-mode.tsx";
import { OtherProvidersSettings } from "./settings/other-providers.tsx";
import { CodexShareNote } from "./settings/share-note.tsx";
import { persistentControl } from "./shared/roam-persistent/web.tsx";
import { ResponsesMake } from "./sign-in.tsx";

export default defineFacet((host, self) => {
	persistentControl(host, self, openaiResponsesPlugin, persistent);
	fastCommand(host, self);
	preferenceView(self, {
		group: messages.message("kindTitle"),
		preference: UsageLine,
		title: messages.message("usageLine"),
		description: messages.message("usageLineLine"),
		component: UsageLinePreference,
	});
	composerPart(self, {
		slot: "below",
		part: openaiResponsesPlugin.id("usage"),
		component: ({ where }) =>
			where.session && where.conversation ? (
				<CodexUsageLine
					session={where.session}
					conversation={where.conversation}
				/>
			) : null,
	});
	self.contribute(SessionParts, [dashboardPane, logPane]);
	thingPage(self, OpenAIResponsesKind, {
		title: messages.message("kindTitle"),
		icon: BoltIcon,
		views: [],
		configuration: true,
		make: { component: ResponsesMake },
		settings: { component: AccountSettings },
	});
	thingPage(self, FastModeKind, {
		title: messages.message("fastPolicy"),
		icon: BoltIcon,
		views: [],
		configuration: true,
		hiddenLine: messages.message("fastHidden"),
		make: { component: FastMake },
		settings: { component: FastSettings },
	});
	thingPage(self, CustomRoutesKind, {
		title: messages.message("modelSettingsTitle"),
		icon: BoltIcon,
		views: [],
		configuration: true,
		settings: { component: OtherProvidersSettings },
	});
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: openaiResponsesPlugin.id("share"),
			order: 20,
			component: CodexShareNote,
		},
		{
			slot: "invite",
			part: openaiResponsesPlugin.id("share-invite"),
			order: 20,
			component: CodexShareNote,
		},
	]);
	self.contribute(Translations, messages.translations);
});
