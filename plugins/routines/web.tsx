import { defineFacet, idOf, Translations } from "@earendil-works/pi-roam/v1";
import {
	CalendarMonthIcon,
	inEffectOf,
	plugin,
	requestForm,
	RowNote,
	thingPage,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import {
	ShareParts,
	type SharePartProps,
} from "@earendil-works/pi-roam/v1/web/things";
import {
	entryRenderer,
	SessionParts,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { RoutinesKind, Suggestion } from "./contract.ts";
import { messages } from "./messages.ts";
import { RoutinesPageView } from "./page.tsx";
import { Post } from "./pane/post.tsx";
import { RoutinesPane } from "./pane/pane.tsx";
import {
	SuggestionDescription,
	SuggestionForm,
} from "./pane/suggestion-form.tsx";
import { RoutinePost, routinesPlugin } from "./plugin.ts";
import { routinesSection } from "./rail.tsx";
import { RoutinesMake, RoutinesSettings } from "./settings.tsx";

const SHARE_FIELDS = ["disabled"] as const;

function RoutinesShareNote({ workspace, thing }: SharePartProps) {
	const { t } = useMessages(messages);
	const listed = useThings(workspace, { kind: RoutinesKind });
	const row =
		listed.kind !== "ready"
			? undefined
			: thing !== undefined
				? listed.rows.find((item) => item.thing === thing)
				: inEffectOf(listed.rows, RoutinesKind.name);
	const hold = useThing(
		RoutinesKind,
		workspace,
		row ? idOf(RoutinesKind, row) : undefined,
		SHARE_FIELDS,
	);
	if (
		hold.kind !== "ready" ||
		!row ||
		hold.held.data.disabled.includes("save")
	) {
		return null;
	}
	return <RowNote>{t("shareNotice")}</RowNote>;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(CodingRailSections, [routinesSection]);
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
	// switchesPage registers no views. Keep the same seeded tools thing for Settings and navigation.
	thingPage(self, RoutinesKind, {
		title: messages.message("title"),
		icon: CalendarMonthIcon,
		configuration: true,
		hiddenLine: messages.message("toolsHidden"),
		make: { component: RoutinesMake },
		settings: { component: RoutinesSettings },
		views: [
			{
				id: routinesPlugin.view("overview"),
				title: messages.message("title"),
				area: "main",
				component: RoutinesPageView,
			},
		],
	});
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: routinesPlugin.id("share"),
			order: 35,
			component: RoutinesShareNote,
		},
		{
			slot: "invite",
			part: routinesPlugin.id("invite"),
			order: 35,
			component: RoutinesShareNote,
		},
	]);
});
