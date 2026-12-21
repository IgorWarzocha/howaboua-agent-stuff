import type { Agent } from "@earendil-works/pi-roam/v1/worker";
import { translate } from "./translation.ts";

import { signature } from "./signature.ts";
import { shellContracts } from "./shell/command.ts";

const essential = new Set([
	"howaboua__pcc__settings__apply_patch",
	"howaboua__pcc__settings__view_media",
	"howaboua__pcc__settings__change_reasoning",
]);
export function discovery(callable: Agent["callable"], allowShell: boolean) {
	const signatures: string[] = [],
		groups: string[] = [],
		deferred: string[] = [];
	for (const route of translate(callable).values()) {
		const first = route.members[0]!;
		if (!route.grouped && essential.has(first.name))
			signatures.push(
				route.name === "view_media"
					? "content(await tools.view_media(" +
							signature(first.parameters) +
							"))"
					: "tools." + route.name + "(" + signature(first.parameters) + ")",
			);
		else if (
			route.grouped &&
			(route.name === first.name.split("__")[1] ||
				route.name === "coding_tools")
		)
			groups.push(route.name);
		else if (
			!route.grouped &&
			first.name.startsWith("howaboua__") &&
			!route.name.includes("__") &&
			(first.name.endsWith("__" + route.name) ||
				route.name === first.name.split("__")[1] ||
				route.name === "sites_documentation")
		)
			deferred.push(route.name);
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
