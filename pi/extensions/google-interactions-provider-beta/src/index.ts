import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerGoogleDeveloperMessages } from "./developer-messages.ts";
import { registerGroundingWidgets } from "./google-search.ts";
import { registerGoogleInteractionsProvider } from "./provider.ts";
import { registerGoogleUltraUsage } from "./ultra-usage/index.ts";
import { registerViewMedia } from "./view-media.ts";

export default async function (pi: ExtensionAPI) {
	registerGoogleDeveloperMessages(pi);
	registerGoogleUltraUsage(pi);
	const { resolveMedia, registerCodeMode } = registerViewMedia(pi);
	registerGoogleInteractionsProvider(pi, {
		publishGroundingLinks: registerGroundingWidgets(pi),
		resolveMedia,
	});
	await registerCodeMode();
}
