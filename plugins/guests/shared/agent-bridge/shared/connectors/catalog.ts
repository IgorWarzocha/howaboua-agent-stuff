import { grokbot } from "./grokbot.ts";
import { grokbotWebhook } from "./grokbot-webhook.ts";
import { openclaw, signedWebhook } from "./webhooks.ts";

export interface DeliveryResult {
	ok: boolean;
	summary: string;
}

export interface ProviderPayload {
	platform: string;
	label: string | null;
	subject: string;
	task: string;
	timestamp: string;
	json: object;
	note: string;
}

export interface Connector<Payload = ProviderPayload> {
	readonly type: string;
	readonly supportsCallback: boolean;
	validate(options: Record<string, string>): Record<string, string>;
	describe(config: Record<string, string>): string;
	deliver(
		payload: Payload,
		config: Record<string, string>,
	): Promise<DeliveryResult>;
}

export function buildProviders(
	settings: { resendApiKey?: string; resendFrom?: string } = {},
) {
	const connectors: Connector[] = [
		grokbotWebhook,
		signedWebhook("webhook"),
		signedWebhook("hermes"),
		openclaw,
	];
	if (settings.resendApiKey && settings.resendFrom)
		connectors.unshift(grokbot(settings.resendApiKey, settings.resendFrom));
	return new Map(connectors.map((connector) => [connector.type, connector]));
}
