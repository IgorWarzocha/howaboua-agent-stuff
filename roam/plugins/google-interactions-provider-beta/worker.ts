import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { loadProvider } from "@earendil-works/pi-roam/v1/worker";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { GoogleKind } from "./contract.ts";
import { installViewMedia } from "./media.ts";
import { googlePlugin } from "./plugin.ts";
import { generateContentApi, interactionsApi } from "./shared/model.ts";
import { googleTransport } from "./shared/transport.js";

export default defineFacet((host, self) => {
	const resolveMedia = installViewMedia(host, self);
	contribute(host, googlePlugin.id("worker"), (object) => {
		const lifetime = object.open(
			async () => new AbortController(),
			async (controller) => controller.abort(),
		);
		object.contribute(ModelProviderCode, [
			{
				kind: GoogleKind.name,
				async load() {
					const native = await loadProvider("google");
					if (!native) throw new Error("Missing pi-ai Google provider");
					return {
						...native,
						chatApis: [generateContentApi, interactionsApi],
						...googleTransport(native, lifetime.value.signal, resolveMedia),
					};
				},
			},
		]);
	});
});
