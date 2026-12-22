export type Gh = (args: string[]) => Promise<string>;
export type Target = {
	repo: string;
	number: number;
	kind: "pr" | "issue" | "run";
	url: string;
};

// A configured GH_HOST, never a hostname chosen by a tool argument.
export function githubHost(host: string) {
	const name = host.trim().toLowerCase();
	if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?$/.test(name))
		throw new Error(
			"Invalid GitHub host. Supply a hostname without a scheme or path.",
		);
	return name;
}

export function ghRepository(target: Target) {
	const { host } = new URL(target.url);
	return host === "github.com" ? target.repo : host + "/" + target.repo;
}

const repoPattern = /^[\w.-]+\/[\w.-]+$/;
export function parseTarget(input: string, host: string) {
	const value = input.trim();
	const qualified = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(value);
	const prefix = "https://" + githubHost(host) + "/";
	const fromUrl = value.toLowerCase().startsWith(prefix)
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
