import { type Data, field, object } from "./protocol.ts";

async function read(url: string) {
	const token = process.env.GITHUB_READ_TOKEN?.trim();
	const response = await fetch(url, {
		headers: {
			Accept: "application/vnd.github+json",
			...(token && { Authorization: "Bearer " + token }),
		},
		redirect: "error",
		signal: AbortSignal.timeout(15_000),
	});
	if (response.status !== 200) {
		await response.body?.cancel();
		throw new Error("GitHub read failed: " + response.status);
	}
	const data: unknown = await response.json();
	return { data, next: response.headers.get("link")?.includes('rel="next"') };
}

async function commentParent(
	issues: string,
	comment: Data,
	parents: Map<number, Data>,
) {
	// Only use the number; never follow URLs supplied by the response.
	const match = /\/issues\/(\d+)$/.exec(field(comment, "issue_url"));
	const number = Number(match?.[1]);
	if (!Number.isSafeInteger(number) || number < 1)
		throw new TypeError("Invalid comment parent");
	const cached = parents.get(number);
	if (cached) return cached;
	const issue = object((await read(issues + "/" + number)).data);
	if (issue.number !== number) throw new TypeError("Unexpected comment parent");
	parents.set(number, issue);
	return issue;
}

export async function poll(
	repo: string,
	event: "issues" | "issue_comment",
	since: string,
	accept: (data: Data) => Promise<void>,
): Promise<void> {
	if (!/^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(repo))
		throw new TypeError("Invalid GitHub repository");
	const issues = "https://api.github.com/repos/" + repo + "/issues";
	const comments = event === "issue_comment";
	const list = new URL(issues + (comments ? "/comments" : ""));
	const start = Date.parse(since);
	// REST filters by last update, exclusively, at second precision.
	const after = new Date(Math.floor(start / 1000) * 1000 - 1000);
	list.searchParams.set("since", after.toISOString());
	list.searchParams.set("sort", "created");
	list.searchParams.set("direction", "asc");
	list.searchParams.set("per_page", "100");
	if (!comments) list.searchParams.set("state", "all");
	const repository = { full_name: repo };
	const parents = new Map<number, Data>();
	for (let page = 1; ; page++) {
		list.searchParams.set("page", String(page));
		const { data, next } = await read(list.href);
		if (!Array.isArray(data)) throw new TypeError("Expected GitHub page");
		for (const entry of data) {
			const item = object(entry);
			const created = Date.parse(field(item, "created_at"));
			if (!Number.isFinite(created))
				throw new TypeError("Invalid creation date");
			if (created < start || "pull_request" in item || item.user === null)
				continue;
			const sender = object(item.user);
			if (!comments) {
				await accept({ action: "opened", repository, issue: item, sender });
				continue;
			}
			const issue = await commentParent(issues, item, parents);
			if (!("pull_request" in issue))
				await accept({
					action: "created",
					repository,
					issue,
					comment: item,
					sender,
				});
		}
		if (!next) return;
	}
}
