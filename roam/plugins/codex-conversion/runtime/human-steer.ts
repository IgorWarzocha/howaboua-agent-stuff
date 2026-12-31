import type { Context } from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	InboxDoc,
	type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";

/** Wake observers only. Durable still owns placement of the queued input. */
export function watchHumanSteer(api: ToolExecutionApi, context: Context) {
	const wake = Promise.withResolvers<"steer">();
	const watching = api.watchDoc(InboxDoc, api.conversationId, context).then(
		(watch) => {
			if (!watch) return;
			const check = () => {
				if (
					watch.value.items.some(
						(item) =>
							item.mode === "steer" &&
							inputAuthor(item.entry)?.kind === "person",
					)
				)
					wake.resolve("steer");
			};
			check();
			watch.start(async () => check());
			return watch;
		},
		() => undefined,
	); // Without an inbox, keep the ordinary yield deadline.
	return {
		received: wake.promise,
		async stop() {
			await (await watching)?.stop();
		},
	};
}
