import {
	arr,
	bool,
	editor,
	type IdOf,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	ThingId,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import {
	ModelProvider,
	PromptCacheRetention,
	SignInMethod,
} from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { googlePlugin } from "./plugin.ts";
import { UltraUsage } from "./usage.ts";

export const GoogleKind = googlePlugin.thing("provider", {
	version: 1,
	implements: ModelProvider,
	make: { atLeast: editor, for: "people" },
	input: obj({ attempt: AttemptId }),
	methods: { refreshUsage: method(obj({}), UltraUsage) },
	ticks: {
		manageUsage: {
			label: messages.message("manageUsage"),
			for: "people",
			gives: ["refreshUsage"],
		},
	},
});

export type GoogleId = IdOf<typeof GoogleKind>;

export const UltraSource = oneOf("none", "vault", "env");
export type UltraSource = Static<typeof UltraSource>;

/** Install-wide Google AI Ultra OAuth client settings in This Pi (owner only). */
export const GoogleUltraSettings = googlePlugin.remote("ultra-settings", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		configured: bool(),
		source: UltraSource,
		clientId: str(),
	},
	methods: {
		save: method(
			obj({
				clientId: str({ min: 1, max: 512 }),
				clientSecret: str({ min: 1, max: 4096 }),
			}),
			nul(),
		),
		clear: method(obj({}), nul()),
	},
});

export const ProviderStatus = obj({
	thing: ThingId,
	name: str(),
	method: SignInMethod,
	status: str(),
	promptCache: bool(),
	promptCacheRetention: PromptCacheRetention,
	modelCount: num(),
	usage: opt(UltraUsage),
	usageError: opt(str()),
});
export type ProviderStatus = Static<typeof ProviderStatus>;

export const GoogleStatusResult = obj({
	ultraConfigured: bool(),
	ultraSource: UltraSource,
	providers: arr(ProviderStatus),
});
export type GoogleStatusResult = Static<typeof GoogleStatusResult>;

/** Worker-only read-only inspection of accessible Google providers and optional Ultra quota. */
export const GoogleStatus = googlePlugin.remote("status", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		inspect: method(obj({ includeUsage: opt(bool()) }), GoogleStatusResult),
	},
});
