// Server-side workspace and Thing ACL checks using Roam's native access rules.
import {
	type Caller,
	type CallerKey,
	callerKeyOf,
	type PersonId,
	type SessionId,
	type Source,
	type ThingId,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type RoamContext, vaultPlugin } from "../plugin.ts";

export type VaultCaller =
	| {
			readonly kind: "person";
			readonly person: PersonId;
			readonly contentKinds: string;
			readonly name: string;
	  }
	| { readonly kind: "session"; readonly session: SessionId }
	| { readonly kind: "server" };

export type SpaceMeta = {
	readonly name: string;
	readonly kind: "global" | "project" | "session" | "other";
};

export function toRoamCaller(caller: VaultCaller): Caller {
	if (caller.kind === "person") {
		return { kind: "person", person: caller.person };
	}
	if (caller.kind === "session") {
		return { kind: "agent", session: caller.session };
	}
	return { kind: "server" };
}

function sourceOfCaller(caller: VaultCaller): Source {
	if (caller.kind === "person") {
		return { kind: "person", person: caller.person };
	}
	if (caller.kind === "session") {
		return { kind: "agent", session: caller.session };
	}
	return { kind: "plugin", plugin: vaultPlugin.name };
}

function callerKeyFor(caller: VaultCaller): CallerKey {
	return callerKeyOf(toRoamCaller(caller));
}

export function workspaceOfSession(session: SessionId): WorkspaceId {
	return session as unknown as WorkspaceId;
}

async function readSpaceMeta(
	workspace: WorkspaceId,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<SpaceMeta> {
	return runtime.host
		.root(async (root) => {
			const held = await root.get(Workspace, { workspace });
			const info = await until(held.info, () => true, root);
			if (!info) return { name: workspace, kind: "other" as const };
			const kind =
				info.kind === SessionWorkspace.name
					? ("session" as const)
					: info.kind === Project.name
						? ("project" as const)
						: ("other" as const);
			return {
				name: info.name || workspace,
				kind,
			};
		}, ctx)
		.catch(() => ({ name: workspace, kind: "other" as const }));
}

export class AccessChecker {
	readonly caller: VaultCaller;
	private readonly runtime: ServerRuntime;
	private readonly ctx: RoamContext;
	private readonly readSpaceCache = new Map<string, Promise<boolean>>();
	private readonly ticksCache = new Map<string, Promise<readonly string[]>>();
	private readonly metaCache = new Map<string, Promise<SpaceMeta>>();

	constructor(caller: VaultCaller, runtime: ServerRuntime, ctx: RoamContext) {
		this.caller = caller;
		this.runtime = runtime;
		this.ctx = ctx;
	}

	roamCaller(): Caller {
		return toRoamCaller(this.caller);
	}

	sourceOfCaller(): Source {
		return sourceOfCaller(this.caller);
	}

	private thingTicks(
		workspace: WorkspaceId,
		thing: ThingId | WorkspaceId,
	): Promise<readonly string[]> {
		const cacheKey = `${workspace}\t${thing}`;
		const hit = this.ticksCache.get(cacheKey);
		if (hit) return hit;
		const key = callerKeyFor(this.caller);
		const work = this.runtime.host
			.root(async (root) => {
				const things = await root.get(Things, {});
				const answer = await things.answerOf(
					{ workspace, thing, callerKey: key },
					root,
				);
				return answer?.ticks ?? [];
			}, this.ctx)
			.catch(() => [] as readonly string[]);
		this.ticksCache.set(cacheKey, work);
		return work;
	}

	canReadSpace(space: string): Promise<boolean> {
		if (!space) return Promise.resolve(true);
		if (this.caller.kind === "server") return Promise.resolve(true);
		if (
			this.caller.kind === "session" &&
			workspaceOfSession(this.caller.session) === space
		) {
			return Promise.resolve(true);
		}
		const hit = this.readSpaceCache.get(space);
		if (hit) return hit;
		const wsId = space as WorkspaceId;
		const work = this.thingTicks(wsId, wsId).then((ticks) => ticks.length > 0);
		this.readSpaceCache.set(space, work);
		return work;
	}

	async canReadThing(workspace: WorkspaceId, thing: ThingId): Promise<boolean> {
		if (this.caller.kind === "server") return true;
		const ticks = await this.thingTicks(workspace, thing);
		return ticks.includes("read") || ticks.includes("write");
	}

	async canWriteThing(
		workspace: WorkspaceId,
		thing: ThingId,
	): Promise<boolean> {
		if (this.caller.kind === "server") return true;
		const ticks = await this.thingTicks(workspace, thing);
		return ticks.includes("write");
	}

	async canMakeInWorkspace(workspace: WorkspaceId): Promise<boolean> {
		if (this.caller.kind === "server") return true;
		const ticks = await this.thingTicks(workspace, workspace);
		return ticks.includes("make");
	}

	spaceMeta(space: string): Promise<SpaceMeta> {
		if (!space) {
			return Promise.resolve({ name: "Global", kind: "global" });
		}
		const hit = this.metaCache.get(space);
		if (hit) return hit;
		const work = readSpaceMeta(space as WorkspaceId, this.runtime, this.ctx);
		this.metaCache.set(space, work);
		return work;
	}

	authorLabel(): string {
		if (this.caller.kind === "person") return this.caller.name || "Person";
		if (this.caller.kind === "session") return `session:${this.caller.session}`;
		return "Vault";
	}
}
