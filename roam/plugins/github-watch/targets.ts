import type { Gh, Target } from "./feedback.ts";

const repoPattern = /^[\w.-]+\/[\w.-]+$/;
export function parseTarget(input: string, host: string) {
	const value = input.trim();
	const qualified = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(value);
	const prefix = "https://" + host + "/";
	const fromUrl = value.startsWith(prefix)
		? /^([\w.-]+\/[\w.-]+)\/(actions\/runs|issues|pull)\/(\d+)(?:[/?#].*)?$/.exec(
				value.slice(prefix.length),
			)
		: undefined;
	const raw = qualified?.[2] ?? fromUrl?.[3] ?? /^#?(\d+)$/.exec(value)?.[1];
	if (!raw)
		throw new Error(
			`Pass a https://${host} issue, PR or Actions run URL, owner/repo#123 or an issue/PR number.`,
		);
	const number = Number(raw);
	if (!Number.isSafeInteger(number) || number < 1)
		throw new Error("Use a positive issue, PR or run number.");
	return {
		repo: (qualified?.[1] ?? fromUrl?.[1])?.toLowerCase(),
		number,
		run: fromUrl?.[2] === "actions/runs",
	};
}

export async function resolveRepo(gh: Gh, repo?: string) {
	const name =
		repo ??
		(
			await gh([
				"repo",
				"view",
				"--json",
				"nameWithOwner",
				"--jq",
				".nameWithOwner",
			])
		).toLowerCase();
	if (
		!repoPattern.test(name) ||
		name.split("/").some((part) => part === "." || part === "..")
	)
		throw new Error("Supply owner/repo#123.");
	return name;
}

export function requireRepo(repo: string, filter: string) {
	const allowed = filter
		.toLowerCase()
		.split(",")
		.map((x) => x.trim())
		.filter(Boolean);
	if (allowed.length && !allowed.includes(repo))
		throw new Error("Repository excluded by the GitHub Watch filter");
}

export async function resolveTarget(
	gh: Gh,
	host: string,
	repo: string,
	number: number,
	run: boolean,
): Promise<Target> {
	if (run)
		return {
			repo,
			number,
			kind: "run",
			url: `https://${host}/${repo}/actions/runs/${number}`,
		};
	const kind = await gh([
		"api",
		`repos/${repo}/issues/${number}`,
		"--jq",
		'if has("pull_request") then "pr" else "issue" end',
	]);
	if (kind !== "pr" && kind !== "issue")
		throw new Error("Invalid GitHub thread type.");
	const path = kind === "pr" ? "pull" : "issues";
	return {
		repo,
		number,
		kind,
		url: `https://${host}/${repo}/${path}/${number}`,
	};
}
