import { isCodexReviewSummary, isReviewQuotaNotice } from "./review-quota.ts";
import type { Responses } from "./responses.ts";
import { ghRepository, type Gh, type Target } from "./targets.ts";

type Revision = { id: string; version: string };
export type Snapshot = {
	ci?: string;
	headSha: string;
	conversation: Revision[];
	reviewQuota: Revision[];
	unresolved: (Revision & { url: string })[];
};

const paging = "pageInfo { hasNextPage endCursor }";
const fields = "id updatedAt viewerDidAuthor";
const inlineFields = fields + " url state";
const selection = {
	comments: `comments(first:100,after:$cursor){ nodes { ${fields} body author { __typename login } } ${paging} }`,
	reviews: `reviews(first:100,after:$cursor){ nodes { ${fields} state body comments { totalCount } } ${paging} }`,
	reviewThreads: `reviewThreads(first:100,after:$cursor){ nodes { id isResolved comments(first:100){ nodes { ${inlineFields} } ${paging} } } ${paging} }`,
};

type Page<T> = {
	nodes: T[];
	pageInfo: ReturnType<Responses["comments"]>["pageInfo"];
};
async function* all<T>(
	first: Page<T>,
	next: (cursor: string) => Promise<Page<T>>,
) {
	const visited = new Set<string>();
	let current = first;
	while (true) {
		yield* current.nodes;
		const { hasNextPage, endCursor } = current.pageInfo;
		if (!hasNextPage) return;
		if (!endCursor || visited.has(endCursor))
			throw new Error("Incomplete GitHub feedback");
		visited.add(endCursor);
		current = await next(endCursor);
	}
}

async function recordThread(
	gh: Gh,
	snapshot: Snapshot,
	item: ReturnType<Responses["reviewThreads"]>["nodes"][number],
	read: Responses,
) {
	if (item.isResolved) return;
	const submitted = [];
	for await (const entry of all(item.comments, async (cursor) =>
		read.inline(
			await gh([
				"api",
				"graphql",
				"-f",
				`query=query($id:ID!,$cursor:String!){node(id:$id){... on PullRequestReviewThread {comments(first:100,after:$cursor){nodes { ${inlineFields} } ${paging} }}}}`,
				"-f",
				"id=" + item.id,
				"-f",
				"cursor=" + cursor,
				"--jq",
				".data.node.comments",
			]),
		),
	))
		if (entry.state !== "PENDING") submitted.push(entry);
	const first = submitted[0];
	if (!first) return;
	snapshot.unresolved.push({
		id: item.id,
		url: first.url,
		version: JSON.stringify(
			submitted
				.filter((c) => !c.viewerDidAuthor)
				.map((c) => [c.id, c.updatedAt]),
		),
	});
}

function graph(gh: Gh, target: Target) {
	const [owner, name] = target.repo.split("/");
	const field = target.kind === "pr" ? "pullRequest" : "issue";
	async function query(body: string, key?: string, cursor?: string) {
		return gh([
			"api",
			"graphql",
			"-f",
			`query=query($owner:String!,$name:String!,$number:Int!,$cursor:String){
 repository(owner:$owner,name:$name){${field}(number:$number){${body}}}}`,
			"-f",
			"owner=" + owner,
			"-f",
			"name=" + name,
			"-F",
			"number=" + target.number,
			...(cursor ? ["-f", "cursor=" + cursor] : []),
			"--jq",
			".data.repository." + field + (key ? "." + key : ""),
		]);
	}
	function rest<T>(
		key: keyof typeof selection,
		decode: (raw: string) => Page<T>,
	) {
		return async (cursor: string) =>
			decode(await query(selection[key], key, cursor));
	}
	return { query, rest };
}

type Poll = {
	snapshot: Snapshot;
	terminal?: { text: string; summary: string };
};
async function inspectRun(
	gh: Gh,
	target: Target,
	read: Responses,
	snapshot: Snapshot,
): Promise<Poll> {
	const data = read.run(
		await gh([
			"api",
			`repos/${target.repo}/actions/runs/${target.number}`,
			"--jq",
			"{status,conclusion,run_attempt}",
		]),
	);
	if (!Number.isSafeInteger(data.run_attempt) || data.run_attempt < 1)
		throw new Error("Invalid run attempt");
	if (
		["queued", "in_progress", "waiting", "pending", "requested"].includes(
			data.status,
		)
	)
		return { snapshot: { ...snapshot, ci: data.status } };
	if (
		data.status !== "completed" ||
		!data.conclusion ||
		!/^[a-z_]+$/.test(data.conclusion)
	)
		throw new Error("Invalid run status");
	return {
		snapshot,
		terminal: {
			text: `GitHub Actions: ${target.url} ${data.conclusion} (attempt ${data.run_attempt}). Details: gh run view ${target.number} --repo ${ghRepository(target)}`,
			summary: data.conclusion.replaceAll("_", " "),
		},
	};
}

export async function inspect(
	gh: Gh,
	target: Target,
	read: Responses,
): Promise<Poll> {
	const snapshot: Snapshot = {
		headSha: "",
		conversation: [],
		reviewQuota: [],
		unresolved: [],
	};
	if (target.kind === "run") return inspectRun(gh, target, read, snapshot);
	const { query, rest } = graph(gh, target);
	const data =
		target.kind === "pr"
			? read.pull(
					await query("state headRefOid " + Object.values(selection).join(" ")),
				)
			: undefined;
	if (data) {
		if (data.state === "CLOSED" || data.state === "MERGED")
			return {
				snapshot,
				terminal: {
					text: `${target.url}: PR ${data.state.toLowerCase()}.`,
					summary: data.state.toLowerCase(),
				},
			};
		if (data.state !== "OPEN") throw new Error("Invalid GitHub PR state");
		if (!/^[0-9a-f]{40}$/.test(data.headRefOid))
			throw new Error("Invalid head SHA");
		snapshot.headSha = data.headRefOid;
		for await (const item of all(data.reviews, rest("reviews", read.reviews))) {
			if (item.viewerDidAuthor || item.state === "PENDING") continue;
			if (
				item.state === "COMMENTED" &&
				(item.comments.totalCount > 0 || !item.body.trim())
			)
				continue;
			snapshot.conversation.push({
				id: item.id,
				version: item.updatedAt + ":" + item.state,
			});
		}
		for await (const item of all(
			data.reviewThreads,
			rest("reviewThreads", read.reviewThreads),
		))
			await recordThread(gh, snapshot, item, read);
	}
	const first =
		data?.comments ?? read.issue(await query(selection.comments)).comments;
	for await (const item of all(first, rest("comments", read.comments))) {
		if (item.viewerDidAuthor || isCodexReviewSummary(item)) continue;
		const audience = isReviewQuotaNotice(item)
			? snapshot.reviewQuota
			: snapshot.conversation;
		audience.push({ id: item.id, version: item.updatedAt });
	}
	return { snapshot };
}
