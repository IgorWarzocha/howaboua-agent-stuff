import {
	bool,
	method,
	nullable,
	obj,
	oneOf,
	PersonId,
	Server,
	Session,
	SessionId,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { FastTier, OpenAIResponsesId } from "../contract.ts";
import { openaiResponsesPlugin } from "../plugin.ts";

const target = { session: SessionId, provider: OpenAIResponsesId };

// Only the session worker may ask about a person, never the page.
export const FastAccess = openaiResponsesPlugin.remote("fast-access", {
	version: 1,
	params: { ...target, person: PersonId },
	hostAddress: () => Server(),
	state: { grant: oneOf("none", "read", "edit") },
	methods: { check: method(obj({}), bool()) },
});

export const SessionFast = openaiResponsesPlugin.remote("session-fast", {
	version: 1,
	params: target,
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {
		selection: whileFollowed(nullable(obj({ tier: nullable(FastTier) }))),
	},
	methods: { select: method(obj({ tier: nullable(FastTier) }), bool()) },
	ticks: {
		read: { gives: ["selection"] },
		edit: { gives: ["read", "select"] },
	},
});
