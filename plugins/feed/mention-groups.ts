// Pure built-in and Roam-role mention group identifiers shared by server and web.
import type { Rung } from "@earendil-works/pi-roam/v1";

export const ROLE_MENTION_RUNG: Readonly<Record<string, Rung>> = {
	admins: "admin",
	admin: "admin",
	editors: "editor",
	editor: "editor",
	participants: "participant",
	participant: "participant",
	viewers: "viewer",
	viewer: "viewer",
};

export const RESERVED_MENTION_GROUP_HANDLES: ReadonlySet<string> = new Set([
	"everyone",
	"bots",
	"people",
	...Object.keys(ROLE_MENTION_RUNG),
]);

export function isReservedMentionGroupHandle(handle: string): boolean {
	return RESERVED_MENTION_GROUP_HANDLES.has(handle.toLowerCase());
}
