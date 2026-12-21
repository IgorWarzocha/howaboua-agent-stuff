import { BoundedJsonStore } from "../../shared/json-store.ts";

export class VmStore extends BoundedJsonStore {
	private clearGeneration = 0;
	get generation(): number {
		return this.clearGeneration;
	}
	override clear(): void {
		super.clear();
		this.clearGeneration++;
	}
}
