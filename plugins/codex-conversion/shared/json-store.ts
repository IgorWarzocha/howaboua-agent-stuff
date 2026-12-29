export const VM_STORE_TOTAL_MAX = 1024 * 1024;
export const STORE_FULL = `Store limit: ${VM_STORE_TOTAL_MAX} UTF-16 units across keys and JSON. Filter before saving or delete keys with store(key, undefined).`;

/** Host-owned JSON, separate from guest bindings and retained across in-session restarts. */
export class BoundedJsonStore {
	private readonly values = new Map<string, string>();
	private totalLength = 0;
	protected restore(entries: Readonly<Record<string, string>>): void {
		this.values.clear();
		this.totalLength = 0;
		for (const [key, value] of Object.entries(entries)) {
			this.values.set(key, value);
			this.totalLength += key.length + value.length;
		}
	}

	snapshot(): Record<string, string> {
		return Object.fromEntries(this.values);
	}

	get(key: string): string | undefined {
		return this.values.get(key);
	}

	set(key: string, json?: string): void {
		const previous = this.values.get(key);
		const previousSize =
			previous === undefined ? 0 : key.length + previous.length;
		const nextSize = json === undefined ? 0 : key.length + json.length;
		const nextTotal = this.totalLength - previousSize + nextSize;
		if (nextTotal > VM_STORE_TOTAL_MAX && nextTotal > this.totalLength)
			throw new Error(STORE_FULL);
		this.totalLength = nextTotal;
		if (json === undefined) this.values.delete(key);
		else this.values.set(key, json);
	}

	clear(): void {
		this.values.clear();
		this.totalLength = 0;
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
