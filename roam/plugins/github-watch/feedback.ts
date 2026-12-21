import {
	isCodexReviewSummary,
	isReviewQuotaNotice,
} from "./shared/review-quota.ts";
import {
	arr,
	bool,
	checkValue,
	int,
	nul,
	obj,
	oneOf,
	opt,
	str,
	union,
	type Schema,
	type Static,
} from "@earendil-works/pi-roam/v1";

export type Gh = (args: string[]) => Promise<string>;
export type Target = {
	repo: string;
	number: number;
	kind: "pr" | "issue" | "run";
	url: string;
};

const version = { id: str(), version: str() };
export const Snapshot = obj({
	ci: opt(str()),
	headSha: str(),
	conversation: arr(obj(version)),
	reviewQuota: bool(),
	unresolved: arr(obj({ ...version, url: str() })),
});
export type Snapshot = Static<typeof Snapshot>;

function read<T>(schema: Schema<T>, raw: string): T {
	const data: unknown = JSON.parse(raw);
	if (checkValue(schema, data) !== undefined)
		throw new Error("Invalid GitHub response");
	return data as T;
}

const pageInfo = obj({ hasNextPage: bool(), endCursor: union([str(), nul()]) });
function page<T>(item: Schema<T>) {
	return obj({ nodes: arr(item), pageInfo });
}
const base = { id: str(), updatedAt: str(), viewerDidAuthor: bool() };
const comment = obj({
	...base,
	body: str(),
	author: union([obj({ __typename: str(), login: str() }), nul()]),
});
const review = obj({
	...base,
	body: str(),
	state: str(),
	comments: obj({ totalCount: int({ min: 0 }) }),
});
const inline = obj({ ...base, url: str(), state: str() });
const thread = obj({ id: str(), isResolved: bool(), comments: page(inline) });
const comments = page(comment);
const reviews = page(review);
const threads = page(thread);
const pull = obj({
	state: oneOf("OPEN", "CLOSED", "MERGED"),
	headRefOid: str(),
	comments,
	reviews,
	reviewThreads: threads,
});
const issue = obj({ comments });
const run = obj({
	status: str(),
	conclusion: union([str(), nul()]),
	run_attempt: int({ min: 1 }),
});
const paging = "pageInfo { hasNextPage endCursor }";
const fields = "id updatedAt viewerDidAuthor";
const inlineFields = fields + " url state";
const selection = {
	comments: `comments(first:100,after:$cursor){ nodes { ${fields} body author { __typename login } } ${paging} }`,
	reviews: `reviews(first:100,after:$cursor){ nodes { ${fields} state body comments { totalCount } } ${paging} }`,
	reviewThreads: `reviewThreads(first:100,after:$cursor){ nodes { id isResolved comments(first:100){ nodes { ${inlineFields} } ${paging} } } ${paging} }`,
};

type Page<T> = { nodes: T[]; pageInfo: Static<typeof pageInfo> };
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
	item: Static<typeof thread>,
) {
	if (item.isResolved) return;
	const submitted = [];
	for await (const entry of all(item.comments, async (cursor) =>
		read(
			page(inline),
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
	function rest<T>(key: keyof typeof selection, schema: Schema<Page<T>>) {
		return async (cursor: string) =>
			read(schema, await query(selection[key], key, cursor));
	}
	return { query, rest };
}

export async function inspect(
	gh: Gh,
	target: Target,
): Promise<{
	snapshot: Snapshot;
	terminal?: { text: string; summary: string };
}> {
	const snapshot: Snapshot = {
		headSha: "",
		conversation: [],
		reviewQuota: false,
		unresolved: [],
	};
	if (target.kind === "run") {
		const data = read(
			run,
			await gh([
				"api",
				`repos/${target.repo}/actions/runs/${target.number}`,
				"--jq",
				"{status,conclusion,run_attempt}",
			]),
		);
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
				text: `GitHub Actions: ${target.url} ${data.conclusion} (attempt ${data.run_attempt}).`,
				summary: data.conclusion.replaceAll("_", " "),
			},
		};
	}
	const { query, rest } = graph(gh, target);
	const data =
		target.kind === "pr"
			? read(
					pull,
					await query("state headRefOid " + Object.values(selection).join(" ")),
				)
			: undefined;
	if (data) {
		if (data.state !== "OPEN")
			return {
				snapshot,
				terminal: {
					text: `${target.url}: PR ${data.state.toLowerCase()}.`,
					summary: data.state.toLowerCase(),
				},
			};
		if (!/^[0-9a-f]{40}$/.test(data.headRefOid))
			throw new Error("Invalid head SHA");
		snapshot.headSha = data.headRefOid;
		for await (const item of all(data.reviews, rest("reviews", reviews))) {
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
			rest("reviewThreads", threads),
		))
			await recordThread(gh, snapshot, item);
	}
	const first =
		data?.comments ?? read(issue, await query(selection.comments)).comments;
	for await (const item of all(first, rest("comments", comments))) {
		if (item.viewerDidAuthor || isCodexReviewSummary(item)) continue;
		if (isReviewQuotaNotice(item)) snapshot.reviewQuota = true;
		else snapshot.conversation.push({ id: item.id, version: item.updatedAt });
	}
	return { snapshot };
}
