import { WakeWordError } from "../shared/wake-words.ts";
import type { ConnectorCatalog } from "./connectors/catalog.ts";
import { bearerHash } from "./grants.ts";
import type { Handler } from "./http-api.ts";
import { RateLimiter } from "./rate-limit.ts";
import type { Registry } from "./registry.ts";
import type { Settings } from "./settings.ts";
import type { HttpResult, Link } from "./types.ts";
import { isRecord, isSnowflake, parseUniqueJson } from "./wire.ts";

function response(status: number, body: HttpResult["body"]): HttpResult {
	return { status, body, route: "wake_words", userId: "", channelId: "" };
}

export function discordWakeWords(
	registry: Registry,
	connectors: ConnectorCatalog,
	settings: Settings,
) {
	const { wakeWordChannels, wakeWordGrants } = settings;
	const granted = new Set(wakeWordGrants.values());
	const limit = new RateLimiter(30, 60_000);

	function active(link: Link) {
		if (!connectors.has(link.connectorType)) return false;
		return link.connectorType === "dot"
			? link.config.pairing_id === link.id &&
					link.config.discord_user_id === link.discordUserId
			: granted.has(link.id);
	}

	function match(
		authorId: string,
		channelId: string,
		content: string,
	): string | null {
		if (!wakeWordChannels.has(channelId) || !content.trim()) return null;
		let selected: string | null = null;
		for (const link of registry.listLinks(authorId)) {
			if (
				!active(link) ||
				!registry.wakeWords.matches(link.id, channelId, content)
			)
				continue;
			if (selected) return null;
			selected = link.id;
		}
		return selected;
	}

	function manage(linkId: string, data: unknown, paired: boolean): HttpResult {
		const link = registry.findLink(linkId);
		if (!link || (link.connectorType === "dot") !== paired || !active(link))
			return response(403, { error: "inactive link" });
		if (!limit.allow(link.id)) return response(429, { error: "rate limited" });
		if (!isRecord(data)) return response(400, { error: "expected an object" });
		// Removing the owner's stored phrases never needs to consult channel membership.
		const remove = data.action === "remove";
		if (
			"chat" in data
				? !isSnowflake(data.chat) ||
					(!remove && !wakeWordChannels.has(data.chat))
				: !remove && !wakeWordChannels.size
		)
			return response(400, { error: "wake words not enabled for this scope" });
		try {
			return response(200, {
				...registry.wakeWords.manage(link.id, data, link.discordUserId),
			});
		} catch (error) {
			if (error instanceof WakeWordError)
				return response(400, { error: error.message });
			throw error;
		}
	}

	const operator: Handler = async (_, raw, authorization) => {
		const linkId = wakeWordGrants.get(bearerHash(authorization) ?? "");
		if (!linkId)
			return response(401, { error: "dedicated wake word grant required" });
		let data: unknown;
		try {
			data = parseUniqueJson(raw);
		} catch {
			return response(400, { error: "invalid JSON" });
		}
		return manage(linkId, data, false);
	};

	return {
		match,
		operator,
		paired: (id: string, data: unknown) => manage(id, data, true),
	};
}
