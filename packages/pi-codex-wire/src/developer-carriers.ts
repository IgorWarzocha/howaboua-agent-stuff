import { createHmac, randomBytes } from "node:crypto";

type InputItem = Record<string, unknown>;

const CARRIER_PREFIX = "<pi-codex-developer-carrier:";
// HMAC-SHA256 base64url digest is always 43 characters.
const CARRIER_LENGTH = CARRIER_PREFIX.length + 43 + 1;

/** Carries trusted values across Pi's custom-message-to-user conversion. */
export class ResponsesInputCarriers<T> {
	private readonly secret = randomBytes(32);
	private readonly carriers = new Map<string, T>();

	stage(id: string, value: T, seen: Set<string>): string {
		const signature = createHmac("sha256", this.secret)
			.update(id)
			.digest("base64url");
		const marker = CARRIER_PREFIX + signature + ">";
		if (seen.has(marker))
			throw new Error("Duplicate persisted Codex developer message");
		seen.add(marker);
		const existing = this.carriers.get(marker);
		if (
			existing !== undefined &&
			existing !== value &&
			JSON.stringify(existing) !== JSON.stringify(value)
		)
			throw new Error("Persisted Codex developer message changed content");
		this.carriers.set(marker, value);
		return marker;
	}

	rewritePayload(
		payload: unknown,
		project: (item: InputItem, value: T) => readonly unknown[],
	): unknown {
		if (this.carriers.size === 0) return payload;
		if (!isRecord(payload) || !Array.isArray(payload["input"])) {
			if (!this.containsCarrier(payload)) return payload;
			throw new Error(
				"Codex developer messages require a Responses input array",
			);
		}
		const matched = new Set<string>();
		const input = payload["input"].flatMap((item: unknown) => {
			if (!isRecord(item)) return [item];
			const marker = readCarrierMarker(item);
			if (
				!marker ||
				marker.length !== CARRIER_LENGTH ||
				!marker.startsWith(CARRIER_PREFIX)
			)
				return [item];
			const carrier = this.carriers.get(marker);
			if (carrier === undefined) return [item];
			if (matched.has(marker))
				throw new Error("Codex developer message carrier was duplicated");
			matched.add(marker);
			return project(item, carrier);
		});
		if (this.containsCarrier(input))
			throw new Error(
				"Codex developer message carrier reached an unsupported Responses shape",
			);
		return { ...payload, input };
	}

	values() {
		return this.carriers.values();
	}

	clear(): void {
		this.carriers.clear();
	}

	private containsCarrier(value: unknown): boolean {
		if (typeof value === "string") {
			return (
				value.length === CARRIER_LENGTH &&
				value.startsWith(CARRIER_PREFIX) &&
				this.carriers.has(value)
			);
		}
		if (Array.isArray(value)) {
			for (let index = 0; index < value.length; index++) {
				if (this.containsCarrier(value[index])) return true;
			}
			return false;
		}
		if (isRecord(value)) {
			for (const key in value) {
				if (Object.hasOwn(value, key) && this.containsCarrier(value[key]))
					return true;
			}
		}
		return false;
	}
}

function readCarrierMarker(item: InputItem): string | undefined {
	if (item["role"] !== "user") return undefined;
	const content = item["content"];
	if (typeof content === "string") return content;
	if (!Array.isArray(content) || content.length !== 1) return undefined;
	const part = content[0];
	return isRecord(part) &&
		part["type"] === "input_text" &&
		typeof part["text"] === "string"
		? part["text"]
		: undefined;
}

export function toResponsesDeveloperItem(
	item: InputItem,
	content: string,
): InputItem {
	if (typeof item["content"] === "string")
		return { ...item, role: "developer", content };
	const parts = item["content"];
	if (!Array.isArray(parts) || parts.length !== 1 || !isRecord(parts[0]))
		return item;
	return {
		...item,
		role: "developer",
		content: [{ ...parts[0], text: content }],
	};
}

function isRecord(value: unknown): value is InputItem {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
