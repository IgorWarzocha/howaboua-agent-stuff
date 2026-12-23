import { editor, type IdOf, obj } from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { grokPlugin } from "./plugin.ts";

export const GrokKind = grokPlugin.thing("provider", {
	version: 1,
	implements: ModelProvider,
	make: { atLeast: editor, for: "people" },
	input: obj({ attempt: AttemptId }),
	ticks: {},
});

export type GrokId = IdOf<typeof GrokKind>;
