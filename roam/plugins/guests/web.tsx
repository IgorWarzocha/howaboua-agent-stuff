import {
	defineFacet,
	type SessionId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { GroupIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	entryRenderer,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { GuestKind, GuestPost } from "./contract.ts";
import { messages } from "./messages.ts";
import { guestsPlugin } from "./plugin.ts";
import { besideSend } from "./shared/roam-readers/readers.tsx";
import { FollowingGuests, useIsFollowed } from "./ui/following.tsx";
import { mentionGuests } from "./ui/mentions.tsx";
import { Post } from "./ui/post.tsx";
import { GuestSettings, MakeGuest } from "./ui/settings.tsx";

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	mentionGuests(self);
	entryRenderer(self, GuestPost, ({ entry }) => <Post {...entry.data} />);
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
});
