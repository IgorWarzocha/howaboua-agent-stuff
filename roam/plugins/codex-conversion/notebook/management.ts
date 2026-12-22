import type { Context } from "@earendil-works/pi-roam/v1";
import type {
	NotebookCaller,
	NotebookResult,
	NotebookRequest,
} from "./actions.ts";
import type { NotebookKernel } from "./kernel.ts";
import type { notebookProfiles } from "./profiles.ts";
import {
	bindingStatus,
	changeBindings,
	listProfiles,
	notebookDiagnostics,
} from "../shared/notebook-bindings.ts";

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
		api: NotebookCaller,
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
			case "status": {
				const result = bindingStatus(
					this.kernel.bindings(),
					this.kernel.pinned,
					this.active(),
					this.kernel.restored,
					request.query,
				);
				this.kernel.restored = 0;
				return result;
			}
			case "diagnostics":
				return notebookDiagnostics(this.kernel.bindings(), {
					pinned: this.kernel.pinned.size,
					dirty: this.kernel.dirty,
					checkpointBytes: this.kernel.checkpointBytes,
					checkpointStoreKeys: this.kernel.checkpointKeys,
					blobStore: this.kernel.storage.stats(),
				});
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
					message: "Saved notebook profile " + name + ".",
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
			case "unpin":
			case "release":
			case "prune":
				return changeBindings(request, {
					session: heap.session,
					pinned: this.kernel.pinned,
					released: this.kernel.released,
					save: async (unload) => {
						this.kernel.dirty = true;
						if (unload) await heap.session.unload(unload);
						await this.kernel.checkpoint();
					},
				});
			default:
				throw new Error("Open a named notebook first");
		}
	}

	private async handleList(
		api: NotebookCaller,
		ctx: Context,
		query?: string,
	): Promise<NotebookResult> {
		const [profiles, candidates] = await Promise.all([
			this.profiles.list("profile", api, ctx),
			this.profiles.list("candidate", api, ctx),
		]);
		return listProfiles(profiles, candidates, query);
	}
}
