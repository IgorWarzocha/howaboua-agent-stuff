// Server implementation of VaultKind (tool switches + default write scope + daily folder).
import {
	arr,
	obj,
	type Static,
	str,
	ThingsList,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type ServerRuntime,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	DEFAULT_VAULT_SETTINGS,
	DefaultWriteScope,
	VAULT_SWITCHES,
	VaultKind,
	VaultSwitch,
} from "../contract.ts";
import {
	type RoamContext,
	type RoamFacetHost,
	vaultPlugin,
} from "../plugin.ts";
import type { AccessChecker } from "./access.ts";

const VaultToolsStateSchema = obj({
	disabled: arr(VaultSwitch),
	defaultScope: DefaultWriteScope,
	dailyFolder: str({ min: 1, max: 120 }),
});
type VaultToolsState = Static<typeof VaultToolsStateSchema>;

const VaultToolsValue = vaultPlugin.thingValue(VaultKind, "vault-tools", {
	version: 2,
	schema: VaultToolsStateSchema,
	empty: DEFAULT_VAULT_SETTINGS,
	migrate: (old) => {
		const record =
			old && typeof old === "object" && !Array.isArray(old)
				? (old as Record<string, unknown>)
				: {};
		const rawDisabled = Array.isArray(record["disabled"])
			? record["disabled"].filter((v): v is string => typeof v === "string")
			: [];
		const disabled = normalizeDisabled(rawDisabled as VaultSwitch[]);
		const defaultScope: VaultToolsState["defaultScope"] =
			record["defaultScope"] === "global"
				? "global"
				: record["defaultScope"] === "place"
					? "place"
					: DEFAULT_VAULT_SETTINGS.defaultScope;
		const dailyFolder =
			typeof record["dailyFolder"] === "string" && record["dailyFolder"].trim()
				? normalizeDailyFolder(record["dailyFolder"])
				: DEFAULT_VAULT_SETTINGS.dailyFolder;
		return { disabled, defaultScope, dailyFolder };
	},
});

// Track live dailyFolder values per workspace so Global actions can fall back cleanly.
const configuredDailyFolders = new Map<string, string>();

function normalizeDisabled(list: readonly VaultSwitch[]): VaultSwitch[] {
	const set = new Set<string>(list);
	return VAULT_SWITCHES.filter((sw) => set.has(sw));
}

export function normalizeDailyFolder(raw: string): string {
	const clean = raw
		.trim()
		.replaceAll("\\", "/")
		.replace(/^\/+|\/+$/g, "");
	return clean || "daily";
}

export async function readDailyFolderForSpace(
	runtime: ServerRuntime,
	access: AccessChecker,
	space: string,
	ctx: RoamContext,
): Promise<string> {
	if (space) {
		try {
			const folder = await runtime.host.root(async (root) => {
				const listed = await root.get(ThingsList, {
					workspace: space as WorkspaceId,
					kind: VaultKind.name,
					from: "",
				});
				const watch = await listed.list.watch(root);
				let rows;
				try {
					rows = [...watch.value.rows];
				} finally {
					await watch.stop();
				}
				const active = rows.filter((r) => !r.hidden && r.available).at(-1);
				if (!active) return undefined;
				const held = await root.get(VaultKind.contract, {
					workspace: active.from ?? (space as WorkspaceId),
					thing: active.thing,
				});
				if (!held.dailyFolder) return undefined;
				const value = await until(held.dailyFolder, () => true, root);
				return typeof value === "string" && value
					? normalizeDailyFolder(value)
					: undefined;
			}, ctx);
			if (folder) {
				configuredDailyFolders.set(space, folder);
				return folder;
			}
		} catch {
			// Fall back to tracked map or default below.
		}
		return (
			configuredDailyFolders.get(space) ?? DEFAULT_VAULT_SETTINGS.dailyFolder
		);
	}

	// For Global space, pick the first readable workspace with a configured Vault daily folder.
	for (const [ws, folder] of configuredDailyFolders) {
		if (await access.canReadSpace(ws)) {
			return folder;
		}
	}
	return DEFAULT_VAULT_SETTINGS.dailyFolder;
}

export function serveVaultKind(host: RoamFacetHost) {
	thingServer(host, VaultKind, {
		values: [VaultToolsValue],
		making: async ({ thing, workspace, input }, ctx) => {
			const dailyFolder = normalizeDailyFolder(input.dailyFolder);
			const next: VaultToolsState = {
				disabled: normalizeDisabled(input.disabled),
				defaultScope: input.defaultScope,
				dailyFolder,
			};
			configuredDailyFolders.set(workspace, dailyFolder);
			await VaultToolsValue.start(thing, next, ctx);
		},
		implement: ({ self, thing, workspace }) => {
			const state = VaultToolsValue.at(self, thing);
			self.on(state.value, ({ value }) => {
				configuredDailyFolders.set(
					workspace,
					normalizeDailyFolder(value.dailyFolder),
				);
			});
			return {
				disabled: () =>
					self.derive([state.value], ([v]) => normalizeDisabled(v.disabled)),
				defaultScope: () => self.derive([state.value], ([v]) => v.defaultScope),
				dailyFolder: () => self.derive([state.value], ([v]) => v.dailyFolder),
				switchTool: async ({ tool, on }, ctx) => {
					let nextDisabled: VaultSwitch[] = [];
					await state.update((current) => {
						const set = new Set<VaultSwitch>(current.disabled);
						if (on) set.delete(tool);
						else set.add(tool);
						nextDisabled = normalizeDisabled([...set]);
						return { ...current, disabled: nextDisabled };
					}, ctx);
					return nextDisabled;
				},
				updateSettings: async (input, ctx) => {
					let updated = {
						defaultScope: DEFAULT_VAULT_SETTINGS.defaultScope,
						dailyFolder: DEFAULT_VAULT_SETTINGS.dailyFolder,
					};
					await state.update((current) => {
						const defaultScope = input.defaultScope ?? current.defaultScope;
						const dailyFolder = input.dailyFolder
							? normalizeDailyFolder(input.dailyFolder)
							: current.dailyFolder;
						updated = { defaultScope, dailyFolder };
						return { ...current, defaultScope, dailyFolder };
					}, ctx);
					configuredDailyFolders.set(workspace, updated.dailyFolder);
					return updated;
				},
			};
		},
	});
}
