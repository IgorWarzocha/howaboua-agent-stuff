// Server-side workspace ACL checks using Roam's Things.answerOf without waking idle workers.
import {
	type CallerKey,
	forbidden,
	invalid,
	isChordError,
	type PersonId,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	type ServerRuntime,
	SessionAccess,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { Actor } from "../contract.ts";
import type { RoamContext } from "../plugin.ts";

export type FeedCaller =
	| {
			readonly kind: "person";
			readonly person: PersonId;
			readonly name: string;
	  }
	| {
			readonly kind: "session";
			readonly session: SessionId;
			readonly topLevel?: boolean;
	  }
	| { readonly kind: "server" };

const personKey = (person: PersonId): CallerKey =>
	callerKey({ kind: "person", person } as unknown as Parameters<
		typeof callerKey
	>[0]);

const sessionKey = (session: SessionId): CallerKey =>
	callerKey({ kind: "worker", session } as unknown as Parameters<
		typeof callerKey
	>[0]);

export function workspaceOfSession(session: SessionId): WorkspaceId {
	return session as unknown as WorkspaceId;
}

function isPermanentAccessError(error: unknown): boolean {
	return (
		isChordError(error, "forbidden") ||
		isChordError(error, "gone") ||
		isChordError(error, "invalid")
	);
}

async function canCallerKeyReadWorkspace(
	key: CallerKey,
	workspace: WorkspaceId,
	runtime: ServerRuntime,
	ctx: RoamContext,
	propagateErrors = false,
): Promise<boolean> {
	try {
		return await runtime.host.root(async (root) => {
			const things = await root.get(Things, {});
			const answer = await things.answerOf(
				{ workspace, thing: workspace, callerKey: key },
				root,
			);
			return !!answer?.ticks.length;
		}, ctx);
	} catch (error) {
		if (!propagateErrors || isPermanentAccessError(error)) return false;
		throw error;
	}
}

const MAX_ANCESTOR_HOPS = 16;

export async function isWorkspaceDescendant(
	child: WorkspaceId,
	ancestor: WorkspaceId,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<boolean> {
	if (child === ancestor) return true;
	try {
		return await runtime.host.root(async (root) => {
			let current: WorkspaceId | null = child;
			const visited = new Set<string>();
			for (let hop = 0; hop < MAX_ANCESTOR_HOPS && current; hop += 1) {
				if (current === ancestor) return true;
				if (visited.has(current)) return false;
				visited.add(current);
				const step: WorkspaceId = current;
				const ws = await root.get(Workspace, { workspace: step });
				const info = await until(ws.info, () => true, root);
				current = info.parent;
			}
			return false;
		}, ctx);
	} catch {
		return false;
	}
}

export async function canActorReadWorkspace(
	actor: Pick<Actor, "kind" | "person" | "session">,
	workspace: WorkspaceId | null,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<boolean> {
	if (workspace === null) return true;
	if (actor.kind === "person" && actor.person) {
		return canCallerKeyReadWorkspace(
			personKey(actor.person),
			workspace,
			runtime,
			ctx,
		);
	}
	if (actor.kind === "guest" && actor.person) {
		return canCallerKeyReadWorkspace(
			personKey(actor.person),
			workspace,
			runtime,
			ctx,
		);
	}
	if ((actor.kind === "bot" || actor.kind === "session") && actor.session) {
		const home = workspaceOfSession(actor.session);
		if (home === workspace) return true;
		if (await isWorkspaceDescendant(home, workspace, runtime, ctx)) return true;
		return canCallerKeyReadWorkspace(
			sessionKey(actor.session),
			workspace,
			runtime,
			ctx,
		);
	}
	return false;
}

// Roam grants the workspace request tick to people at Participant and above.
// Check the workspace itself, never a shared Thing or the server's own role.
export async function requireParticipation(
	caller: FeedCaller,
	workspace: WorkspaceId | null,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<void> {
	if (caller.kind !== "person") return;
	await runtime.host.root(async (root) => {
		const things = await root.get(Things, {});
		const place = workspace || (await things.pi({}, root));
		const answer = await things.answerOf(
			{ workspace: place, thing: place, callerKey: personKey(caller.person) },
			root,
		);
		if (!answer?.ticks.includes("request")) {
			throw forbidden(
				"Posting and interacting on Feed requires Participant access here.",
			);
		}
	}, ctx);
}

export async function canPersonReadSession(
	person: PersonId,
	session: SessionId,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<boolean> {
	return runtime.host
		.root(async (root) => {
			const access = await root.get(SessionAccess, {
				session,
				callerKey: personKey(person),
			});
			const answer = await until(access.answer, () => true, root);
			return !!answer?.ticks.includes("read");
		}, ctx)
		.catch(() => false);
}

export async function canPersonWriteSession(
	person: PersonId,
	session: SessionId,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<boolean> {
	return runtime.host
		.root(async (root) => {
			const access = await root.get(SessionAccess, {
				session,
				callerKey: personKey(person),
			});
			const answer = await until(access.answer, () => true, root);
			return !!answer?.ticks.includes("send");
		}, ctx)
		.catch(() => false);
}

export async function canPersonMakeSession(
	person: PersonId,
	workspace: WorkspaceId,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<boolean> {
	return runtime.host
		.root(async (root) => {
			const things = await root.get(Things, {});
			const answer = await things.answerOf(
				{ workspace, thing: workspace, callerKey: personKey(person) },
				root,
			);
			if (!answer?.ticks.includes("make")) return false;
			return !!answer.makes?.includes(SessionWorkspace.name);
		}, ctx)
		.catch(() => false);
}

export async function workspaceMeta(
	workspace: WorkspaceId,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<
	{ name: string; kind: string; parent: WorkspaceId | null } | undefined
> {
	return runtime.host
		.root(async (root) => {
			const held = await root.get(Workspace, { workspace });
			const info = await until(held.info, () => true, root);
			if (!info) return undefined;
			return {
				name: info.name || "",
				kind: info.kind,
				parent: info.parent,
			};
		}, ctx)
		.catch(() => undefined);
}

export class AccessChecker {
	private readonly caller: FeedCaller;
	private readonly runtime: ServerRuntime;
	private readonly ctx: RoamContext;
	private readonly propagateErrors: boolean;
	private readonly workspaceCache = new Map<WorkspaceId, Promise<boolean>>();
	private readonly nameCache = new Map<
		WorkspaceId,
		Promise<string | undefined>
	>();

	constructor(
		caller: FeedCaller,
		runtime: ServerRuntime,
		ctx: RoamContext,
		options?: { readonly propagateErrors?: boolean },
	) {
		this.caller = caller;
		this.runtime = runtime;
		this.ctx = ctx;
		this.propagateErrors = options?.propagateErrors ?? false;
	}

	async requireInteraction(workspace: WorkspaceId | null): Promise<void> {
		if (this.caller.kind === "person") {
			return requireParticipation(
				this.caller,
				workspace,
				this.runtime,
				this.ctx,
			);
		}
		if (!(await this.canReadWorkspace(workspace))) {
			throw invalid("args", "You do not have access to this post");
		}
	}

	canReadWorkspace(workspace: WorkspaceId | null): Promise<boolean> {
		if (workspace === null) return Promise.resolve(true);
		if (this.caller.kind === "server") return Promise.resolve(true);
		if (
			this.caller.kind === "session" &&
			workspaceOfSession(this.caller.session) === workspace
		) {
			return Promise.resolve(true);
		}
		const hit = this.workspaceCache.get(workspace);
		if (hit) return hit;
		const work =
			this.caller.kind === "person"
				? canCallerKeyReadWorkspace(
						personKey(this.caller.person),
						workspace,
						this.runtime,
						this.ctx,
						this.propagateErrors,
					)
				: (async () => {
						const session = (
							this.caller as {
								readonly kind: "session";
								readonly session: SessionId;
							}
						).session;
						if (
							await isWorkspaceDescendant(
								workspaceOfSession(session),
								workspace,
								this.runtime,
								this.ctx,
							)
						) {
							return true;
						}
						return canCallerKeyReadWorkspace(
							sessionKey(session),
							workspace,
							this.runtime,
							this.ctx,
							this.propagateErrors,
						);
					})();
		this.workspaceCache.set(workspace, work);
		return work;
	}

	workspaceName(workspace: WorkspaceId | null): Promise<string | undefined> {
		if (workspace === null) return Promise.resolve(undefined);
		const hit = this.nameCache.get(workspace);
		if (hit) return hit;
		const work = workspaceMeta(workspace, this.runtime, this.ctx).then(
			(info) => info?.name || undefined,
		);
		this.nameCache.set(workspace, work);
		return work;
	}
}

export async function describeWorkspaceName(
	workspace: WorkspaceId,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<string | undefined> {
	const info = await workspaceMeta(workspace, runtime, ctx);
	return info?.name || undefined;
}
