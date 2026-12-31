import { createHash, randomBytes } from "node:crypto";
import {
	mkdir,
	readdir,
	readFile,
	rename,
	unlink,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ExternalHarnessKind } from "../harness.js";
import { rexServerStatus } from "./cli.js";

const REX_BLOCK_BINDING_PROTOCOL = 1;
const REX_EXTERNAL_BINDING_PROTOCOL = 1;

export interface RexExternalBinding {
	protocol: typeof REX_EXTERNAL_BINDING_PROTOCOL;
	blockId: string;
	hostId: string;
	harness: ExternalHarnessKind;
	name?: string;
	pid: number;
}

export interface RexBlockBinding {
	protocol: typeof REX_BLOCK_BINDING_PROTOCOL;
	blockId: string;
	hostId: string;
	sessionFile: string;
	sessionId: string;
	worker: boolean;
	name?: string;
	pid: number;
}

function rexBlockHash(blockId: string): string {
	return createHash("sha256").update(blockId).digest("hex").slice(0, 16);
}

export function rexBlockBindingDir(): string {
	return join(getAgentDir(), "shepherdr", "rex", "blocks");
}

export function rexBlockBindingPath(blockId: string): string {
	return join(rexBlockBindingDir(), `${rexBlockHash(blockId)}.json`);
}

function rexExternalBindingDir(): string {
	return join(getAgentDir(), "shepherdr", "rex", "external");
}

function rexExternalBindingPath(blockId: string): string {
	return join(rexExternalBindingDir(), `${rexBlockHash(blockId)}.json`);
}

function isPidAlive(pid: number): boolean {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

function parseRexBlockBinding(value: unknown): RexBlockBinding | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value))
		return undefined;
	const record = value as Record<string, unknown>;
	if (
		record["protocol"] !== REX_BLOCK_BINDING_PROTOCOL ||
		typeof record["blockId"] !== "string" ||
		!record["blockId"] ||
		typeof record["hostId"] !== "string" ||
		!record["hostId"] ||
		typeof record["sessionFile"] !== "string" ||
		!record["sessionFile"] ||
		typeof record["sessionId"] !== "string" ||
		!record["sessionId"] ||
		typeof record["worker"] !== "boolean" ||
		typeof record["pid"] !== "number" ||
		!Number.isInteger(record["pid"]) ||
		record["pid"] <= 0
	)
		return undefined;
	if (record["name"] !== undefined && typeof record["name"] !== "string")
		return undefined;
	return {
		protocol: REX_BLOCK_BINDING_PROTOCOL,
		blockId: record["blockId"],
		hostId: record["hostId"],
		sessionFile: record["sessionFile"],
		sessionId: record["sessionId"],
		worker: record["worker"],
		...(typeof record["name"] === "string" ? { name: record["name"] } : {}),
		pid: record["pid"],
	};
}

export async function readRexBlockBinding(
	blockId: string,
	hostId: string,
): Promise<RexBlockBinding | undefined> {
	let raw: string;
	try {
		raw = await readFile(rexBlockBindingPath(blockId), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return undefined;
	}
	const binding = parseRexBlockBinding(parsed);
	if (
		!binding ||
		binding.blockId !== blockId ||
		binding.hostId !== hostId ||
		!isPidAlive(binding.pid)
	)
		return undefined;
	return binding;
}

export async function readAllRexBlockBindings(
	hostId: string,
): Promise<Map<string, RexBlockBinding>> {
	const result = new Map<string, RexBlockBinding>();
	let entries: string[];
	try {
		entries = await readdir(rexBlockBindingDir());
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return result;
		throw error;
	}
	const dir = rexBlockBindingDir();
	await Promise.all(
		entries.map(async (entry) => {
			if (!/^[a-f0-9]{16}\.json$/.test(entry)) return;
			try {
				const parsed: unknown = JSON.parse(
					await readFile(join(dir, entry), "utf8"),
				);
				const binding = parseRexBlockBinding(parsed);
				if (
					binding &&
					binding.hostId === hostId &&
					`${rexBlockHash(binding.blockId)}.json` === entry &&
					isPidAlive(binding.pid)
				)
					result.set(binding.blockId, binding);
			} catch {
				// Ignore unreadable or racing binding files.
			}
		}),
	);
	return result;
}

/** Publish after the peer inbox is live; never store the peer-inbox token. */
export async function publishRexBlockBinding(input: {
	blockId: string;
	sessionFile: string;
	sessionId: string;
	worker: boolean;
	name?: string;
	pid?: number;
}): Promise<() => Promise<void>> {
	const status = await rexServerStatus();
	const pid = input.pid ?? process.pid;
	const dir = rexBlockBindingDir();
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const path = rexBlockBindingPath(input.blockId);
	const temporary = `${path}.${randomBytes(8).toString("hex")}.tmp`;
	const binding: RexBlockBinding = {
		protocol: REX_BLOCK_BINDING_PROTOCOL,
		blockId: input.blockId,
		hostId: status.host_id,
		sessionFile: input.sessionFile,
		sessionId: input.sessionId,
		worker: input.worker,
		...(input.name ? { name: input.name } : {}),
		pid,
	};
	await writeFile(temporary, JSON.stringify(binding), {
		mode: 0o600,
		flag: "wx",
	});
	try {
		await rename(temporary, path);
	} catch (error) {
		await unlink(temporary).catch(() => undefined);
		throw error;
	}
	return async () => {
		try {
			const current = parseRexBlockBinding(
				JSON.parse(await readFile(path, "utf8")),
			);
			if (
				current &&
				current.sessionFile === input.sessionFile &&
				current.pid === pid
			)
				await unlink(path);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
	};
}

function parseRexExternalBinding(
	value: unknown,
): RexExternalBinding | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value))
		return undefined;
	const record = value as Record<string, unknown>;
	const harness = record["harness"];
	if (
		record["protocol"] !== REX_EXTERNAL_BINDING_PROTOCOL ||
		typeof record["blockId"] !== "string" ||
		!record["blockId"] ||
		typeof record["hostId"] !== "string" ||
		!record["hostId"] ||
		(harness !== "agy" && harness !== "claude") ||
		typeof record["pid"] !== "number" ||
		!Number.isInteger(record["pid"]) ||
		record["pid"] <= 0
	)
		return undefined;
	if (record["name"] !== undefined && typeof record["name"] !== "string")
		return undefined;
	return {
		protocol: REX_EXTERNAL_BINDING_PROTOCOL,
		blockId: record["blockId"],
		hostId: record["hostId"],
		harness,
		...(typeof record["name"] === "string" ? { name: record["name"] } : {}),
		pid: record["pid"],
	};
}

