// Read one public snapshot per interval. Never forward response text or follow repository redirects.
export const interval = 15 * 60_000;
export const hour = 4 * interval;
export const budget = 40;
const pageSize = 100;

export function normalizeRepo(value: string) {
	const [owner, name, ...extra] = value.trim().toLowerCase().split("/");
	if (
		!owner ||
		!name ||
		extra.length ||
		!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(owner) ||
		!/^[a-z0-9_.-]{1,100}$/.test(name) ||
		name === "." ||
		name === ".."
	)
		return;
	return owner + "/" + name;
}

export type Item = { number: number; pr: boolean };
export type Cursor = { through: number; seen: number[] };
type Creation = Item & { created: number };
function parse(value: unknown, repo: string): Creation {
	if (
		!value ||
		typeof value !== "object" ||
		!("number" in value) ||
		typeof value.number !== "number" ||
		!Number.isSafeInteger(value.number) ||
		value.number < 1 ||
		!("repository_url" in value) ||
		typeof value.repository_url !== "string" ||
		value.repository_url.toLowerCase() !==
			"https://api.github.com/repos/" + repo ||
		!("created_at" in value) ||
		typeof value.created_at !== "string" ||
		!Number.isFinite(Date.parse(value.created_at))
	)
		throw new Error("Invalid GitHub response");
	return {
		number: value.number,
		pr: "pull_request" in value,
		created: Date.parse(value.created_at),
	};
}

export function snapshot(
	data: unknown,
	repo: string,
	events: string,
	cursor: Cursor | undefined,
	now: number,
) {
	if (!Array.isArray(data) || data.length > pageSize)
		throw new Error("Invalid GitHub response");
	const rows = data.map((item) => parse(item, repo));
	const seen = new Set(cursor?.seen);
	const fresh = cursor
		? rows.filter(
				(row) => row.created >= cursor.through && !seen.has(row.number),
			)
		: [];
	const overflow = fresh.length === pageSize;
	const items = fresh
		.filter(
			(row) => events === "both" || events === (row.pr ? "prs" : "issues"),
		)
		.map(({ number, pr }) => ({ number, pr }));
	const through = cursor ? Math.max(cursor.through, now - interval) : now;
	return {
		cursor: {
			through,
			seen: [...new Set([...seen, ...rows.map((row) => row.number)])].slice(
				-300,
			),
		},
		items,
		visible: rows,
		overflow,
	};
}

export async function scan(
	repo: string,
	etag: string | undefined,
	abort: AbortSignal | undefined,
) {
	if (normalizeRepo(repo) !== repo) throw new Error("Invalid repository");
	const timeout = AbortSignal.timeout(30_000);
	const response = await fetch(
		"https://api.github.com/repos/" +
			repo +
			"/issues?state=all&sort=created&direction=desc&per_page=100",
		{
			credentials: "omit",
			redirect: "manual",
			signal: abort ? AbortSignal.any([abort, timeout]) : timeout,
			headers: {
				"User-Agent": "Howaboua-GitHub-Watch",
				accept: "application/vnd.github+json",
				...(etag ? { "If-None-Match": etag } : {}),
			},
		},
	);
	const now = Date.now();
	const reset = Number(response.headers.get("x-ratelimit-reset")) * 1000;
	const retry = Number(response.headers.get("retry-after")) * 1000;
	const limited =
		response.status === 403 ||
		response.status === 429 ||
		response.headers.get("x-ratelimit-remaining") === "0";
	const wait = limited
		? Math.max(
				now + interval,
				Number.isFinite(reset) ? reset + 1000 : 0,
				Number.isFinite(retry) ? now + retry : 0,
			)
		: 0;
	if (response.status !== 200) {
		await response.body?.cancel();
		return { status: response.status, wait };
	}
	return {
		status: 200,
		wait,
		data: (await response.json()) as unknown,
		etag: response.headers.get("etag") ?? "",
		now: Date.parse(response.headers.get("date") ?? "") || now,
	};
}

export function notice(
	repo: string,
	handle: string,
	items: Item[],
	overflow: boolean,
) {
	const links = items.slice(0, 5).map(({ number, pr }) => ({
		kind: "url" as const,
		label: (pr ? "PR" : "Issue") + " #" + number,
		url: "https://github.com/" + repo + (pr ? "/pull/" : "/issues/") + number,
	}));
	const more = items.length - links.length;
	return {
		text:
			"@" +
			handle +
			" · " +
			repo +
			" · New: " +
			links.map((l) => l.label).join(", ") +
			(more ? " and " + more + " more" : "") +
			(overflow ? " (latest 100 entries only)" : ""),
		links,
	};
}
