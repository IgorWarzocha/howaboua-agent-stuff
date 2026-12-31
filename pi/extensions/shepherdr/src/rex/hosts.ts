import type { CoreMachine } from "../core/machines.js";
import {
	type RexHostCatalogueEntry,
	type RexServerStatus,
	rexHostsList,
	rexServerStatus,
} from "./cli.js";

const HOST_PROBE_TIMEOUT_MS = 3_000;

export interface KnownRexCatalogHost {
	hostId: string;
	endpointKey?: string;
}

function normalizeEndpoint(endpoint: string): string {
	return endpoint.trim().replace(/\/+$/, "");
}

function endpointGroupKey(endpoints: readonly string[]): string | undefined {
	const normalized = [
		...new Set(endpoints.map(normalizeEndpoint).filter(Boolean)),
	].sort();
	if (normalized.length === 0) return undefined;
	return normalized.join("\0");
}

function compareLabels(a: string, b: string): number {
	const aHasSpace = /\s/.test(a);
	const bHasSpace = /\s/.test(b);
	if (aHasSpace !== bHasSpace) return aHasSpace ? 1 : -1;
	return a.localeCompare(b);
}

function pickCanonicalEntry(
	entries: readonly RexHostCatalogueEntry[],
): RexHostCatalogueEntry {
	return [...entries].sort((a, b) => compareLabels(a.label, b.label))[0]!;
}

function conciseError(error: unknown): string {
	const raw = error instanceof Error ? error.message : String(error);
	const singleLine = raw.replace(/\s+/g, " ").trim();
	return singleLine.length <= 240 ? singleLine : `${singleLine.slice(0, 239)}…`;
}

export function isProvisionalRexCatalogId(id: string): boolean {
	return id.startsWith("host:");
}

/**
 * Deduplicate Rex catalogue aliases pointing to the same server.
 * Prefers verified server.status.host_id, falls back to catalogue host_id,
 * and groups offline aliases that share identical endpoint sets.
 */
async function resolveRexCatalogMachines(
	entries: readonly RexHostCatalogueEntry[],
	localHostId: string,
	probe: (label: string, signal?: AbortSignal) => Promise<RexServerStatus>,
	signal?: AbortSignal,
	knownCatalogHostIds?: Map<string, KnownRexCatalogHost>,
): Promise<CoreMachine[]> {
	if (entries.length === 0) return [];

	// Pre-group strictly by identical normalized endpoint sets so entries with
	// different endpoints (even sharing a declared host_id) are each probed.
	const preGroups = new Map<
		string,
		{ endpointKey: string | undefined; entries: RexHostCatalogueEntry[] }
	>();
	entries.forEach((entry, index) => {
		const epKey = endpointGroupKey(entry.endpoints);
		const key = epKey ? `ep:${epKey}` : `entry:${entry.id}:${index}`;
		const group = preGroups.get(key);
		if (group) group.entries.push(entry);
		else preGroups.set(key, { endpointKey: epKey, entries: [entry] });
	});

	const probed = await Promise.all(
		[...preGroups.entries()].map(async ([groupKey, group]) => {
			const groupEntries = group.entries;
			const canonical = pickCanonicalEntry(groupEntries);
			// Always probe before excluding self or falling back to cached host_ids so
			// edited endpoints (e.g. previously pointing to localHostId or another host) are discovered.
			try {
				const status = await probe(canonical.label, signal);
				if (status.host_id === localHostId) {
					if (knownCatalogHostIds) {
						for (const entry of groupEntries) {
							knownCatalogHostIds.delete(entry.id);
						}
					}
					return { groupKey, groupEntries, canonical, self: true as const };
				}
				if (knownCatalogHostIds) {
					for (const entry of groupEntries) {
						knownCatalogHostIds.set(entry.id, {
							hostId: status.host_id,
							...(group.endpointKey ? { endpointKey: group.endpointKey } : {}),
						});
					}
				}
				return {
					groupKey,
					groupEntries,
					canonical,
					self: false as const,
					verifiedHostId: status.host_id,
					reachable: true as const,
				};
			} catch (error) {
				if (signal?.aborted) throw error;
				const declaredHostId =
					groupEntries.find((e) => e.host_id)?.host_id ??
					groupEntries
						.map((e) => {
							const cached = knownCatalogHostIds?.get(e.id);
							if (!cached) return undefined;
							// Invalidate cached mapping if endpoints changed since last verification.
							if (
								cached.endpointKey !== undefined &&
								group.endpointKey !== undefined &&
								cached.endpointKey !== group.endpointKey
							) {
								knownCatalogHostIds?.delete(e.id);
								return undefined;
							}
							return cached.hostId;
						})
						.find((value): value is string => Boolean(value));
				if (declaredHostId === localHostId) {
					return { groupKey, groupEntries, canonical, self: true as const };
				}
				return {
					groupKey,
					groupEntries,
					canonical,
					self: false as const,
					declaredHostId,
					reachable: false as const,
					reason: conciseError(error),
				};
			}
		}),
	);

	// Merge groups across distinct endpoints that resolved to the same verified host_id.
	type MergedHost = {
		id: string;
		reachableEntries: RexHostCatalogueEntry[];
		allEntries: RexHostCatalogueEntry[];
		reachable: boolean;
		reason?: string;
	};
	const merged = new Map<string, MergedHost>();
	for (const item of probed) {
		if (item.self) continue;
		const persistentKey = item.reachable
			? item.verifiedHostId
			: (item.declaredHostId ?? item.canonical.id);
		const existing = merged.get(persistentKey);
		if (!existing) {
			merged.set(persistentKey, {
				id: persistentKey,
				reachableEntries: item.reachable ? [...item.groupEntries] : [],
				allEntries: [...item.groupEntries],
				reachable: item.reachable,
				...(item.reachable ? {} : { reason: item.reason }),
			});
			continue;
		}
		existing.allEntries.push(...item.groupEntries);
		if (item.reachable) {
			existing.reachable = true;
			existing.reachableEntries.push(...item.groupEntries);
			delete existing.reason;
		} else if (!existing.reachable && !existing.reason) {
			existing.reason = item.reason;
		}
	}

	const machines: CoreMachine[] = [];
	for (const host of merged.values()) {
		if (host.id === localHostId) continue;
		const primary = pickCanonicalEntry(
			host.reachableEntries.length > 0
				? host.reachableEntries
				: host.allEntries,
		);
		const aliases = [...new Set(host.allEntries.map((entry) => entry.label))]
			.filter((label) => label !== primary.label)
			.sort(compareLabels);
		const catalogIds = [
			...new Set(host.allEntries.map((entry) => entry.id)),
		].sort();
		machines.push({
			id: host.id,
			name: primary.label,
			host: primary.label,
			session: host.id,
			state: host.reachable ? "online" : "unavailable",
			backend: "rex",
			...(aliases.length > 0 ? { aliases } : {}),
			...(catalogIds.length > 0 ? { catalogIds } : {}),
			...(host.reason ? { reason: host.reason } : {}),
		});
	}
	return machines.sort((a, b) => compareLabels(a.name, b.name));
}

export async function discoverRexMachines(
	localHostId: string,
	signal?: AbortSignal,
	knownCatalogHostIds?: Map<string, KnownRexCatalogHost>,
): Promise<CoreMachine[]> {
	const entries = await rexHostsList(signal);
	return resolveRexCatalogMachines(
		entries,
		localHostId,
		(label, probeSignal) =>
			rexServerStatus(probeSignal, label, HOST_PROBE_TIMEOUT_MS),
		signal,
		knownCatalogHostIds,
	);
}
