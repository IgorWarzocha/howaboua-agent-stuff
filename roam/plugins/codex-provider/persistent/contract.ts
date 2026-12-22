import {
	bool,
	method,
	obj,
	oneOf,
	Session,
	SessionId,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { openaiResponsesPlugin } from "../plugin.ts";

export const PersistentReminderEntry = openaiResponsesPlugin.entry<{
	time: number;
}>("persistent-reminder");

export const PersistentSession = openaiResponsesPlugin.remote("persistent", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { status: whileFollowed(oneOf("hidden", "off", "on", "paused")) },
	methods: { select: method(obj({ enabled: bool() }), bool()) },
	ticks: { read: { gives: ["status"] }, send: { gives: ["read", "select"] } },
});
