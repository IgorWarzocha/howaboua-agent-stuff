import { positiveInteger } from "./snapshot-contract.ts";

/** An element an agent was told about, in the document it was read from. */
export interface ElementRef {
	backendNodeId: number;
	/** The document's loader. A navigation replaces it, so an old ref can't hit a new page. */
	loaderId: string;
}

const key = ({ loaderId, backendNodeId }: ElementRef) =>
	loaderId + ":" + backendNodeId;

/** What an agent knows about one tab: element numbers and the last text it could see. */
export class ElementRefs {
	#next = 1;
	readonly #refs = new Map<number, ElementRef>();
	readonly #ids = new Map<string, number>();
	/** The page as it was last read, to tell what an action changed. */
	lines: readonly string[] | undefined;

	/** The same element keeps its number for as long as it is on the page. */
	id(ref: ElementRef): number {
		const known = this.#ids.get(key(ref));
		if (known !== undefined) return known;
		const id = this.#next++;
		this.#ids.set(key(ref), id);
		this.#refs.set(id, ref);
		return id;
	}

	/** Forgets elements that left the page. Numbers are never reused. */
	keep(ids: ReadonlySet<number>): void {
		for (const [id, ref] of this.#refs) {
			if (ids.has(id)) continue;
			this.#refs.delete(id);
			this.#ids.delete(key(ref));
		}
	}

	require(value: number | string): ElementRef & { id: number } {
		const id = positiveInteger(value, "element id");
		const ref = this.#refs.get(id);
		if (!ref)
			throw new Error(
				`Element ${id} is not on the page you last read; run open again`,
			);
		return { id, ...ref };
	}

	clear(): void {
		this.#refs.clear();
		this.#ids.clear();
		this.lines = undefined;
	}
}
