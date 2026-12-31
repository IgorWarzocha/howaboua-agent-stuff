import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	NeurologyIcon,
	plugin,
	thingPage,
	workspaceView,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { ShareParts } from "@earendil-works/pi-roam/v1/web/things";
import {
	SessionParts,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { VaultKind } from "./contract.ts";
import { messages } from "./messages.ts";
import {
	VaultApp,
	vaultPlugin,
	VaultThingView,
	VaultWorkspaceView,
} from "./plugin.ts";
import { VaultPane } from "./ui/pane.tsx";
import {
	VaultHomeTile,
	VaultRailButton,
	VaultSettings,
} from "./ui/roam-entries.tsx";
import { SETTINGS_ROUTE, vaultRoute } from "./ui/route.ts";
import { VaultShareNote } from "./ui/share-note.tsx";
import {
	CodingHostedVaultView,
	ProjectVaultView,
	VaultAppView,
} from "./ui/shell.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);

	self.contribute(ShareParts, [
		{
			slot: "share",
			part: vaultPlugin.id("share-note"),
			order: 35,
			component: VaultShareNote,
		},
		{
			slot: "invite",
			part: vaultPlugin.id("invite-note"),
			order: 35,
			component: VaultShareNote,
		},
	]);

	appView(self, {
		id: VaultApp,
		title: messages.message("title"),
		icon: NeurologyIcon,
		component: VaultAppView,
		route: vaultRoute,
		settingsPiece: SETTINGS_ROUTE,
	});

	homePart(self, {
		slot: "tile",
		part: vaultPlugin.id("home-tile"),
		component: VaultHomeTile,
	});

	self.contribute(CodingRailSections, [
		{
			slot: "header",
			part: vaultPlugin.id("rail-button"),
			order: 5,
			component: VaultRailButton,
		},
	]);

	workspaceView(self, {
		id: VaultWorkspaceView,
		title: messages.message("workspaceTab"),
		component: ProjectVaultView,
	});

	self.contribute(SessionParts, [
		sidePart({
			token: plugin(vaultPlugin.name).sidePart<undefined>("pane"),
			title: messages.message("paneTitle"),
			icon: NeurologyIcon,
			component: VaultPane,
		}),
	]);

	thingPage(self, VaultKind, {
		title: messages.message("title"),
		icon: NeurologyIcon,
		views: [
			{
				id: VaultThingView,
				title: messages.message("title"),
				area: "main",
				component: CodingHostedVaultView,
				route: vaultRoute,
				read: [],
			},
		],
		configuration: true,
		settings: { component: VaultSettings },
	});
});
