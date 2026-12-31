import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { searchResultPaths } from "./shared/search-results.ts";
import { resolveWritten, shellDiscovery } from "./shared/shell-commands.ts";

export function bashTargets(cmd: string, cwd: string, output: string) {
	const { targets, search } = shellDiscovery(cmd, cwd);
	if (search)
		for (const path of searchResultPaths(output, search))
			targets.add(resolveWritten(search.base, path)!);
	return targets;
}

export function pccShellTargets(
	details: JsonValue | undefined,
	env: ExecutionEnv,
) {
	const paths = new Set<string>();
	if (
		!details ||
		typeof details !== "object" ||
		Array.isArray(details) ||
		!Array.isArray(details["calls"])
	)
		return paths;
	for (const call of details["calls"]) {
		if (
			!call ||
			typeof call !== "object" ||
			Array.isArray(call) ||
			call["name"] !== "exec_command" ||
			call["failed"] !== false ||
			// A running command can finish automatically without another tool call.
			// Check its literal paths at launch, before the agent continues working.
			(call["exitCode"] !== 0 &&
				(call["exitCode"] !== undefined ||
					typeof call["sessionId"] !== "number")) ||
			call["envId"] !== env.id ||
			call["cwd"] !== env.cwd ||
			typeof call["cmd"] !== "string"
		)
			continue;
		const base =
			typeof call["workdir"] === "string" && call["workdir"]
				? call["workdir"]
				: env.cwd;
		if (base !== env.cwd) paths.add(base);
		for (const path of shellDiscovery(call["cmd"], base).targets)
			paths.add(path);
		const found = call["foundFolders"];
		if (Array.isArray(found))
			for (const folder of found)
				if (typeof folder === "string") paths.add(folder);
	}
	return paths;
}
