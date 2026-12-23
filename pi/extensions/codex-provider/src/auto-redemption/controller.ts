import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	getAgentDir,
	getPackageDir,
	ModelRuntime,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { resetPreferences, watchResetPreferences } from "./preferences.ts";
import { observeCodexUsage } from "../codex-usage/client.ts";
import type { CodexUsageSnapshot } from "../codex-usage/payload.ts";
import { atDeadline, planRedemptions, type CreditInventory } from "./plan.ts";
import {
	jobId,
	listJobs,
	lockJob,
	readJob,
	removeJob,
	saveJob,
	type RedemptionJob,
} from "./state.ts";
import {
	cancelSystemReset,
	isSystemResetScheduled,
	scheduleSystemReset,
} from "./system.ts";
import { discoverCredits, runJob } from "./worker.ts";

const worker = fileURLToPath(
	new URL(
		import.meta.url.endsWith(".ts") ? "./worker.ts" : "./worker.js",
		import.meta.url,
	),
);

const RETRY_MS = 60_000;

export function createResetController() {
	const dir = getAgentDir();
	let context: ExtensionContext | undefined;
	let queue = Promise.resolve();
	let lastSummary: string | undefined;
	let unsubscribe: (() => void) | undefined;
	let stopWatching: (() => void) | undefined;
	let preferences: string | undefined;
	const running = new Set<Promise<void>>();
	const timers = new Map<string, () => void>();

	function warn(message: string) {
		if (context?.hasUI) context.ui.notify(message, "warning");
	}

	async function redeem(id: string, mode: "pi" | "system") {
		const outcome = await runJob(dir, id, mode, ModelRuntime);
		if (outcome === "reset" && context?.hasUI)
			context.ui.notify("Redeemed an expiring Codex reset.", "info");
		if (outcome !== "failed" && outcome !== "unknown") return;
		// Asking again is safe: the request names the credit and repeats its id.
		const job = readJob(dir, id);
		if (mode === "pi" && job && Date.now() + RETRY_MS < job.expiresAt)
			redeemAt(Date.now() + RETRY_MS, id, mode);
		else warn("Could not redeem the expiring Codex reset.");
	}

	function redeemAt(at: number, id: string, mode: "pi" | "system") {
		timers.get(id)?.();
		timers.set(
			id,
			atDeadline(at, () => {
				timers.delete(id);
				const task = redeem(id, mode).catch(() =>
					warn("Could not run the scheduled Codex reset."),
				);
				running.add(task);
				void task.then(() => running.delete(task));
			}),
		);
	}

	function clearTimers() {
		for (const cancel of timers.values()) cancel();
		timers.clear();
	}

	async function arm(job: RedemptionJob, mode: "pi" | "system") {
		const id = jobId(dir, job);
		if (job.dueAt <= Date.now()) {
			saveJob(dir, job);
			await redeem(id, mode);
		} else if (mode === "pi") {
			saveJob(dir, job);
			redeemAt(job.dueAt, id, mode);
		} else await registerSystemJob(id, job);
	}

	async function registerSystemJob(id: string, job: RedemptionJob) {
		const unlock = lockJob(dir, id, "schedule");
		if (!unlock) return;
		try {
			const previous = readJob(dir, id);
			// Managed extensions don't install Pi peers. A standalone job needs the host entry point.
			const piEntry = pathToFileURL(
				createRequire(import.meta.url).resolve(getPackageDir()),
			).href;
			const systemWorker = JSON.stringify([process.execPath, worker, piEntry]);
			if (
				previous?.systemWorker === systemWorker &&
				previous.dueAt === job.dueAt &&
				(await isSystemResetScheduled(id))
			)
				return;
			saveJob(dir, job);
			await scheduleSystemReset(id, job.dueAt, process.execPath, [
				worker,
				dir,
				id,
				piEntry,
			]);
			const current = resetPreferences(dir);
			if (
				current.mode !== "system" ||
				job.expiresAt - current.minutes * 60_000 !== job.dueAt
			) {
				await cancelSystemReset(id);
				return;
			}
			if (readJob(dir, id)) saveJob(dir, { ...job, systemWorker });
		} finally {
			unlock();
		}
	}

	async function reconcile(inventory?: CreditInventory) {
		if (!context) return;
		const { mode, minutes } = resetPreferences(dir);
		clearTimers();
		const existing = listJobs(dir);
		const now = Date.now();
		// A failed discovery must not discard a known deadline.
		const jobs =
			mode === "off"
				? []
				: inventory
					? planRedemptions(inventory, minutes, now)
					: existing
							.filter((job) => job.expiresAt > now)
							.map(({ accountKey, creditId, expiresAt }) => ({
								accountKey,
								creditId,
								expiresAt,
								dueAt: expiresAt - minutes * 60_000,
							}));
		const wanted = new Map(jobs.map((job) => [jobId(dir, job), job]));
		for (const job of existing) {
			const id = jobId(dir, job);
			const keep = wanted.get(id);
			if (
				job.systemWorker &&
				(!keep || mode !== "system" || keep.dueAt <= now)
			) {
				await cancelSystemReset(id).catch(() =>
					warn("Could not remove a Codex system timer."),
				);
			}
			if (!keep) removeJob(dir, id);
		}
		if (mode === "off") return;
		for (const job of wanted.values()) {
			try {
				await arm(job, mode);
			} catch (error) {
				warn(
					"Could not schedule Codex reset: " +
						(error instanceof Error ? error.message : String(error)),
				);
			}
		}
	}

	function refresh(snapshot?: CodexUsageSnapshot) {
		queue = queue
			.then(async () => {
				if (!context) return;
				if (resetPreferences(dir).mode === "off") return reconcile();
				const details = snapshot?.resetCredits;
				const accountKey = snapshot?.accountKey;
				const summary = accountKey + ":" + details?.availableCount;
				if (details && !details.credits.length && summary === lastSummary)
					return;
				const inventory =
					accountKey &&
					details &&
					(details.credits.length || !details.availableCount)
						? { accountKey, credits: details.credits }
						: await discoverCredits(dir);
				if (inventory)
					lastSummary =
						inventory.accountKey +
						":" +
						inventory.credits.filter((c) => c.status === "available").length;
				// Signed out, or no credits ever seen: there is nothing to tell anyone.
				else if (listJobs(dir).length)
					warn(
						"Could not check Codex reset credits. Existing deadlines were kept.",
					);
				await reconcile(inventory);
			})
			.catch(() => warn("Could not update Codex reset schedules."));
	}

	function applyPreferences() {
		const { mode, minutes } = resetPreferences(dir);
		const key = mode + ":" + minutes;
		if (preferences === key) return;
		preferences = key;
		unsubscribe?.();
		unsubscribe = mode !== "off" ? observeCodexUsage(refresh) : undefined;
		lastSummary = undefined;
		refresh();
	}

	return {
		configure(ctx: ExtensionContext) {
			// A one-off run would only wait for the check and leave before the deadline.
			if (!ctx.hasUI) return;
			context = ctx;
			stopWatching ??= watchResetPreferences(dir, applyPreferences);
			applyPreferences();
		},
		async close() {
			stopWatching?.();
			stopWatching = undefined;
			preferences = undefined;
			unsubscribe?.();
			await queue;
			clearTimers();
			await Promise.all(running);
			context = undefined;
		},
	};
}
