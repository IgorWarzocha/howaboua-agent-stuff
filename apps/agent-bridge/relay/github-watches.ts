import { DatabaseSync } from "node:sqlite";
import { poll } from "./github-poll.ts";
import { type Data, field, type Result } from "./protocol.ts";

export type Event = "issues" | "issue_comment";
interface Watch {
	repo: string;
	event: Event;
	paused: boolean;
	minutes: number;
	since: string;
	cursor: string;
	nextPoll: string | null;
	failures: number;
}

const iso = (time: number) => new Date(time).toISOString();

function active(
	repo: string,
	event: Event,
	minutes: number,
	since: string,
): Watch {
	return {
		repo,
		event,
		minutes,
		since,
		cursor: since,
		paused: false,
		nextPoll: minutes ? since : null,
		failures: 0,
	};
}

export function watchConfiguration(env: NodeJS.ProcessEnv) {
	const repo = field(env, "GITHUB_REPO");
	const repos = new Set([
		repo,
		...(env.GITHUB_ALLOWLIST ?? "")
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean),
	]);
	for (const name of repos)
		if (!/^[\w-]+\/[\w.-]+$/.test(name) || /\/\.{1,2}$/.test(name))
			throw new Error("Expected owner/repo");
	return {
		repo,
		repos,
		commentPolling: Boolean(env.GITHUB_READ_TOKEN?.trim()),
	};
}

export class Watches {
	private readonly db: DatabaseSync;
	private readonly ownsDb: boolean;
	private readonly repos: Set<string>;
	private readonly comments: boolean;
	private readonly commentPolling: boolean;
	private readonly since: number;
	private rows: Watch[] = [];

	constructor(
		fileOrDb: string | DatabaseSync,
		{ repo, repos, commentPolling }: ReturnType<typeof watchConfiguration>,
		since: number,
		comments: boolean,
	) {
		this.repos = repos;
		this.comments = comments;
		this.commentPolling = commentPolling;
		this.since = since;
		if (typeof fileOrDb === "string") {
			this.db = new DatabaseSync(fileOrDb);
			this.ownsDb = true;
			this.db.exec(`
				PRAGMA busy_timeout=5000;
				PRAGMA journal_mode=WAL;
				PRAGMA synchronous=NORMAL;
			`);
		} else {
			this.db = fileOrDb;
			this.ownsDb = false;
		}
		this.db.exec(
			"CREATE TABLE IF NOT EXISTS github_watches(id INTEGER PRIMARY KEY, watches TEXT NOT NULL)",
		);
		const row = this.db
			.prepare("SELECT watches FROM github_watches WHERE id=1")
			.get();
		const saved: Watch[] = row
			? JSON.parse(String(row.watches))
			: [active(repo, "issues", 0, iso(since))];
		this.save(
			saved
				.filter(
					(w) => this.repos.has(w.repo) && (comments || w.event === "issues"),
				)
				.map((w) =>
					w.event === "issue_comment" && !this.commentPolling
						? { ...w, minutes: 0, nextPoll: null }
						: w,
				),
		);
	}

	private save(rows: Watch[]) {
		this.db
			.prepare("INSERT OR REPLACE INTO github_watches VALUES (1,?)")
			.run(JSON.stringify(rows));
		this.rows = rows;
	}

	accepts(repo: string, event: Event, stamp: number) {
		return (
			stamp >= this.since &&
			this.rows.some(
				(w) =>
					w.repo === repo &&
					w.event === event &&
					!w.paused &&
					stamp >= Date.parse(w.since),
			)
		);
	}

	manage(data: Data): Result {
		const { action, event = "issues" } = data;
		if (action === "list") return [200, { watches: this.rows }];
		const repo = field(data, "repo");
		if (event !== "issues" && event !== "issue_comment") return [400, {}];
		if (!this.repos.has(repo) || (event === "issue_comment" && !this.comments))
			return [403, {}];
		const old = this.rows.find((w) => w.repo === repo && w.event === event);
		const rows = this.rows.filter((w) => w !== old);
		const now = iso(Math.max(Date.now(), this.since));
		if (action === "add" || action === "poll") {
			const minutes =
				data.minutes === undefined && action === "add" ? 0 : data.minutes;
			if (
				typeof minutes !== "number" ||
				!Number.isSafeInteger(minutes) ||
				(minutes !== 0 && minutes < 5) ||
				minutes > 525600
			)
				return [400, {}];
			if (event === "issue_comment" && minutes && !this.commentPolling)
				return [403, { reason: "read_token_required" }];
			if (action === "add") {
				if (old) return [409, {}];
				rows.push(active(repo, event, minutes, now));
			} else {
				if (!old) return [404, {}];
				rows.push({
					...old,
					minutes,
					failures: 0,
					nextPoll: minutes && !old.paused ? now : null,
				});
			}
		} else {
			if (!old) return [404, {}];
			if (action === "pause")
				rows.push({ ...old, paused: true, nextPoll: null });
			else if (action === "resume")
				rows.push(old.paused ? active(repo, event, old.minutes, now) : old);
			else if (action !== "remove") return [400, {}];
		}
		this.save(rows);
		return [200, { watches: rows }];
	}

	start(
		accept: (event: Event, data: Data, current: () => boolean) => Promise<void>,
	) {
		let stopped = false;
		const tick = async () => {
			for (const w of this.rows) {
				const current = () => !stopped && this.rows.includes(w);
				const start = Date.now();
				if (!current() || !w.nextPoll || Date.parse(w.nextPoll) > start)
					continue;
				// Overlap the last complete scan. Concurrent watch changes invalidate this scan.
				const since = iso(
					Math.max(
						this.since,
						Date.parse(w.since),
						Date.parse(w.cursor) - 60000,
					),
				);
				let failures = 0;
				try {
					await poll(w.repo, w.event, since, (data) =>
						accept(w.event, data, current),
					);
				} catch {
					failures = w.failures + 1;
				}
				if (!current()) continue;
				const delay = failures
					? Math.max(w.minutes, Math.min(360, 5 * 2 ** failures))
					: w.minutes;
				const updated = {
					...w,
					failures,
					cursor: failures ? w.cursor : iso(start),
					nextPoll: iso(Date.now() + delay * 60000),
				};
				this.save(this.rows.map((row) => (row === w ? updated : row)));
			}
			if (!stopped) setTimeout(() => void tick(), 15000).unref();
		};
		void tick();
		return () => {
			stopped = true;
			if (this.ownsDb) this.db.close();
		};
	}
}
