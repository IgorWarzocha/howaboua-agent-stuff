// Shared optional Layer 1 worker registry bridging external skill catalogs (e.g. MCP) into `howaboua.skills`.
import { type Context, plugin } from "@earendil-works/pi-roam/v1";
import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";

export type ExternalSkillEntry = {
	readonly source: string;
	readonly name: string;
	readonly description: string;
	readonly loadHint: string;
};

export type ExternalSkillProvider = (
	conversationId: ConversationId,
	context: Context,
) => Promise<readonly ExternalSkillEntry[]>;

/** Optional external skill providers served by `howaboua.skills` on the session worker. */
export const ExternalSkillProviders = plugin("howaboua.skills").registry<
	ExternalSkillProvider | undefined,
	readonly ExternalSkillProvider[]
>("external-providers", { version: 1 });
