import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	CalendarMonthIcon,
	CheckRow,
	plugin,
	requestForm,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import {
	entryRenderer,
	SessionParts,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { RoutinesApp, RoutinesKind, Suggestion, SWITCHES } from "./contract.ts";
import { messages } from "./messages.ts";
import { RoutinesAppView } from "./page.tsx";
import { Post } from "./pane/post.tsx";
import { RoutinesPane } from "./pane/pane.tsx";
import {
	SuggestionDescription,
	SuggestionForm,
} from "./pane/suggestion-form.tsx";
import { RoutinePost, routinesPlugin } from "./plugin.ts";
import { routinesSection } from "./rail.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(CodingRailSections, [routinesSection]);
	appView(self, {
		id: RoutinesApp,
		title: messages.message("title"),
		icon: CalendarMonthIcon,
		component: RoutinesAppView,
		listed: false,
	});
	entryRenderer(self, RoutinePost, ({ entry }) => <Post {...entry.data} />);
	self.contribute(SessionParts, [
		sidePart({
			token: plugin(routinesPlugin.name).sidePart<undefined>("pane"),
			title: messages.message("title"),
			icon: CalendarMonthIcon,
			component: RoutinesPane,
		}),
	]);
	requestForm(self, Suggestion, SuggestionForm, {
		title: messages.message("suggestion"),
		icon: CalendarMonthIcon,
		description: SuggestionDescription,
	});
	switchesPage(self, RoutinesKind, {
		makeRow: CheckRow,
		title: messages.message("title"),
		icon: CalendarMonthIcon,
		switches: SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			save: { label: messages.message("save") },
			list: { label: messages.message("list") },
			pause: { label: messages.message("pause") },
			resume: { label: messages.message("resume") },
			run: { label: messages.message("run") },
			remove: { label: messages.message("remove") },
		},
	});
});
