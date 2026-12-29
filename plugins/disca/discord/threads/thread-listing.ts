import {
	ChannelType,
	Routes,
	SnowflakeUtil,
	type Client,
	type TextChannel,
} from "discord.js";
import { sanitizeDiscordLabel } from "../sanitize.ts";

export interface DiscordThreadListing {
	scope: "active" | "archived";
	before?: string;
}

export type DiscordThreadStatus = {
	id: string;
	name: string;
	status: "active" | "archived";
};

export type DiscordThreadSummary = DiscordThreadStatus & {
	lastActivityAt: string;
};

const PAGE_SIZE = 20;
const snowflake = /^[1-9][0-9]{0,19}$/u;
const archiveTimestamp =
	/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u;

export function isDiscordArchiveCursor(cursor: string): boolean {
	return archiveTimestamp.test(cursor) && Number.isFinite(Date.parse(cursor));
}

/** Read raw REST metadata. discord.js's cache:false thread lists may still return cached objects. */
export async function listDiscordThreads(
	client: Client,
	parent: TextChannel,
	managedIds: ReadonlySet<string>,
	input: DiscordThreadListing,
	signal: AbortSignal,
): Promise<{ threads: DiscordThreadSummary[]; next?: string }> {
	signal.throwIfAborted();
	if (managedIds.size === 0) return { threads: [] };
	if (!client.user?.id) throw new Error("Discord is not connected.");
	const archived = input.scope === "archived";
	const query = archived
		? new URLSearchParams({ limit: String(PAGE_SIZE) })
		: undefined;
	if (input.before !== undefined) query?.set("before", input.before);
	const raw = await client.rest.get(
		archived
			? Routes.channelThreads(parent.id, "public")
			: Routes.guildActiveThreads(parent.guild.id),
		{ ...(query && { query }), signal },
	);
	if (!isRecord(raw) || !Array.isArray(raw["threads"]))
		throw new Error("Discord returned an invalid thread list.");
	const candidates: unknown[] = raw["threads"];
	const items = candidates.flatMap((item) => {
		if (
			!isRecord(item) ||
			typeof item["id"] !== "string" ||
			!managedIds.has(item["id"]) ||
			item["type"] !== ChannelType.PublicThread ||
			item["parent_id"] !== parent.id
		)
			return [];
		if (
			typeof item["name"] !== "string" ||
			!isRecord(item["thread_metadata"]) ||
			item["thread_metadata"]["archived"] !== archived
		)
			throw new Error("Discord returned invalid managed-thread metadata.");
		const activityId =
			typeof item["last_message_id"] === "string" &&
			snowflake.test(item["last_message_id"])
				? item["last_message_id"]
				: item["id"];
		const thread: DiscordThreadSummary = {
			id: item["id"],
			name: sanitizeDiscordLabel(item["name"]),
			status: input.scope,
			lastActivityAt: new Date(
				SnowflakeUtil.timestampFrom(activityId),
			).toISOString(),
		};
		return [{ thread, activityId }];
	});
	if (input.scope === "active") {
		const before = input.before;
		const page = items
			.filter(
				({ activityId }) =>
					before === undefined || compareSnowflakes(activityId, before) < 0,
			)
			.sort((a, b) => compareSnowflakes(b.activityId, a.activityId))
			.slice(0, PAGE_SIZE + 1);
		const next =
			page.length > PAGE_SIZE ? page[PAGE_SIZE - 1]?.activityId : undefined;
		return {
			threads: page.slice(0, PAGE_SIZE).map(({ thread }) => thread),
			...(next === undefined ? {} : { next }),
		};
	}
	if (typeof raw["has_more"] !== "boolean")
		throw new Error("Discord returned an invalid archive page.");
	const threads = items.map(({ thread }) => thread);
	if (!raw["has_more"]) return { threads };
	// Discord's cursor refers to the last returned thread, whether managed or not.
	// Keep the exact API timestamp (including any submillisecond component).
	const tail = candidates.at(-1);
	const next =
		isRecord(tail) && isRecord(tail["thread_metadata"])
			? tail["thread_metadata"]["archive_timestamp"]
			: undefined;
	if (
		typeof next !== "string" ||
		!isDiscordArchiveCursor(next) ||
		next === input.before
	) {
		throw new Error("Discord returned an unusable archive cursor.");
	}
	return { threads, next };
}

export function compareSnowflakes(left: string, right: string): number {
	return left.length - right.length || left.localeCompare(right);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
