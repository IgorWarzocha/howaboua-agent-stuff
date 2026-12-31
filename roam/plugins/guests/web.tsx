import {
	defineFacet,
	type SessionId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	GroupIcon,
	PiSettings,
	thingPage,
} from "@earendil-works/pi-roam/v1/web";
import { ShareParts } from "@earendil-works/pi-roam/v1/web/things";
import {
	composerPart,
	entryRenderer,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { GuestKind, GuestPost } from "./contract.ts";
import { FeedActorFace } from "./feed.ts";
import { messages } from "./messages.ts";
import { guestsPlugin } from "./plugin.ts";
import { besideSend } from "./shared/roam-readers/readers.tsx";
import { Face } from "./ui/face.tsx";
import { FollowingGuests, useIsFollowed } from "./ui/following.tsx";
import { GuestsSettingsRow } from "./ui/guests-settings.tsx";
import { mentionGuests } from "./ui/mentions.tsx";
import { Post } from "./ui/post.tsx";
import { GuestSettings, MakeGuest } from "./ui/settings.tsx";
import { GuestShareNote } from "./ui/share.tsx";

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	mentionGuests(self);
	self.contribute(PiSettings, [
		{
			slot: "this-pi",
			part: guestsPlugin.id("settings"),
			order: 21,
			component: GuestsSettingsRow,
		},
	]);
	entryRenderer(self, GuestPost, ({ entry }) => <Post {...entry.data} />);
	self.contribute(FeedActorFace, {
		kind: "guest",
		render: ({ face, size }) => <Face face={face} size={size} />,
	});
	const useFacesNeeded = besideSend(
		host,
		guestsPlugin.id("following"),
		({ where }) =>
			where.session ? <FollowingGuests session={where.session} /> : null,
	);
	function InChat({ session }: { session: SessionId }) {
		useFacesNeeded(useIsFollowed(session));
		return null;
	}
	composerPart(self, {
		slot: "below",
		part: guestsPlugin.id("in-chat"),
		component: ({ where }) =>
			where.session ? <InChat session={where.session} /> : null,
	});
	thingPage(self, GuestKind, {
		title: messages.message("kindTitle"),
		icon: GroupIcon,
		views: [],
		configuration: true,
		make: { component: MakeGuest },
		settings: { component: GuestSettings },
	});
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: guestsPlugin.id("share"),
			order: 21,
			component: GuestShareNote,
		},
		{
			slot: "invite",
			part: guestsPlugin.id("invite"),
			order: 21,
			component: GuestShareNote,
		},
	]);
});
