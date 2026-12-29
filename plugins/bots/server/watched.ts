// Which chats somebody is looking at right now. Nothing of it is stored.
import {
	allow,
	arr,
	constant,
	deny,
	SessionId,
} from "@earendil-works/pi-roam/v1";
import { SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { Watching } from "../contract.ts";
import { botsPlugin, type RoamFacetHost } from "../plugin.ts";
import { keyOf } from "./access.ts";

export const Watched = botsPlugin.local("watched", {
	version: 1,
	params: {},
	members: { chats: arr(SessionId) },
});

export function serveWatched(host: RoamFacetHost) {
	host.serve(Watching, () => ({}), {
		admit: ({ session }, principal, admitting) => {
			if (principal.kind !== "person") return constant(deny("People only"));
			const { answer } = admitting.get(SessionAccess, {
				session,
				callerKey: keyOf(principal.person),
			});
			return admitting.derive([answer], ([now]) =>
				now?.ticks.includes("read") ? allow({}) : deny("Not in this chat"),
			);
		},
	});
	host.serve(Watched, (_params, self) => ({
		chats: self.derive([host.references(Watching)], ([pages]) => [
			...new Set(pages.map(({ params }) => params.session)),
		]),
	}));
}
