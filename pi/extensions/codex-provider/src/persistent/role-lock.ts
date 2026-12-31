import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { isPersistent, supportsPersistent } from "./state.ts";

const MODEL_ROLES_AVAILABLE = "pi-notes-compaction:model-roles:available";
const MODEL_ROLES_REQUEST = "pi-notes-compaction:model-roles:request";
const MODE_SESSION_LOCK = "pi-shepherdr:mode-session-lock:v1";

interface RoleDescriptor {
	id: string;
	provider: string;
	model: string;
}

interface RoleBroker {
	protocol: 1;
	registerConstraint(constraint: {
		reason(role: RoleDescriptor, ctx: ExtensionContext): string | undefined;
		guidance?(
			blockedRoles: readonly RoleDescriptor[],
			ctx: ExtensionContext,
		): string | undefined;
	}): () => void;
}

function isRoleBroker(value: unknown): value is RoleBroker {
	return (
		Boolean(value) &&
		typeof value === "object" &&
		"protocol" in (value as object) &&
		(value as Record<string, unknown>)["protocol"] === 1 &&
		typeof (value as Record<string, unknown>)["registerConstraint"] ===
			"function"
	);
}

function roleKeepsPersistent(
	role: RoleDescriptor,
	ctx: ExtensionContext,
): boolean {
	const model = ctx.modelRegistry.find(role.provider, role.model);
	if (model) return supportsPersistent(model);
	return (
		role.provider === "openai-codex" &&
		role.model.split("/").at(-1)?.toLowerCase() === "gpt-6.3-astra"
	);
}

export function registerPersistentRoleLock(
	pi: ExtensionAPI,
	ownsTransport: (ctx: ExtensionContext) => boolean,
): () => void {
	let boundBroker: RoleBroker | undefined;
	let unregisterConstraint: (() => void) | undefined;

	const constraint = {
		reason(role: RoleDescriptor, ctx: ExtensionContext): string | undefined {
			if (!isPersistent(ctx) || !ownsTransport(ctx)) return undefined;
			if (roleKeepsPersistent(role, ctx)) return undefined;
			return `Persistent mode requires GPT-6.3 Astra on this session. Role "${role.id}" targets ${role.provider}/${role.model}; omit role in new_context() to keep Persistent active here. If subagents are available, delegate that work instead.`;
		},
		guidance(
			blockedRoles: readonly RoleDescriptor[],
			ctx: ExtensionContext,
		): string | undefined {
			if (
				!isPersistent(ctx) ||
				!ownsTransport(ctx) ||
				blockedRoles.length === 0
			) {
				return undefined;
			}
			const names = blockedRoles.map((role) => role.id).join(", ");
			return `Persistent mode keeps this session on GPT-6.3 Astra. Omit role in new_context() for rollovers. Roles blocked here: ${names}. If subagents are available, delegate that work instead.`;
		},
	};

	const stopAvailable = pi.events.on(MODEL_ROLES_AVAILABLE, (value) => {
		if (!isRoleBroker(value) || value === boundBroker) return;
		unregisterConstraint?.();
		boundBroker = value;
		unregisterConstraint = value.registerConstraint(constraint);
	});
	const stopModeLock = pi.events.on(MODE_SESSION_LOCK, (value) => {
		if (!value || typeof value !== "object") return;
		const request = value as {
			protocol?: unknown;
			ctx?: ExtensionContext;
			target?: { provider?: unknown; model?: unknown };
			lock?: { reason: string };
		};
		if (
			request.protocol !== 1 ||
			!request.ctx ||
			!request.target ||
			typeof request.target.provider !== "string" ||
			typeof request.target.model !== "string"
		) {
			return;
		}
		if (!isPersistent(request.ctx) || !ownsTransport(request.ctx)) return;
		if (
			roleKeepsPersistent(
				{
					id: "main",
					provider: request.target.provider,
					model: request.target.model,
				},
				request.ctx,
			)
		) {
			return;
		}
		request.lock = {
			reason: "Persistent mode keeps this session on GPT-6.3 Astra",
		};
	});
	pi.events.emit(MODEL_ROLES_REQUEST, { protocol: 1 });

	return () => {
		stopAvailable();
		stopModeLock();
		unregisterConstraint?.();
		unregisterConstraint = undefined;
		boundBroker = undefined;
	};
}
