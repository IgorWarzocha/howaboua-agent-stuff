import {
	cardToDiscordPayload,
	decodeDiscordCustomId,
	DiscordContentFormat,
	toCard,
} from "../../shared/card-renderer.js";
import type { MessageCreateOptions } from "discord.js";
import type { DiscordInteractionStore } from "../interactions/interaction-store.ts";

export function prepareJsonCard(
	spec: string,
	channelId: string,
	store: DiscordInteractionStore,
) {
	const parsed: unknown = JSON.parse(spec);
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
		throw new Error("json-render spec must be an object.");
	const card = toCard(parsed as Parameters<typeof toCard>[0]);
	const payload = cardToDiscordPayload(card, {
		contentFormat: DiscordContentFormat.ComponentsV2,
	});
	const tokens: string[] = [];
	try {
		for (const container of payload.components ?? []) {
			if (container.type !== 17) continue;
			for (const row of container.components) {
				if (row.type !== 1) continue;
				bindButtons(row.components, channelId, store, tokens);
			}
		}
		return { payload: payload as MessageCreateOptions, tokens };
	} catch (error) {
		store.delete(tokens);
		throw error;
	}
}

function bindButtons(
	buttons: Extract<
		NonNullable<ReturnType<typeof cardToDiscordPayload>["components"]>[number],
		{ type: 1 }
	>["components"],
	channelId: string,
	store: DiscordInteractionStore,
	tokens: string[],
) {
	for (const button of buttons) {
		if (button.type !== 2 || !("custom_id" in button) || !button.custom_id)
			continue;
		const action = decodeDiscordCustomId(button.custom_id);
		const token = store.create(channelId, {
			type: "prompt",
			prompt: action.value || action.actionId,
		});
		tokens.push(token);
		button.custom_id = `disca:button:${token}`;
	}
}
