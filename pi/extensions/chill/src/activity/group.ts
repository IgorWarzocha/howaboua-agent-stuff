import { CurrentStage } from "./current-stage.js";

export interface ActivityCall {
	id: string;
	name: string;
	status: "pending" | "running" | "done" | "error" | "interrupted";
}

export class ActivityGroup {
	readonly calls: ActivityCall[] = [];
	private readonly callsById = new Map<string, ActivityCall>();
	readonly members = new Map<
		string,
		{
			invalidate?: () => void;
			invalidateHeading?: () => void;
			anchorEligible: boolean;
		}
	>();
	readonly notices = new Map<string, string>();
	readonly noticeWarnings = new Set<string>();
	open = false;
	nativeExpanded = false;
	attention = false;
	readonly stage = new CurrentStage();
	endedAt: number | undefined;
	outcome: "completed" | "interrupted" = "completed";
	readonly startedAt: number;
	readonly estimated: boolean;
	private cachedAnchorId: string | undefined;
	private anchorDirty = true;
	private noticesVersion = 0;
	private lastHeadingKey: string | undefined;

	constructor(startedAt: number, estimated = false) {
		this.startedAt = startedAt;
		this.estimated = estimated;
	}

	add(id: string, name: string): ActivityCall {
		const existing = this.callsById.get(id);
		if (existing) return existing;
		const call: ActivityCall = { id, name, status: "pending" };
		this.calls.push(call);
		this.callsById.set(id, call);
		this.addMember(id);
		return call;
	}

	addMember(id: string): void {
		this.members.set(id, { anchorEligible: true });
		if (!this.anchorDirty && this.cachedAnchorId === undefined)
			this.cachedAnchorId = id;
	}

	setAnchorEligible(id: string, eligible: boolean): void {
		const member = this.members.get(id);
		if (!member || member.anchorEligible === eligible) return;
		member.anchorEligible = eligible;
		if (eligible || this.cachedAnchorId === id) this.anchorDirty = true;
	}

	deleteMember(id: string): void {
		if (!this.members.delete(id)) return;
		if (this.cachedAnchorId === id) this.anchorDirty = true;
	}

	removeCalls(removed: ReadonlySet<ActivityCall>): void {
		if (removed.size === 0) return;
		let write = 0;
		for (let read = 0; read < this.calls.length; read++) {
			const call = this.calls[read]!;
			if (removed.has(call)) {
				this.callsById.delete(call.id);
				continue;
			}
			this.calls[write++] = call;
		}
		this.calls.length = write;
	}

	setNotice(id: string, label: string | undefined, warning = false): void {
		let changed = false;
		if (label !== undefined && this.notices.get(id) !== label) {
			this.notices.set(id, label);
			changed = true;
		}
		if (warning && !this.noticeWarnings.has(id)) {
			this.noticeWarnings.add(id);
			changed = true;
		}
		if (changed) this.noticesVersion++;
	}

	deleteNotice(id: string): void {
		const removedNotice = this.notices.delete(id);
		const removedWarning = this.noticeWarnings.delete(id);
		if (removedNotice || removedWarning) this.noticesVersion++;
	}

	get anchorId(): string | undefined {
		if (this.anchorDirty) {
			this.cachedAnchorId = undefined;
			for (const [id, member] of this.members) {
				if (member.anchorEligible) {
					this.cachedAnchorId = id;
					break;
				}
			}
			this.anchorDirty = false;
		}
		return this.cachedAnchorId;
	}

	private headingKey(now: number): string {
		const seconds = Math.max(
			0,
			Math.floor(((this.endedAt ?? now) - this.startedAt) / 1000),
		);
		return `${seconds}|${this.endedAt !== undefined ? 1 : 0}|${this.outcome}|${this.attention ? 1 : 0}|${this.open ? 1 : 0}|${this.stage.version}|${this.noticesVersion}`;
	}

	refreshHeading(force = false, now = Date.now()): boolean {
		const id = this.anchorId;
		const invalidateHeading =
			id === undefined ? undefined : this.members.get(id)?.invalidateHeading;
		if (!invalidateHeading) return false;
		const key = this.headingKey(now);
		if (!force && key === this.lastHeadingKey) return false;
		this.lastHeadingKey = key;
		invalidateHeading();
		return true;
	}

	refreshAnchor(previous: string | undefined): void {
		const next = this.anchorId;
		if (previous === next) return;
		this.lastHeadingKey = undefined;
		if (previous !== undefined) this.members.get(previous)?.invalidate?.();
		if (next !== undefined) this.members.get(next)?.invalidate?.();
	}

	refresh(exceptId?: string): void {
		this.lastHeadingKey = undefined;
		for (const [id, member] of this.members)
			if (id !== exceptId) member.invalidate?.();
	}

	nativeExpansion(expanded: boolean, memberId: string): void {
		// Arrivals inherit the native preference, not ownership of a mouse-made choice.
		if (this.nativeExpanded === expanded) return;
		this.nativeExpanded = expanded;
		this.open = expanded;
		this.refresh(memberId);
	}

	get warning(): boolean {
		return (
			this.attention ||
			this.noticeWarnings.size > 0 ||
			this.outcome === "interrupted"
		);
	}

	finish(now: number, outcome: ActivityGroup["outcome"]): void {
		this.endedAt = now;
		this.outcome = outcome;
		this.attention = false;
		this.stage.finish();
		for (const call of this.calls) {
			if (call.status === "pending" || call.status === "running") {
				call.status = "interrupted";
			}
		}
		this.refresh();
	}

	label(now = Date.now()): string {
		const seconds = Math.max(
			0,
			Math.floor(((this.endedAt ?? now) - this.startedAt) / 1000),
		);
		const duration =
			seconds < 60
				? `${seconds}s`
				: `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
		const heading =
			this.endedAt === undefined
				? "Working"
				: this.outcome === "completed"
					? "Worked"
					: "Stopped";
		const flags = [
			this.attention ? "needs attention" : "",
			...new Set(this.notices.values()),
		].filter(Boolean);
		return `${heading} · ${this.estimated ? "~" : ""}${duration}${flags.length ? ` · ${flags.join(" · ")}` : ""}`;
	}
}
