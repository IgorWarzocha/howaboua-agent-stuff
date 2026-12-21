// Host-owned JSON key-value store retained across Psychoscript resets and persisted in a Durable doc.

const PSYCHOSCRIPT_STORE_VALUE_MAX = 256 * 1024;
const PSYCHOSCRIPT_STORE_TOTAL_MAX = 1024 * 1024;

export class PsychoscriptStore {
	private readonly values = new Map<string, string>();
	private totalBytes = 0;
	private dirtyValue = false;

	get dirty(): boolean {
		return this.dirtyValue;
	}

	private version = 0;

	get revision() {
		return this.version;
	}

	markClean(revision: number): void {
		if (revision !== this.version) return;
		this.dirtyValue = false;
	}

	snapshot(): Record<string, string> {
		return Object.fromEntries(this.values);
	}

	hydrate(entries: Readonly<Record<string, string>>): void {
		this.values.clear();
		this.totalBytes = 0;
		for (const [key, value] of Object.entries(entries)) {
			this.values.set(key, value);
			this.totalBytes += key.length + value.length;
		}
		this.dirtyValue = false;
	}

	get(key: string): string | undefined {
		return this.values.get(key);
	}

	set(key: string, json?: string): void {
		if (json !== undefined && json.length > PSYCHOSCRIPT_STORE_VALUE_MAX) {
			throw new Error("Stored value is too large; store less data");
		}
		const previous = this.values.get(key);
		const previousSize =
			previous === undefined ? 0 : key.length + previous.length;
		const nextSize = json === undefined ? 0 : key.length + json.length;
		const nextTotal = this.totalBytes - previousSize + nextSize;
		if (nextTotal > PSYCHOSCRIPT_STORE_TOTAL_MAX) {
			throw new Error("Store is full; delete keys with store(key, undefined)");
		}
		this.totalBytes = nextTotal;
		if (previous !== json) this.version++;
		if (json === undefined) {
			if (this.values.delete(key)) this.dirtyValue = true;
		} else {
			if (previous !== json) this.dirtyValue = true;
			this.values.set(key, json);
		}
	}

	clear(): void {
		this.version++;
		this.values.clear();
		this.totalBytes = 0;
		this.dirtyValue = true;
	}

	describeRetainedKeys(): string {
		if (!this.values.size) return "No stored values.";
		const shown: string[] = [];
		for (const key of this.values.keys()) {
			if (shown.length === 8) break;
			if (key.length <= 80) shown.push(JSON.stringify(key));
		}
		const omitted = this.values.size - shown.length;
		if (omitted) shown.push(`${omitted} more`);
		return `Stored keys kept: ${shown.join(", ")}. Use load("key").`;
	}
}
