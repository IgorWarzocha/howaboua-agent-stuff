import {
	arr,
	editor,
	type IdOf,
	int,
	method,
	obj,
	oneOf,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import {
	ModelProvider,
	PromptCache,
} from "@earendil-works/pi-roam/v1/providers";
import { grokPlugin } from "./plugin.ts";

export const GrokKind = grokPlugin.thing("provider", {
	version: 1,
	implements: ModelProvider,
	make: { atLeast: editor, for: "people" },
	input: obj({ attempt: AttemptId }),
	ticks: {},
});

export type GrokId = IdOf<typeof GrokKind>;

export const GrokProviderStatus = obj({
	thing: str<GrokId>(),
	name: str(),
	status: oneOf("signedIn", "signInAgain"),
	modelCount: int(),
	promptCache: PromptCache,
	hostedTools: arr(str()),
});
export type GrokProviderStatus = Static<typeof GrokProviderStatus>;

export const GrokStatus = grokPlugin.remote("status", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		inspect: method(obj({}), obj({ providers: arr(GrokProviderStatus) })),
	},
});
