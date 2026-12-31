import {
	arr,
	bool,
	int,
	nullable,
	Server,
	type Static,
	method,
	num,
	obj,
	Session,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";

import { streamingToolkitPlugin } from "./plugin.ts";

export const socialEmoji = ["❤️", "😂", "🔥", "👏", "🤯", "🫡"];

export const SocialTaps = streamingToolkitPlugin.remote("social-taps", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {
		canTap: bool(),
		totals: arr(obj({ entry: str(), emoji: str(), count: num() })),
	},
	methods: { tap: method(obj({ entry: str(), emoji: str() }), bool()) },
	ticks: {
		read: { gives: ["canTap", "totals", "tap"] },
		// Mirror Send for the worker's exclusion check only.
		send: { gives: [] },
	},
});

const Poll = obj({
	id: str(),
	question: str(),
	options: arr(str()),
	counts: arr(int()),
	closesAt: num(),
	closed: bool(),
	choice: nullable(int()),
	sent: bool(),
});
export type Poll = Static<typeof Poll>;
const id = str({ max: 36 });
export const Polls = streamingToolkitPlugin.remote("polls", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { poll: nullable(Poll) },
	methods: {
		create: method(
			obj({
				question: str({ max: 240 }),
				options: arr(str({ max: 100 }), { min: 2, max: 6 }),
				minutes: int({ min: 1, max: 60 }),
			}),
			bool(),
		),
		vote: method(obj({ id, option: int({ min: 0, max: 5 }) }), bool()),
		close: method(obj({ id }), bool()),
		sendResults: method(obj({ id }), bool()),
	},
	ticks: {
		read: { gives: ["poll", "vote"] },
		send: { gives: ["create", "close", "sendResults"] },
	},
});
