import { contribute, untilAborted } from "@earendil-works/pi-roam/v1";
import { mcpPlugin, type RoamFacetHost } from "../plugin.ts";
import { McpFilesStore } from "./files-store.ts";
import { McpLink } from "./link-contract.ts";
import { McpStore } from "./store.ts";

/** Holds the servers with subscriptions, so their events come while no session works. */
export function keepSubscribed(host: RoamFacetHost): void {
	contribute(host, mcpPlugin.id("subscriptions"), (self) => {
		const { subscribed } = self.get(McpStore, {});
		const { links } = self.get(McpFilesStore, {});
		// A program can't run without its session, so nothing keeps it connected.
		const all = self.derive([subscribed, links], ([things, files]) => [
			...things,
			...Object.entries(files)
				.filter(([, link]) => link.url && link.subscriptions.length > 0)
				.map(([id]) => id),
		]);
		self.onLive(async (ctx) => {
			const held = new Map<string, () => void>();
			const follow = async (servers: readonly string[]) => {
				for (const [server, release] of held)
					if (!servers.includes(server)) {
						held.delete(server);
						release();
					}
				for (const server of servers) {
					if (held.has(server)) continue;
					const link = await ctx.get(McpLink, { server });
					held.set(server, () => link.release());
				}
			};
			const watch = await all.watch(ctx);
			try {
				watch.start(async (call) => {
					if (call.kind === "value") await follow(call.value);
				});
				await follow(watch.value);
				await untilAborted(ctx);
			} finally {
				await watch.stop();
				for (const release of held.values()) release();
			}
		});
	});
}
