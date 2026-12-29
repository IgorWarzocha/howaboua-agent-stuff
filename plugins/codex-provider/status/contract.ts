// Worker-only status contract for howaboua.openai-responses (non-secret inspection).

import {
	bool,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
} from "@earendil-works/pi-roam/v1";
import {
	OpenAIOptions,
	OpenAIResponsesId,
	ResponsesMode,
} from "../contract.ts";
import { openaiResponsesPlugin } from "../plugin.ts";
import { QuotaSummary, ResetMinutes } from "../quota/contract.ts";

export const CodexResetsStatus = obj({
	enabled: bool(),
	minutes: ResetMinutes,
});
export type CodexResetsStatus = Static<typeof CodexResetsStatus>;

export const CodexStatusSnapshot = obj({
	mode: ResponsesMode,
	status: oneOf("signedIn", "signInAgain"),
	linked: bool(),
	options: OpenAIOptions,
	resets: CodexResetsStatus,
	quota: nullable(QuotaSummary),
});
export type CodexStatusSnapshot = Static<typeof CodexStatusSnapshot>;

export const CodexStatus = openaiResponsesPlugin.remote("codex-status", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		inspect: method(
			obj({
				provider: OpenAIResponsesId,
				refreshQuota: opt(bool()),
			}),
			CodexStatusSnapshot,
		),
	},
});
