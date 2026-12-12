import { createHmac } from "node:crypto";
import { renderTask, toJson } from "../payload.ts";
import type { Connector, DeliveryResult } from "./catalog.ts";
import { accepted, httpsRoute, InvalidConfig, postStatus } from "./http.ts";

function outcome(
	type: string,
	destination: string,
	label: string | null,
	status: number,
): DeliveryResult {
	if (!accepted(status)) {
		return {
			ok: false,
			summary: `Could not deliver ${destination} (HTTP ${status}). Nothing was sent.`,
		};
	}
	return {
		ok: true,
		summary: `Sent this to your ${type} link \`${label || "default"}\`.`,
	};
}

export function signedWebhook(type: "webhook" | "hermes"): Connector {
	const hermes = type === "hermes";
	return {
		type,
		supportsCallback: true,
		validate(options) {
			const url = httpsRoute(
				options.url ?? "",
				hermes
					? "Hermes url must be the https route, like https://host/webhooks/discord."
					: "Webhook url must be https.",
			);
			const secret = options.secret ?? "";
			if (hermes && !secret)
				throw new InvalidConfig("Hermes requires the route HMAC secret.");
			if (!hermes && [...secret].length < 16)
				throw new InvalidConfig(
					"Webhook secret must be at least 16 characters.",
				);
			return { url, secret };
		},
		describe: (config) => config.url ?? "",
		async deliver(payload, { url, secret }) {
			const body = JSON.stringify(toJson(payload));
			const timestamp = String(Math.floor(Date.now() / 1000));
			const signature = createHmac("sha256", secret)
				.update(timestamp + ".")
				.update(body)
				.digest("hex");
			// Hermes accepts the original body-only HMAC and the timestamp-bound V2 signature.
			const headers: Record<string, string> = {
				"X-Webhook-Timestamp": timestamp,
				"X-Webhook-Signature": hermes
					? createHmac("sha256", secret).update(body).digest("hex")
					: "sha256=" + signature,
			};
			if (hermes) headers["X-Webhook-Signature-V2"] = signature;
			return outcome(
				type,
				hermes ? "to Hermes" : "the webhook",
				payload.label,
				await postStatus(url, headers, body),
			);
		},
	};
}

export const openclaw: Connector = {
	type: "openclaw",
	supportsCallback: true,
	validate(options) {
		let url = httpsRoute(
			options.url ?? "",
			"OpenClaw url must be the https gateway origin or the /hooks/agent URL.",
		);
		if (url.endsWith("/hooks")) url += "/agent";
		else if (!url.endsWith("/hooks/agent")) url += "/hooks/agent";
		const token = options.token?.trim();
		if (!token) throw new InvalidConfig("OpenClaw requires the hook token.");
		const agent = options.agent_id?.trim();
		const config: Record<string, string> = { url, token };
		if (agent) config.agent_id = agent;
		return config;
	},
	describe({ url = "", agent_id }) {
		return agent_id ? `${url} agent ${agent_id}` : url;
	},
	async deliver(payload, config) {
		const body = JSON.stringify({
			message: renderTask(payload),
			name: "Discord",
			deliver: false,
			agentId: config.agent_id || undefined,
		});
		const status = await postStatus(
			config.url,
			{ Authorization: `Bearer ${config.token}` },
			body,
		);
		return outcome("openclaw", "to OpenClaw", payload.label, status);
	},
};
