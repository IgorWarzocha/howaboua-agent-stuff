import {
	obj,
	oneOf,
	Session,
	SessionId,
	type Static,
	str,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { openaiResponsesPlugin } from "../plugin.ts";

export const CacheDiagnostics = oneOf("off", "status", "status-and-log");
export type CacheDiagnostics = Static<typeof CacheDiagnostics>;

export const DiagnosticSession = openaiResponsesPlugin.remote("diagnostics", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { report: whileFollowed(obj({ status: str(), log: str() })) },
	methods: {},
	ticks: { read: { gives: ["report"] } },
});
