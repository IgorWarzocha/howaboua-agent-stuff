import { setTimeout } from "node:timers/promises";
import { parentPort, workerData } from "node:worker_threads";
import { openDatabase } from "./database.ts";
import { createIndexer } from "./indexer.ts";
import type { MonitorMode } from "./monitor.ts";
import {
	createSkillFileBackfill,
	createSkillResultBackfill,
} from "./skill-files-backfill.ts";
import { createObservedToolBackfill } from "./tool-observations.ts";

const { database, sessions, observationsRoot } = workerData as {
	database: string;
	sessions: string;
	observationsRoot?: string;
};
const db = openDatabase(database);
// Keep dirty index pages and short-lived replay btrees off the temporary-file path.
db.pragma("cache_size = -32768");
db.pragma("temp_store = MEMORY");
const indexer = createIndexer(db, sessions, observationsRoot);
const observations = createObservedToolBackfill(db);
const fileReads = createSkillFileBackfill(db);
const skillResults = createSkillResultBackfill(db);
const shutdown = new AbortController();
const LIVE_FALLBACK_MS = 30_000;
const LIVE_POLL_MS = 2_000;
const WATCH_DEBOUNCE_MS = 200;

const control: { mode: MonitorMode } = { mode: "paused" };
let generation = 0;
let wake: (() => void) | undefined;
let wakeWatch: (() => void) | undefined;
let watchActive = false;
let lastFullScanAt = 0;
const revision = db.prepare<[], { value: string }>(
	"SELECT value FROM metadata WHERE key='revision'",
);
function publish(busy: boolean): void {
	parentPort?.postMessage({
		generation,
		busy,
		revision: Number(revision.get()?.value ?? 0),
	});
}
parentPort?.on("message", (message) => {
	if (message === "stop") {
		indexer.stop();
		shutdown.abort();
	} else if (
		message?.mode === "paused" ||
		message?.mode === "catch-up" ||
		message?.mode === "live"
	) {
		control.mode = message.mode;
		generation = message.generation;
	}
	wake?.();
});
publish(false);
try {
	while (!shutdown.signal.aborted) {
		if (control.mode === "paused") {
			if (watchActive) {
				indexer.stopWatch();
				watchActive = false;
			}
			publish(false);
			await new Promise<void>((resolve) => {
				wake = resolve;
			});
			wake = undefined;
			continue;
		}
		if (control.mode === "live") {
			if (!watchActive) {
				watchActive = true;
				lastFullScanAt = 0;
				indexer.startWatch(() => wakeWatch?.());
			}
		} else if (watchActive) {
			indexer.stopWatch();
			watchActive = false;
		}
		const run = generation;
		const keepGoing = () => !shutdown.signal.aborted && generation === run;
		const fullScan =
			control.mode !== "live" ||
			!indexer.isWatchHealthy() ||
			Date.now() - lastFullScanAt >= LIVE_FALLBACK_MS;
		publish(true);
		const progress = globalThis.setInterval(() => publish(true), 2000);
		try {
			await indexer.scan(keepGoing, { incremental: !fullScan });
			if (fullScan && keepGoing()) lastFullScanAt = Date.now();
			while (keepGoing() && (skillResults() || fileReads() || observations())) {
				await setTimeout(0);
			}
		} finally {
			clearInterval(progress);
		}
		if (generation === run && control.mode === "catch-up")
			control.mode = "paused";
		if (generation === run) publish(false);
		if (control.mode === "live" && keepGoing())
			await new Promise<void>((resolve) => {
				const fallbackDelay = indexer.isWatchHealthy()
					? Math.max(1000, LIVE_FALLBACK_MS - (Date.now() - lastFullScanAt))
					: LIVE_POLL_MS;
				let debounce: ReturnType<typeof globalThis.setTimeout> | undefined;
				const finish = () => {
					clearTimeout(timer);
					if (debounce) clearTimeout(debounce);
					resolve();
				};
				const timer = globalThis.setTimeout(
					finish,
					indexer.hasDirty() ? WATCH_DEBOUNCE_MS : fallbackDelay,
				);
				wake = finish;
				wakeWatch = () => {
					if (debounce) return;
					debounce = globalThis.setTimeout(finish, WATCH_DEBOUNCE_MS);
				};
			}).finally(() => {
				wake = undefined;
				wakeWatch = undefined;
			});
	}
} finally {
	indexer.stopWatch();
	db.close();
	parentPort?.close();
}
