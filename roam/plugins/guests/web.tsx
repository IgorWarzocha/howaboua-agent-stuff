import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { GroupIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	entryRenderer,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { GuestKind, GuestPost } from "./contract.ts";
import { messages } from "./messages.ts";
import { guestsPlugin } from "./plugin.ts";
import { FollowingGuests } from "./ui/following.tsx";
import { mentionGuests } from "./ui/mentions.tsx";
import { Post } from "./ui/post.tsx";
import { GuestSettings, MakeGuest } from "./ui/settings.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	mentionGuests(self);
	entryRenderer(self, GuestPost, ({ entry }) => <Post {...entry.data} />);
	composerPart(self, {
		slot: "below",
		part: guestsPlugin.id("following"),
		component: ({ where }) =>
			where.session ? <FollowingGuests session={where.session} /> : null,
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
