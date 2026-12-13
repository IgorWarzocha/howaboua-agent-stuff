interface Statement {
	bind(...values: unknown[]): Statement;
	run(): Promise<{ meta: { changes: number } }>;
	first<T>(): Promise<T | null>;
}

export interface OutboxDB {
	prepare(sql: string): Statement;
}

const day = 24 * 60 * 60_000;
const lease = 2 * 60_000;
const initialized = new WeakSet<OutboxDB>();

export class OutboxError extends Error {
	readonly code: "full" | "conflict";
	constructor(code: "full" | "conflict") {
		super(
			code === "full"
				? "Outbox full"
				: "Request conflicts with existing delegation",
		);
		this.code = code;
	}
}

async function initialize(db: OutboxDB) {
	if (!initialized.has(db)) {
		await db
			.prepare(`CREATE TABLE IF NOT EXISTS herdr_outbox (
			request TEXT PRIMARY KEY, digest TEXT NOT NULL, payload TEXT, receipt TEXT,
			status TEXT NOT NULL DEFAULT 'queued', expires INTEGER NOT NULL,
			due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
			claimed_until INTEGER NOT NULL DEFAULT 0
		)`)
			.run();
		initialized.add(db);
	}
	const now = Date.now();
	await expire(db, now);
	await db
		.prepare(
			"DELETE FROM herdr_outbox WHERE expires <= ? AND status != 'queued'",
		)
		.bind(now - day)
		.run();
}

async function expire(db: OutboxDB, now: number) {
	const expired = await db
		.prepare(
			"UPDATE herdr_outbox SET status = 'expired', payload = NULL WHERE expires <= ? AND claimed_until <= ? AND status = 'queued'",
		)
		.bind(now, now)
		.run();
	return expired.meta.changes;
}

interface Receipt {
	digest: string;
	status: "queued" | "accepted" | "rejected" | "expired";
	receipt: string | null;
	expires: number;
}

export async function enqueue(db: OutboxDB, args: Record<string, unknown>) {
	const { request } = args;
	if (typeof request !== "string") throw Error("Missing request");
	// Validated delegate arguments are flat strings.
	const payload = JSON.stringify(args, Object.keys(args).sort());
	const hash = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(payload),
	);
	const digest = Array.from(new Uint8Array(hash), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
	await initialize(db);
	const now = Date.now();
	const row = await db
		.prepare(`INSERT INTO herdr_outbox
		(request, digest, payload, expires, due)
		SELECT ?, ?, ?, ?, ?
		WHERE EXISTS (SELECT 1 FROM herdr_outbox WHERE request = ?)
			OR ((SELECT count(*) FROM herdr_outbox WHERE status = 'queued') < 128
				AND (SELECT count(*) FROM herdr_outbox) < 4096)
		ON CONFLICT(request) DO UPDATE SET request = excluded.request
		RETURNING digest, status, expires, receipt`)
		.bind(request, digest, payload, now + day, now, request)
		.first<Receipt>();
	if (!row) throw new OutboxError("full");
	if (row.digest !== digest) throw new OutboxError("conflict");
	const stored: {
		job?: { id: string; request: string; state: string };
		replay?: boolean;
		reason?: string;
	} = row.receipt ? JSON.parse(row.receipt) : {};
	return {
		...stored,
		request,
		status: row.status,
		expiresAt: new Date(row.expires).toISOString(),
	};
}

interface Claim {
	request: string;
	payload: string;
	attempts: number;
}

type Send = (args: Record<string, unknown>) => Promise<Response>;

// The gateway also uses HTTP 400 for temporary bridge failures. Target
// refusals stay terminal: target_busy can mean an unverified agent.
const transientBridgeErrors = new Set([
	"runtime_unavailable",
	"herdr_unavailable",
	"busy",
	"timeout",
	"cancelled",
]);

