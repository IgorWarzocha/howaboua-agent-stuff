import type { Context } from "@earendil-works/pi-roam/v1";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { NotebookResult, NotebookRequest } from "./notebook-actions.ts";
import type { NotebookKernel } from "./notebook-kernel.ts";
import type { notebookProfiles } from "./notebook-profiles.ts";

const VALID_IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
// Only * and ? are special. Avoid exponential backtracking on agent queries.
function matchGlob(pattern: string, value: string) {
	const p = pattern.toLowerCase(),
		v = value.toLowerCase();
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
}
export class NotebookManagement {
	readonly kernel: NotebookKernel;
	readonly profiles: ReturnType<typeof notebookProfiles>;
	readonly active: () => string[];
	constructor(
		kernel: NotebookKernel,
		profiles: ReturnType<typeof notebookProfiles>,
		active: () => string[],
	) {
		this.kernel = kernel;
		this.profiles = profiles;
		this.active = active;
	}
	async control(
		request: NotebookRequest,
		api: ToolExecutionApi,
		ctx: Context,
	): Promise<NotebookResult> {
		const { action } = request;
		if (action === "list") return this.handleList(api, ctx, request.query);
		if (action === "reset") {
			await this.kernel.reset();
			return {
				message:
					"Notebook reset. Bindings and stored values discarded. Published revisions and profiles preserved.",
				details: { action },
			};
		}
		if (action === "load") {
			const { name } = request;
			const kind = name.startsWith("candidate-") ? "candidate" : "profile";
			const saved = await this.profiles.read(kind, name, api, ctx);
			if (!saved) throw new Error("No such " + kind + ": " + name);
			ctx.abortSignal?.throwIfAborted();
			const bindings = await this.kernel.load(saved);
			return {
				message:
					"Loaded " +
					kind +
					" " +
					name +
					" (" +
					bindings +
					" bindings active).",
				details: { action, name, replaced: true, bindings },
			};
		}
		const heap = await this.kernel.live();
		ctx.abortSignal?.throwIfAborted();
		switch (action) {
			case "status":
				return this.handleStatus(request.query);
			case "diagnostics":
				return this.handleDiagnostics();
			case "checkpoint": {
				const saved = await this.kernel.checkpoint();
				return {
					message:
						"Checkpoint saved (" +
						saved.bindings +
						" bindings, " +
						saved.bytes +
						" bytes, " +
						saved.unloaded +
						" groups offloaded).",
					details: { action, ...saved, liveOnly: [] },
				};
			}
			case "save": {
				const { name } = request;
				if (name.startsWith("candidate-"))
					throw new Error("Profile names cannot start with candidate-");
				const data = await this.kernel.profile(heap);
				await this.profiles.write("profile", name, data, api, ctx);
				return {
					message: "Saved Psychoscript profile " + name + ".",
					details: { action, name, bytes: Buffer.byteLength(data) },
				};
			}
			case "restart": {
				const bindings = await this.kernel.restart();
				return {
					message:
						"Restarted from the last checkpoint (" +
						bindings +
						" bindings). Later changes discarded.",
					details: { action, bindings },
				};
			}
			case "pin":
				return this.handlePin(request.names, request.hook, request.checkpoint);
			case "unpin":
				return this.handleUnpin(request.names);
			case "release":
				return this.handleRelease(request.names);
			case "prune":
				return this.handlePrune(request.query);
			default:
				throw new Error("Open a named notebook first");
		}
	}

