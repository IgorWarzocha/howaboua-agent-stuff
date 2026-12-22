import type { Runtime } from "psychoscript";
import { cellRuntime, type ActiveCell } from "../runtime/psychoscript-cell.ts";
import { PsychoscriptStore } from "../runtime/psychoscript-store.ts";
import {
	captureKernel,
	decodeKernel,
	type NotebookStorage,
	type SavedKernel,
} from "./storage.ts";
import { visibleBindings } from "../shared/notebook-bindings.ts";
import {
	AUTO_TRIM_MIN_BYTES,
	CHECKPOINT_TRIM_MIN_BYTES,
	AUTO_TRIM_IDLE_CELLS,
} from "../shared/notebook-checkpoint.ts";

export class Heap {
	readonly aliases: Map<string, string>;
	readonly session: Runtime.Session;
	readonly store = new PsychoscriptStore();
	constructor(
		storage: NotebookStorage,
		current: (key?: string) => ActiveCell | undefined,
		saved?: SavedKernel,
	) {
		this.aliases = new Map(Object.entries(saved?.aliases ?? {}));
		const runtime = cellRuntime(true, this.store, this.aliases, current);
		const options = { store: storage, typescript: true };
		this.session = saved
			? runtime.experimental.restore(Buffer.from(saved.data, "base64"), options)
			: runtime.experimental.session(options);
		if (saved) this.store.hydrate(saved.store);
	}
}

export class NotebookKernel {
	readonly storage: NotebookStorage;
	readonly named: boolean;
	readonly #current: (key?: string) => ActiveCell | undefined;
	#heap?: Heap;
	#opening: Promise<Heap> | undefined;
	#saved: SavedKernel | undefined;
	#initial: string | undefined;
	#trimming = Promise.resolve();
	#persisting = Promise.resolve();
	#recoverySaved = false;
	pinned = new Set<string>();
	released = new Set<string>();
	dirty = false;
	restored = 0;

