import {
	defineFacet,
	Pi,
	type SessionId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	pageHold,
	PiSettings,
	plugin,
	PolicyIcon,
	Recommended,
	requestForm,
	SmartToyIcon,
	thingPage,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { ShareParts } from "@earendil-works/pi-roam/v1/web/things";
import {
	composerPart,
	entryRenderer,
	SessionParts,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import {
	BotKind,
	BotPost,
	BotReaction,
	BotRulesKind,
	DirectMessage,
	FeedWake,
	FromChat,
	JobTurn,
	NewBot,
	Question,
	RestTime,
	Told,
	WakeUp,
	Welcome,
} from "./contract.ts";
import { FeedActorFace } from "./feed.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import { besideSend } from "./shared/roam-readers/readers.tsx";
import { BotsSettingsRow } from "./ui/bots-settings.tsx";
import { Companion } from "./ui/companion.tsx";
import { DirectMessageNotice } from "./ui/direct-message.tsx";
import { Face } from "./ui/face.tsx";
import { FollowingBots, useIsFollowed } from "./ui/following.tsx";
import { FromChatNews } from "./ui/from-chat.tsx";
import { JobsPane } from "./ui/jobs.tsx";
import { mentionBots } from "./ui/mentions.tsx";
import { Notice } from "./ui/notice.tsx";
import { IdeaForm, IdeaTitle } from "./ui/idea.tsx";
import { Post, Reaction } from "./ui/post.tsx";
import { QuestionForm, QuestionTitle } from "./ui/question.tsx";
import { NewBot as MakeBot } from "./ui/new-bot.tsx";
import { BotsSection, BotRowStyles } from "./ui/rail.tsx";
import { BotRulesSettings, MakeBotRules } from "./ui/rules.tsx";
import { ResidentProfile } from "./shared/roam-resident/profile.ts";
import { BotProfile, BotSettings } from "./ui/settings.tsx";
import { BotShareNote } from "./ui/share.tsx";
import { WatchedChat } from "./ui/watching.tsx";

export default defineFacet((host, self) => {
	host.serve(ResidentProfile, {
		compose: (table) =>
			table[0] ? { Link: table[0].value, Profile: BotProfile } : undefined,
	});
	self.contribute(Translations, messages.translations);
	mentionBots(self);
	self.contribute(PiSettings, [
		{
			slot: "this-pi",
			part: botsPlugin.id("settings"),
			order: 20,
			component: BotsSettingsRow,
		},
	]);
	entryRenderer(self, FromChat, ({ entry }) => (
		<FromChatNews news={entry.data} />
	));
	entryRenderer(self, DirectMessage, ({ entry }) => (
		<DirectMessageNotice news={entry.data} />
	));
	entryRenderer(self, FeedWake, function FeedWoke({ entry }) {
		const { t } = useMessages(messages);
		const { authorName, reason, excerpt } = entry.data;
		return (
			<Notice line={t("feedWake", authorName, reason)}>
				{excerpt ? <p>{excerpt}</p> : undefined}
			</Notice>
		);
	});
	self.contribute(FeedActorFace, {
		kind: "bot",
		render: ({ face, size, busy }) => (
			<Face face={face} mood={busy ? "running" : "idle"} size={size} />
		),
	});
	entryRenderer(self, Welcome, function Welcomed() {
		return <Notice line={useMessages(messages).t("welcome")} />;
	});
	entryRenderer(self, RestTime, function Resting({ entry }) {
		const { reason } = entry.data;
		const { t } = useMessages(messages);
		return <Notice line={t(reason === "quiet" ? "quietTime" : "fullTime")} />;
	});
	entryRenderer(self, WakeUp, function Woke() {
		return <Notice line={useMessages(messages).t("wokeUp")} />;
	});
	entryRenderer(self, JobTurn, function Working({ entry }) {
		const { t } = useMessages(messages);
		// Going on with it is no news.
		return entry.data.why ? (
			<Notice line={t("jobTurn", entry.data.title)} />
		) : null;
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
	requestForm(self, NewBot, IdeaForm, {
		title: messages.message("newBot"),
		icon: SmartToyIcon,
		description: IdeaTitle,
	});
	entryRenderer(self, Told, function Heard({ entry }) {
		const { t } = useMessages(messages);
		const { line, name } = entry.data;
		return (
			<Notice line={t(line === "made" ? "ideaMade" : "ideaDeclined", name)} />
		);
	});
	entryRenderer(self, BotPost, ({ entry }) => <Post {...entry.data} />);
	entryRenderer(self, BotReaction, ({ entry }) => <Reaction {...entry.data} />);
	const useFacesNeeded = besideSend(
		host,
		botsPlugin.id("following"),
		({ where }) =>
			where.session ? <FollowingBots session={where.session} /> : null,
	);
	function InChat({ session }: { session: SessionId }) {
		useFacesNeeded(useIsFollowed(session));
		return (
			<>
				<WatchedChat session={session} />
				<Companion session={session} />
			</>
		);
	}
	composerPart(self, {
		slot: "below",
		part: botsPlugin.id("in-chat"),
		component: ({ where }) =>
			where.session ? <InChat session={where.session} /> : null,
	});
	thingPage(self, BotKind, {
		title: messages.message("kindTitle"),
		icon: SmartToyIcon,
		views: [],
		configuration: true,
		make: { component: MakeBot },
		settings: { component: BotSettings },
	});
	thingPage(self, BotRulesKind, {
		title: messages.message("hardRulesKindTitle"),
		icon: PolicyIcon,
		views: [],
		configuration: true,
		make: { component: MakeBotRules },
		settings: { component: BotRulesSettings },
	});
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: botsPlugin.id("share"),
			order: 20,
			component: BotShareNote,
		},
		{
			slot: "invite",
			part: botsPlugin.id("invite"),
			order: 20,
			component: BotShareNote,
		},
	]);
	// Between Pinned (10) and the places (50).
	self.contribute(CodingRailSections, [
		{
			slot: "body",
			part: botsPlugin.id("rail"),
			order: 20,
			component: BotsSection,
		},
	]);
	pageHold(self, BotRowStyles);
	self.contribute(Recommended, [
		{ place: Pi, kinds: [BotKind, BotRulesKind] },
		{ place: Project, kinds: [BotKind, BotRulesKind] },
		{ place: SessionWorkspace, kinds: [BotKind] },
	]);
});
