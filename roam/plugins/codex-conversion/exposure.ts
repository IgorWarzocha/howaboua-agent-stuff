import type { Agent } from "@earendil-works/pi-roam/v1/worker";
import {
	mediaToolName,
	patchToolName,
	reasoningToolName,
	translate,
} from "./translation.ts";

import { signature } from "./signature.ts";
import { shellContracts } from "./shell/command.ts";

const essential = new Set([patchToolName, mediaToolName, reasoningToolName]);
export function discovery(callable: Agent["callable"], allowShell: boolean) {
	const signatures: string[] = [],
		groups: string[] = [],
		deferred: string[] = [];
	for (const route of translate(callable).values()) {
		const first = route.members[0]!;
		if (!route.grouped && essential.has(first.name)) {
			const call =
				"tools." +
				route.name +
				"(" +
				(first.name === patchToolName
					? "patch: string"
					: signature(first.parameters)) +
				")";
			signatures.push(
				first.name === mediaToolName ? "content(await " + call + ")" : call,
			);
			if (first.name === reasoningToolName) signatures.push(first.description);
		} else if (route.grouped) groups.push(route.name);
		else deferred.push(route.name);
	}
	if (allowShell) {
		for (const tool of shellContracts)
			signatures.push(
				"tools." + tool.name + "(" + signature(tool.parameters) + ")",
			);
		signatures.push(
			"Filter large output at source. tty:true for input. Shell exits auto-reported; don’t poll. session_id→write_stdin, not wait. Stop: only session_id and terminate:true.",
		);
	}
	return [
		"<pcc-tools>",
		"In exec await tools.NAME(args); print with text(value). Direct signatures:",
		...signatures,
		groups.length
			? "Groups: " + groups.join(", ") + ". Call with {action,...args}."
			: "",
		deferred.length ? "Deferred: " + deferred.join(", ") : "",
		"Names: text(api()). Signatures or contract: text(api(name)). One action (…): text(api(group,action)).",
		"</pcc-tools>",
	]
		.filter(Boolean)
		.join("\n");
}