	constructor(
		storage: NotebookStorage,
		current: (key?: string) => ActiveCell | undefined,
		named: boolean,
		initial?: string,
	) {
		this.storage = storage;
		this.#current = current;
		this.named = named;
		this.#initial = initial;
	}
	get checkpointBytes() {
		return this.#saved ? Buffer.byteLength(this.#saved.data, "base64") : 0;
	}
	get checkpointKeys() {
		return this.#saved?.keys.length ?? 0;
	}
	bindings() {
		return this.#heap ? visibleBindings(this.#heap.session, this.released) : [];
	}
	async live() {
		if (this.#heap) return this.#heap;
		this.#opening ??= this.#initialize().finally(() => {
			this.#opening = undefined;
		});
		return this.#opening;
	}
	async #initialize() {
		try {
			const encoded = this.named
				? this.#initial
				: await this.storage.readCheckpoint();
			const saved = encoded ? decodeKernel(encoded) : undefined;
			if (saved && this.named) await this.storage.import(saved);
			const heap = new Heap(this.storage, this.#current, saved);
			if (!this.named) heap.store.hydrate(await this.storage.readStore());
			this.#install(heap, saved);
			return heap;
		} catch (error) {
			throw new Error(
				"Cannot restore notebook checkpoint. Load a saved profile or reset to discard it.",
				{ cause: error },
			);
		}
	}
	#install(heap: Heap, saved?: SavedKernel) {
		this.#recoverySaved = false;
		this.#heap = heap;
		this.#saved = saved;
		this.pinned = new Set(saved?.pinned);
		this.released = new Set(saved?.released);
		this.restored = this.bindings().length;
		this.dirty = false;
		this.#initial = undefined;
	}
	async restart() {
		await this.live();
		const heap = new Heap(this.storage, this.#current, this.#saved);
		if (!this.named) {
			heap.store.hydrate(await this.storage.readStore());
			if (this.#recoverySaved)
				await this.storage.writeCheckpoint(
					this.#saved ? JSON.stringify(this.#saved) : "",
				);
		}
		this.#install(heap, this.#saved);
		return this.bindings().length;
	}
	async reset() {
		if (!this.named) await this.storage.clearSession();
		this.#install(new Heap(this.storage, this.#current));
	}
	async load(text: string) {
		const saved = decodeKernel(text);
		await this.storage.import(saved);
		const heap = new Heap(this.storage, this.#current, saved);
		// A private profile replaces the heap, not the conversation's JSON store.
		heap.store.hydrate(await this.storage.readStore());
		const names = new Set(heap.session.bindings().map((b) => b.name));
		const prior = this.#heap ? [...this.pinned] : await this.#previousPins();
		saved.pinned = prior.filter((n) => names.has(n));
		saved.released = [];
		saved.blobs = {};
		await this.storage.writeCheckpoint(JSON.stringify(saved));
		this.#install(heap, saved);
		this.restored = 0;
		return this.bindings().length;
	}
	async #previousPins() {
		const prior = await this.storage.readCheckpoint();
		if (!prior) return [];
		try {
			return decodeKernel(prior).pinned;
		} catch {
			return [];
		}
	}
	// Roam may close Durable concurrently with worker teardown. Keep a recovery
	// image while idle without moving the live kernel's explicit restart point.
	async recoverOnShutdown() {
		if (this.named || !this.dirty || this.#recoverySaved || !this.#heap) return;
		await this.storage.writeCheckpoint(
			JSON.stringify(this.#capture(this.#heap)),
		);
		this.#recoverySaved = true;
	}
	async checkpoint() {
		const heap = await this.live();
		const trim = await heap.session.trim({
			idleCells: 1,
			minBytes: CHECKPOINT_TRIM_MIN_BYTES,
		});
		const saved = this.#capture(heap);
		if (!this.named) await this.storage.writeCheckpoint(JSON.stringify(saved));
		this.#recoverySaved = false;
		this.#saved = saved;
		this.dirty = false;
		return {
			bindings: this.bindings().length,
			bytes: this.checkpointBytes,
			unloaded: trim.unloaded.length,
		};
	}
	#capture(heap: Heap) {
		return captureKernel(
			heap.session,
			heap.aliases,
			this.pinned,
			this.released,
			this.named ? heap.store.snapshot() : {},
		);
	}
	async snapshot() {
		if (!this.#saved)
			throw new Error("Checkpoint before publishing a notebook");
		return this.storage.portable(this.#saved);
	}
	async profile(heap: Heap) {
		await heap.session.trim({
			idleCells: 0,
			minBytes: CHECKPOINT_TRIM_MIN_BYTES,
		});
		return this.storage.portable(
			captureKernel(heap.session, heap.aliases, new Set(), new Set(), {}),
		);
	}
	async prepare(isolated: boolean, hasLiveCells: () => boolean) {
		const live = await this.live();
		await this.#trimming;
		if (!isolated) return live;
		// With no checkpoint yet an idle session is itself a safe starting point.
		const base =
			this.#saved ?? (!hasLiveCells() ? this.#capture(live) : undefined);
		return new Heap(this.storage, this.#current, base);
	}
	async settled(heap: Heap, hasLiveCells: () => boolean) {
		this.#recoverySaved = false;
		this.dirty = true;
		for (const b of heap.session.bindings())
			if (b.type !== "undefined") this.released.delete(b.name);
		if (!this.named && heap.store.dirty) {
			const write = this.#persisting.then(async () => {
				if (!heap.store.dirty) return;
				const revision = heap.store.revision;
				await this.storage.writeStore(heap.store.snapshot());
				heap.store.markClean(revision);
			});
			this.#persisting = write.catch(() => {});
			await write;
		}
		if (
			!hasLiveCells() &&
			this.bindings().some((b) => b.loaded && b.sizeHint >= AUTO_TRIM_MIN_BYTES)
		) {
			this.#trimming = this.#trimming
				.then(async () => {
					if (!hasLiveCells() && heap === this.#heap)
						await heap.session.trim({
							idleCells: AUTO_TRIM_IDLE_CELLS,
							minBytes: AUTO_TRIM_MIN_BYTES,
						});
				})
				.catch(() => {});
			await this.#trimming;
		}
	}
}
