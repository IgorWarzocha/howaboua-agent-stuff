import { editor, type IdOf, method, obj } from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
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
