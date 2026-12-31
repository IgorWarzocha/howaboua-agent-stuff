// VaultKind inspect/config/make tools registered inside `thingHarness` when Vault is held.
import {
	agentTool,
	arr,
	bool,
	obj,
	opt,
	str,
	until,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	type CodeModeTool,
	defineTool,
	getThingWith,
	inEffectAt,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	DEFAULT_VAULT_SETTINGS,
	DefaultWriteScope,
	VaultId,
	VaultKind,
	VaultSwitch,
} from "../contract.ts";

const THING_FROM = `\`thing\` from ${agentTool(Workspace.name, "things")} or a make's answer (omit for the Vault in effect here)`;

export function buildVaultConfigTools(
	here: SessionObjects["here"],
	defaultThing: VaultId,
): CodeModeTool[] {
	const config = defineTool({
		name: agentTool(VaultKind.name, "config"),
		description: `Reads a Vault settings thing (${THING_FROM}): disabled switches, default write scope and daily folder.`,
		parameters: obj({
			thing: opt(VaultId),
		}),
		structuredOutputSchema: obj({
			thing: VaultId,
			disabled: arr(VaultSwitch),
			defaultScope: DefaultWriteScope,
			dailyFolder: str(),
		}),
		execute: async ({ thing }, _api, context) => {
			const target = thing ?? defaultThing;
			const result = await chord(async (ctx) => {
				const ref = await getThingWith(VaultKind, target, "read", ctx);
				const [disabled, defaultScope, dailyFolder] = await Promise.all([
					until(ref.disabled, () => true, ctx),
					until(ref.defaultScope, () => true, ctx),
					until(ref.dailyFolder, () => true, ctx),
				]);
				return {
					thing: target,
					disabled: [...disabled],
					defaultScope,
					dailyFolder,
				};
			}, context);
			return answered(result);
		},
	});

	const switchTool = defineTool({
		name: agentTool(VaultKind.name, "switch"),
		description: `Turns one Vault tool switch (\`read\`, \`write\`) on or off on a Vault settings thing (${THING_FROM}). Needs Admin.`,
		parameters: obj({
			thing: opt(VaultId),
			tool: VaultSwitch,
			on: bool(),
		}),
		structuredOutputSchema: obj({
			thing: VaultId,
			disabled: arr(VaultSwitch),
		}),
		execute: async ({ thing, tool, on }, _api, context) => {
			const target = thing ?? defaultThing;
			const disabled = await chord(async (ctx) => {
				const ref = await getThingWith(VaultKind, target, "configure", ctx);
				return ref.switchTool({ tool, on }, ctx);
			}, context);
			return answered({ thing: target, disabled: [...disabled] });
		},
	});

	const settings = defineTool({
		name: agentTool(VaultKind.name, "settings"),
		description: `Updates Vault settings (\`defaultScope\`, \`dailyFolder\`) on a Vault settings thing (${THING_FROM}). Needs Admin.`,
		parameters: obj({
			thing: opt(VaultId),
			defaultScope: opt(DefaultWriteScope),
			dailyFolder: opt(str({ min: 1, max: 120 })),
		}),
		structuredOutputSchema: obj({
			thing: VaultId,
			defaultScope: DefaultWriteScope,
			dailyFolder: str(),
		}),
		execute: async ({ thing, defaultScope, dailyFolder }, _api, context) => {
			const target = thing ?? defaultThing;
			const updated = await chord(async (ctx) => {
				const ref = await getThingWith(VaultKind, target, "configure", ctx);
				return ref.updateSettings(
					{
						...(defaultScope ? { defaultScope } : {}),
						...(dailyFolder ? { dailyFolder } : {}),
					},
					ctx,
				);
			}, context);
			return answered({ thing: target, ...updated });
		},
	});

	const make = defineTool({
		name: agentTool(VaultKind.name, "make"),
		description: `Creates a Vault settings override in a workspace (${WORKSPACE_FROM}). ${MAKER_NOTE}`,
		parameters: obj({
			workspace: opt(WorkspaceId),
			name: opt(str({ min: 1, max: 80 })),
			disabled: opt(arr(VaultSwitch)),
			defaultScope: opt(DefaultWriteScope),
			dailyFolder: opt(str({ min: 1, max: 120 })),
		}),
		structuredOutputSchema: obj({
			thing: VaultId,
		}),
		execute: async (args, _api, context) => {
			const thing = await chord(async (ctx) => {
				const existing = await inEffectAt(here, args.workspace, VaultKind, ctx);
				const base = existing && withTicks(existing, "read");
				const [curDisabled, curScope, curFolder] = base
					? await Promise.all([
							until(base.disabled, () => true, ctx),
							until(base.defaultScope, () => true, ctx),
							until(base.dailyFolder, () => true, ctx),
						])
					: [
							DEFAULT_VAULT_SETTINGS.disabled,
							DEFAULT_VAULT_SETTINGS.defaultScope,
							DEFAULT_VAULT_SETTINGS.dailyFolder,
						];
				return makeAsAgents(
					here,
					args.workspace,
					VaultKind,
					{
						name: args.name ?? "Vault",
						input: {
							disabled: args.disabled ?? [...curDisabled],
							defaultScope: args.defaultScope ?? curScope,
							dailyFolder: args.dailyFolder ?? curFolder,
						},
					},
					ctx,
				);
			}, context);
			return answered({ thing });
		},
	});

	return [config, switchTool, settings, make];
}
