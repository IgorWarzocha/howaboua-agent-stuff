import {
	agentTool,
	defineFacet,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	HarnessPlugins,
	type HeldThing,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { VAULT_SWITCHES, VaultKind } from "./contract.ts";
import { vaultPlugin } from "./plugin.ts";
import { buildVaultConfigTools } from "./worker/config-tools.ts";
import { DESCRIPTION, STANDING, NOTE_GUIDANCE } from "./worker/tool-copy.ts";
import { buildVaultTool, VAULT_TOOL } from "./worker/tools.ts";

const documentWrites = new Set<string>(
	["make", "write", "edit"].map((action) =>
		agentTool(DocumentKind.name, action),
	),
);

const usable = (held: HeldThing<typeof VaultKind>) =>
	withTicks(held.ref, "read");

export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: vaultPlugin.id("guide"),
			sections: [
				section("vault", ({ agent }) =>
					agent.callable.some(({ name }) => name === VAULT_TOOL)
						? agent.callable.some(({ name }) => documentWrites.has(name))
							? STANDING + "\n" + NOTE_GUIDANCE
							: STANDING
						: undefined,
				),
			],
		}),
	]);

	thingHarness(self, VaultKind, (things, { here }) => {
		const own = things.at(-1);
		const use = own && usable(own);
		if (!own || !use) return {};
		const disabled = new Set<string>(use.disabled.value);
		const defaultScope = use.defaultScope.value;
		const dailyFolder = use.dailyFolder.value;
		const anyEnabled = VAULT_SWITCHES.some((sw) => !disabled.has(sw));
		return {
			description: DESCRIPTION,
			tools: [
				...(anyEnabled
					? [
							buildVaultTool(
								disabled,
								defaultScope,
								dailyFolder,
								() =>
									here.info.value.parent ??
									("session" as unknown as WorkspaceId),
							),
						]
					: []),
				...buildVaultConfigTools(here, own.thing),
			],
			again: againWhen(
				[use.disabled, use.defaultScope, use.dailyFolder],
				JSON.stringify,
			),
		};
	});
});
