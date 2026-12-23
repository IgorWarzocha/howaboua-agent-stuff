// Keeps a server in Pi for each entry of this Pi's mcp.json, and of its administrator's.
import {
	contribute,
	type JsonValue,
	pathParts,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	KeptDeclarations,
	keepThingsFrom,
	keptEntry,
	type LayerEntry,
	OneThing,
	thingIdFor,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { McpServerKind, type McpTransport } from "../contract.ts";
import { mcpPlugin, type RoamFacetHost } from "../plugin.ts";
import type { SentValues } from "../sent-values.ts";
import { McpFile, type McpFileValue, readEntry } from "./mcp-json.ts";
import { McpJsonValues } from "./mcp-json-values.ts";
import { placed } from "./placement.ts";
import { removeRetired } from "./sign-in.ts";
import { McpStore } from "./store.ts";

const BY = { kind: "plugin", plugin: mcpPlugin.name } as const;
const SYSTEM = process.platform === "win32" ? "windows" : "posix";

/** The file's reader parsed it from JSON. */
const rawOf = (value: McpFileValue) =>
	(value.mcpServers ?? {}) as Readonly<Record<string, JsonValue>>;

export function keepMcpJson(host: RoamFacetHost): void {
	contribute(host, mcpPlugin.id("keeper"), (self) => {
		const store = self.get(McpStore, {});
		const things = self.get(Things, {});
		const inFile = self.get(McpJsonValues, {});
		/** By layer: each is read on its own. */
		const values = {
			admin: {} as Record<string, SentValues>,
			pi: {} as Record<string, SentValues>,
		};
		const device = self.get(OneThing, { kind: ThisDevice.name }).thing;
		const kept = keepThingsFrom(self, McpFile, {
			keeper: mcpPlugin.name,
			reporter: mcpPlugin.id("keeper"),
			kinds: [McpServerKind.name],
			dependencies: [device],
			by: async () => BY,
			pointer: (name) =>
				`/mcpServers/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`,
			rawEntries: ({ value }) => rawOf(value),
			entries: async ({ layer, value }, ctx, context) => {
				const workspace = await things.pi({}, context);
				const prepare = async (
					name: string,
					raw: JsonValue,
				): Promise<LayerEntry> => {
					const read = readEntry(name, raw);
					if (read.kind !== "server") return read;
					const { ignored, input } = read;
					const { transport } = input;
					if (transport.kind === "stdio" && transport.folder !== undefined) {
						if (pathParts(transport.folder)?.rules.system !== SYSTEM)
							return {
								kind: "refused",
								reason: "cwd must be a full path on This device",
							};
						if (device.value === "")
							return {
								kind: "waiting",
								reason: "This device isn't set up yet",
							};
					}
					let target: McpTransport;
					try {
						target = await placed(
							transport,
							workspace,
							{ kind: "server" },
							ctx,
							context,
						);
					} catch (error) {
						if (context.abortSignal?.aborted === true) throw error;
						return {
							kind: "refused",
							reason: "its folder can't be used on This device",
						};
					}
					return {
						kind: "entry",
						entry: keptEntry(McpServerKind, {
							key: name,
							name,
							input,
							prepared: { transport: target },
							layer,
							update: async (server, generation, update) => {
								await store.setTransport(
									{ server, transport: target, generation },
									update,
								);
								await removeRetired(server, ctx);
							},
						}),
						...(ignored.length > 0
							? { note: `${ignored.join(" and ")} not applied` }
							: {}),
					};
				};
				const entries = new Map<string, LayerEntry>();
				const found: Record<string, SentValues> = {};
				for (const [name, raw] of Object.entries(rawOf(value))) {
					entries.set(name, await prepare(name, raw));
					const read = readEntry(name, raw);
					// Also when there are none: an entry of the administrator's hides one of the Pi's.
					if (read.kind === "server")
						found[thingIdFor(workspace, McpServerKind, name)] = read.values;
				}
				values[layer] = found;
				await inFile.put(values, context);
				return entries;
			},
		});
		self.contribute(KeptDeclarations, kept.declarations);
	});
}
