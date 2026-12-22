import { contribute, untilAborted } from "@earendil-works/pi-roam/v1";
import type { McpServerId } from "../contract.ts";
import { mcpPlugin, type RoamFacetHost } from "../plugin.ts";
import { McpLink } from "./link-contract.ts";
import { McpStore } from "./store.ts";

/** Holds the servers with subscriptions, so their events come while no session works. */
export function keepSubscribed(host: RoamFacetHost): void {
	contribute(host, mcpPlugin.id("subscriptions"), (self) => {
		const store = self.get(McpStore, {});
		self.onLive(async (ctx) => {
			const held = new Map<McpServerId, () => void>();
			const follow = async (servers: readonly McpServerId[]) => {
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
			const watch = await store.subscribed.watch(ctx);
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
