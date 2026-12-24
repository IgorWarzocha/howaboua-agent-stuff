import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	plugin,
	Recommended,
	requestForm,
	SmartToyIcon,
	thingPage,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	entryRenderer,
	SessionParts,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import {
	BotKind,
	BotPost,
	FromChat,
	JobTurn,
	Question,
	RestTime,
	Welcome,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import { FollowingBots } from "./ui/following.tsx";
import { FromChatNews } from "./ui/from-chat.tsx";
import { JobsPane } from "./ui/jobs.tsx";
import { mentionBots } from "./ui/mentions.tsx";
import { Post } from "./ui/post.tsx";
import { QuestionForm, QuestionTitle } from "./ui/question.tsx";
import { BotSettings, MakeBot } from "./ui/settings.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	mentionBots(self);
	entryRenderer(self, FromChat, ({ entry }) => (
		<FromChatNews news={entry.data} />
	));
	entryRenderer(self, Welcome, function Welcomed() {
		return useMessages(messages).t("welcome");
	});
	entryRenderer(self, RestTime, function Resting({ entry }) {
		const { reason } = entry.data;
		return useMessages(messages).t(
			reason === "quiet" ? "quietTime" : "fullTime",
		);
	});
	entryRenderer(self, JobTurn, function Working({ entry }) {
		return useMessages(messages).t("jobTurn", entry.data.title);
	});
	self.contribute(SessionParts, [
		sidePart({
			token: plugin(botsPlugin.name).sidePart<undefined>("jobs"),
			title: messages.message("jobs"),
			icon: SmartToyIcon,
			component: JobsPane,
		}),
	]);
	requestForm(self, Question, QuestionForm, {
		title: messages.message("question"),
		icon: SmartToyIcon,
		description: QuestionTitle,
	});
	entryRenderer(self, BotPost, ({ entry }) => <Post {...entry.data} />);
	composerPart(self, {
		slot: "below",
		part: botsPlugin.id("following"),
		component: function Below({ where }) {
			return where.session ? <FollowingBots session={where.session} /> : null;
		},
	});
	thingPage(self, BotKind, {
		title: messages.message("kindTitle"),
		icon: SmartToyIcon,
		views: [],
		configuration: true,
		make: { component: MakeBot },
		settings: { component: BotSettings },
	});
	self.contribute(Recommended, [{ place: SessionWorkspace, kinds: [BotKind] }]);
});
