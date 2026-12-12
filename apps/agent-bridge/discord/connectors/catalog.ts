import type { BridgePayload } from "../payload.ts";
import type { Settings } from "../settings.ts";
import { DotConnector } from "./dot.ts";
import { grokbot } from "./grokbot.ts";
import { grokbotWebhook } from "./grokbot-webhook.ts";
import { openclaw, signedWebhook } from "./webhooks.ts";

export interface DeliveryResult {
	ok: boolean;
	summary: string;
}

export interface Connector {
	readonly type: string;
	readonly supportsCallback: boolean;
	validate(options: Record<string, string>): Record<string, string>;
	describe(config: Record<string, string>): string;
	deliver(
		payload: BridgePayload,
		config: Record<string, string>,
	): Promise<DeliveryResult>;
}

export type ConnectorCatalog = ReadonlyMap<string, Connector>;

export function buildConnectors(settings: Settings): ConnectorCatalog {
	const connectors: Connector[] = [
		grokbotWebhook,
		signedWebhook("webhook"),
		signedWebhook("hermes"),
		openclaw,
	];
	if (settings.resendApiKey)
		connectors.unshift(grokbot(settings.resendApiKey, settings.resendFrom));
	if (settings.dotBridge) connectors.push(new DotConnector(settings.dotBridge));
	return new Map(connectors.map((connector) => [connector.type, connector]));
}
