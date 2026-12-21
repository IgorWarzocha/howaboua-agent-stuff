import { createHash, randomUUID } from "node:crypto";
import {
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { isObject } from "../adapter/activation/config-values.ts";

export interface RedemptionJob {
	accountKey: string;
	creditId: string;
	dueAt: number;
	expiresAt: number;
	systemWorker?: string;
}

const directory = (agentDir: string) =>
	join(agentDir, "pi-codex-provider", "auto-redemption");
const validId = /^[a-f0-9]{64}$/;

export function jobId(agentDir: string, job: RedemptionJob): string {
	return createHash("sha256")
		.update(JSON.stringify([resolve(agentDir), job.accountKey, job.creditId]))
		.digest("hex");
}

export function saveJob(agentDir: string, job: RedemptionJob): void {
	const dir = directory(agentDir);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const temporary = join(dir, randomUUID());
	try {
		writeFileSync(temporary, JSON.stringify(job), { mode: 0o600, flag: "wx" });
		renameSync(temporary, join(dir, jobId(agentDir, job) + ".json"));
	} finally {
		rmSync(temporary, { force: true });
	}
}

export function removeJob(agentDir: string, id: string): void {
	if (validId.test(id))
		rmSync(join(directory(agentDir), id + ".json"), { force: true });
}

function isJob(value: unknown): value is RedemptionJob {
	return (
		isObject(value) &&
		typeof value["accountKey"] === "string" &&
		validId.test(value["accountKey"]) &&
		typeof value["creditId"] === "string" &&
		value["creditId"].trim().length > 0 &&
		Number.isSafeInteger(value["dueAt"]) &&
		Number.isSafeInteger(value["expiresAt"]) &&
		(value["systemWorker"] === undefined ||
			typeof value["systemWorker"] === "string")
	);
}

export function readJob(
	agentDir: string,
	id: string,
): RedemptionJob | undefined {
	if (!validId.test(id)) return;
	try {
		const job: unknown = JSON.parse(
			readFileSync(join(directory(agentDir), id + ".json"), "utf8"),
		);
		if (isJob(job) && jobId(agentDir, job) === id) return job;
	} catch {
		// A cancelled or unreadable job cannot authorize a reset.
	}
}

export function listJobs(agentDir: string): RedemptionJob[] {
	let names: string[];
	try {
		names = readdirSync(directory(agentDir));
	} catch (error) {
		if (isObject(error) && error["code"] === "ENOENT") return [];
		throw error;
	}
	return names.flatMap((name) =>
		name.endsWith(".json") ? (readJob(agentDir, name.slice(0, -5)) ?? []) : [],
	);
}

function releaseOwner(path: string, owner: string | undefined): void {
	// A competing reclaimer may already have installed a new owner. Never
	// remove another marker or recursively delete the shared directory.
	if (owner) rmSync(join(path, owner), { force: true });
	try {
		rmdirSync(path);
	} catch (error) {
		if (
			isObject(error) &&
			(error["code"] === "ENOENT" ||
				error["code"] === "ENOTEMPTY" ||
				error["code"] === "EEXIST")
		)
			return;
		throw error;
	}
}

function reclaimAbandonedLock(path: string): boolean {
	let owner: string | undefined;
	try {
		[owner] = readdirSync(path);
	} catch (error) {
		if (isObject(error) && error["code"] === "ENOENT") return true;
		throw error;
	}
	if (owner) {
		const pid = Number(owner.split(".")[0]);
		if (!Number.isSafeInteger(pid) || pid <= 0) return false;
		try {
			process.kill(pid, 0);
			return false;
		} catch (error) {
			if (!isObject(error) || error["code"] !== "ESRCH") return false;
		}
	}
	releaseOwner(path, owner);
	return true;
}

export function lockJob(
	agentDir: string,
	id: string,
	operation: "schedule" | "redeem" = "redeem",
): (() => void) | undefined {
	if (!validId.test(id)) return;
	const dir = directory(agentDir);
	if (operation === "schedule")
		mkdirSync(dir, { recursive: true, mode: 0o700 });
	const path = join(dir, id + "." + operation + ".lock");
	if (!reclaimAbandonedLock(path)) return;
	const owner = process.pid + "." + randomUUID();
	const staging = join(dir, owner);
	try {
		mkdirSync(staging, { mode: 0o700 });
		writeFileSync(join(staging, owner), "", { flag: "wx", mode: 0o600 });
		// Publish the owner atomically. Rename cannot replace a nonempty directory.
		renameSync(staging, path);
	} catch (error) {
		rmSync(staging, { recursive: true, force: true });
		if (
			isObject(error) &&
			(error["code"] === "EEXIST" ||
				error["code"] === "ENOENT" ||
				error["code"] === "ENOTEMPTY" ||
				(process.platform === "win32" && error["code"] === "EPERM"))
		)
			return;
		throw error;
	}
	return () => releaseOwner(path, owner);
}
