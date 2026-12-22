import type { Runtime } from "psychoscript";

const VALID_IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
// Only * and ? are special. Avoid exponential backtracking on agent queries.
export function globMatcher(pattern: string) {
	const p = pattern.toLowerCase();
	return (value: string) => {
		const v = value.toLowerCase();
		let i = 0,
			j = 0,
			star = -1,
			start = 0;
		while (j < v.length) {
			if (p[i] === "*") {
				star = i++;
				start = j;
			} else if (p[i] === "?" || p[i] === v[j]) {
				i++;
				j++;
			} else if (star >= 0) {
				i = star + 1;
				j = ++start;
			} else return false;
		}
		while (p[i] === "*") i++;
		return i === p.length;
	};
}

export function visibleBindings(
	session: Runtime.Session,
	released: ReadonlySet<string>,
): Runtime.SessionBinding[] {
	return session
		.bindings()
		.filter(
			(b) =>
				b.name !== "globalThis" &&
				!(released.has(b.name) && b.type === "undefined"),
		);
}

export function bindingStatus(
	all: Runtime.SessionBinding[],
	pinned: ReadonlySet<string>,
	active: string[],
	restored: number,
	query?: string,
) {
	const matches = query && globMatcher(query);
	const filtered = matches ? all.filter((b) => matches(b.name)) : all;
	const offloaded = all.filter((b) => !b.loaded).length;
	const pinnedCount = all.filter((b) => pinned.has(b.name)).length;
	const lines = filtered.map((b) => {
		const tags: string[] = [b.kind, b.type];
		if (b.sizeHint > 0) tags.push(`size=${b.sizeHint}`);
		if (!b.loaded) tags.push("offloaded");
		if (pinned.has(b.name)) tags.push("pinned");
		return `- ${b.name} (${tags.join(", ")}): ${b.preview}`;
	});
	const header = `Psychoscript Notebook: ${all.length} bindings (${pinnedCount} pinned, ${offloaded} offloaded to disk)${active.length ? `, ${active.length} active cells` : ""}`;
	const startupStatus =
		all.length === 0
			? "Psychoscript Notebook bindings: none"
			: `Psychoscript Notebook bindings: ${all.map((b) => `${b.name}${!b.loaded ? " [disk]" : ""}${pinned.has(b.name) ? " [pin]" : ""}`).join(", ")}`;
	const restoredNotice =
		restored > 0
			? `Restored ${restored} Psychoscript bindings from checkpoint`
			: undefined;
	return {
		message: lines.length ? `${header}\n${lines.join("\n")}` : header,
		details: {
			action: "status",
			retainedBindings: all.length,
			pinnedBindings: pinnedCount,
			offloadedBindings: offloaded,
			activeCells: active,
			startupStatus,
			...(restoredNotice ? { startupNotice: restoredNotice } : {}),
		},
	};
}

export function listProfiles(
	profiles: string[],
	candidates: string[],
	query?: string,
) {
	const match = query ? globMatcher(query) : () => true;
	const matchedProfiles = profiles.filter(match);
	const matchedCandidates = candidates.filter(match);
	const lines: string[] = [];
	lines.push(
		matchedProfiles.length
			? `Profiles: ${matchedProfiles.join(", ")}`
			: "Profiles: none",
	);
	lines.push(
		matchedCandidates.length
			? `Candidates: ${matchedCandidates.join(", ")}`
			: "Candidates: none",
	);
	return {
		message: lines.join("\n"),
		details: {
			action: "list",
			profiles: matchedProfiles,
			candidates: matchedCandidates,
		},
	};
}

export function notebookDiagnostics(
	bindings: Runtime.SessionBinding[],
	stats: {
		pinned: number;
		dirty: boolean;
		checkpointBytes: number;
		checkpointStoreKeys: number;
		blobStore: {
			writes: number;
			reads: number;
			bytesWritten: number;
			keys: number;
		};
	},
) {
	const offloaded = bindings.filter((b) => !b.loaded).length;
	const mem = process.memoryUsage();
	const info = {
		runtime: "psychoscript",
		typescript: "erasable",
		bindings: bindings.length,
		residentBindings: bindings.length - offloaded,
		offloadedBindings: offloaded,
		...stats,
		heapUsedMiB: Math.round((mem.heapUsed / 1048576) * 10) / 10,
		rssMiB: Math.round((mem.rss / 1048576) * 10) / 10,
	};
	return {
		message:
			"Psychoscript Notebook diagnostics:\n" + JSON.stringify(info, null, 2),
		details: { action: "diagnostics", ...info },
	};
}

type BindingChange =
	| {
			action: "pin";
			names: string[];
			hook?: string | false | undefined;
			checkpoint?: { snapshot: string; restore: string } | undefined;
	  }
	| { action: "unpin"; names: string[] }
	| { action: "release"; names: string[] }
	| { action: "prune"; query: string };

export function assertPsychoscriptPin(
	request: Extract<BindingChange, { action: "pin" }>,
) {
	if (request.hook !== undefined || request.checkpoint !== undefined)
		throw new Error(
			"Psychoscript Notebook does not support pin hooks or custom checkpoint helpers; supported bindings snapshot automatically.",
		);
}

export async function changeBindings(
	request: BindingChange,
	{
		session,
		pinned,
		released,
		save,
	}: {
		session: Runtime.Session;
		pinned: Set<string>;
		released: Set<string>;
		save: (unload?: string[]) => Promise<void>;
	},
) {
	const { action } = request;
	const existing = new Set(
		visibleBindings(session, released).map((b) => b.name),
	);
	if (action === "pin" || action === "unpin") {
		const { names } = request;
		if (action === "pin") {
			assertPsychoscriptPin(request);
			const missing = names.filter((name) => !existing.has(name));
			if (missing.length)
				throw new Error("Cannot pin unknown bindings: " + missing.join(", "));
			for (const name of names) pinned.add(name);
		} else {
			for (const name of names) pinned.delete(name);
		}
		await save();
		return {
			message:
				(action === "pin" ? "Pinned: " : "Unpinned: ") + names.join(", ") + ".",
			details: { action, names, pinned: [...pinned].sort() },
		};
	}
	let names: string[];
	if (action === "release") {
		names = request.names;
		const blocked = names.filter((name) => pinned.has(name));
		if (blocked.length)
			throw new Error(
				"Cannot release pinned bindings: " +
					blocked.join(", ") +
					". Unpin first.",
			);
	} else {
		const matches = globMatcher(request.query);
		names = [...existing].filter((name) => !pinned.has(name) && matches(name));
	}
	const targets = names.filter(
		(name) => existing.has(name) && VALID_IDENTIFIER_RE.test(name),
	);
	if (targets.length) {
		const result = await session.eval(
			targets.map((n) => "var " + n + " = void 0;").join("\n"),
			{ typescript: true },
		);
		if (!result.ok)
			throw new Error(result.error.message ?? "Could not release bindings");
		for (const name of targets) released.add(name);
		await save(targets);
	}
	if (action === "release")
		return {
			message: targets.length
				? "Released: " + targets.join(", ") + "."
				: "No matching bindings to release.",
			details: { action, released: targets },
		};
	return {
		message: targets.length
			? "Pruned " + targets.length + " bindings: " + targets.join(", ") + "."
			: 'No unpinned bindings matched "' + request.query + '".',
		details: { action, query: request.query, released: targets },
	};
}
