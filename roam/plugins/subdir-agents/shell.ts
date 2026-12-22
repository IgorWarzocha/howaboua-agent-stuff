import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { shellDiscovery } from "./shared/shell-commands.ts";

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
			call["exitCode"] !== 0 ||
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
	}
	return paths;
}
