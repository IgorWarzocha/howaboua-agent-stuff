// Comms settings, session panes, /swarm completion and translations.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import {
	DraftIcon,
	GroupIcon,
	ForumIcon,
	thingPage,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	SessionParts,
	sidePart,
	type TextSourceProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { CommsSettingsKind } from "./contract.ts";
import {
	NotesPane,
	BoardPane,
	boardRoute,
	notesRoute,
	SwarmPane,
	swarmRoute,
} from "./contract.web.ts";
import { messages } from "./messages.ts";
import { BoardPaneView } from "./board-pane.tsx";
import { NotesPaneView } from "./notes-pane.tsx";
import { commsPlugin } from "./plugin.ts";
import { CommsSettingsMake, CommsSettingsPanel } from "./settings.tsx";
import { SwarmPaneView } from "./swarm-pane.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, CommsSettingsKind, {
		title: messages.message("kindTitle"),
		icon: ForumIcon,
		views: [],
		configuration: true,
		make: { component: CommsSettingsMake },
		settings: { component: CommsSettingsPanel },
		hiddenLine: messages.message("hiddenLine"),
	});

	self.contribute(SessionParts, [
		sidePart({
			token: BoardPane,
			title: messages.message("tabBoard"),
			icon: ForumIcon,
			component: BoardPaneView,
			route: boardRoute,
			opens: "menu",
			tabs: "one",
			keepMounted: true,
		}),
		sidePart({
			token: NotesPane,
			title: messages.message("notesTitle"),
			icon: DraftIcon,
			component: NotesPaneView,
			route: notesRoute,
			opens: "menu",
			tabs: "one",
			keepMounted: true,
		}),
		sidePart({
			token: SwarmPane,
			title: messages.message("swarmTitle"),
			icon: GroupIcon,
			component: SwarmPaneView,
			route: swarmRoute,
			opens: "menu",
			tabs: "one",
			keepMounted: true,
		}),
	]);

	composerPart(self, {
		slot: "suggestions",
		part: commsPlugin.id("swarm-command"),
		trigger: { character: "/", position: "start" },
		completes: {
			kind: "text",
			title: messages.message("slashTitle"),
			source: SwarmSlashSource,
		},
	});

	self.contribute(Translations, messages.translations);
});

function SwarmSlashSource({ query, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	const hint = t("swarmSlashHint");
	useEffect(() => {
		const score = rankLabel(query, "swarm");
		const items =
			score > 0
				? [{ key: "swarm", label: "swarm", hint, score, insert: "/swarm " }]
				: [];
		report({ query, items, done: true });
	}, [query, report, hint]);
	return null;
}