	private handleStatus(query?: string): NotebookResult {
		const all = this.kernel.bindings();
		const filtered = query ? all.filter((b) => matchGlob(query, b.name)) : all;
		const offloaded = all.filter((b) => !b.loaded).length;
		const pinnedCount = all.filter((b) =>
			this.kernel.pinned.has(b.name),
		).length;
		const active = this.active();
		const lines = filtered.map((b) => {
			const tags: string[] = [b.kind, b.type];
			if (b.sizeHint > 0) tags.push(`size=${b.sizeHint}`);
			if (!b.loaded) tags.push("offloaded");
			if (this.kernel.pinned.has(b.name)) tags.push("pinned");
			return `- ${b.name} (${tags.join(", ")})`;
		});
		const header = `Psychoscript Notebook: ${all.length} bindings (${pinnedCount} pinned, ${offloaded} offloaded to disk)${active.length ? `, ${active.length} active cells` : ""}`;
		const startupStatus =
			all.length === 0
				? "Psychoscript Notebook bindings: none"
				: `Psychoscript Notebook bindings: ${all.map((b) => `${b.name}${!b.loaded ? " [disk]" : ""}${this.kernel.pinned.has(b.name) ? " [pin]" : ""}`).join(", ")}`;
		const restoredNotice =
			this.kernel.restored > 0
				? `Restored ${this.kernel.restored} Psychoscript bindings from checkpoint`
				: undefined;
		this.kernel.restored = 0;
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

	private async handleList(
		api: ToolExecutionApi,
		ctx: Context,
		query?: string,
	): Promise<NotebookResult> {
		const [profiles, candidates] = await Promise.all([
			this.profiles.list("profile", api, ctx),
			this.profiles.list("candidate", api, ctx),
		]);
		const match = (name: string) => !query || matchGlob(query, name);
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

	private handleDiagnostics(): NotebookResult {
		const bindings = this.kernel.bindings();
		const offloaded = bindings.filter((b) => !b.loaded).length;
		const blobStats = this.kernel.storage.stats();
		const mem = process.memoryUsage();
		const info = {
			runtime: "psychoscript",
			typescript: "erasable",
			bindings: bindings.length,
			residentBindings: bindings.length - offloaded,
			offloadedBindings: offloaded,
			pinned: this.kernel.pinned.size,
			dirty: this.kernel.dirty,
			checkpointBytes: this.kernel.checkpointBytes,
			checkpointStoreKeys: this.kernel.checkpointKeys,
			blobStore: blobStats,
			heapUsedMiB: Math.round((mem.heapUsed / 1048576) * 10) / 10,
			rssMiB: Math.round((mem.rss / 1048576) * 10) / 10,
		};
		return {
			message: `Psychoscript Notebook diagnostics:\n${JSON.stringify(info, null, 2)}`,
			details: { action: "diagnostics", ...info },
		};
	}

	private async handlePin(
		names: string[],
		hook?: string | false,
		checkpoint?: { snapshot: string; restore: string },
	): Promise<NotebookResult> {
		if (hook !== undefined || checkpoint !== undefined) {
			throw new Error(
				"Psychoscript Notebook does not support pin hooks or custom checkpoint helpers; supported bindings snapshot automatically.",
			);
		}
		const existing = new Set(this.kernel.bindings().map((b) => b.name));
		const missing = names.filter((n) => !existing.has(n));
		if (missing.length) {
			throw new Error(`Cannot pin unknown bindings: ${missing.join(", ")}`);
		}
		for (const name of names) this.kernel.pinned.add(name);
		await this.kernel.checkpoint();
		return {
			message: `Pinned: ${names.join(", ")}.`,
			details: { action: "pin", names, pinned: [...this.kernel.pinned].sort() },
		};
	}

	private async handleUnpin(names: string[]): Promise<NotebookResult> {
		for (const name of names) this.kernel.pinned.delete(name);
		await this.kernel.checkpoint();
		return {
			message: `Unpinned: ${names.join(", ")}.`,
			details: {
				action: "unpin",
				names,
				pinned: [...this.kernel.pinned].sort(),
			},
		};
	}

	private async handleRelease(names: string[]): Promise<NotebookResult> {
		const pinnedBlocked = names.filter((n) => this.kernel.pinned.has(n));
		if (pinnedBlocked.length) {
			throw new Error(
				`Cannot release pinned bindings: ${pinnedBlocked.join(", ")}. Unpin first.`,
			);
		}
		const releasedNow = await this.releaseBindings(names);
		return {
			message: releasedNow.length
				? `Released: ${releasedNow.join(", ")}.`
				: "No matching bindings to release.",
			details: { action: "release", released: releasedNow },
		};
	}

	private async handlePrune(query: string): Promise<NotebookResult> {
		const targets = this.kernel
			.bindings()
			.map((b) => b.name)
			.filter(
				(name) => !this.kernel.pinned.has(name) && matchGlob(query, name),
			);
		const releasedNow = await this.releaseBindings(targets);
		return {
			message: releasedNow.length
				? `Pruned ${releasedNow.length} bindings: ${releasedNow.join(", ")}.`
				: `No unpinned bindings matched "${query}".`,
			details: { action: "prune", query, released: releasedNow },
		};
	}

	private async releaseBindings(names: string[]) {
		const { session } = await this.kernel.live();
		const existing = new Set(this.kernel.bindings().map((b) => b.name));
		const targets = names.filter(
			(n) => existing.has(n) && VALID_IDENTIFIER_RE.test(n),
		);
		if (!targets.length) return [];
		const result = await session.eval(
			targets.map((n) => "var " + n + " = void 0;").join("\n"),
			{ typescript: true },
		);
		if (!result.ok)
			throw new Error(result.error.message ?? "Could not release bindings");
		for (const name of targets) this.kernel.released.add(name);
		this.kernel.dirty = true;
		await session.unload(targets).catch(() => undefined);
		await this.kernel.checkpoint();
		return targets;
	}
}
