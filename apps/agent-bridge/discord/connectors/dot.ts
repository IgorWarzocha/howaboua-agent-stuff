import { timingSafeEqual } from "node:crypto";
import { request } from "node:http";
import { toJson, type BridgePayload } from "../payload.ts";
import { LinkLimitError, SlotOccupied, type Registry } from "../registry.ts";
import { isRecord, parseUniqueJson, readJsonResponse } from "../wire.ts";
import type { DotBridge } from "../settings.ts";
import type { HttpResult } from "../types.ts";
import type { Connector } from "./catalog.ts";
import { accepted, InvalidConfig } from "../../shared/connectors/http.ts";

const PAIR_TTL = 600;
type Data = Record<string, unknown>;
type RelayResult = { status: number; body?: Data };

// Use a fresh loopback connection: never follow redirects or proxy private credentials.
async function post(
	settings: DotBridge,
	operation: "pair" | "deliver" | "revoke",
	data: Data,
): Promise<RelayResult> {
	try {
		return await new Promise<RelayResult>((resolve, reject) => {
			const body = JSON.stringify(data);
			const req = request(
				{
					host: "127.0.0.1",
					port: settings.relayPort,
					path: "/internal/dot/" + operation,
					agent: false,
					method: "POST",
					signal: AbortSignal.timeout(10_000),
					headers: {
						Authorization: "Bearer " + settings.token,
						"Content-Type": "application/json",
						"Content-Length": Buffer.byteLength(body),
					},
				},
				(response) => {
					const status = response.statusCode ?? 0;
					if (operation !== "pair" || status !== 201) {
						response.destroy();
						resolve({ status });
						return;
					}
					resolve(
						readJsonResponse(response, 4096).then((body) => ({
							status,
							body: isRecord(body) ? body : {},
						})),
					);
				},
			);
			req.on("error", reject);
			req.end(body);
		});
	} catch {
		return { status: 0 };
	}
}

function identity({ pairing_id, discord_user_id }: Record<string, string>) {
	return { pairing_id, discord_user_id };
}

export class DotConnector implements Connector {
	readonly type = "dot";
	readonly supportsCallback = true;
	readonly #settings: DotBridge;

	constructor(settings: DotBridge) {
		this.#settings = settings;
	}

	validate(options: Record<string, string>) {
		if (Object.keys(options).length) {
			throw new InvalidConfig(
				"Dot takes only an optional label. Do not enter credentials.",
			);
		}
		return {};
	}

	describe() {
		return "ChatGPT Dot";
	}

	async pair(
		registry: Registry,
		userId: string,
		label: string | null,
	): Promise<string> {
		const pairingId = registry.reservePairing(userId, label, PAIR_TTL);
		const { status, body } = await post(this.#settings, "pair", {
			discord_user_id: userId,
			label: label ?? "default",
			pairing_id: pairingId,
		});
		const code = body?.code;
		if (
			status !== 201 ||
			body?.expires_in !== PAIR_TTL ||
			typeof code !== "string" ||
			!/^[0-9a-f]{64}$/.test(code)
		) {
			registry.cancelPairing(pairingId);
			throw new InvalidConfig("Dot pairing unavailable. Try again later.");
		}
		if (!registry.pairingPending(pairingId))
			throw new InvalidConfig("Dot pairing cancelled, superseded or expired.");
		return (
			`Pair Dot (${label ?? "default"}) within 10 minutes. Run \`node setup.ts\` locally. ` +
			"Pass a JSON object with `code` and `token` on private stdin. Keep both out of chat.\n" +
			`Setup: <${this.#settings.setupUrl}>\nOne-use code: \`${code}\``
		);
	}

	async deliver(payload: BridgePayload, config: Record<string, string>) {
		if (!payload.callback)
			return { ok: false, summary: "Dot requires reply callbacks." };
		const { status } = await post(this.#settings, "deliver", {
			...identity(config),
			payload: toJson(payload),
		});
		return accepted(status)
			? { ok: true, summary: "Dot relay accepted handoff." }
			: {
					ok: false,
					summary: `Dot relay did not confirm delivery (HTTP ${status}).`,
				};
	}

	async revoke(config: Record<string, string>) {
		const { status } = await post(this.#settings, "revoke", identity(config));
		if (!accepted(status))
			console.warn("Dot revocation not confirmed status=%d", status);
		return accepted(status);
	}
}

type DirectHandler = (
	path: string,
	pairingId: string,
	data: Data,
) => Promise<HttpResult>;

export function dotActivation(
	registry: Registry,
	settings: DotBridge,
	direct?: DirectHandler,
) {
	const auth = Buffer.from("Bearer " + settings.token);
	const result = (status: number): HttpResult => ({
		status,
		body: { ok: status === 200 },
		route: "dot_activate",
		userId: "",
		channelId: "",
	});
	return async (
		path: string,
		raw: Buffer,
		authorization: string,
	): Promise<HttpResult> => {
		if (
			![
				"/internal/dot/activate",
				"/internal/dot/recipients",
				"/internal/dot/dm",
				"/internal/dot/wake_words",
			].includes(path)
		)
			return result(404);
		const supplied = Buffer.from(authorization);
		if (supplied.length !== auth.length || !timingSafeEqual(supplied, auth))
			return result(401);
		let data;
		try {
			data = parseUniqueJson(raw);
		} catch {
			return result(400);
		}
		if (!isRecord(data)) return result(400);
		const { pairing_id, ...fields } = data;
		if (typeof pairing_id !== "string" || !/^[0-9a-f]{32}$/.test(pairing_id))
			return result(400);
		if (path !== "/internal/dot/activate") {
			return direct
				? direct(path.slice("/internal/dot".length), pairing_id, fields)
				: result(404);
		}
		if (Object.keys(fields).length) return result(400);
		try {
			return result(registry.activatePairing(pairing_id, "dot") ? 200 : 404);
		} catch (error) {
			if (error instanceof LinkLimitError || error instanceof SlotOccupied)
				return result(409);
			throw error;
		}
	};
}
