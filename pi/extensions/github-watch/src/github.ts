import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	arr,
	bool,
	compile,
	int,
	nullable,
	obj,
	str,
} from "@earendil-works/pi-schema";
import { inspect } from "./shared/feedback.js";
import { temporaryFailure, TemporaryGitHubFailure } from "./shared/retries.js";
import { githubResponses } from "./shared/responses.js";
import {
	githubHost,
	parseTarget,
	resolveRepo,
	resolveTarget,
	type Target,
} from "./shared/targets.js";

const responses = githubResponses({
	arr,
	bool,
	nullable,
	obj,
	str,
	count: int({ minimum: 0 }),
	check: (schema) => compile(schema).check,
});

export function githubClient(
	pi: ExtensionAPI,
	cwd: string,
	signal?: AbortSignal,
) {
	const gh = async (args: string[]) => {
		const result = await pi.exec("gh", args, {
			cwd,
			...(signal ? { signal } : {}),
			timeout: 30_000,
		});
		if (result.code !== 0 && temporaryFailure(result.stderr))
			throw new TemporaryGitHubFailure();
		if (result.code !== 0)
			throw new Error(
				"GitHub request failed. Check gh auth status and target access before retrying.",
			);
		return result.stdout.trim();
	};
	const host = githubHost(process.env["GH_HOST"] || "github.com");
	return {
		async resolve(input: string) {
			const parsed = parseTarget(input, host);
			const repo = await resolveRepo(gh, parsed.repo);
			return resolveTarget(gh, host, repo, parsed.number, parsed.run);
		},
		inspect(target: Target) {
			if (!target.url.startsWith("https://" + host + "/"))
				throw new Error("GitHub host changed");
			return inspect(gh, target, responses);
		},
	};
}
