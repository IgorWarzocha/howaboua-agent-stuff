// The headers and variables of this Pi's mcp.json. The file stays their only place: they are held in memory for the
// connections, by the server each entry keeps.
import { map, method, obj } from "@earendil-works/pi-roam/v1";
import { mcpPlugin, type RoamFacetHost } from "../plugin.ts";
import { SentValues } from "../sent-values.ts";

const ByServer = map(SentValues);

export const McpJsonValues = mcpPlugin.local("mcp-json-values", {
	version: 1,
	params: {},
	members: {
		servers: ByServer,
		/** A layer's entries. The administrator's win. */
		put: method(obj({ admin: ByServer, pi: ByServer })),
	},
});

export function serveMcpJsonValues(host: RoamFacetHost): void {
	host.serve(McpJsonValues, (_params, self) => {
		const servers = self.writable<Record<string, SentValues>>({});
		return {
			servers: self.derive([servers], ([value]) => value),
			put: async ({ admin, pi }) => {
				servers.set({ ...pi, ...admin });
				return null;
			},
		};
	});
}
