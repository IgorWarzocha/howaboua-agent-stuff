import {
	bool,
	nullable,
	obj,
	PersonId,
	Server,
	SessionId,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { FastTier, OpenAIResponsesId } from "../contract.ts";
import { openaiResponsesPlugin } from "../plugin.ts";

/** Only the session worker can ask, for the person holding FastMode. */
export const FastAccess = openaiResponsesPlugin.remote("fast-access", {
	version: 1,
	params: {
		session: SessionId,
		person: PersonId,
		provider: OpenAIResponsesId,
		model: ModelId,
	},
	hostAddress: () => Server(),
	state: {
		answer: whileFollowed(
			nullable(obj({ configure: bool(), inherited: nullable(FastTier) })),
		),
	},
});
