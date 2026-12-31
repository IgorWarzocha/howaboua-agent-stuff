import { resolve } from "node:path";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { SESSION_REF } from "@howaboua/agent-comms-core";
import {
	bool,
	compile,
	lit,
	nul,
	obj,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-schema";

// These are persisted transport records, not a Board engine or activation owner.
const nativeId = str({ pattern: "^[a-zA-Z0-9_.-]+$" });
export const BoardIdentitySchema = union([
	obj(
		{
			kind: { ...lit("native"), type: "string" },
			rootSessionId: nativeId,
			boardId: nativeId,
		},
		{ open: false },
	),
	obj(
		{
			kind: { ...lit("hub"), type: "string" },
			hubId: str({ minLength: 1 }),
			boardId: str({ minLength: 1 }),
		},
		{ open: false },
	),
]);
const HubMemberSchema = obj(
	{
		controllerSessionId: nativeId,
		hubId: str({ minLength: 1 }),
		boardId: str({ minLength: 1 }),
		targetSessionId: nativeId,
		sessionRef: str({ pattern: SESSION_REF.source }),
		machine: str(),
		sessionFile: str({ minLength: 1 }),
	},
	{ open: true },
);
const checkHubMember = compile(HubMemberSchema).check;
export type BoardHubMember = Static<typeof HubMemberSchema>;
const HUB_MEMBER = "shepherdr-board-hub-member";
const HUB_REMOVED = "shepherdr-board-hub-removed";
const HUB_PIN = "shepherdr-board-hub-pin";
const HubPinEntrySchema = obj(
	{
		sessionId: nativeId,
		hubId: union([str({ minLength: 1 }), nul()]),
		boardId: opt(str({ pattern: "^[a-zA-Z0-9_.-]+$" })),
	},
	{ open: false },
);
const checkHubPinEntry = compile(HubPinEntrySchema).check;
export interface BoardHubPin {
	sessionId: string;
	hubId: string;
	boardId: string;
}
const bindingFields = {
	protocol: {
		...lit(1),
		type: "number",
	},
	boardId: nativeId,
	rootSessionId: nativeId,
	sessionId: nativeId,
	agentName: str({
		pattern: "^/[a-zA-Z0-9_.-]+(?:/[a-zA-Z0-9_-]+)*$",
	}),
	parentSessionId: opt(nativeId),
	ownerFolder: str({ minLength: 1 }),
	databasePath: str({ minLength: 1 }),
	enabled: bool(),
	upstream: opt(str({ minLength: 1 })),
};
export const BindingSchema = obj(bindingFields);
const checkBindingSchema = compile(BindingSchema).check;
export type BoardBinding = Static<typeof BindingSchema>;
// Session journals can contain both historical paths and already migrated
// native references. Never accept a historical alias on the live transport.
const SavedBindingSchema = obj(
	{
		...bindingFields,
		legacyAgentName: opt(str({ pattern: "^/root(?:/[a-zA-Z0-9_-]+)*$" })),
	},
	{ open: false },
);
const checkSavedBinding = compile(SavedBindingSchema).check;

function savedBinding(value: unknown): BoardBinding {
	if (!checkSavedBinding(value)) throw new Error("Invalid saved board binding");
	const { legacyAgentName: _alias, ...saved } = value as Static<
		typeof SavedBindingSchema
	>;
	const owner = saved.sessionId === saved.rootSessionId;
	if (
		saved.boardId === saved.rootSessionId &&
		(owner
			? saved.agentName === "/root" && !saved.upstream && !saved.parentSessionId
			: saved.agentName.startsWith("/root/") && saved.upstream)
	)
		saved.agentName = `/${saved.sessionId}`;
	return parseBinding(saved);
}

const ChildSchema = obj(
	{
		parentSessionId: nativeId,
		binding: SavedBindingSchema,
		machine: str(),
		sessionFile: str({ minLength: 1 }),
	},
	{ open: true },
);
const checkChildSchema = compile(ChildSchema).check;
export type BoardChild = Static<typeof ChildSchema>;
const BINDING = "shepherdr-board-binding";
const MEMBER = "shepherdr-board-member";
const CHILD = "shepherdr-board-child";
const SETTING = "shepherdr-board-setting";
const REMOVED = "shepherdr-board-removed";
const SettingSchema = obj(
	{
		sessionId: nativeId,
		enabled: union([bool(), nul()]),
	},
	{ open: true },
);
const checkSettingSchema = compile(SettingSchema).check;
function sessionBoardSetting(ctx: ExtensionContext): boolean | undefined {
	let enabled: boolean | undefined;
	for (const entry of ctx.sessionManager.getEntries()) {
		if (entry.type !== "custom" || entry.customType !== SETTING) continue;
		if (!checkSettingSchema(entry.data))
			throw new Error("Invalid saved board setting");
		const value = entry.data as Static<typeof SettingSchema>;
		if (value.sessionId === ctx.sessionManager.getSessionId())
			enabled = value.enabled ?? undefined;
	}
	return enabled;
}

export function parseBinding(value: unknown): BoardBinding {
	if (!checkBindingSchema(value))
		throw new Error("Invalid Shepherdr board binding");
	const saved = value as BoardBinding;
	assertSessionIdentity(saved.sessionId, saved.rootSessionId);
	const agentName = `/${saved.sessionId}`;
	if (saved.agentName !== agentName)
		throw new Error("Board agent reference does not match its native session");
	return { ...saved, agentName };
}
export function binding(ctx: ExtensionContext): BoardBinding {
	const sessionId = ctx.sessionManager.getSessionId();
	assertSessionIdentity(sessionId);
	let saved: BoardBinding | undefined;
	for (const entry of ctx.sessionManager.getEntries()) {
		if (entry.type !== "custom" || entry.customType !== BINDING) continue;
		const candidate = savedBinding(entry.data);
		if (candidate.sessionId === sessionId) saved = candidate;
	}
	const ownerFolder = resolve(ctx.sessionManager.getCwd());
	if (saved?.upstream) return saved;
	return {
		...(saved ?? {
			protocol: 1,
			sessionId,
			rootSessionId: sessionId,
			boardId: sessionId,
			agentName: `/${sessionId}`,
			ownerFolder,
			databasePath: resolve(ownerFolder, ".pi", "agent-message-board.sqlite"),
			enabled: false,
		}),
		// The loaded Board owner supplies configuration/defaults through AgentBoard.binding.
		enabled: sessionBoardSetting(ctx) ?? false,
	};
}
function assertSessionIdentity(...ids: string[]) {
	if (ids.includes("root"))
		throw new Error(
			"Session ID root conflicts with the legacy /root reference; start a session with another ID",
		);
}
export function saveBinding(pi: ExtensionAPI, value: BoardBinding) {
	pi.appendEntry(BINDING, value);
}
export function members(ctx: ExtensionContext): BoardBinding[] {
	const own = binding(ctx);
	const found = new Map([[own.sessionId, own]]);
	for (const entry of ctx.sessionManager.getEntries()) {
		if (entry.type === "custom" && entry.customType === REMOVED) {
			const value = savedBinding(entry.data);
			if (value.boardId === own.boardId) found.delete(value.sessionId);
			continue;
		}
		if (entry.type !== "custom" || entry.customType !== MEMBER) continue;
		const value = savedBinding(entry.data);
		if (value.rootSessionId === own.sessionId && value.boardId === own.boardId)
			found.set(value.sessionId, value);
	}
	return [...found.values()];
}
export function saveMember(pi: ExtensionAPI, value: BoardBinding) {
	pi.appendEntry(MEMBER, value);
}
export function children(ctx: ExtensionContext): BoardChild[] {
	const own = binding(ctx);
	const found = new Map<string, BoardChild>();
	for (const entry of ctx.sessionManager.getEntries()) {
		if (entry.type === "custom" && entry.customType === REMOVED) {
			const value = savedBinding(entry.data);
			if (value.boardId === own.boardId) found.delete(value.sessionId);
			continue;
		}
		if (entry.type !== "custom" || entry.customType !== CHILD) continue;
		if (!checkChildSchema(entry.data))
			throw new Error("Invalid saved board child route");
		const value = entry.data as BoardChild;
		if (
			value.parentSessionId === own.sessionId &&
			value.binding.boardId === own.boardId
		)
			found.set(value.binding.sessionId, {
				...value,
				binding: savedBinding(value.binding),
			});
	}
	return [...found.values()];
}
export function saveChild(pi: ExtensionAPI, value: BoardChild) {
	pi.appendEntry(CHILD, value);
}
export function removeMember(pi: ExtensionAPI, value: BoardBinding) {
	pi.appendEntry(REMOVED, value);
}

export function readHubPin(ctx: ExtensionContext): BoardHubPin | undefined {
	const sessionId = ctx.sessionManager.getSessionId();
	let hubPin: BoardHubPin | undefined;
	for (const entry of ctx.sessionManager.getEntries()) {
		if (entry.type !== "custom" || entry.customType !== HUB_PIN) continue;
		if (!checkHubPinEntry(entry.data))
			throw new Error("Invalid saved board hub pin");
		const value = entry.data as Static<typeof HubPinEntrySchema>;
		if (value.sessionId !== sessionId) continue;
		if (value.hubId === null) hubPin = undefined;
		else if (value.boardId !== undefined)
			hubPin = {
				sessionId,
				hubId: value.hubId,
				boardId: value.boardId,
			};
		else throw new Error("Invalid saved board hub pin");
	}
	return hubPin;
}

export function hubMembers(
	ctx: ExtensionContext,
	identity?: { hubId: string; boardId: string },
): BoardHubMember[] {
	const controllerSessionId = ctx.sessionManager.getSessionId();
	const found = new Map<string, BoardHubMember>();
	for (const entry of ctx.sessionManager.getEntries()) {
		if (
			entry.type !== "custom" ||
			(entry.customType !== HUB_MEMBER && entry.customType !== HUB_REMOVED)
		)
			continue;
		if (!checkHubMember(entry.data))
			throw new Error("Invalid saved hub board member");
		const value = entry.data as BoardHubMember;
		if (value.controllerSessionId !== controllerSessionId) continue;
		if (
			identity &&
			(value.hubId !== identity.hubId || value.boardId !== identity.boardId)
		)
			continue;
		const key = `${value.hubId}\0${value.boardId}\0${value.targetSessionId}`;
		if (entry.customType === HUB_REMOVED) found.delete(key);
		else found.set(key, value);
	}
	return [...found.values()];
}

export function saveHubMember(pi: ExtensionAPI, value: BoardHubMember) {
	if (!checkHubMember(value)) throw new Error("Invalid hub board member");
	pi.appendEntry(HUB_MEMBER, value);
}

export function removeHubMember(pi: ExtensionAPI, value: BoardHubMember) {
	if (!checkHubMember(value)) throw new Error("Invalid hub board member");
	pi.appendEntry(HUB_REMOVED, value);
}

export { parseBinding as canonicalBoardBinding };

export function isBoardEnvelope(value: unknown): boolean {
	return (
		!!value &&
		typeof value === "object" &&
		"operation" in value &&
		typeof value.operation === "string" &&
		value.operation.startsWith("board-")
	);
}