async function gatewayErrorCode(response: Response) {
	if (response.status === 401 || response.status === 403)
		return "bridge_unauthorized";
	if (response.status !== 400) return undefined;
	const body = await response
		.clone()
		.json()
		.catch(() => null);
	return body !== null &&
		typeof body === "object" &&
		"error" in body &&
		typeof body.error === "string"
		? body.error
		: undefined;
}

async function dispatch(send: Send, claim: Claim) {
	const args = JSON.parse(claim.payload);
	try {
		const response = await send(args);
		if (response.ok) {
			const { job, replay } = JSON.parse(await response.clone().text());
			const { id, request, state } = job;
			if (
				typeof id === "string" &&
				/^job-[a-f0-9]{32}$/.test(id) &&
				request === claim.request &&
				typeof state === "string" &&
				/^[a-z_]{1,32}$/.test(state)
			) {
				const receipt = JSON.stringify({
					job: { id, request, state },
					replay: replay === true,
				});
				return { outcome: "accepted", response, receipt } as const;
			}
		} else if (
			response.status >= 400 &&
			response.status < 500 &&
			![408, 425, 429].includes(response.status)
		) {
			const reason = await gatewayErrorCode(response);
			if (!reason || !transientBridgeErrors.has(reason)) {
				return {
					outcome: "rejected",
					response,
					receipt: JSON.stringify({ reason: reason ?? "bridge_rejected" }),
				} as const;
			}
		}
	} catch {
		// The gateway deduplicates the same request even if its receipt was lost.
	}
	return { outcome: "retried", response: undefined, receipt: null } as const;
}

async function attempt(db: OutboxDB, send: Send, request: string | null) {
	const now = Date.now();
	const until = now + lease;
	// Explicit retries bypass backoff, never the request's active lease.
	const claim = await db
		.prepare(`UPDATE herdr_outbox
			SET claimed_until = ?, attempts = attempts + 1
			WHERE rowid = (SELECT rowid FROM herdr_outbox
				WHERE status = 'queued' AND claimed_until <= ? AND expires > ?
				AND ((? IS NULL AND due <= ?) OR request = ?)
				ORDER BY expires, rowid LIMIT 1)
			RETURNING request, payload, attempts`)
		.bind(until, now, now, request, now, request)
		.first<Claim>();

	if (!claim) return;
	const delivery = await dispatch(send, claim);
	const { outcome, receipt } = delivery;
	const retry = outcome === "retried";
	const delay = Math.min(60, 2 ** (claim.attempts - 1)) * 60_000;
	const result = await db
		.prepare(`UPDATE herdr_outbox
			SET claimed_until = 0, status = ?, due = ?, receipt = ?,
				payload = CASE WHEN ? THEN payload ELSE NULL END
			WHERE request = ? AND claimed_until = ?`)
		.bind(
			retry ? "queued" : outcome,
			Date.now() + delay,
			receipt,
			Number(retry),
			claim.request,
			until,
		)
		.run();

	if (result.meta.changes) return delivery;
}

// Called immediately after enqueue, which initializes the table.
export async function deliver(db: OutboxDB, request: string, send: Send) {
	return (await attempt(db, send, request))?.response;
}

export async function drain(db: OutboxDB, send: Send) {
	const counts = {
		accepted: 0,
		rejected: 0,
		retried: 0,
		expired: 0,
	};
	const now = Date.now();
	try {
		const pending = await db
			.prepare(`SELECT expires FROM herdr_outbox
				WHERE status = 'queued' AND claimed_until <= ? AND (due <= ? OR expires <= ?)
				ORDER BY expires LIMIT 1`)
			.bind(now, now, now)
			.first<{ expires: number }>();
		if (!pending) return counts;
		if (pending.expires <= now) counts.expired = await expire(db, now);
	} catch (error) {
		if (
			error instanceof Error &&
			/no such table: herdr_outbox\b/i.test(error.message)
		)
			return counts;
		throw error;
	}
	for (let i = 0; i < 2; i++) {
		const delivery = await attempt(db, send, null);
		if (!delivery) break;
		counts[delivery.outcome]++;
	}
	return counts;
}