export async function readRexExternalBinding(
	blockId: string,
	hostId: string,
): Promise<RexExternalBinding | undefined> {
	let raw: string;
	try {
		raw = await readFile(rexExternalBindingPath(blockId), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return undefined;
	}
	const binding = parseRexExternalBinding(parsed);
	if (!binding || binding.blockId !== blockId || binding.hostId !== hostId)
		return undefined;
	if (!isPidAlive(binding.pid)) {
		await pruneDeadExternalBinding(blockId, binding.pid).catch(() => undefined);
		return undefined;
	}
	return binding;
}

export async function readAllRexExternalBindings(
	hostId: string,
): Promise<Map<string, RexExternalBinding>> {
	const result = new Map<string, RexExternalBinding>();
	let entries: string[];
	try {
		entries = await readdir(rexExternalBindingDir());
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return result;
		throw error;
	}
	const dir = rexExternalBindingDir();
	await Promise.all(
		entries.map(async (entry) => {
			if (!/^[a-f0-9]{16}\.json$/.test(entry)) return;
			try {
				const parsed: unknown = JSON.parse(
					await readFile(join(dir, entry), "utf8"),
				);
				const binding = parseRexExternalBinding(parsed);
				if (
					binding &&
					binding.hostId === hostId &&
					`${rexBlockHash(binding.blockId)}.json` === entry
				) {
					if (isPidAlive(binding.pid)) result.set(binding.blockId, binding);
					else
						await pruneDeadExternalBinding(binding.blockId, binding.pid).catch(
							() => undefined,
						);
				}
			} catch {
				// Ignore unreadable or racing binding files.
			}
		}),
	);
	return result;
}

export async function publishRexExternalBinding(input: {
	blockId: string;
	hostId: string;
	harness: ExternalHarnessKind;
	name?: string;
	pid: number;
}): Promise<void> {
	const dir = rexExternalBindingDir();
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const path = rexExternalBindingPath(input.blockId);
	const temporary = `${path}.${randomBytes(8).toString("hex")}.tmp`;
	const binding: RexExternalBinding = {
		protocol: REX_EXTERNAL_BINDING_PROTOCOL,
		blockId: input.blockId,
		hostId: input.hostId,
		harness: input.harness,
		...(input.name ? { name: input.name } : {}),
		pid: input.pid,
	};
	await writeFile(temporary, JSON.stringify(binding), {
		mode: 0o600,
		flag: "wx",
	});
	try {
		await rename(temporary, path);
	} catch (error) {
		await unlink(temporary).catch(() => undefined);
		throw error;
	}
}

async function pruneDeadExternalBinding(
	blockId: string,
	expectedPid: number,
): Promise<void> {
	const path = rexExternalBindingPath(blockId);
	try {
		const current = parseRexExternalBinding(
			JSON.parse(await readFile(path, "utf8")),
		);
		if (!current || current.pid !== expectedPid) return;
		await unlink(path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
}

export async function removeRexExternalBinding(blockId: string): Promise<void> {
	const path = rexExternalBindingPath(blockId);
	try {
		await unlink(path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
}
